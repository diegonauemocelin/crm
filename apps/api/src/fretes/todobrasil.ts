// TodoBrasil (só Usaparts, não vai para o SaaS): regras da proposta 0001/2026 (carga entregue no terminal da TodoBrasil
// em Guarulhos/SP, redespacho a partir do Centro Logístico SP) e leitura da tabela por cidade
// (apps/api/scripts/dados/todobrasil-guarulhos-0001-2026.csv). Sem banco e sem rede (test/fretes-todobrasil.spec.ts).
// O cadastro no banco é o cadastrar-todobrasil.ts (deploy/todobrasil.sh na VPS).

import { type CalcSettings, type ComponentDef, DEFAULT_COMPONENTS, DEFAULT_SETTINGS } from './catalogo'
import { type ColumnMap, parseRows } from './importacao'

export const CARRIER_NAME = 'TodoBrasil'
export const TABLE_NAME = 'TodoBrasil — saída Guarulhos/SP (proposta 0001/2026)'
export const VERSION_NOTE = 'Proposta TodoBrasil 0001/2026 (script de cadastro, para validar)'
export const SCRIPT_USER = 'Script de cadastro TodoBrasil'
/** Fim da vigência enquanto a proposta não diz outro (a confirmar com a TodoBrasil). */
export const VALID_TO = '2027-12-31'

/** "TodoBrasil", "Todo Brasil Transportes", "TODO-BRASIL LTDA"... */
export const isTodoBrasilName = (name: string | null | undefined) =>
  /\btodo\s*-?\s*brasil/.test(
    String(name ?? '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase(),
  )

const EVENTUAL = 'Taxa eventual: fora da cotação automática (proposta TodoBrasil). Fica para conferir o CT-e.'

/**
 * Componentes da proposta: os padrões de toda tabela nova, com o frete peso da TodoBrasil (maior entre o frete mínimo e
 * peso taxado × R$/kg) e as taxas eventuais desligadas. Ad valorem, GRIS, pedágio (por fração) e despacho seguem as
 * fórmulas padrão; os valores vêm de cada regra (cidade).
 */
export function todoBrasilComponents(): ComponentDef[] {
  return DEFAULT_COMPONENTS.map((c): ComponentDef => {
    if (c.code === 'FRETE_PESO') {
      return {
        ...c,
        formula: 'max($freight_kg$ * $weight$, $min_freight$)',
        description: 'Proposta TodoBrasil: o maior entre o frete mínimo e o peso taxado × frete por kg ("Preço excedente TON" lido como R$/kg, a confirmar).',
      }
    }
    if (c.code === 'FRETE_VALOR') return { ...c, active: false, description: 'A proposta TodoBrasil não cobra frete valor.' }
    if (['TAS', 'T-CPF', 'TDA', 'TRT', 'TDE'].includes(c.code)) return { ...c, active: false, description: EVENTUAL }
    return { ...c }
  })
}

/** ICMS conforme a legislação (alíquota pela origem e destino, somado por dentro) e cubagem de 300 kg/m³: os padrões. */
export function todoBrasilSettings(): CalcSettings {
  return { ...DEFAULT_SETTINGS, cubageFactor: 300, useCubage: true }
}

/** Colunas do CSV, na ordem. */
export const CSV_COLUMNS = [
  'uf',
  'cidade',
  'ibge',
  'cep_inicial',
  'cep_final',
  'classificacao',
  'frete_minimo',
  'frete_kg',
  'advalorem',
  'advalorem_minimo',
  'gris',
  'gris_minimo',
  'pedagio',
  'fracao_pedagio',
  'despacho',
  'prazo',
] as const

export interface TodoBrasilRow {
  line: number
  uf: string
  city: string
  ibge: string
  cepStart: string
  cepEnd: string
  classification: string
  values: { min_freight: number; freight_kg: number; advalorem: number; advalorem_min: number; gris: number; gris_min: number; toll: number; fraction: number; dispatch: number }
  deadline: number
}

/** Lê o CSV (separador ;, decimal com ponto, primeira linha = cabeçalho). Linha fora do formato é erro: nada é gravado. */
export function readCsv(text: string): TodoBrasilRow[] {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/)
  const header = (lines[0] ?? '').split(';').map((h) => h.trim())
  if (header.join(';') !== CSV_COLUMNS.join(';')) throw new Error(`Cabeçalho do CSV diferente do esperado (${CSV_COLUMNS.join(';')}).`)
  const out: TodoBrasilRow[] = []
  lines.slice(1).forEach((raw, i) => {
    if (!raw.trim()) return
    const line = i + 2
    const c = raw.split(';')
    if (c.length !== CSV_COLUMNS.length) throw new Error(`Linha ${line} do CSV com ${c.length} colunas (esperado ${CSV_COLUMNS.length}).`)
    const n = (k: number) => {
      const v = Number(c[k]!.trim())
      if (c[k]!.trim() === '' || !Number.isFinite(v)) throw new Error(`Linha ${line} do CSV: ${CSV_COLUMNS[k]} "${c[k]}" não é número.`)
      return v
    }
    out.push({
      line,
      uf: c[0]!.trim(),
      city: c[1]!.trim(),
      ibge: c[2]!.trim(),
      cepStart: c[3]!.trim(),
      cepEnd: c[4]!.trim(),
      classification: c[5]!.trim(),
      values: { min_freight: n(6), freight_kg: n(7), advalorem: n(8), advalorem_min: n(9), gris: n(10), gris_min: n(11), toll: n(12), fraction: n(13), dispatch: n(14) },
      deadline: n(15),
    })
  })
  return out
}

