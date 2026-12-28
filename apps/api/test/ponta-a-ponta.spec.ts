import { describe, expect, it } from 'vitest'
import type { CostRow, RecordRow } from '../src/marketing/metricas'
import { endToEnd } from '../src/marketing/ponta-a-ponta'

const rec = (id: string, leadId: string, platform: 'google' | 'meta' | 'outros', sale = false, value = 0, forwarded = false): RecordRow =>
  ({ id, leadId, dedupeKey: leadId, leadAt: new Date('2026-12-01T12:00:00Z'), forwarded, forwardedAt: null, returnStatus: null, returnedAt: null, saleStatus: sale ? 'SIM' : 'NEGOCIACAO', saleValue: value, firstActionAt: null, state: null, country: 'BR', unitId: null, sellerId: null, originId: null, customerTypeId: null, brandIds: [], partTypeIds: [], platform, campaignId: null, campaignName: null, recurring: false }) as RecordRow
const cost = (platform: 'google' | 'meta', v: number): CostRow => ({ date: '2026-12-01', platform, campaignId: 'c', campaignName: 'C', cost: v, clicks: 0, impressions: 0, conversions: 0 })

describe('Funil de ponta a ponta por canal', () => {
  it('investimento, vendas da pré-venda e da loja no canal do lead, recompra e retorno', () => {
    const rows = [rec('1', 'a', 'google', true, 1000, true), rec('2', 'b', 'google', false, 0, true), rec('3', 'c', 'meta'), rec('4', 'd', 'outros', true, 500)]
    const orders = [
      { leadId: 'b', total: 800, channel: 'Site', repeat: false },
      { leadId: 'a', total: 200, channel: 'Mercado Livre', repeat: true },
      { leadId: 'zzz', total: 999, channel: 'Site', repeat: false },
    ]
    const r = endToEnd(rows, [cost('google', 500), cost('meta', 100)], orders, ['google', 'meta', 'tiktok', 'outros'])
    const g = r.find((c) => c.platform === 'google')!
    expect(g).toMatchObject({ invest: 500, leads: 2, preVendas: 2, negociacao: 2, vendasPre: 1, receitaPre: 1000, pedidosLoja: 2, receitaLoja: 1000, recompras: 1, receitaRecompra: 200, custoLead: 250 })
    expect(g.custoVenda).toBe(166.67)
    expect(g.roas).toBe(4)
    expect(r.find((c) => c.platform === 'meta')).toMatchObject({ invest: 100, leads: 1, roas: 0 })
    expect(r.find((c) => c.platform === 'tiktok')).toBeUndefined()
    const t = r.find((c) => c.platform === 'total')!
    // Pedido de lead que não veio de nenhum canal no período não entra.
    expect(t).toMatchObject({ invest: 600, leads: 4, pedidosLoja: 2, receitaLoja: 1000, vendasPre: 2, receitaPre: 1500 })
  })
})
