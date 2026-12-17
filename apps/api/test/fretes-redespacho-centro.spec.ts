import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { cleanRedispatches, comboId, hubsFor, leg1Value, redispatchApplies } from '../src/fretes/redespacho'

const U1 = '11111111-1111-4111-8111-111111111111'
const C1 = '22222222-2222-4222-8222-222222222222'
const ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const base = { leg1CarrierId: C1, percent: '5', minValue: '162,90', ufs: ['pa', 'AP'] }
const hub = { name: '', city: 'Guarulhos', uf: 'sp', zip: '07000-000' }

describe('redespacho pelo Centro Logístico', () => {
  it('limpa o centro (formato antigo com um endereço) e as opções do 1º trecho', () => {
    const c = cleanRedispatches({ hub, list: [base, { ...base, leg1CarrierId: 'x' }, { ...base, percent: 200 }] }, () => ID)
    expect(c.hubs).toEqual([{ id: 'centro-07000000', name: 'Centro Logístico SP', city: 'Guarulhos', uf: 'SP', zip: '07000000', active: true, tableIds: [] }])
    expect(c.list).toHaveLength(1)
    expect(c.list[0]).toMatchObject({ percent: 5, minValue: 162.9, ufs: ['PA', 'AP'], active: true, leg1Days: null, hubId: 'centro-07000000' })
  })
  it('aceita o formato antigo (só a lista) e centro sem CEP fica de fora', () => {
    expect(cleanRedispatches([base], () => ID).hubs).toEqual([])
    expect(cleanRedispatches({ hub: { city: 'X', uf: 'SP', zip: '1' }, list: [] }, () => ID).hubs).toEqual([])
  })
  it('vários endereços: cada 1º trecho vai até o seu (endereço apagado = o primeiro) e as tabelas de cada um', () => {
    const T1 = '33333333-3333-4333-8333-333333333333'
    const c = cleanRedispatches(
      {
        hubs: [
          { id: 'gru', ...hub, tableIds: [T1, 'lixo'] },
          { id: 'cps', name: 'Centro Logístico Campinas', city: 'Campinas', uf: 'SP', zip: '13000-000', active: false },
          { id: 'gru', ...hub },
        ],
        list: [{ ...base, hubId: 'cps' }, { ...base, hubId: 'sumiu' }],
      },
      () => ID,
    )
    expect(c.hubs.map((h) => h.id)).toEqual(['gru', 'cps'])
    expect(c.hubs[0]!.tableIds).toEqual([T1])
    expect(c.list.map((a) => a.hubId)).toEqual(['cps', 'gru'])
    // Inativo fica de fora da cotação; escolhido só ele.
    expect(hubsFor(c).map((h) => h.id)).toEqual(['gru'])
    expect(hubsFor(c, 'gru').map((h) => h.id)).toEqual(['gru'])
    expect(hubsFor(c, 'cps')).toEqual([])
  })
  it('vale pela filial, UF e cidade', () => {
    const [a] = cleanRedispatches({ list: [{ ...base, unitIds: [U1] }] }, () => ID).list
    expect(redispatchApplies(a!, [U1], 'PA', 'Belém')).toBe(true)
    expect(redispatchApplies(a!, ['outra'], 'PA', 'Belém')).toBe(false)
    expect(redispatchApplies(a!, [U1], 'SC', 'Maravilha')).toBe(false)
    const [b] = cleanRedispatches({ list: [{ ...base, cities: ['Belém/PA'] }] }, () => ID).list
    expect(redispatchApplies(b!, [U1], 'pa', 'BELEM')).toBe(true)
    expect(redispatchApplies(b!, [U1], 'PA', 'Santarém')).toBe(false)
  })
  it('1º trecho: % da nota ou o frete mínimo, o que for maior', () => {
    expect(leg1Value({ percent: 5, minValue: 162.9 }, 2000)).toBe(162.9)
    expect(leg1Value({ percent: 5, minValue: 162.9 }, 10_000)).toBe(500)
    expect(leg1Value({ percent: 5, minValue: null }, 1000)).toBe(50)
  })
  it('id da combinação no formato de UUID e estável', () => {
    const h = (s: string) => createHash('md5').update(s).digest('hex')
    const id = comboId(ID, C1, h)
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/)
    expect(comboId(ID, C1, h)).toBe(id)
    expect(comboId(ID, U1, h)).not.toBe(id)
  })
})

describe('1º trecho pela cotação da transportadora (tabela, API ou SSW)', () => {
  it('guarda o modo; sem % vale 0 na cotação e é descartado no acordo de %', () => {
    const c = cleanRedispatches({ hubs: [{ id: 'gru', ...hub }], list: [{ leg1CarrierId: C1, pricing: 'COTACAO' }, { leg1CarrierId: C1 }, { ...base, pricing: 'xx' }] }, () => ID)
    expect(c.list.map((a) => [a.pricing, a.percent])).toEqual([
      ['COTACAO', 0],
      ['PERCENT', 5],
    ])
  })
})