const cepNum = (s: string) => {
  const d = s.replace(/\D/g, '')
  return d.length === 8 ? Number(d) : null
}

export interface CepDropped {
  line: number
  city: string
  uf: string
  reason: string
}

/**
 * A faixa de CEP só entra quando é confiável; senão a cidade entra só pelo nome e pela UF (a cotação acha a cidade pelo
 * CEP de destino). Não é confiável a faixa invertida (inicial maior que a final), a repetida em outra cidade da tabela
 * (ex.: Xique-Xique e "Guarajuba (Camaçari)" com a mesma faixa) e a que engloba a faixa de outro município (ex.: Jaci
 * Paraná com a faixa de Rondônia inteira, que tomaria o preço de Porto Velho). Brasília engloba as cidades-satélites, mas
 * é o mesmo município (mesmo código IBGE): fica com a faixa.
 */
export function trustedCep(rows: TodoBrasilRow[]): { keep: Set<number>; dropped: CepDropped[] } {
  const keep = new Set<number>()
  const dropped: CepDropped[] = []
  const ranges = rows.map((r) => ({ r, a: cepNum(r.cepStart), b: cepNum(r.cepEnd) }))
  const count = new Map<string, number>()
  for (const x of ranges) if (x.a !== null && x.b !== null) count.set(`${x.a}-${x.b}`, (count.get(`${x.a}-${x.b}`) ?? 0) + 1)
  const valid = ranges.filter((x) => x.a !== null && x.b !== null && x.a <= x.b) as { r: TodoBrasilRow; a: number; b: number }[]
  for (const x of ranges) {
    const drop = (reason: string) => dropped.push({ line: x.r.line, city: x.r.city, uf: x.r.uf, reason })
    if (x.a === null || x.b === null) drop('faixa de CEP incompleta')
    else if (x.a > x.b) drop(`faixa de CEP invertida (${x.r.cepStart} a ${x.r.cepEnd})`)
    else if ((count.get(`${x.a}-${x.b}`) ?? 0) > 1) drop(`faixa de CEP ${x.r.cepStart} a ${x.r.cepEnd} repetida em outra cidade`)
    else {
      const inner = valid.find((y) => y.r !== x.r && y.r.ibge !== x.r.ibge && y.a >= x.a! && y.b <= x.b! && !(y.a === x.a && y.b === x.b))
      if (inner) drop(`faixa de CEP ${x.r.cepStart} a ${x.r.cepEnd} engloba a de ${inner.r.city}/${inner.r.uf}`)
      else keep.add(x.r.line)
    }
  }
  return { keep, dropped }
}

