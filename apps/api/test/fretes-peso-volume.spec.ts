import { describe, expect, it } from 'vitest'
import { heaviestVolume } from '../src/fretes/motor'

describe('fretes: limite de peso por volume', () => {
  it('vale o volume mais pesado (peso por unidade), não o total', () => {
    // cotação 304: 9 volumes, 152 kg no total; nenhum volume passa de 70 kg
    const vols = [
      { quantity: 3, weight: 12, length: 47, width: 22, height: 16 },
      { quantity: 1, weight: 30, length: 90, width: 36, height: 14 },
      { quantity: 1, weight: 10, length: 62, width: 33, height: 10 },
      { quantity: 3, weight: 18, length: 47, width: 28, height: 30 },
      { quantity: 1, weight: 22, length: 70, width: 29, height: 30 },
    ]
    expect(heaviestVolume(vols, 152, 9)).toBe(30)
  })
  it('sem peso por volume: o total dividido pela quantidade', () => {
    expect(heaviestVolume([{ quantity: 9, weight: 0 }], 152, 9)).toBeCloseTo(16.89, 2)
    expect(heaviestVolume(undefined, 80, 0)).toBe(80)
  })
})
