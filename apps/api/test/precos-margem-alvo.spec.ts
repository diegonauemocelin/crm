import { describe, expect, it } from 'vitest'
import { cleanCategoryTargets, cleanPrecosConfig, computeMargin, priceForMargin, targetFor } from '../src/marketplaces/precos/margem'

describe('Precificação: margem alvo sobre o custo, descontando tudo', () => {
  it('o preço deixa o alvo % do custo limpo depois de tarifa, frete, imposto, taxas, custo fixo e Ads', () => {
    const m = { fee: { pct: 14, fixed: 6 }, shipping: 25, taxPct: 9, extraPct: 1, cost: 100, fixedCost: 3 + 7.5 /* embalagem + Ads por venda */ }
    const price = priceForMargin(25, { ...m, marginMode: 'CUSTO' })!
    const r = computeMargin({ price, fee: (price * 14) / 100 + 6, shipping: 25, taxPct: 9, extraPct: 1, cost: 100, fixedCost: 10.5, marginMode: 'CUSTO' })
    // Arredondado para cima nos centavos: sobra 25 do custo (ou um centavo a mais).
    expect(r.margin!).toBeGreaterThanOrEqual(25)
    expect(r.margin!).toBeLessThan(25.02)
    expect(r.marginPct).toBe(25)
  })

  it('margem da categoria da Magazord antes da geral, sem acento nem caixa', () => {
    const cfg = { targetMarginPct: 20, categoryTargets: [{ category: 'Filtros', targetPct: 25 }] }
    expect(targetFor(cfg, 'FILTROS')).toEqual({ pct: 25, category: 'Filtros' })
    expect(targetFor(cfg, 'Material Rodante')).toEqual({ pct: 20, category: null })
    expect(targetFor({ targetMarginPct: null, categoryTargets: [] }, 'Filtros')).toBeNull()
  })

  it('limpa a lista de categorias e aceita a base ALVO', () => {
    expect(cleanCategoryTargets([{ category: ' Filtros ', targetPct: '25' }, { category: 'filtros', targetPct: 30 }, { category: '', targetPct: 10 }, { category: 'Motor', targetPct: 'x' }])).toEqual([{ category: 'Filtros', targetPct: 25 }])
    expect(cleanPrecosConfig({ suggestBase: 'ALVO', categoryTargets: [{ category: 'Filtros', targetPct: 25 }] }).suggestBase).toBe('ALVO')
  })
})
