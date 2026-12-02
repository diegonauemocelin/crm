import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '../src/fretes/catalogo'
import { calculate, isRedispatchCity, measure } from '../src/fretes/motor'

const note = 'Azul e-commerce\nRedespacho: Campos Verdes, Crixas'
const rule = { cepStart: 76510000, cepEnd: 76515999, uf: 'GO', city: null, weightMin: 2, weightMax: 3, deadlineDays: 8, restricted: false, values: { freight: 60 } }
const base = [{ code: 'FRETE', name: 'Frete peso', formula: '$freight$', condition: null, order: 1, active: true, inTax: true }]
const run = (components: typeof base, redispatch: boolean) => calculate(components as never, { ...DEFAULT_SETTINGS, icmsMode: 'NAO_INCIDE' }, { rule, by: 'CEP', exceeded: false, weightLimit: 3 } as never, { cargoValue: 200, personType: 'PF', measures: measure([], 2), redispatch })

describe('redespacho pela observação da transportadora', () => {
  it('acha a cidade na lista, sem acento e maiúscula', () => {
    expect(isRedispatchCity(note, 'Campos Verdes')).toBe(true)
    expect(isRedispatchCity(note, 'CRIXÁS')).toBe(true)
    expect(isRedispatchCity(note, 'Campos Belos')).toBe(false)
    expect(isRedispatchCity('Azul e-commerce', 'Campos Verdes')).toBe(false)
    expect(isRedispatchCity(null, 'Campos Verdes')).toBe(false)
  })

  it('avisa quando a tabela não tem taxa de redespacho; cobra quando tem', () => {
    expect(run(base, true).warnings.join(' ')).toMatch(/redespacho/)
    expect(run(base, false).warnings.join(' ')).not.toMatch(/redespacho/)
    const withFee = [...base, { code: 'REDESP', name: 'Redespacho', formula: '40', condition: '$is_redispatch$', order: 2, active: true, inTax: true }]
    const r = run(withFee, true)
    expect(r.total).toBe(100)
    expect(r.warnings.join(' ')).not.toMatch(/redespacho/)
    expect(run(withFee, false).total).toBe(60)
  })
})
