// Reforma Tributária do Consumo (EC 132/2023 e LC 214/2025): CBS (federal), IBS (estadual + municipal) e Imposto
// Seletivo (IS). O CRM não emite nota: lê o XML da NF-e e do CT-e (grupos IBSCBS, IBSCBSTot, IS e ISTot dos leiautes
// das NT 2025.002 e 2025.001) e usa os tributos novos no frete e na margem só a partir de 01/01/2027, quando a CBS e o IS
// passam a ser cobrados e o PIS/COFINS deixa de existir. Em 2026 (ano de teste) os valores vêm no XML só para
// informação e não mudam nenhum cálculo. Funções puras, testadas em test/reforma-tributaria.spec.ts.

/** Primeiro dia da cobrança da CBS e do IS (e do fim do PIS/COFINS): LC 214/2025. */
export const REFORMA_INICIO = '2027-01-01'

/** Data (ISO, Date ou dhEmi do XML) no horário de Brasília → AAAA-MM-DD. */
export function dayOf(v: string | Date | null | undefined): string | null {
  if (!v) return null
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) return v
  const d = typeof v === 'string' ? new Date(v) : v
  if (Number.isNaN(d.getTime())) return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null
  return new Date(d.getTime() - 3 * 3_600_000).toISOString().slice(0, 10)
}

/** A data já está na fase de cobrança da CBS/IS (a partir de 01/01/2027)? Sem data, não. */
export const reformaVigente = (v: string | Date | null | undefined) => {
  const d = dayOf(v)
  return !!d && d >= REFORMA_INICIO
}

const tag = (xml: string, name: string) => {
  const m = new RegExp(`<(?:\\w+:)?${name}(?:\\s[^>]*)?>([^<]*)</(?:\\w+:)?${name}>`).exec(xml)
  return m ? m[1]!.trim() : null
}
const block = (xml: string, name: string) => {
  const m = new RegExp(`<(?:\\w+:)?${name}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:\\w+:)?${name}>`).exec(xml)
  return m ? m[1]! : null
}
const num = (s: string | null) => (s === null || s === '' || !Number.isFinite(Number(s)) ? null : Number(s))
const r2 = (n: number) => Math.round(n * 100) / 100

export interface IbsCbs {
  cst: string | null
  cClassTrib: string | null
  /** Base de cálculo do IBS e da CBS. */
  base: number | null
  ibsUfRate: number | null
  ibsUf: number | null
  ibsMunRate: number | null
  ibsMun: number | null
  /** IBS total (UF + município). */
  ibs: number | null
  cbsRate: number | null
  cbs: number | null
  /** Imposto Seletivo. */
  is: number | null
}

/**
 * Grupo IBSCBS de um item da NF-e (dentro de <imposto>) ou do CT-e (dentro de <imp>), e o IS quando houver. null quando
 * o XML não tem o grupo (notas e CT-es do leiaute antigo).
 */
export function parseIbsCbs(xml: string): IbsCbs | null {
  const g = block(xml, 'IBSCBS')
  const isBlock = block(xml, 'IS')
  if (!g && !isBlock) return null
  const gg = (g && block(g, 'gIBSCBS')) ?? g ?? ''
  const uf = block(gg, 'gIBSUF') ?? ''
  const mun = block(gg, 'gIBSMun') ?? ''
  const cbs = block(gg, 'gCBS') ?? ''
  const vIbsUf = num(tag(uf, 'vIBSUF'))
  const vIbsMun = num(tag(mun, 'vIBSMun'))
  const vIbs = num(tag(gg, 'vIBS')) ?? (vIbsUf !== null || vIbsMun !== null ? r2((vIbsUf ?? 0) + (vIbsMun ?? 0)) : null)
  return {
    cst: g ? tag(g, 'CST') : null,
    cClassTrib: g ? tag(g, 'cClassTrib') : null,
    base: num(tag(gg, 'vBC')),
    ibsUfRate: num(tag(uf, 'pIBSUF')),
    ibsUf: vIbsUf,
    ibsMunRate: num(tag(mun, 'pIBSMun')),
    ibsMun: vIbsMun,
    ibs: vIbs,
    cbsRate: num(tag(cbs, 'pCBS')),
    cbs: num(tag(cbs, 'vCBS')),
    is: isBlock ? num(tag(isBlock, 'vIS')) : null,
  }
}

export interface ReformTotals {
  base: number | null
  ibsUf: number | null
  ibsMun: number | null
  ibs: number | null
  cbs: number | null
  is: number | null
  /** Valor total do documento com os tributos novos (NF-e: vNFTot; CT-e: vTotDFe), quando o XML informa. */
  docTotal: number | null
}

