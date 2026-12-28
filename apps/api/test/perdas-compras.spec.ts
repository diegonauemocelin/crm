import { describe, expect, it } from 'vitest'
import { lossCategory, lossReport, monthOf } from '../src/atendimento/perdas'
import { cleanRupture, isHidden, ruptures } from '../src/compras/avisos'

const row = (id: string, reason: string, brands: string[] = ['Caterpillar'], parts: string[] = ['Filtro']) => ({ id, name: `Cliente ${id}`, reason, seller: 'Ana', brands, parts, notes: null, at: new Date('2026-12-10T12:00:00Z') })

describe('Perdas do mês', () => {
  it('categoria pelo nome do motivo', () => {
    expect(lossCategory('Sem produto disponível')).toBe('estoque')
    expect(lossCategory('Preço')).toBe('preco')
    expect(lossCategory('Urgência')).toBe('prazo')
    expect(lossCategory('Frete')).toBe('frete')
    expect(lossCategory('Não respondeu')).toBe('cliente')
    expect(lossCategory('Outro')).toBe('outro')
  })

  it('mês em Brasília e o anterior', () => {
    const m = monthOf('2026-01', new Date())
    expect(m.key).toBe('2026-01')
    expect(m.from.toISOString()).toBe('2026-01-01T03:00:00.000Z')
    expect(m.prevFrom.toISOString()).toBe('2025-12-01T03:00:00.000Z')
    expect(monthOf(undefined, new Date('2026-12-01T02:00:00Z')).key).toBe('2026-11')
  })

  it('totais, comparação e grupos para Compras (estoque, preço e prazo)', () => {
    const cur = [row('1', 'Sem produto disponível'), row('2', 'Sem produto disponível'), row('3', 'Preço', ['Komatsu'], ['Rolete']), row('4', 'Não respondeu')]
    const prev = [row('9', 'Preço')]
    const r = lossReport(cur, prev, 10)
    expect(r.total).toBe(4)
    expect(r.lossRate).toBe(0.4)
    expect(r.byReason[0]).toEqual({ name: 'Sem produto disponível', count: 2, prev: 0 })
    expect(r.byReason.find((x) => x.name === 'Preço')).toEqual({ name: 'Preço', count: 1, prev: 1 })
    expect(r.purchase.map((g) => [g.category, g.brand, g.part, g.count])).toEqual([['estoque', 'Caterpillar', 'Filtro', 2], ['preco', 'Komatsu', 'Rolete', 1]])
  })
})

describe('Ruptura', () => {
  it('vende bem e o estoque cobre poucos dias: quantidade sugerida', () => {
    const c = cleanRupture({})
    const r = ruptures([
      { sku: 'A', name: 'Filtro A', stock: 2, sold: 30, channels: { Site: 10, 'Mercado Livre': 20 } },
      { sku: 'B', name: 'Filtro B', stock: 100, sold: 30, channels: {} },
      { sku: 'C', name: 'Filtro C', stock: 0, sold: 6, channels: {} },
      { sku: 'D', name: 'Pouca venda', stock: 0, sold: 1, channels: {} },
    ], c)
    expect(r.map((x) => [x.sku, x.coverDays, x.suggested])).toEqual([['C', 0, 12], ['A', 2, 58]])
  })

  it('configuração limitada e resolvido escondido por 15 dias', () => {
    expect(cleanRupture({ alertDays: 40, targetDays: 10 })).toMatchObject({ alertDays: 40, targetDays: 40 })
    expect(isHidden({ by: 'Ana', at: new Date().toISOString() })).toBe(true)
    expect(isHidden({ by: 'Ana', at: new Date(Date.now() - 16 * 86_400_000).toISOString() })).toBe(false)
  })
})
