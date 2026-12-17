// Redespacho pelo Centro Logístico SP: a carga vai da filial até o Centro Logístico por uma transportadora escolhida na
// campanha (1º trecho: % do valor da nota, com frete mínimo) e de lá até o destino pelas transportadoras de redespacho,
// cada uma com a tabela de redespacho dela (2º trecho). Só regras (sem banco); testes em test/fretes-redespacho.spec.ts.

export const REDISPATCH_KEY = 'fretes.redespachos'

/** De onde sai o redespacho. */
export interface RedispatchHub {
  name: string
  city: string
  uf: string
  zip: string
}

/** 1º trecho (filial até o Centro Logístico): quem leva e quanto cobra. */
export interface RedispatchAgreement {
  id: string
  name: string
  active: boolean
  /** Filiais de origem onde vale; vazio = todas. */
  unitIds: string[]
  leg1CarrierId: string
  /** % sobre o valor da nota. */
  percent: number
  /** Frete mínimo (R$): vale quando o % da nota der menos. */
  minValue: number | null
  /** Prazo do 1º trecho (dias úteis), somado ao da tabela de redespacho; null = não informado. */
  leg1Days: number | null
  /** UFs de destino; vazio = todas. */
  ufs: string[]
  /** Cidades de destino ("Cidade/UF"); vazio = todas as cidades das UFs. */
  cities: string[]
  notes: string | null
}

export interface RedispatchConfig {
  hub: RedispatchHub | null
  list: RedispatchAgreement[]
}

const UF_RE = /^[A-Z]{2}$/
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
const num = (v: unknown) => {
  if (v === null || v === undefined || String(v).trim() === '') return null
  const n = typeof v === 'number' ? v : Number(String(v).replace(',', '.'))
  return Number.isFinite(n) ? n : null
}
const text = (v: unknown, max: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max)

export function cleanHub(raw: unknown): RedispatchHub | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const uf = text(r.uf, 2).toUpperCase()
  const zip = String(r.zip ?? '').replace(/\D/g, '').slice(0, 8)
  const city = text(r.city, 80)
  if (!city || !UF_RE.test(uf) || zip.length !== 8) return null
  return { name: text(r.name, 80) || 'Centro Logístico SP', city, uf, zip }
}

/** Valida e limpa o que veio da tela (o que não fecha é descartado). Aceita o formato antigo (só a lista). */
export function cleanRedispatches(raw: unknown, newId: () => string): RedispatchConfig {
  const obj = Array.isArray(raw) ? { hub: null, list: raw } : ((raw ?? {}) as { hub?: unknown; list?: unknown })
  const list: RedispatchAgreement[] = []
  for (const r of (Array.isArray(obj.list) ? obj.list : []).slice(0, 100) as Record<string, unknown>[]) {
    if (!r || typeof r !== 'object') continue
    const leg1 = String(r.leg1CarrierId ?? '')
    const percent = num(r.percent)
    if (!UUID_RE.test(leg1) || percent === null || percent < 0 || percent > 100) continue
    const min = num(r.minValue)
    const days = num(r.leg1Days)
    list.push({
      id: typeof r.id === 'string' && UUID_RE.test(r.id) ? r.id : newId(),
      name: text(r.name, 120),
      active: r.active !== false,
      unitIds: Array.isArray(r.unitIds) ? [...new Set(r.unitIds.map(String).filter((x) => UUID_RE.test(x)))] : [],
      leg1CarrierId: leg1,
      percent: Math.round(percent * 10_000) / 10_000,
      minValue: min !== null && min > 0 ? Math.round(min * 100) / 100 : null,
      leg1Days: days !== null && days >= 0 && days <= 90 ? Math.round(days) : null,
      ufs: Array.isArray(r.ufs) ? [...new Set(r.ufs.map((u) => String(u).toUpperCase()).filter((u) => UF_RE.test(u)))] : [],
      cities: Array.isArray(r.cities) ? [...new Set(r.cities.map((c) => text(c, 90)).filter((c) => /\/[A-Za-z]{2}$/.test(c)))].slice(0, 500) : [],
      notes: text(r.notes, 500) || null,
    })
  }
  return { hub: cleanHub(obj.hub), list }
}

/** A opção do 1º trecho vale para esta filial e este destino? */
export function redispatchApplies(a: RedispatchAgreement, unitIds: string[], destUf: string | null, destCity: string | null) {
  if (!a.active) return false
  if (a.unitIds.length && !a.unitIds.some((u) => unitIds.includes(u))) return false
  const uf = (destUf ?? '').toUpperCase()
  if (a.cities.length) {
    const key = fold(`${destCity ?? ''}/${uf}`)
    return a.cities.some((c) => fold(c) === key)
  }
  return !a.ufs.length || a.ufs.includes(uf)
}

/** Valor do 1º trecho: % da nota; se der menos que o frete mínimo, cobra o mínimo. */
export function leg1Value(a: Pick<RedispatchAgreement, 'percent' | 'minValue'>, cargoValue: number) {
  const v = Math.round(((cargoValue * a.percent) / 100) * 100) / 100
  return a.minValue !== null && v < a.minValue ? a.minValue : v
}

/** Id estável da combinação (1º trecho × tabela do redespacho), no formato de UUID (a escolha da cotação guarda o id). */
export function comboId(agreementId: string, tableId: string, hash: (s: string) => string) {
  const h = hash(`${agreementId}:${tableId}`).slice(0, 32)
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`
}
