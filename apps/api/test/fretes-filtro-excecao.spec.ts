import { describe, expect, it } from 'vitest'
import { CARRIER_LIST, carrierIdsOf, expandCarrierFilter, isCarrierExclusion } from '../src/fretes/filtro-transportadoras'

const A = '11111111-1111-1111-1111-111111111111'
const B = '22222222-2222-2222-2222-222222222222'
const C = '33333333-3333-3333-3333-333333333333'
const prisma = {
  freightCarrier: { findMany: async () => [{ id: A }, { id: B }, { id: C }] },
  freightCte: { findMany: async () => [{ emitCnpj: '12345678000199' }] },
}

describe('fretes: filtro de transportadoras "todas menos estas"', () => {
  it('aceita o "!" na frente e vira a lista das que ficaram marcadas', async () => {
    const v = `!,${A}`
    expect(CARRIER_LIST.test(v)).toBe(true)
    expect(isCarrierExclusion(v)).toBe(true)
    const out = await expandCarrierFilter(prisma, 't', v)
    expect(carrierIdsOf(out)).toEqual([B, C])
    expect(out).toContain('cnpj-12345678000199')
  })

  it('filtro normal volta como veio; tudo desmarcado não mostra tudo', async () => {
    expect(await expandCarrierFilter(prisma, 't', `${A},${B}`)).toBe(`${A},${B}`)
    expect(await expandCarrierFilter(prisma, 't', undefined)).toBeUndefined()
    const none = await expandCarrierFilter(prisma, 't', `!,${A},${B},${C},cnpj-12345678000199`)
    expect(carrierIdsOf(none)).toEqual(['00000000-0000-0000-0000-000000000000'])
  })
})
