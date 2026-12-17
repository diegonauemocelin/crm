import { describe, expect, it } from 'vitest'
import { cleanRedispatches, leg2Value, redispatchApplies } from '../src/fretes/redespacho'

const U1 = '11111111-1111-4111-8111-111111111111'
const C1 = '22222222-2222-4222-8222-222222222222'
const C2 = '33333333-3333-4333-8333-333333333333'
const base = { leg1CarrierId: C1, leg2CarrierId: C2, hubCity: 'Guarulhos', hubUf: 'sp', hubZip: '07000-000', percent: '2,5', ufs: ['pa', 'AP'] }

describe('acordos de redespacho', () => {
  it('limpa a lista (descarta acordo sem transportadoras, CEP ou %)', () => {
    const l = cleanRedispatches([base, { ...base, leg1CarrierId: 'x' }, { ...base, hubZip: '123' }, { ...base, percent: 200 }], () => 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')
    expect(l).toHaveLength(1)
    expect(l[0]).toMatchObject({ name: 'Redespacho via Guarulhos/SP', hubUf: 'SP', hubZip: '07000000', percent: 2.5, ufs: ['PA', 'AP'], active: true, minValue: null, leg2Days: null })
  })
  it('vale pela filial, UF e cidade', () => {
    const [a] = cleanRedispatches([{ ...base, unitIds: [U1] }], () => 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')
    expect(redispatchApplies(a!, [U1], 'PA', 'Belém')).toBe(true)
    expect(redispatchApplies(a!, ['outra'], 'PA', 'Belém')).toBe(false)
    expect(redispatchApplies(a!, [U1], 'SC', 'Maravilha')).toBe(false)
    const [b] = cleanRedispatches([{ ...base, cities: ['Belém/PA'] }], () => 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')
    expect(redispatchApplies(b!, [U1], 'pa', 'BELEM')).toBe(true)
    expect(redispatchApplies(b!, [U1], 'PA', 'Santarém')).toBe(false)
    expect(redispatchApplies({ ...b!, active: false }, [U1], 'PA', 'Belém')).toBe(false)
  })
  it('2º trecho: % da nota com mínimo', () => {
    expect(leg2Value({ percent: 2.5, minValue: null }, 10_000)).toBe(250)
    expect(leg2Value({ percent: 2.5, minValue: 300 }, 10_000)).toBe(300)
  })
})