/** Totais da NF-e (<total>: IBSCBSTot, ISTot e vNFTot). null quando a nota não tem os grupos novos. */
export function nfeReformTotals(totalXml: string): ReformTotals | null {
  const t = block(totalXml, 'IBSCBSTot')
  const it = block(totalXml, 'ISTot')
  const docTotal = num(tag(totalXml, 'vNFTot'))
  if (!t && !it && docTotal === null) return null
  const gIbs = (t && block(t, 'gIBS')) ?? ''
  return {
    base: t ? num(tag(t, 'vBCIBSCBS')) : null,
    ibsUf: num(tag(block(gIbs, 'gIBSUF') ?? '', 'vIBSUF')),
    ibsMun: num(tag(block(gIbs, 'gIBSMun') ?? '', 'vIBSMun')),
    ibs: num(tag(gIbs, 'vIBS')),
    cbs: t ? num(tag(block(t, 'gCBS') ?? '', 'vCBS')) : null,
    is: it ? num(tag(it, 'vIS')) : null,
    docTotal,
  }
}

/** Tributos novos do CT-e (<imp>: IBSCBS e vTotDFe). null quando o CT-e é do leiaute antigo. */
export function cteReformTotals(impXml: string): ReformTotals | null {
  const g = parseIbsCbs(impXml)
  const docTotal = num(tag(impXml, 'vTotDFe'))
  if (!g && docTotal === null) return null
  return { base: g?.base ?? null, ibsUf: g?.ibsUf ?? null, ibsMun: g?.ibsMun ?? null, ibs: g?.ibs ?? null, cbs: g?.cbs ?? null, is: g?.is ?? null, docTotal }
}

/**
 * O CT-e cobra os tributos novos por fora do valor do serviço? Só a partir de 01/01/2027 e quando o total do documento
 * (vTotDFe) passa do valor da prestação (vTPrest). Em 2026 o grupo é só informativo (ano de teste).
 */
export function reformCharged(r: ReformTotals | null, servicesTotal: number | null, issuedAt: string | Date | null | undefined) {
  if (!r || !reformaVigente(issuedAt) || r.docTotal === null || servicesTotal === null) return null
  const extra = r2(r.docTotal - servicesTotal)
  if (extra <= 0.01) return null
  return { cbs: r.cbs ?? 0, ibs: r.ibs ?? 0, is: r.is ?? 0, extra }
}

export interface AliquotasReferencia {
  /** Período (AAAA-MM-DD). */
  from: string
  to: string | null
  /** CBS (%) — null enquanto a alíquota do período não foi publicada (resolução do Senado). */
  cbs: number | null
  ibsUf: number
  ibsMun: number
  /** Fundamento legal (aparece no aviso da cotação). */
  fundamento: string
}

/**
 * Alíquotas de referência por período, como a calculadora oficial da Receita (calculadora-rtc). 2026 é só teste (não é
 * cobrado: compensado com PIS/COFINS). 2027 e 2028: IBS de 0,05% estadual + 0,05% municipal (EC 132, ADCT art. 127) e a
 * CBS pela alíquota de referência menos 0,1 ponto, que ainda depende de resolução do Senado: quando for publicada, entra
 * aqui (o CRM passa a calcular sozinho a partir da data).
 */
export const ALIQUOTAS_REFERENCIA: AliquotasReferencia[] = [
  { from: '2026-01-01', to: '2026-12-31', cbs: 0.9, ibsUf: 0.1, ibsMun: 0, fundamento: 'ano de teste (LC 214/2025): não cobrado' },
  { from: '2027-01-01', to: '2027-12-31', cbs: 10.4, ibsUf: 0.05, ibsMun: 0.05, fundamento: 'Resolução do Senado (PRS 76/2026, aprovada em 09/12/2026): CBS de referência 10,5% menos 0,1 p.p. em 2027 = 10,4%; IBS 0,1% (EC 132/2023, ADCT art. 127)' },
  { from: '2028-01-01', to: '2028-12-31', cbs: null, ibsUf: 0.05, ibsMun: 0.05, fundamento: 'EC 132/2023, ADCT art. 127; CBS de 2028 aguardando resolução do Senado' },
]

/** Alíquotas do dia (AAAA-MM-DD ou data). null fora dos períodos conhecidos. */
export function aliquotasEm(v: string | Date | null | undefined, tabela: AliquotasReferencia[] = ALIQUOTAS_REFERENCIA) {
  const d = dayOf(v)
  if (!d) return null
  return tabela.find((a) => d >= a.from && (!a.to || d <= a.to)) ?? null
}
