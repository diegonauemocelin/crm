import { describe, expect, it } from 'vitest'
import { addLine, channelFeeKey, cleanPlanConfig, closeDre, emptyDre, isMlChannel, lineContribution, mergeDre, parseShipmentCost, resultPeriod, salesResult, shipmentShares } from '../src/marketplaces/planejamento/planejamento'

describe('marketplaces: resultado das vendas', () => {
  it('frete real do envio: custo do vendedor e rateio entre as linhas do pedido', () => {
    expect(parseShipmentCost({ receiver: { cost: 0 }, senders: [{ user_id: 1, cost: 25.45 }] }, 1)).toBe(25.45)
    expect(parseShipmentCost({ senders: [{ user_id: 9, cost: 10 }] }, 1)).toBe(10)
    expect(parseShipmentCost({})).toBeNull()
    const s = shipmentShares(
      [
        { key: 'a', shipmentId: 'S1', total: 300 },
        { key: 'b', shipmentId: 'S1', total: 100 },
        { key: 'c', shipmentId: 'S2', total: 50 },
      ],
      new Map([['S1', 40]]),
    )
    expect([s.get('a'), s.get('b'), s.get('c')]).toEqual([30, 10, undefined])
  })

  it('linha com frete real não fica marcada como estimada', () => {
    const r = lineContribution({ total: 200, quantity: 2, saleFee: 30 }, { shippingPerUnit: 12.5, shippingReal: true, taxPct: 10, unitCost: 50, extraPct: 0, fixedCostPerSale: 0, feePct: null })
    expect(r).toMatchObject({ shipping: 25, shippingReal: true, shippingEstimated: false, contribution: 200 - 30 - 25 - 20 - 100 })
  })

  it('vendido, valor limpo e % exata contra a meta de 30%', () => {
    const d = emptyDre('t', 'Total')
    addLine(d, lineContribution({ total: 1000, quantity: 1, saleFee: 150 }, { shippingPerUnit: 40, shippingReal: true, taxPct: 10, unitCost: 450, extraPct: 0, fixedCostPerSale: 0, feePct: null }), 1)
    d.ads = 60
    const c = closeDre(d)
    expect(c.contribution).toBe(1000 - 150 - 40 - 100 - 450 - 60)
    expect(salesResult(c, 30)).toMatchObject({ sold: 1000, net: 200, pct: 20, targetValue: 300, gap: 100, status: 'ABAIXO', shippingRealPct: 100 })
    expect(salesResult(c, 20).status).toBe('ACIMA')
    const all = emptyDre('x', 'x')
    mergeDre(all, d)
    mergeDre(all, d)
    expect(closeDre(all).gross).toBe(2000)
  })

  it('canais, período e meta padrão', () => {
    expect([channelFeeKey('Shopee'), channelFeeKey('Amazon BR'), channelFeeKey('TikTok Shop'), channelFeeKey('Site')]).toEqual(['shopee', 'amazon', 'tiktok', null])
    expect(isMlChannel('Mercado Livre')).toBe(true)
    const p = resultPeriod('mes_anterior', new Date('2026-12-08T15:00:00Z'))
    expect([p.from.toISOString(), p.to.toISOString(), p.month]).toEqual(['2026-11-01T03:00:00.000Z', '2026-12-01T03:00:00.000Z', '2026-11'])
    expect(resultPeriod('mes', new Date('2026-12-08T15:00:00Z')).from.toISOString()).toBe('2026-12-01T03:00:00.000Z')
    expect(cleanPlanConfig({}).targetMarginPct).toBe(30)
    expect(cleanPlanConfig({ targetMarginPct: 32.5 }).targetMarginPct).toBe(32.5)
  })
})
