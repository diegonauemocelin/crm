// Acordos de redespacho: a carga vai da filial até uma cidade (ex.: Guarulhos/SP) por uma transportadora fixa, pela
// tabela dela, e de lá até o destino (ex.: Belém/PA) por outra transportadora, que cobra um % do valor da nota
// (ex.: Zanotelli). Só regras (sem banco); testes em test/fretes-redespacho.spec.ts.

export const REDISPATCH_KEY = 'fretes.redespachos'

export interface RedispatchAgreement {
  id: string
  name: string
  active: boolean
  /** Filiais de origem onde vale; vazio = todas. */
  unitIds: string[]
  /** 1º trecho: quem leva da filial até a cidade do redespacho (cotada pela tabela dela). */
  leg1CarrierId: string
  /** Cidade do redespacho (onde a 2ª transportadora pega a carga). */
  hubCity: string
  hubUf: string
  hubZip: string
  /** 2º trecho: quem leva da cidade do redespacho até o destino. */
  leg2CarrierId: string
  /** % sobre o valor da nota cobrado no 2º trecho. */
  percent: number
  /** Valor mínimo do 2º trecho (R$); null = sem mínimo. */
  minValue: number | null
  /** Prazo do 2º trecho (dias úteis), somado ao do 1º; null = não informado. */
  leg2Days: number | null
  /** UFs de destino atendidas; vazio = todas. */
  ufs: string[]
  /** Cidades de destino ("Cidade/UF"); vazio = todas as cidades das UFs. */
  cities: string[]
  notes: string | null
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
  const n = typeof v === 'number' ? v : Number(String(v ?? '').replace(',', '.'))
  return Number.isFinite(n) ? n : null
}
const text = (v: unknown, max: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max)

/** Valida e limpa a lista vinda da tela (o que não fecha é descartado ou corrigido). */
export function cleanRedispatches(raw: unknown, newId: () => string): RedispatchAgreement[] {
  if (!Array.isArray(raw)) return []
  const out: RedispatchAgreement[] = []
  for (const r of raw.slice(0, 100) as Record<string, unknown>[]) {
    if (!r || typeof r !== 'object') continue
    const leg1 = String(r.leg1CarrierId ?? '')
    const leg2 = String(r.leg2CarrierId ?? '')
    const hubUf = text(r.hubUf, 2).toUpperCase()
    const hubZip = String(r.hubZip ?? '').replace(/\D/g, '').slice(0, 8)
    const percent = num(r.percent)
    if (!UUID_RE.test(leg1) || !UUID_RE.test(leg2) || !UF_RE.test(hubUf) || hubZip.length !== 8 || percent === null || percent < 0 || percent > 100) continue
    const min = num(r.minValue)
    const days = num(r.leg2Days)
    out.push({
      id: typeof r.id === 'string' && UUID_RE.test(r.id) ? r.id : newId(),
      name: text(r.name, 120) || `Redespacho via ${text(r.hubCity, 80)}/${hubUf}`,
      active: r.active !== false,
      unitIds: Array.isArray(r.unitIds) ? [...new Set(r.unitIds.map(String).filter((x) => UUID_RE.test(x)))] : [],
      leg1CarrierId: leg1,
      hubCity: text(r.hubCity, 80),
      hubUf,
      hubZip,
      leg2CarrierId: leg2,
      percent: Math.round(percent * 10_000) / 10_000,
      minValue: min !== null && min > 0 ? Math.round(min * 100) / 100 : null,
      leg2Days: days !== null && days >= 0 && days <= 90 ? Math.round(days) : null,
      ufs: Array.isArray(r.ufs) ? [...new Set(r.ufs.map((u) => String(u).toUpperCase()).filter((u) => UF_RE.test(u)))] : [],
      cities: Array.isArray(r.cities) ? [...new Set(r.cities.map((c) => text(c, 90)).filter((c) => /\/[A-Za-z]{2}$/.test(c)))].slice(0, 500) : [],
      notes: text(r.notes, 500) || null,
    })
  }
  return out
}

/** O acordo vale para esta filial e este destino? */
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

/** Valor do 2º trecho: % da nota, com o mínimo do acordo. */
export function leg2Value(a: Pick<RedispatchAgreement, 'percent' | 'minValue'>, cargoValue: number) {
  const v = Math.round(((cargoValue * a.percent) / 100) * 100) / 100
  return a.minValue !== null && v < a.minValue ? a.minValue : v
}
