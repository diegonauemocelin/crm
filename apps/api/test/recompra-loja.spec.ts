import { describe, expect, it } from 'vitest'
import { cleanRecompraLoja, DEFAULT_LINES, dueReminders, isMarketplace, learnCycles, lineOf, repurchaseMessage } from '../src/frota/recompra-loja'

const day = (n: number) => new Date(Date.UTC(2026, 0, 1) + n * 86_400_000)
const p = (leadId: string, line: string, d: number, orderId = `o${leadId}${d}`) => ({ leadId, line, at: day(d), orderId, item: 'Filtro de óleo 1R-0750' })

describe('Recompra pela loja', () => {
  it('marketplace fica fora; linha pelo nome do produto', () => {
    expect(isMarketplace('Mercado Livre')).toBe(true)
    expect(isMarketplace('Shopee')).toBe(true)
    expect(isMarketplace('Site')).toBe(false)
    expect(isMarketplace(null)).toBe(false)
    expect(lineOf('Filtro de Óleo CAT 1R-0750', DEFAULT_LINES)).toBe('filtros')
    expect(lineOf('Dente de caçamba 1U3352', DEFAULT_LINES)).toBe('fps')
    expect(lineOf('Kit de reparo do cilindro', DEFAULT_LINES)).toBe('vedacoes')
    expect(lineOf('Bomba hidráulica', DEFAULT_LINES)).toBeNull()
  })

  it('ciclo aprendido pela mediana (mínimo de 3 intervalos; abaixo de 15 dias não conta)', () => {
    const buys = [p('a', 'filtros', 0), p('a', 'filtros', 90), p('a', 'filtros', 95), p('b', 'filtros', 10), p('b', 'filtros', 130), p('c', 'filtros', 0), p('c', 'filtros', 100), p('d', 'fps', 0), p('d', 'fps', 60)]
    const c = learnCycles(buys, DEFAULT_LINES)
    expect(c.find((x) => x.key === 'filtros')).toMatchObject({ samples: 3, learned: 100, days: 100 })
    expect(c.find((x) => x.key === 'fps')).toMatchObject({ samples: 1, learned: null, days: null })
  })

  it('aviso da última compra quando vence (até N dias antes); muito atrasado não manda', () => {
    const cycles = [{ key: 'filtros', days: 100 }]
    const buys = [p('a', 'filtros', 0), p('a', 'filtros', 30, 'ultimo'), p('b', 'filtros', 0), p('z', 'filtros', -300)]
    // b comprou no dia 0 (troca no dia 100), a no dia 30 (troca no 130); aviso 7 dias antes.
    expect(dueReminders(buys, cycles, 7, day(92))).toEqual([])
    expect(dueReminders(buys, cycles, 7, day(93)).map((d) => [d.leadId, d.orderId])).toEqual([['b', 'ob0']])
    expect(dueReminders(buys, cycles, 7, day(123)).map((d) => [d.leadId, d.orderId])).toEqual([['b', 'ob0'], ['a', 'ultimo']])
    // Mais de 60 dias atrasado: b sai.
    expect(dueReminders(buys, cycles, 7, day(161)).map((d) => d.leadId)).toEqual(['a'])
  })

  it('mensagem e configuração', () => {
    expect(repurchaseMessage('Olá, {nome}! {empresa} · {data} · {item}', { name: 'Maria Souza', company: 'Usaparts', lastAt: new Date('2026-03-10T15:00:00Z'), item: 'Filtro' })).toBe('Olá, Maria! Usaparts · 10/03/2026 · Filtro')
    const c = cleanRecompraLoja({ gapMin: 20, gapMax: 5, lines: [{ key: 'x', label: 'Óleo', keywords: ['óleo'], defaultDays: 180 }] })
    expect(c.gapMin).toBe(5)
    expect(c.gapMax).toBe(20)
    expect(c.lines).toEqual([{ key: 'x', label: 'Óleo', keywords: ['óleo'], defaultDays: 180 }])
  })
})
