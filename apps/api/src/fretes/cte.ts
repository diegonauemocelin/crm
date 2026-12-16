// Leitura do XML do CT-e (modelo 57): dados da prestação, componentes e ICMS. Serve para aprender a alíquota interna de
// cada UF e, na fase de conciliação, para comparar com a cotação. Não valida assinatura nem situação na SEFAZ: um XML
// lido aqui não é tratado como documento fiscal válido. Sem banco e sem rede (test/fretes-cte.spec.ts).
import { cteReformTotals, type ReformTotals } from '../fiscal/reforma'

export interface CteData {
  key: string | null
  number: string | null
  series: string | null
  issuedAt: string | null
  emitCnpj: string | null
  ufIni: string | null
  ufFim: string | null
  cityIni: string | null
  cityFim: string | null
  cfop: string | null
  emitName: string | null
  /** Nome fantasia, cidade e UF de quem emitiu (a transportadora). */
  emitFant?: string | null
  emitCity?: string | null
  emitUf?: string | null
  senderDoc: string | null
  /** Nome do remetente (no frete de compra, o fornecedor). */
  senderName?: string | null
  recipientDoc: string | null
  recipientName: string | null
  /** Documento de quem paga o frete (tomador). */
  tomadorDoc: string | null
  /** Expedidor e recebedor (quando o CT-e tem). */
  expedDoc: string | null
  recebDoc: string | null
  destZip: string | null
  cargoValue: number | null
  /** Peso para o frete: peso base de cálculo, senão aferido, senão bruto (kg; em toneladas é convertido). */
  weight: number | null
  /** Quantidade em unidades (infQ cUnid 03), quando o CT-e informa: os volumes. */
  volumes: number | null
  nfeKeys: string[]
  protocol: string | null
  protocolStatus: string | null
  total: number | null
  components: { name: string; value: number }[]
  icms: { cst: string | null; rate: number | null; base: number | null; value: number | null; baseReduction: number | null; group: string | null }
  /** Reforma tributária (CT-e do leiaute novo): IBS, CBS e o total do documento (vTotDFe). null no leiaute antigo. */
  reform?: ReformTotals | null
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

/** Lê o XML do CT-e (ou do cteProc). Lança erro se não parecer um CT-e. */
export function parseCteXml(raw: string): CteData {
  const xml = raw.replace(/^﻿/, '')
  const inf = block(xml, 'infCte')
  if (!inf || !block(inf, 'ide')) throw new Error('O arquivo não é um XML de CT-e.')
  const ide = block(inf, 'ide')!
  const id = /<(?:\w+:)?infCte[^>]*\bId="CTe(\d{44})"/.exec(xml)?.[1] ?? tag(xml, 'chCTe')
  const emit = block(inf, 'emit') ?? ''
  const vPrest = block(inf, 'vPrest') ?? ''
  const components = [...vPrest.matchAll(/<(?:\w+:)?Comp>([\s\S]*?)<\/(?:\w+:)?Comp>/g)].map((m) => ({ name: tag(m[1]!, 'xNome') ?? '', value: num(tag(m[1]!, 'vComp')) ?? 0 }))
  const doc = (b: string | null) => (b ? (tag(b, 'CNPJ') ?? tag(b, 'CPF')) : null)
  const rem = block(inf, 'rem')
  const dest = block(inf, 'dest')
  const parties: Record<string, string | null> = { '0': doc(rem), '1': doc(block(inf, 'exped')), '2': doc(block(inf, 'receb')), '3': doc(dest) }
  const toma3 = block(ide, 'toma3') ?? block(ide, 'toma03')
  const toma4 = block(ide, 'toma4') ?? block(ide, 'toma04')
  const tomaCode = toma3 ? tag(toma3, 'toma') : null
  const tomadorDoc = toma4 ? doc(toma4) : tomaCode !== null ? (parties[tomaCode] ?? null) : null
  const infCarga = block(inf, 'infCarga') ?? ''
  const quants = [...infCarga.matchAll(/<(?:\w+:)?infQ>([\s\S]*?)<\/(?:\w+:)?infQ>/g)].map((m) => ({ unit: tag(m[1]!, 'cUnid'), kind: (tag(m[1]!, 'tpMed') ?? '').toUpperCase(), q: num(tag(m[1]!, 'qCarga')) }))
  const kg = quants.filter((q) => q.unit === '01' && q.q !== null && q.q > 0)
  const pick = (re: RegExp) => kg.find((q) => re.test(q.kind))?.q ?? null
  // Peso em toneladas (cUnid 02) só quando não há em kg.
  const ton = quants.find((q) => q.unit === '02' && q.q !== null && q.q > 0)?.q ?? null
  const weight = pick(/BASE|CALC/) ?? pick(/AFERIDO/) ?? pick(/BRUTO/) ?? kg[0]?.q ?? (ton === null ? null : Math.round(ton * 1_000_000) / 1000)
  const units = quants.find((q) => q.unit === '03' && q.q !== null && q.q > 0)?.q ?? null
  const nfeKeys = [...inf.matchAll(/<(?:\w+:)?chave>(\d{44})<\/(?:\w+:)?chave>/g)].map((m) => m[1]!)
  const prot = block(xml, 'infProt')
  const imp = block(inf, 'imp') ?? ''
  const icmsBlock = block(imp, 'ICMS') ?? ''
  const group = /<(?:\w+:)?(ICMS\w+)>/.exec(icmsBlock)?.[1] ?? null
  return {
    key: id,
    number: tag(ide, 'nCT'),
    series: tag(ide, 'serie'),
    issuedAt: tag(ide, 'dhEmi'),
    emitCnpj: tag(emit, 'CNPJ'),
    ufIni: tag(ide, 'UFIni'),
    ufFim: tag(ide, 'UFFim'),
    cityIni: tag(ide, 'xMunIni'),
    cityFim: tag(ide, 'xMunFim'),
    cfop: tag(ide, 'CFOP'),
    emitName: tag(emit, 'xNome'),
    emitFant: tag(emit, 'xFant'),
    emitCity: tag(block(emit, 'enderEmit') ?? '', 'xMun'),
    emitUf: tag(block(emit, 'enderEmit') ?? '', 'UF'),
    senderDoc: parties['0'] ?? null,
    senderName: rem ? tag(rem, 'xNome') : null,
    recipientDoc: parties['3'] ?? null,
    recipientName: dest ? tag(dest, 'xNome') : null,
    tomadorDoc,
    expedDoc: parties['1'] ?? null,
    recebDoc: parties['2'] ?? null,
    destZip: dest ? (tag(block(dest, 'enderDest') ?? '', 'CEP') ?? null) : null,
    cargoValue: num(tag(infCarga, 'vCarga')),
    weight,
    volumes: units === null ? null : Math.round(units),
    nfeKeys: [...new Set(nfeKeys)],
    protocol: prot ? tag(prot, 'nProt') : null,
    protocolStatus: prot ? tag(prot, 'cStat') : null,
    total: num(tag(vPrest, 'vTPrest')),
    components,
    icms: {
      group,
      cst: tag(icmsBlock, 'CST'),
      rate: num(tag(icmsBlock, 'pICMS')),
      base: num(tag(icmsBlock, 'vBC')),
      value: num(tag(icmsBlock, 'vICMS')),
      baseReduction: num(tag(icmsBlock, 'pRedBC')),
    },
    reform: cteReformTotals(imp),
  }
}

export type RateLearning =
  | { ok: true; uf: string; rate: number; key: string | null; issuedAt: string | null; note: string | null }
  | { ok: false; reason: string; key: string | null }

/**
 * Alíquota interna a aprender do CT-e: só frete dentro do mesmo estado com ICMS tributado (CST 00) ou com redução de
 * base (CST 20, vira a alíquota efetiva). Isento, substituição tributária, Simples Nacional e interestadual não servem.
 */
export function internalRateFrom(c: CteData): RateLearning {
  if (!c.ufIni || !c.ufFim) return { ok: false, reason: 'CT-e sem UF de início e fim.', key: c.key }
  if (c.ufIni !== c.ufFim) return { ok: false, reason: `Frete interestadual (${c.ufIni} → ${c.ufFim}): a alíquota interestadual vem da legislação.`, key: c.key }
  const { cst, rate, baseReduction } = c.icms
  if (rate === null || rate <= 0) return { ok: false, reason: `Sem alíquota de ICMS no CT-e (${c.icms.group ?? 'grupo desconhecido'}${cst ? `, CST ${cst}` : ''}).`, key: c.key }
  if (cst === '00') return { ok: true, uf: c.ufIni, rate, key: c.key, issuedAt: c.issuedAt, note: null }
  if (cst === '20' && baseReduction !== null) {
    const eff = Math.round(rate * (1 - baseReduction / 100) * 100) / 100
    return { ok: true, uf: c.ufIni, rate: eff, key: c.key, issuedAt: c.issuedAt, note: `${rate}% com redução de base de ${baseReduction}%` }
  }
  return { ok: false, reason: `CST ${cst ?? '—'}: não é tributação normal, não serve de referência.`, key: c.key }
}

/** Evento de cancelamento do CT-e (procEventoCTe, tipo 110111): devolve a chave cancelada. Outro XML: null. */
export function parseCteCancel(raw: string): { key: string; protocol: string | null } | null {
  const ev = block(raw, 'infEvento')
  if (!ev || tag(ev, 'tpEvento') !== '110111') return null
  const key = tag(ev, 'chCTe')
  return key && /^\d{44}$/.test(key) ? { key, protocol: tag(block(ev, 'evCancCTe') ?? ev, 'nProt') } : null
}

export const COMPANY_ROLE_LABEL: Record<string, string> = { TOMADOR: 'Tomador', REMETENTE: 'Remetente', DESTINATARIO: 'Destinatário', EXPEDIDOR: 'Expedidor', RECEBEDOR: 'Recebedor' }

/**
 * Papel da empresa no CT-e (tomador, remetente, destinatário, expedidor, recebedor), pela raiz do CNPJ (8 dígitos):
 * matriz e filiais têm a mesma raiz.
 */
export function companyRoles(cte: Pick<CteData, 'tomadorDoc' | 'senderDoc' | 'recipientDoc' | 'expedDoc' | 'recebDoc'>, cnpjs: (string | null | undefined)[]): string[] {
  const roots = new Set(cnpjs.map((c) => (c ?? '').replace(/\D/g, '')).filter((c) => c.length === 14).map((c) => c.slice(0, 8)))
  const is = (d: string | null) => !!d && d.length === 14 && roots.has(d.slice(0, 8))
  const out: string[] = []
  if (is(cte.tomadorDoc)) out.push('TOMADOR')
  if (is(cte.senderDoc)) out.push('REMETENTE')
  if (is(cte.recipientDoc)) out.push('DESTINATARIO')
  if (is(cte.expedDoc)) out.push('EXPEDIDOR')
  if (is(cte.recebDoc)) out.push('RECEBEDOR')
  return out
}

/**
 * Transportadora que ainda não está cadastrada e emitiu CT-e para a empresa: cadastro automático com o nome (fantasia,
 * senão a razão social), o CNPJ e a cidade de quem emitiu. Entra desligada da cotação, da coleta e da conciliação:
 * a empresa liga o que quiser em Logística e Fretes › Transportadoras. Null quando o CT-e não traz um CNPJ válido.
 */
export function autoCarrierFromCte(c: Pick<CteData, 'emitCnpj' | 'emitName' | 'emitFant' | 'emitCity' | 'emitUf' | 'number' | 'issuedAt'>) {
  const cnpj = (c.emitCnpj ?? '').replace(/\D/g, '')
  if (cnpj.length !== 14 || /^0+$/.test(cnpj)) return null
  const clean = (v: string | null | undefined, max: number) => (v ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
  const legalName = clean(c.emitName, 160) || `CNPJ ${cnpj}`
  // Nome fantasia sem letras (ex.: "********", "-"): fica a razão social.
  const fant = clean(c.emitFant, 120)
  const name = (/[A-Za-zÀ-ÿ]{2}/.test(fant) ? fant : '') || legalName.slice(0, 120)
  const uf = clean(c.emitUf, 2).toUpperCase()
  const day = c.issuedAt ? c.issuedAt.slice(0, 10).split('-').reverse().join('/') : null
  return {
    cnpj,
    legalName,
    name,
    city: clean(c.emitCity, 120) || null,
    state: /^[A-Z]{2}$/.test(uf) ? uf : null,
    notes: `Cadastrada automaticamente pelo CT-e${c.number ? ` nº ${c.number}` : ''}${day ? ` de ${day}` : ''}. Configure se entra na cotação, se faz coleta e se os CT-es dela são conciliados.`,
  }
}

/**
 * Filtro de filial da lista de CT-e: os CT-es em que a filial é a tomadora (paga o frete) e, quando o tomador não é
 * nenhuma filial (FOB: cliente ou fornecedor paga), os que saíram dela.
 */
export function cteUnitFilter(unitId: string, units: { id: string; cnpj: string | null }[]) {
  const docs = units.map((u) => u.cnpj).filter((x): x is string => !!x)
  const mine = units.find((u) => u.id === unitId)?.cnpj ?? null
  return {
    OR: [
      ...(mine ? [{ tomadorDoc: mine }] : []),
      { unitId, ...(docs.length ? { OR: [{ tomadorDoc: null }, { tomadorDoc: { notIn: docs } }] } : {}) },
    ],
  }
}
