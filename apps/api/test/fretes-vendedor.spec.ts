import { describe, expect, it } from 'vitest'
import { sellerMatches } from '../src/fretes/vendedor'

describe('vendedor da nota/orçamento × vendedor do CRM', () => {
  it('casa pelo nome, sem o código do ERP e sem acento', () => {
    expect(sellerMatches('40 - DIEGO HENRIQUE SGANZERLA', 'Diego Henrique Sganzerla')).toBe(true)
    expect(sellerMatches('DIEGO HENRIQUE', 'Diego Henrique Sganzerla')).toBe(true)
    expect(sellerMatches('JOÃO DA SILVA', 'Joao da Silva')).toBe(true)
    expect(sellerMatches('E-COMMERCE', 'E-commerce')).toBe(true)
  })
  it('não casa nome de uma palavra só com nomes maiores nem nomes diferentes', () => {
    expect(sellerMatches('DIEGO', 'Diego Henrique Sganzerla')).toBe(false)
    expect(sellerMatches('DIEGO NAUE', 'Diego Henrique')).toBe(false)
    expect(sellerMatches(null, 'Diego')).toBe(false)
  })
})
