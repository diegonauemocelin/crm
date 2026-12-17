// Tarifário do Mercado Envios 1 (tabela de frete do Mercado Livre) gerado pelas tabelas de frete do CRM: o Mercado
// Livre calcula o frete na página do anúncio com esta planilha (faixas de CEP × faixas de peso). Saída da filial
// escolhida (a Matriz), sem acréscimo, em duas tabelas: a opção mais barata e a mais rápida. Em cada região
// (capital e interior de cada estado, e o DF) vale a MÉDIA dos CEPs cotados. Sem banco e sem rede
// (test/fretes-ml-tarifario.spec.ts).
//
// Formato: modelo oficial do Mercado Livre (versão 2.1), aba "Tabela", cabeçalho na linha 11 e dados a partir da 12:
// Área | CEP Inicio | CEP Fim | Peso Mínimo (kg) | Peso Máximo (kg) | Valor Frete Peso (R$) | Valor p/ kg excedente (R$) |
// Prazo (dias úteis) | Gris (%) | Gris Mínimo | Advalorem (%) | Advalorem Mínimo | TRT (%) | TRT Mínimo | Pedágio |
// Valor fixo Adicional | ICMS (%). Cubagem (kg/m³) na célula E2.

import { unzipSync, zipSync } from 'fflate'
import { type FreteRegion, REGIONS, type RegionKey } from '../merchant/frete-google'

export type TariffMode = 'BARATA' | 'RAPIDA'
export const TARIFF_MODE_LABEL: Record<TariffMode, string> = { BARATA: 'Mais barata', RAPIDA: 'Mais rápida' }

/**
 * Faixas de peso (kg); acima da última vale o "Valor p/ kg excedente". Cada faixa é cotada no peso máximo dela, então
 * as faixas pequenas no começo evitam que uma peça leve (filtro de 1 kg) pague o frete de 10 kg.
 */
export const WEIGHT_BANDS: [number, number][] = [
  [0, 1],
  [1, 2],
  [2, 5],
  [5, 10],
  [10, 20],
  [20, 30],
  [30, 50],
  [50, 100],
  [100, 200],
  [200, 500],
]
/** Peso extra (kg) cotado além da última faixa para achar o valor por kg excedente. */
export const EXCESS_SAMPLE_KG = 100
/**
 * Dois valores de nota (R$) cotados em cada ponto: a diferença entre eles dá o % sobre a nota (Gris e Ad valorem
 * das transportadoras), que vai na coluna Advalorem; o resto é o valor da faixa de peso.
 */
export const NF_LOW = 1000
export const NF_HIGH = 5000

/** Opção de uma transportadora num ponto (CEP, peso), cotada nos dois valores de nota. */
export interface CarrierQuote {
  carrierId: string
  /** Total com a nota de NF_LOW. */
  low: number
  /** Total com a nota de NF_HIGH. */
  high: number
  days: number | null
}

/** Cotação de um CEP: as opções em cada faixa de peso (no peso máximo da faixa) e no peso de excedente. */
export interface CepQuote {
  cep: string
  bands: CarrierQuote[][]
  /** Opções no peso máximo da última faixa + EXCESS_SAMPLE_KG. */
  excess: CarrierQuote[]
}

export interface TariffRow {
  area: string
  region: RegionKey
  cepStart: number
  cepEnd: number
  weightMin: number
  weightMax: number
  /** Valor Frete Peso (R$): o frete da faixa sem a parte sobre a nota. */
  price: number
  /** Valor p/ kg excedente (R$), igual em todas as faixas da mesma faixa de CEP. */
  excessPerKg: number
  days: number
  /** % sobre a nota (vai na coluna Advalorem). */
  advalorem: number
}

const r2 = (v: number) => Math.round(v * 100) / 100
const r4 = (v: number) => Math.round(v * 10_000) / 10_000
const avg = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length

/** A opção do modo: mais barata (empate: a mais rápida) ou mais rápida (sem prazo fica por último; empate: a mais barata). */
export function pick(options: CarrierQuote[], mode: TariffMode): CarrierQuote | null {
  if (!options.length) return null
  const days = (o: CarrierQuote) => o.days ?? 999
  return [...options].sort((a, b) => (mode === 'BARATA' ? a.low - b.low || days(a) - days(b) : days(a) - days(b) || a.low - b.low))[0]!
}

/** Parte sobre a nota (fração) e o valor sem ela, pelos dois valores de nota cotados. */
export function split(o: Pick<CarrierQuote, 'low' | 'high'>) {
  const pct = Math.max(0, (o.high - o.low) / (NF_HIGH - NF_LOW))
  return { pct, base: Math.max(0, o.low - pct * NF_LOW) }
}

/** Faixas de CEP (8 dígitos) da região, a partir dos prefixos de 5 dígitos. */
export const cepRanges = (r: Pick<FreteRegion, 'intervals'>): [number, number][] => r.intervals.map(([a, b]) => [a * 1000, b * 1000 + 999])

