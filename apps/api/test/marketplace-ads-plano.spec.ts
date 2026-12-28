import { describe, expect, it } from 'vitest'
import { type AdHistory, acosFromRoas, AI_MAX_PRODUCTS, aiPrompt, applyAi, basePlan, estimate, parseAiJson, productStats, splitBudget, topForAi } from '../src/marketplaces/ads-plano'

const ad = (id: string, cost: number, revenue: number, units = 5, first = revenue / 2): AdHistory => ({ id, title: `Peça ${id}`, itemId: `MLB${id}`, campaign: 'Geral', cost, revenue, clicks: 100, impressions: 5000, units, revenueFirst: first, revenueSecond: revenue - first })

// ROAS geral = 13.000 / 1.600 ≈ 8,1
const rows: AdHistory[] = [
  ad('1', 500, 7000, 20), // campeão (ROAS 14)
  ad('2', 50, 1000, 1), // potencial (ROAS 20, pouco volume)
  ad('3', 400, 3000, 6), // rentabilizar (ROAS 7,5)
  ad('4', 400, 2000, 3, 1500), // rentabilizar/rever (ROAS 5)
  ad('5', 250, 0, 0, 0), // rever (sem venda)
]

describe('Planejamento do ML Ads: plano base', () => {
  it('indicadores por produto, com tendência pelas metades do período', () => {
    const p = productStats(rows)
    expect(p[0].id).toBe('1')
    const four = p.find((x) => x.id === '4')
    expect(four?.roas).toBe(5)
    expect(four?.acos).toBe(20)
    expect(four?.trend).toBe(-66.7)
    expect(p.find((x) => x.id === '5')?.roas).toBe(0)
    expect(p.find((x) => x.id === '5')?.acos).toBeNull()
  })

  it('verba diária dividida soma o investimento diário atual e ACOS = 100 ÷ ROAS', () => {
    const plan = basePlan(rows, 30, '2026-11-28', '2026-12-27')
    expect(plan.dailyInvestment).toBe(53.33)
    const total = plan.campaigns.reduce((s, c) => s + c.dailyBudget, 0)
    expect(Math.round(total * 100) / 100).toBe(53.33)
    expect(plan.campaigns.map((c) => c.key)).toEqual(['campeoes', 'potencial', 'rentabilizar', 'rever'])
    for (const c of plan.campaigns) expect(c.targetAcos).toBe(acosFromRoas(c.targetRoas))
    expect(plan.campaigns.find((c) => c.key === 'rever')?.productIds).toContain('5')
    expect(plan.campaigns.find((c) => c.key === 'campeoes')?.productIds).toEqual(['1'])
    expect(plan.source).toBe('base')
  })

  it('tendência pela receita por dia de cada metade (7 dias = 3 + 4)', () => {
    const stable: AdHistory = { ...ad('7', 70, 700), revenueFirst: 300, revenueSecond: 400, daysFirst: 3, daysSecond: 4 }
    expect(productStats([stable])[0].trend).toBe(0)
  })

  it('investimento diário pelos dias com dados', () => {
    const plan = basePlan(rows, 30, '2026-11-28', '2026-12-27', 10)
    expect(plan.dataDays).toBe(10)
    expect(plan.dailyInvestment).toBe(160)
    expect(Math.round(plan.campaigns.reduce((s, c) => s + c.dailyBudget, 0) * 100) / 100).toBe(160)
    expect(basePlan(rows, 30, '2026-11-28', '2026-12-27', 99).dataDays).toBe(30)
  })

  it('splitBudget fecha nos centavos', () => {
    expect(splitBudget(10, [1, 1, 1])).toEqual([3.34, 3.33, 3.33])
    expect(splitBudget(5, [0, 0])).toEqual([2.5, 2.5])
    expect(splitBudget(100, [3, 1])).toEqual([75, 25])
  })

  it('estimativa: ROAS limitado e verba extra rende menos', () => {
    const p = productStats([ad('1', 300, 30_000)])
    // ROAS histórico 100, mas limitado a 2,5 × ROAS geral (4) = 10; histórico 10/dia; verba 20/dia
    const e = estimate(p, 20, 30, 4)
    expect(e.historyRoas).toBe(100)
    expect(e.estMonthlyCost).toBe(600)
    expect(e.estMonthlyRevenue).toBe((10 * 10 + 10 * 10 * 0.6) * 30)
    expect(estimate(productStats([ad('9', 100, 0, 0, 0)]), 5, 30, 4).estMonthlyRevenue).toBe(0)
  })
})

describe('Planejamento do ML Ads: resposta do Gemini', () => {
  const base = basePlan(rows, 30, '2026-11-28', '2026-12-27')

  it('lê JSON com ou sem bloco de código', () => {
    expect(parseAiJson('```json\n{"campaigns":[]}\n```')).toEqual({ campaigns: [] })
    expect(parseAiJson('nada')).toBeNull()
  })

  it('valida ids, repetidos, orçamento e ROAS/ACOS; recalcula a estimativa', () => {
    const raw = {
      campaigns: [
        { name: 'Escalar', objective: 'x', products: ['1', '999', '2'], dailyBudget: 300, targetRoas: 12, rationale: 'r' },
        { name: 'Repetido', products: ['1'], dailyBudget: 50, targetRoas: 3 },
        { name: 'Rentabilizar', products: ['3', '4'], dailyBudget: -10, targetAcos: 10 },
        { name: 'Rentabilizar 2', products: ['4'], dailyBudget: 100, targetAcos: 25 },
      ],
    }
    const plan = applyAi(base, raw)
    expect(plan).not.toBeNull()
    if (!plan) return
    expect(plan.source).toBe('gemini')
    expect(plan.campaigns.map((c) => c.name)).toEqual(['Escalar', 'Rentabilizar'])
    expect(plan.campaigns[0].productIds).toEqual(['1', '2'])
    // orçamento negativo vira 0; o total é reescalado ao investimento diário atual
    expect(plan.campaigns.map((c) => c.dailyBudget)).toEqual([53.33, 0])
    expect(plan.campaigns[1].targetRoas).toBe(10)
    expect(plan.campaigns[1].targetAcos).toBe(10)
    expect(plan.campaigns[0].historyRevenue).toBe(8000)
    expect(plan.unassigned).toEqual(['5'])
  })

  it('resposta sem campanha válida fica com o plano base', () => {
    expect(applyAi(base, { campaigns: [{ name: 'x', products: ['999'] }] })).toBeNull()
    expect(applyAi(base, null)).toBeNull()
  })

  it('pedido leva no máximo os produtos de mais gasto/receita', () => {
    const many = Array.from({ length: 300 }, (_, i) => ad(String(i + 1), i + 1, (300 - i) * 3))
    const top = topForAi(productStats(many))
    expect(top.length).toBe(AI_MAX_PRODUCTS)
    expect(top.some((p) => p.id === '300')).toBe(true)
    expect(top.some((p) => p.id === '1')).toBe(true)
    expect(aiPrompt(base)).toContain('R$ 53.33')
  })
})
