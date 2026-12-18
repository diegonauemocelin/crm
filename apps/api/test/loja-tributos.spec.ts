import { describe, expect, it } from 'vitest'
import { cleanTributos, DEFAULT_TRIBUTOS, splitTaxes, tributosLive, tributosScript } from '../src/loja-tributos/tributos'

describe('tributos na loja', () => {
  it('liga na data de início (meia-noite de Brasília) e só se estiver ativo', () => {
    const c = cleanTributos({})
    expect(c).toEqual(DEFAULT_TRIBUTOS)
    expect(tributosLive(c, new Date('2027-01-01T02:59:00Z'))).toBe(false)
    expect(tributosLive(c, new Date('2027-01-01T03:00:00Z'))).toBe(true)
    expect(tributosLive({ ...c, ativo: false }, new Date('2027-06-01T00:00:00Z'))).toBe(false)
    expect(cleanTributos({ cbs: '10,4', ibs: 0.1, inicio: 'x', aviso: '  ' })).toMatchObject({ cbs: 10.4, ibs: 0.1, inicio: '2027-01-01', aviso: DEFAULT_TRIBUTOS.aviso })
  })
  it('CBS e IBS como o ERP calcula na nota (base = valor − ICMS)', () => {
    // Nota 153.661: base 2.351,18 (valor 3.084,89 menos ICMS, DIFAL, PIS e Cofins = 23,7834%); CBS 0,90% e IBS 0,10%.
    const n = splitTaxes(3084.89, 0.9, 0.1, ((3084.89 - 2351.18) / 3084.89) * 100)
    expect(n.base).toBe(2351.18)
    expect(n.cbs).toBe(21.16)
    expect(n.ibs).toBe(2.35)
    const s = splitTaxes(1000, 10.4, 0.1, 17)
    expect(s).toEqual({ base: 830, cbs: 86.32, ibs: 0.83, total: 87.15, share: 8.72 })
    expect(splitTaxes(1000, 10.4, 0.1).total).toBe(105)
  })
  it('o código leva a data já decidida pelo CRM', () => {
    expect(tributosScript(DEFAULT_TRIBUTOS, false)).toContain('"live":false')
    expect(tributosScript(DEFAULT_TRIBUTOS, true)).toContain('"live":true')
  })
})