/** Nome da área sem espaços nem acentos (o Mercado Livre não aceita): "SP-Capital", "SC-Interior", "DF". */
export const areaName = (r: Pick<FreteRegion, 'uf' | 'zone'>) => (r.zone === 'CAP' ? `${r.uf}-Capital` : r.zone === 'INT' ? `${r.uf}-Interior` : r.uf)

/**
 * Linhas de uma região no modo: em cada faixa de peso, a opção do modo em cada CEP e a média entre os CEPs. As faixas
 * vão da primeira até a última em que algum CEP tem opção (sem buraco: o Mercado Livre pede faixas encostadas). O prazo
 * é igual em todas as faixas (regra do Mercado Livre): a média, arredondada para cima, do maior prazo de cada CEP.
 */
export function regionRows(region: FreteRegion, quotes: CepQuote[], mode: TariffMode): TariffRow[] {
  type Band = { price: number; pct: number }
  const bands: Band[] = []
  const daysByCep = new Map<string, number>()
  let lastPicks: { cep: string; carrierId: string; low: number }[] = []
  for (let i = 0; i < WEIGHT_BANDS.length; i++) {
    const picks = quotes.map((q) => ({ cep: q.cep, o: pick(q.bands[i] ?? [], mode) })).filter((x): x is { cep: string; o: CarrierQuote } => !!x.o)
    if (!picks.length) break
    const parts = picks.map((p) => split(p.o))
    bands.push({ price: r2(avg(parts.map((p) => p.base))), pct: r4(avg(parts.map((p) => p.pct)) * 100) })
    for (const p of picks) if (p.o.days !== null) daysByCep.set(p.cep, Math.max(daysByCep.get(p.cep) ?? 0, p.o.days))
    lastPicks = picks.map((p) => ({ cep: p.cep, carrierId: p.o.carrierId, low: p.o.low }))
  }
  if (!bands.length) return []
  // Excedente: só depois da última faixa (500 kg), pela mesma transportadora escolhida nela.
  let excessPerKg = 0
  if (bands.length === WEIGHT_BANDS.length) {
    const perKg = lastPicks
      .map((p) => {
        const o = quotes.find((q) => q.cep === p.cep)?.excess.find((x) => x.carrierId === p.carrierId)
        return o ? Math.max(0, (o.low - p.low) / EXCESS_SAMPLE_KG) : null
      })
      .filter((x): x is number => x !== null)
    if (perKg.length) excessPerKg = r2(avg(perKg))
  }
  const days = daysByCep.size ? Math.ceil(avg([...daysByCep.values()])) : 0
  return cepRanges(region).flatMap(([cepStart, cepEnd]) =>
    bands.map((b, i) => ({
      area: areaName(region),
      region: region.key,
      cepStart,
      cepEnd,
      weightMin: WEIGHT_BANDS[i]![0],
      weightMax: WEIGHT_BANDS[i]![1],
      price: b.price,
      excessPerKg,
      days,
      advalorem: b.pct,
    })),
  )
}

/** Todas as regiões, na ordem do CEP. */
export function tariffRows(quotesByRegion: Map<RegionKey, CepQuote[]>, mode: TariffMode): TariffRow[] {
  return REGIONS.flatMap((r) => regionRows(r, quotesByRegion.get(r.key) ?? [], mode)).sort((a, b) => a.cepStart - b.cepStart || a.weightMin - b.weightMin)
}

/** Confere as regras do Mercado Livre antes de enviar: sem sobreposição de CEP e de peso, faixas encostadas, prazo e excedente iguais na faixa de CEP. */
export function validateTariff(rows: TariffRow[]): string[] {
  const errors: string[] = []
  if (!rows.length) errors.push('Nenhuma região com frete calculado: confira as tabelas e a filial de origem.')
  const byRange = new Map<string, TariffRow[]>()
  for (const r of rows) {
    const k = `${r.cepStart}-${r.cepEnd}`
    byRange.set(k, [...(byRange.get(k) ?? []), r])
    if (r.cepStart > r.cepEnd || r.weightMin >= r.weightMax) errors.push(`${r.area}: faixa invertida (CEP ${r.cepStart}–${r.cepEnd}, ${r.weightMin}–${r.weightMax} kg).`)
    if (!(r.price >= 0) || !(r.days >= 1)) errors.push(`${r.area}: valor ou prazo inválido na faixa ${r.weightMin}–${r.weightMax} kg.`)
  }
  const ranges = [...byRange.keys()].map((k) => k.split('-').map(Number) as [number, number]).sort((a, b) => a[0] - b[0])
  for (let i = 1; i < ranges.length; i++) if (ranges[i]![0] <= ranges[i - 1]![1]) errors.push(`Faixas de CEP sobrepostas: ${ranges[i - 1]!.join('–')} e ${ranges[i]!.join('–')}.`)
  for (const list of byRange.values()) {
    const sorted = [...list].sort((a, b) => a.weightMin - b.weightMin)
    if (sorted[0]!.weightMin !== 0) errors.push(`${sorted[0]!.area}: a primeira faixa de peso deve começar em 0.`)
    for (let i = 1; i < sorted.length; i++) if (sorted[i]!.weightMin !== sorted[i - 1]!.weightMax) errors.push(`${sorted[i]!.area}: faixas de peso não encostam (${sorted[i - 1]!.weightMax} e ${sorted[i]!.weightMin} kg).`)
    if (new Set(sorted.map((r) => r.days)).size > 1) errors.push(`${sorted[0]!.area}: prazo diferente entre as faixas de peso.`)
    if (new Set(sorted.map((r) => r.excessPerKg)).size > 1) errors.push(`${sorted[0]!.area}: valor por kg excedente diferente entre as faixas.`)
  }
  return [...new Set(errors)].slice(0, 50)
}

