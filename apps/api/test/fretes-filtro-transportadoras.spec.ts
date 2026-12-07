import { describe, expect, it } from 'vitest'
import { CARRIER_LIST, carrierIdsOf, emitterCnpjsOf } from '../src/fretes/filtro-transportadoras'

const A = '11111111-1111-4111-8111-111111111111'
const B = '22222222-2222-4222-8222-222222222222'

describe('filtro de várias transportadoras', () => {
  it('aceita um id, a lista com vírgulas ou um array, sem repetir e sem lixo', () => {
    expect(carrierIdsOf(A)).toEqual([A])
    expect(carrierIdsOf(`${A},${B},${A}`)).toEqual([A, B])
    expect(carrierIdsOf([A, 'x', B])).toEqual([A, B])
    expect(carrierIdsOf('')).toEqual([])
    expect(carrierIdsOf(undefined)).toEqual([])
  })
  it('validação da rota: lista de ids', () => {
    expect(CARRIER_LIST.test(`${A},${B}`)).toBe(true)
    expect(CARRIER_LIST.test(`${A};${B}`)).toBe(false)
    expect(CARRIER_LIST.test(`${A},cnpj-03007331000141`)).toBe(true)
  })
  it('emitente sem cadastro (Ebazar, Magalu, Shopee) pelo CNPJ', () => {
    expect(emitterCnpjsOf(`${A},cnpj-03007331000141`)).toEqual(['03007331000141'])
    expect(carrierIdsOf(`${A},cnpj-03007331000141`)).toEqual([A])
  })
})
