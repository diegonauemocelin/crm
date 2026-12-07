// Prazo aprendido: dias úteis reais da coleta (ou da emissão do CT-e) até a entrega, pelos pedidos entregues de cada
// transportadora (a entrega vem do rastreio, ex.: SSW pela chave da NF-e). Mediana por cidade e, com poucas entregas na
// cidade, pelo estado. Sem banco e sem rede (test/fretes-prazo-real.spec.ts).

import { nationalHolidays } from './motor'

/** Entregas mínimas para valer a mediana da cidade (senão, a do estado). */
export const MIN_CITY = 3
export const MIN_UF = 3
/** Entrega com mais dias úteis que isto é erro de data (pedido esquecido aberto), fica de fora. */
export const MAX_DAYS = 60

export interface DeliveryFact {
  carrierId: string
  uf: string | null
  city: string | null
  start: Date
  delivered: Date
}

export interface Learned {
  days: number
  count: number
  scope: 'CIDADE' | 'UF'
}

const spDay = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })

/** Dias úteis depois de `from` até `to` (pula sábados, domingos e feriados nacionais); mesmo dia = 0. */
export function businessDaysBetween(from: Date, to: Date): number {
  const end = spDay(to)
  const d = new Date(`${spDay(from)}T12:00:00Z`)
  if (spDay(from) >= end) return 0
  let n = 0
  for (let guard = 0; guard < 400; guard++) {
    d.setUTCDate(d.getUTCDate() + 1)
    const s = d.toISOString().slice(0, 10)
    const wd = d.getUTCDay()
    if (wd !== 0 && wd !== 6 && !nationalHolidays(d.getUTCFullYear()).has(s)) n++
    if (s >= end) break
  }
  return n
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m]! : Math.ceil((s[m - 1]! + s[m]!) / 2)
}

/** Mapa transportadora|UF|cidade e transportadora|UF → mediana e quantidade de entregas. */
export function learnDeadlines(facts: DeliveryFact[]): Map<string, { days: number; count: number }> {
  const groups = new Map<string, number[]>()
  const add = (k: string, v: number) => groups.set(k, [...(groups.get(k) ?? []), v])
  for (const f of facts) {
    if (!f.uf) continue
    const days = businessDaysBetween(f.start, f.delivered)
    if (f.delivered < f.start || days > MAX_DAYS) continue
    add(`${f.carrierId}|${f.uf}`, days)
    if (f.city) add(`${f.carrierId}|${f.uf}|${f.city}`, days)
  }
  return new Map([...groups].map(([k, v]) => [k, { days: median(v), count: v.length }]))
}

/** Prazo aprendido para o destino: o da cidade (com entregas suficientes) ou o do estado. */
export function learnedFor(map: Map<string, { days: number; count: number }>, carrierId: string, uf: string | null, city: string | null): Learned | null {
  if (!uf) return null
  const c = city ? map.get(`${carrierId}|${uf}|${city}`) : undefined
  if (c && c.count >= MIN_CITY) return { ...c, scope: 'CIDADE' }
  const u = map.get(`${carrierId}|${uf}`)
  return u && u.count >= MIN_UF ? { ...u, scope: 'UF' } : null
}
