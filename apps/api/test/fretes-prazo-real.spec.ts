import { describe, expect, it } from 'vitest'
import { businessDaysBetween, learnDeadlines, learnedFor } from '../src/fretes/prazo-real'

const at = (s: string) => new Date(`${s}T15:00:00-03:00`)

describe('prazo aprendido pelas entregas', () => {
  it('conta dias úteis (pula fim de semana e feriado nacional)', () => {
    expect(businessDaysBetween(at('2026-12-07'), at('2026-12-07'))).toBe(0)
    expect(businessDaysBetween(at('2026-12-04'), at('2026-12-08'))).toBe(2) // sexta → terça
    expect(businessDaysBetween(at('2026-12-23'), at('2026-12-28'))).toBe(2) // 25/12 é feriado
  })

  it('mediana pela cidade; com poucas entregas na cidade, a do estado', () => {
    const f = (city: string, from: string, to: string) => ({ carrierId: 'v', uf: 'PR', city, start: at(from), delivered: at(to) })
    const map = learnDeadlines([
      f('CASCAVEL', '2026-11-02', '2026-11-05'),
      f('CASCAVEL', '2026-11-09', '2026-11-12'),
      f('CASCAVEL', '2026-11-16', '2026-11-20'),
      f('LONDRINA', '2026-11-02', '2026-11-09'),
      // Pedido esquecido aberto (mais de 60 dias úteis): fica de fora.
      f('LONDRINA', '2026-01-05', '2026-11-30'),
    ])
    expect(learnedFor(map, 'v', 'PR', 'CASCAVEL')).toEqual({ days: 3, count: 3, scope: 'CIDADE' })
    expect(learnedFor(map, 'v', 'PR', 'LONDRINA')).toEqual({ days: 3, count: 4, scope: 'UF' })
    expect(learnedFor(map, 'v', 'SC', 'MARAVILHA')).toBeNull()
  })
})