// ---------- Planilha (modelo oficial) ----------

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

/** Troca o conteúdo da célula (mantém o estilo); null = célula vazia. */
function setCell(rowXml: string, ref: string, value: string | number | null): string {
  const re = new RegExp(`<c r="${ref}"([^>]*?)(?:/>|>[\\s\\S]*?</c>)`)
  const m = re.exec(rowXml)
  const attrs = (m?.[1] ?? '').replace(/\s+t="[^"]*"/, '')
  const cell = value === null ? `<c r="${ref}"${attrs}/>` : typeof value === 'number' ? `<c r="${ref}"${attrs}><v>${value}</v></c>` : `<c r="${ref}"${attrs} t="inlineStr"><is><t>${esc(value)}</t></is></c>`
  if (m) return rowXml.replace(re, cell)
  return rowXml.replace('</row>', `${cell}</row>`)
}

/** Caminho da aba "Tabela" no .xlsx (pelo workbook e pelos relacionamentos). */
function sheetPath(files: Record<string, Uint8Array>, name: string): string {
  const dec = new TextDecoder()
  const wb = dec.decode(files['xl/workbook.xml'])
  const rid = new RegExp(`<sheet [^>]*name="${name}"[^>]*r:id="([^"]+)"`).exec(wb)?.[1]
  if (!rid) throw new Error(`O modelo do Mercado Livre não tem a aba "${name}".`)
  const rels = dec.decode(files['xl/_rels/workbook.xml.rels'])
  const target = new RegExp(`<Relationship [^>]*Id="${rid}"[^>]*Target="([^"]+)"`).exec(rels)?.[1] ?? new RegExp(`<Relationship [^>]*Target="([^"]+)"[^>]*Id="${rid}"`).exec(rels)?.[1]
  if (!target) throw new Error('Modelo do Mercado Livre inválido (aba sem arquivo).')
  return target.startsWith('/') ? target.slice(1) : `xl/${target}`
}

const COLS = 'ABCDEFGHIJKLMNOPQ'.split('')

/**
 * Preenche o modelo oficial: cubagem (E2) e as linhas a partir da 12. As demais abas (inclusive a oculta
 * "information", que o Mercado Livre usa para reconhecer o modelo) ficam como vieram.
 */
export function fillTemplate(template: Uint8Array, rows: TariffRow[], opts: { cubage: number | null }): Uint8Array {
  const files = unzipSync(template)
  const path = sheetPath(files, 'Tabela')
  const xml = new TextDecoder().decode(files[path])
  const start = xml.indexOf('<sheetData')
  const open = xml.indexOf('>', start) + 1
  const end = xml.indexOf('</sheetData>')
  if (start < 0 || end < 0) throw new Error('Modelo do Mercado Livre inválido (aba Tabela sem linhas).')
  const rowRe = /<row [^>]*r="(\d+)"[^>]*(?:\/>|>[\s\S]*?<\/row>)/g
  const byNum = new Map<number, string>()
  for (const m of xml.slice(open, end).matchAll(rowRe)) byNum.set(Number(m[1]), m[0].endsWith('/>') ? m[0].replace(/\/>$/, '></row>') : m[0])
  const lastData = 11 + rows.length
  // Linhas antigas com dados (de um envio anterior) ficam vazias.
  for (const [n, row] of byNum) if (n >= 12) byNum.set(n, COLS.reduce((acc, c) => setCell(acc, `${c}${n}`, null), row))
  rows.forEach((r, i) => {
    const n = 12 + i
    let row = byNum.get(n) ?? `<row r="${n}"></row>`
    const values: (string | number | null)[] = [r.area, r.cepStart, r.cepEnd, r.weightMin, r.weightMax, r.price, r.excessPerKg, r.days, 0, null, r.advalorem, null, 0, null, null, null, 0]
    values.forEach((v, j) => (row = setCell(row, `${COLS[j]}${n}`, v)))
    byNum.set(n, row)
  })
  if (byNum.has(2)) byNum.set(2, setCell(byNum.get(2)!, 'E2', opts.cubage))
  const body = [...byNum.entries()].sort((a, b) => a[0] - b[0]).map(([, r]) => r).join('')
  let out = xml.slice(0, open) + body + xml.slice(end)
  const lastRow = Math.max(lastData, ...byNum.keys())
  out = out.replace(/<dimension ref="[^"]*"\/>/, `<dimension ref="A1:Z${lastRow}"/>`)
  files[path] = new TextEncoder().encode(out)
  return zipSync(files, { level: 6 })
}
