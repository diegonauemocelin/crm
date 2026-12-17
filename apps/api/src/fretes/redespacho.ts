// Redespacho pelo Centro Logístico SP: a carga vai da filial até o Centro Logístico por uma transportadora escolhida na
// campanha (1º trecho: % do valor da nota, com frete mínimo) e de lá até o destino pelas transportadoras de redespacho,
// cada uma com a tabela de redespacho dela (2º trecho). Só regras (sem banco); testes em test/fretes-redespacho.spec.ts.

export const REDISPATCH_KEY = 'fretes.redespachos'

/** Endereço do Centro Logístico de onde sai o redespacho (pode haver vários). */
export interface RedispatchHub {
  id: string
  name: string
  city: string
  uf: string
  zip: string
  active: boolean
  /** Tabelas de redespacho que saem deste endereço; vazio = todas as tabelas de redespacho. */
  tableIds: string[]
}

/** 1º trecho (filial até o Centro Logístico): quem leva e quanto cobra. */
export interface RedispatchAgreement {
  id: string
  name: string
  active: boolean
  /** Filiais de origem onde vale; vazio = todas. */
  unitIds: string[]
  leg1CarrierId: string
  /** Endereço do Centro Logístico até onde o 1º trecho leva. */
  hubId: string
  /**
   * Como o 1º trecho é cobrado: PERCENT = % da nota com frete mínimo (acordo); COTACAO = a cotação da própria
   * transportadora até o CEP do Centro Logístico (tabela de frete do CRM, API ou SSW, a mais barata dela).
   */
  pricing: 'PERCENT' | 'COTACAO'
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
  hubs: RedispatchHub[]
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

const HUB_ID_RE = /^[A-Za-z0-9-]{1,60}$/

/** Um endereço do Centro Logístico (sem cidade, UF ou CEP válido é descartado). Sem id: o do formato antigo (pelo CEP) ou um novo. */
export function cleanHub(raw: unknown, newId: () => string): RedispatchHub | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const uf = text(r.uf, 2).toUpperCase()
  const zip = String(r.zip ?? '').replace(/\D/g, '').slice(0, 8)
  const city = text(r.city, 80)
  if (!city || !UF_RE.test(uf) || zip.length !== 8) return null
  return {
    id: typeof r.id === 'string' && HUB_ID_RE.test(r.id) ? r.id : newId(),
    name: text(r.name, 80) || 'Centro Logístico SP',
    city,
    uf,
    zip,
    active: r.active !== false,
    tableIds: Array.isArray(r.tableIds) ? [...new Set(r.tableIds.map(String).filter((x) => UUID_RE.test(x)))].slice(0, 200) : [],
  }
}

/**
 * Valida e limpa o que veio da tela (o que não fecha é descartado). Aceita os formatos antigos: só a lista, ou um
 * endereço só em "hub" (vira o primeiro endereço, com id fixo pelo CEP). 1º trecho sem endereço (ou com um endereço
 * apagado) fica com o primeiro.
 */
export function cleanRedispatches(raw: unknown, newId: () => string): RedispatchConfig {
  const obj = Array.isArray(raw) ? { list: raw } : ((raw ?? {}) as { hub?: unknown; hubs?: unknown; list?: unknown })
  const rawHubs = Array.isArray(obj.hubs) ? obj.hubs : obj.hub ? [{ id: `centro-${String((obj.hub as { zip?: unknown }).zip ?? '').replace(/\D/g, '')}`, ...(obj.hub as object) }] : []
  const hubs: RedispatchHub[] = []
  for (const h of rawHubs.slice(0, 30)) {
    const c = cleanHub(h, newId)
    if (c && !hubs.some((x) => x.id === c.id)) hubs.push(c)
  }
  const list: RedispatchAgreement[] = []
  for (const r of (Array.isArray(obj.list) ? obj.list : []).slice(0, 100) as Record<string, unknown>[]) {
    if (!r || typeof r !== 'object') continue
    const leg1 = String(r.leg1CarrierId ?? '')
    const pricing = r.pricing === 'COTACAO' ? 'COTACAO' : 'PERCENT'
    const percent = num(r.percent) ?? (pricing === 'COTACAO' ? 0 : null)
    if (!UUID_RE.test(leg1) || percent === null || percent < 0 || percent > 100) continue
    const min = num(r.minValue)
    const days = num(r.leg1Days)
    const hubId = typeof r.hubId === 'string' && hubs.some((h) => h.id === r.hubId) ? r.hubId : (hubs[0]?.id ?? '')
    list.push({
      id: typeof r.id === 'string' && UUID_RE.test(r.id) ? r.id : newId(),
      name: text(r.name, 120),
      active: r.active !== false,
      unitIds: Array.isArray(r.unitIds) ? [...new Set(r.unitIds.map(String).filter((x) => UUID_RE.test(x)))] : [],
      leg1CarrierId: leg1,
      hubId,
      pricing,
      percent: Math.round(percent * 10_000) / 10_000,
      minValue: min !== null && min > 0 ? Math.round(min * 100) / 100 : null,
      leg1Days: days !== null && days >= 0 && days <= 90 ? Math.round(days) : null,
      ufs: Array.isArray(r.ufs) ? [...new Set(r.ufs.map((u) => String(u).toUpperCase()).filter((u) => UF_RE.test(u)))] : [],
      cities: Array.isArray(r.cities) ? [...new Set(r.cities.map((c) => text(c, 90)).filter((c) => /\/[A-Za-z]{2}$/.test(c)))].slice(0, 500) : [],
      notes: text(r.notes, 500) || null,
    })
  }
  return { hubs, list }
}

/** Endereços de onde a cotação "já está no Centro Logístico" sai: o escolhido (se ativo) ou todos os ativos. */
export function hubsFor(cfg: Pick<RedispatchConfig, 'hubs'>, hubId?: string | null) {
  const active = cfg.hubs.filter((h) => h.active)
  return hubId ? active.filter((h) => h.id === hubId) : active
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
