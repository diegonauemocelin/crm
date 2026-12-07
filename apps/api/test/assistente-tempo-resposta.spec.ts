import { describe, expect, it } from 'vitest'
import { responseReport, slotOf } from '../src/assistente/tempo-resposta'

const at = (s: string) => new Date(`${s}-03:00`)

describe('prazo de resposta nas faixas do Mercado Livre', () => {
  it('faixa pela hora de Brasília', () => {
    expect(slotOf(at('2026-12-07T10:00:00'))).toBe('COMERCIAL') // segunda
    expect(slotOf(at('2026-12-07T19:30:00'))).toBe('NOITE')
    expect(slotOf(at('2026-12-08T07:00:00'))).toBe('MADRUGADA')
    expect(slotOf(at('2026-12-05T10:00:00'))).toBe('FIM_DE_SEMANA') // sábado
  })

  it('mediana, até 1 hora, quem respondeu e por que as atrasadas esperaram', () => {
    const q = (rec: string, ans: string | null, by: 'AUTOMATICA' | 'APROVADA' | null, reason: string | null = null) => ({ receivedAt: at(rec), firstSeenAt: at(rec), answeredAt: ans ? at(ans) : null, by, pendingReason: reason })
    const r = responseReport([
      q('2026-12-07T10:00:00', '2026-12-07T10:02:00', 'AUTOMATICA'),
      q('2026-12-07T11:00:00', '2026-12-07T15:00:00', 'APROVADA', 'G'),
      q('2026-12-07T12:00:00', null, null, 'A'),
    ])
    const com = r.slots.find((s) => s.slot === 'COMERCIAL')!
    expect(com).toMatchObject({ questions: 3, answered: 2, open: 1, withinHourPct: 50, by: { AUTOMATICA: 1, APROVADA: 1, MANUAL: 0, FORA_DO_CRM: 0 }, lateReasons: { G: 1, A: 1 } })
    expect(com.medianMin).toBe(121)
  })
})
