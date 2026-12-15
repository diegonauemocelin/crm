import { describe, expect, it } from 'vitest'
import { cteReformTotals, dayOf, nfeReformTotals, parseIbsCbs, reformaVigente, reformCharged } from '../src/fiscal/reforma'

const ITEM = `<imposto><ICMS><ICMS00><vICMS>12.00</vICMS></ICMS00></ICMS>
<IBSCBS><CST>000</CST><cClassTrib>000001</cClassTrib><gIBSCBS><vBC>100.00</vBC>
<gIBSUF><pIBSUF>0.05</pIBSUF><vIBSUF>0.05</vIBSUF></gIBSUF><gIBSMun><pIBSMun>0.05</pIBSMun><vIBSMun>0.05</vIBSMun></gIBSMun>
<vIBS>0.10</vIBS><gCBS><pCBS>8.80</pCBS><vCBS>8.80</vCBS></gCBS></gIBSCBS></IBSCBS></imposto>`

describe('reforma tributária (LC 214/2025)', () => {
  it('cobrança a partir de 01/01/2027, no horário de Brasília', () => {
    expect(reformaVigente('2026-12-31T23:30:00-03:00')).toBe(false)
    expect(reformaVigente('2027-01-01T00:10:00-03:00')).toBe(true)
    expect(reformaVigente('2027-01-01')).toBe(true)
    expect(reformaVigente(null)).toBe(false)
    expect(dayOf('2027-01-01T02:00:00Z')).toBe('2026-12-31')
  })

  it('grupo IBSCBS do item', () => {
    expect(parseIbsCbs(ITEM)).toMatchObject({ cst: '000', cClassTrib: '000001', base: 100, ibsUf: 0.05, ibsMun: 0.05, ibs: 0.1, cbsRate: 8.8, cbs: 8.8, is: null })
    expect(parseIbsCbs('<imposto><ICMS/></imposto>')).toBeNull()
  })

  it('totais da NF-e e do CT-e', () => {
    const tot = '<total><ICMSTot><vNF>120.00</vNF></ICMSTot><IBSCBSTot><vBCIBSCBS>100.00</vBCIBSCBS><gIBS><gIBSUF><vIBSUF>0.05</vIBSUF></gIBSUF><gIBSMun><vIBSMun>0.05</vIBSMun></gIBSMun><vIBS>0.10</vIBS></gIBS><gCBS><vCBS>8.80</vCBS></gCBS></IBSCBSTot><vNFTot>128.90</vNFTot></total>'
    expect(nfeReformTotals(tot)).toEqual({ base: 100, ibsUf: 0.05, ibsMun: 0.05, ibs: 0.1, cbs: 8.8, is: null, docTotal: 128.9 })
    expect(nfeReformTotals('<total><ICMSTot/></total>')).toBeNull()
    const imp = '<imp><ICMS/>' + ITEM.replace(/<\/?imposto>/g, '') + '<vTotDFe>108.90</vTotDFe></imp>'
    expect(cteReformTotals(imp)).toMatchObject({ ibs: 0.1, cbs: 8.8, docTotal: 108.9 })
  })

  it('CT-e: tributo cobrado por fora só a partir de 2027 e quando o total passa do serviço', () => {
    const r = { base: 100, ibsUf: 0.05, ibsMun: 0.05, ibs: 0.1, cbs: 8.8, is: null, docTotal: 108.9 }
    expect(reformCharged(r, 100, '2026-11-10T10:00:00-03:00')).toBeNull()
    expect(reformCharged(r, 100, '2027-02-10T10:00:00-03:00')).toEqual({ cbs: 8.8, ibs: 0.1, is: 0, extra: 8.9 })
    expect(reformCharged({ ...r, docTotal: 100 }, 100, '2027-02-10')).toBeNull()
  })
})

describe('alíquotas de referência por período', () => {
  it('2026 teste, 2027 IBS 0,05 + 0,05 e CBS pendente', async () => {
    const { aliquotasEm } = await import('../src/fiscal/reforma')
    expect(aliquotasEm('2026-06-01')).toMatchObject({ cbs: 0.9, ibsUf: 0.1 })
    expect(aliquotasEm('2027-03-01')).toMatchObject({ cbs: 10.4, ibsUf: 0.05, ibsMun: 0.05 })
    expect(aliquotasEm('2028-03-01')).toMatchObject({ cbs: null })
    expect(aliquotasEm('2035-01-01')).toBeNull()
  })
})

describe('frete: CBS/IBS por fora só a partir de 01/01/2027', () => {
  it('2026 não muda; 2027 soma CBS 10,4% e IBS; 2028 avisa a CBS pendente; tabela "já inclui" não soma', async () => {
    const { DEFAULT_COMPONENTS, DEFAULT_SETTINGS } = await import('../src/fretes/catalogo')
    const { calculate, measure } = await import('../src/fretes/motor')
    const rule = { cepStart: null, cepEnd: null, uf: 'SP', city: null, weightMin: 0, weightMax: null, deadlineDays: null, restricted: false, values: { freight: 100 } }
    const run = (quoteDate: string, reformMode?: 'AUTO' | 'INCLUSO') =>
      calculate(DEFAULT_COMPONENTS, { ...DEFAULT_SETTINGS, icmsMode: 'NAO_INCIDE', reformMode }, { rule, by: 'UF', exceeded: false, weightLimit: 30 }, { cargoValue: 1000, personType: 'PJ', measures: measure([], 5), quoteDate })
    expect(run('2026-12-31').total).toBe(100)
    const y27 = run('2027-01-01')
    expect(y27.components.find((c) => c.code === 'IBS')?.value).toBe(0.1)
    expect(y27.components.find((c) => c.code === 'CBS')?.value).toBe(10.4)
    expect(y27.total).toBe(110.5)
    expect(y27.warnings.join(' ')).not.toMatch(/CBS não calculada/)
    expect(run('2027-01-01', 'INCLUSO').total).toBe(100)
    const y28 = run('2028-01-01')
    expect(y28.components.find((c) => c.code === 'CBS')).toBeUndefined()
    expect(y28.warnings.join(' ')).toMatch(/CBS não calculada/)
  })
})
