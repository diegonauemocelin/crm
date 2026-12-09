import { describe, expect, it } from 'vitest'
import { fillVolumeWeights } from '../src/fretes/azul-etiqueta'

describe('etiqueta da Azul: volumes sem peso', () => {
  it('divide o peso total entre os volumes sem peso', () => {
    expect(fillVolumeWeights([{ quantity: 1, weight: 0 }], 90)).toEqual([{ quantity: 1, weight: 90 }])
    expect(fillVolumeWeights([{ quantity: 2, weight: 0 }, { quantity: 1, weight: 10 }], 30)).toEqual([{ quantity: 2, weight: 10 }, { quantity: 1, weight: 10 }])
    expect(fillVolumeWeights([{ quantity: 1, weight: 5 }], 90)).toEqual([{ quantity: 1, weight: 5 }])
    expect(fillVolumeWeights([{ quantity: 1, weight: 0 }], null)).toEqual([{ quantity: 1, weight: 0 }])
  })
})
