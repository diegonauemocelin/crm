import { describe, expect, it } from 'vitest'
import { cleanNumberGaps } from '../src/automacoes/intervalo'

const A = '11111111-1111-4111-8111-111111111111'
const B = '22222222-2222-4222-8222-222222222222'

describe('regra própria do número (segundos)', () => {
  it('limpa, ordena a faixa e descarta repetido e inválido', () => {
    expect(cleanNumberGaps([{ numberId: A, min: 20, max: 60 }, { numberId: A, min: 1, max: 2 }, { numberId: 'x', min: 5, max: 9 }, { numberId: B, min: 90, max: 30 }])).toEqual([
      { numberId: A, min: 20, max: 60 },
      { numberId: B, min: 90, max: 90 },
    ])
    expect(cleanNumberGaps([{ numberId: A, min: 1, max: 2 }])).toEqual([{ numberId: A, min: 5, max: 5 }])
    expect(cleanNumberGaps(null)).toEqual([])
  })
})