/** Mapeamento das colunas (o mesmo que a tela de importação usaria para esta planilha). */
export const MAPPING: ColumnMap[] = [
  { column: 0, field: 'cep_start' },
  { column: 1, field: 'cep_end' },
  { column: 2, field: 'uf' },
  { column: 3, field: 'city' },
  { column: 4, field: 'var:min_freight' },
  { column: 5, field: 'var:freight_kg' },
  { column: 6, field: 'var:advalorem' },
  { column: 7, field: 'var:advalorem_min' },
  { column: 8, field: 'var:gris' },
  { column: 9, field: 'var:gris_min' },
  { column: 10, field: 'var:toll' },
  { column: 11, field: 'var:fraction' },
  { column: 12, field: 'var:dispatch' },
  { column: 13, field: 'deadline' },
]

/**
 * Regras da tabela pela mesma leitura da importação de planilhas (parseRows): validação linha a linha, duplicidades e
 * relatório. A linha do relatório é a do CSV.
 */
export function buildRules(text: string) {
  const rows = readCsv(text)
  const { keep, dropped } = trustedCep(rows)
  const cells = rows.map((r) => {
    const cep = keep.has(r.line)
    const v = r.values
    return [cep ? r.cepStart : null, cep ? r.cepEnd : null, r.uf, r.city, v.min_freight, v.freight_kg, v.advalorem, v.advalorem_min, v.gris, v.gris_min, v.toll, v.fraction, v.dispatch, r.deadline]
  })
  // parseRows conta as linhas a partir de firstLine na ordem: com as linhas do CSV seguidas, a linha 2 é a primeira.
  const firstLine = rows[0]?.line ?? 2
  if (rows.some((r, i) => r.line !== firstLine + i)) throw new Error('O CSV não pode ter linhas em branco no meio.')
  const parsed = parseRows(cells, MAPPING, firstLine)
  return { ...parsed, rows: rows.length, cepDropped: dropped }
}

/** Observação da tabela: o que confirmar com a TodoBrasil antes de publicar. */
export function tableNotes(cepDropped: number) {
  return [
    'Proposta TodoBrasil 0001/2026: carga entregue no terminal da TodoBrasil em Guarulhos/SP (redespacho a partir do Centro Logístico SP). Cadastrada pelo script de cadastro para validação: confira e publique a versão para a tabela entrar nas cotações.',
    '',
    'A confirmar com a TodoBrasil antes de publicar:',
    '1. "Preço excedente TON" da proposta lido como R$ por kg (coluna Frete por kg): frete peso = o maior entre o frete mínimo e o peso taxado × R$/kg.',
    '2. Prazo = o maior número da faixa da proposta (ex.: 8 a 10 dias = 10). A relação de municípios da TodoBrasil traz prazos para origem Sete Lagoas/MG e não foi usada para prazo.',
    '3. SP (sem preço na proposta) e a região Sul (PR, SC e RS, que saem direto de Maravilha) ficaram de fora.',
    `4. Vigência até ${VALID_TO.split('-').reverse().join('/')} (a proposta não traz data final).`,
    '',
    'Fora do cálculo automático: taxas eventuais (TDA, TDE, TCE, TRT, TAG, reentrega, devolução, armazenagem) e o acréscimo de 25% no frete peso para produtos químicos.',
    cepDropped ? `${cepDropped} cidade(s) com faixa de CEP repetida, invertida ou que engloba outro município entram só pelo nome da cidade e a UF.` : '',
  ]
    .join('\n')
    .trim()
}
