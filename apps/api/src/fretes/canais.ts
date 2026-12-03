/**
 * Custo do frete por canal de venda (funções puras, testadas em test/fretes-canais.spec.ts): soma o que as
 * transportadoras cobraram nos CT-es de venda e o valor das notas que eles levaram, por canal (site, Mercado Livre,
 * outros marketplaces, vendedores), mês, filial e transportadora. O canal sai do vendedor escrito na nota pelo ERP
 * ("Vendedor: E-COMMERCE"); a tela deixa trocar o canal de cada vendedor.
 */

export const SALES_CHANNELS = ['Site', 'Mercado Livre', 'Shopee', 'Amazon', 'Magalu', 'Outros marketplaces', 'Vendedores', 'Sem vendedor na nota'] as const
export type SalesChannel = (typeof SALES_CHANNELS)[number]

/** Canal de cada vendedor escolhido na tela (chave: nome do vendedor normalizado). */
export type ChannelMap = Record<string, SalesChannel>

export const sellerKey = (s: string | null | undefined) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim()

/** Canal pelo nome do vendedor, quando a tela ainda não escolheu. */
export function autoChannel(seller: string | null | undefined): SalesChannel {
  const k = sellerKey(seller)
  if (!k) return 'Sem vendedor na nota'
  if (/\bMERCADO ?LIVRE\b|\bMERCADOLIBRE\b|^ML\b|\bML\b.*\b(FULL|FLEX)\b/.test(k)) return 'Mercado Livre'
  if (/\bSHOPEE\b/.test(k)) return 'Shopee'
  if (/\bAMAZON\b/.test(k)) return 'Amazon'
  if (/\bMAGALU\b|\bMAGAZINE LUIZA\b/.test(k)) return 'Magalu'
  if (/\bE ?COMMERCE\b|\bECOMMERCE\b|\bSITE\b|\bLOJA VIRTUAL\b|\bLOJA ONLINE\b|\bMAGAZORD\b/.test(k)) return 'Site'
  if (/\bMARKETPLACE\b|\bAMERICANAS\b|\bCARREFOUR\b|\bCASAS BAHIA\b|\bKABUM\b|\bTIKTOK\b|\bSHEIN\b/.test(k)) return 'Outros marketplaces'
  return 'Vendedores'
}

export function channelOf(seller: string | null | undefined, map: ChannelMap): SalesChannel {
  const k = sellerKey(seller)
  return (k && map[k]) || autoChannel(seller)
}

export interface ChannelFact {
  month: string
  unit: string
  carrier: string
  seller: string | null
  /** Cobrado no CT-e. */
  cost: number
  /** Valor das notas transportadas (ou o valor da carga do CT-e, sem nota importada). */
  sales: number
  /** Frete destacado nas notas CIF (o que o cliente pagou de frete na nota). */
  charged: number
}

interface Agg {
  ctes: number
  frete: number
  vendas: number
  cobradoCliente: number
}
const empty = (): Agg => ({ ctes: 0, frete: 0, vendas: 0, cobradoCliente: 0 })
const add = (a: Agg, r: ChannelFact) => {
  a.ctes++
  a.frete += r.cost
  a.vendas += r.sales
  a.cobradoCliente += r.charged
}
const r2 = (v: number) => Math.round(v * 100) / 100
const out = (a: Agg) => ({
  ctes: a.ctes,
  frete: r2(a.frete),
  vendas: r2(a.vendas),
  cobradoCliente: r2(a.cobradoCliente),
  /** Frete pago sobre o valor das notas (%). */
  pct: a.vendas > 0 ? Math.round((a.frete / a.vendas) * 10_000) / 100 : null,
  /** O que a empresa absorveu: frete pago menos o cobrado do cliente na nota. */
  absorvido: r2(a.frete - a.cobradoCliente),
})

/** Painel: totais, canais, meses × canal, filial × canal, transportadora × canal e os vendedores com o canal de cada um. */
export function channelPanel(rows: ChannelFact[], map: ChannelMap) {
  const total = empty()
  const channels = new Map<SalesChannel, Agg>()
  const months = new Map<string, Map<SalesChannel, Agg>>()
  const units = new Map<string, Map<SalesChannel, Agg>>()
  const carriers = new Map<string, Map<SalesChannel, Agg>>()
  const sellers = new Map<string, { seller: string; channel: SalesChannel; chosen: boolean; agg: Agg }>()
  const into = (m: Map<string, Map<SalesChannel, Agg>>, k: string, ch: SalesChannel, r: ChannelFact) => {
    const byCh = m.get(k) ?? new Map<SalesChannel, Agg>()
    const a = byCh.get(ch) ?? empty()
    add(a, r)
    byCh.set(ch, a)
    m.set(k, byCh)
  }
  for (const r of rows) {
    const ch = channelOf(r.seller, map)
    add(total, r)
    const c = channels.get(ch) ?? empty()
    add(c, r)
    channels.set(ch, c)
    into(months, r.month, ch, r)
    into(units, r.unit, ch, r)
    into(carriers, r.carrier, ch, r)
    const sk = sellerKey(r.seller) || '-'
    const s = sellers.get(sk) ?? { seller: r.seller?.trim() || 'Sem vendedor na nota', channel: ch, chosen: !!map[sk], agg: empty() }
    add(s.agg, r)
    sellers.set(sk, s)
  }
  const byChannel = (m: Map<SalesChannel, Agg>) => {
    const all = empty()
    for (const a of m.values()) {
      all.ctes += a.ctes
      all.frete += a.frete
      all.vendas += a.vendas
      all.cobradoCliente += a.cobradoCliente
    }
    return { total: out(all), channels: Object.fromEntries([...m.entries()].map(([k, a]) => [k, out(a)])) as Partial<Record<SalesChannel, ReturnType<typeof out>>> }
  }
  const order = (a: SalesChannel, b: SalesChannel) => SALES_CHANNELS.indexOf(a) - SALES_CHANNELS.indexOf(b)
  return {
    total: out(total),
    channels: [...channels.entries()].sort((a, b) => order(a[0], b[0])).map(([name, a]) => ({ name, ...out(a) })),
    months: [...months.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([month, m]) => ({ month, ...byChannel(m) })),
    units: [...units.entries()].map(([name, m]) => ({ name, ...byChannel(m) })).sort((a, b) => b.total.frete - a.total.frete),
    carriers: [...carriers.entries()].map(([name, m]) => ({ name, ...byChannel(m) })).sort((a, b) => b.total.frete - a.total.frete),
    sellers: [...sellers.entries()].map(([key, s]) => ({ key, seller: s.seller, channel: s.channel, chosen: s.chosen, ...out(s.agg) })).sort((a, b) => b.frete - a.frete),
  }
}
