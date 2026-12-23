import { describe, expect, it } from 'vitest'
import { repeatDates } from '../src/postagens/postagens'

describe('Postagens: repetir em outros dias', () => {
  it('dias avulsos, sem o da postagem, sem passado e sem repetir', () => {
    expect(repeatDates({ dates: ['2026-12-28', '2026-12-24', '2026-12-24', '2026-12-20', 'x'], from: '2026-12-23', skip: '2026-12-28', today: '2026-12-23' })).toEqual(['2026-12-24'])
  })

  it('toda segunda e quarta até a data', () => {
    // 23/12/2026 é quarta.
    expect(repeatDates({ weekdays: [1, 3], from: '2026-12-23', until: '2027-01-04', skip: '2026-12-23', today: '2026-12-23' })).toEqual(['2026-12-28', '2026-12-30', '2027-01-04'])
  })
})
