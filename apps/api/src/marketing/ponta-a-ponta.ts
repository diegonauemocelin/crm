/**
 * Funil de ponta a ponta por canal (funções puras, testadas em test/ponta-a-ponta.spec.ts): do investimento em anúncio
 * ao lead, pré-venda, negociação (repassada ao vendedor), venda pela pré-venda, venda na loja (Magazord: site e
 * marketplaces) e recompra. A venda da loja entra no canal do lead (o canal da pré-venda dele no período).
 */
import type { CostRow, Platform, RecordRow } from './metricas'

export interface StoreOrder {
  leadId: string
  total: number
  channel: string | null
  /** O lead já tinha pedido pago antes deste. */
  repeat: boolean
}

export interface ChannelFunnel {
  platform: Platform | 'total'
  invest: number
  leads: number
  preVendas: number
  negociacao: number
  vendasPre: number
  receitaPre: number
  pedidosLoja: number
  receitaLoja: number
  recompras: number
  receitaRecompra: number
  /** Investimento ÷ leads; null sem investimento ou sem lead. */
  custoLead: number | null
  /** Investimento ÷ (vendas da pré-venda + pedidos da loja). */
  custoVenda: number | null
  /** Receita total ÷ investimento (quantos reais voltaram para cada real de anúncio). */
  roas: number | null
}

const r2 = (n: number) => Math.round(n * 100) / 100

export function endToEnd(rows: RecordRow[], costs: CostRow[], orders: StoreOrder[], platforms: Platform[]): ChannelFunnel[] {
  // Canal do lead: o da primeira pré-venda dele no período.
  const sorted = [...rows].sort((a, b) => a.leadAt.getTime() - b.leadAt.getTime())
  const leadPlatform = new Map<string, Platform>()
  for (const r of sorted) if (r.leadId && !leadPlatform.has(r.leadId)) leadPlatform.set(r.leadId, r.platform)
  const build = (p: Platform | 'total'): ChannelFunnel => {
    const rs = p === 'total' ? rows : rows.filter((r) => r.platform === p)
    const invest = costs.filter((c) => p === 'total' || c.platform === p).reduce((s, c) => s + c.cost, 0)
    const leads = new Set(rs.map((r) => r.leadId ?? r.dedupeKey)).size
    const os = orders.filter((o) => (p === 'total' ? leadPlatform.has(o.leadId) : leadPlatform.get(o.leadId) === p))
    const vendasPre = rs.filter((r) => r.saleStatus === 'SIM').length
    const receitaPre = rs.filter((r) => r.saleStatus === 'SIM').reduce((s, r) => s + r.saleValue, 0)
    const receitaLoja = os.reduce((s, o) => s + o.total, 0)
    const rep = os.filter((o) => o.repeat)
    const sales = vendasPre + os.length
    return {
      platform: p,
      invest: r2(invest),
      leads,
      preVendas: rs.length,
      negociacao: rs.filter((r) => r.forwarded).length,
      vendasPre,
      receitaPre: r2(receitaPre),
      pedidosLoja: os.length,
      receitaLoja: r2(receitaLoja),
      recompras: rep.length,
      receitaRecompra: r2(rep.reduce((s, o) => s + o.total, 0)),
      custoLead: invest > 0 && leads ? r2(invest / leads) : null,
      custoVenda: invest > 0 && sales ? r2(invest / sales) : null,
      roas: invest > 0 ? r2((receitaPre + receitaLoja) / invest) : null,
    }
  }
  return [...platforms.map(build).filter((c) => c.invest > 0 || c.leads > 0 || c.pedidosLoja > 0), build('total')]
}
