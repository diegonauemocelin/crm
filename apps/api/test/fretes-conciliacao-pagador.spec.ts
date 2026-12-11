import { describe, expect, it } from 'vitest'
import { payerRoute } from '../src/fretes/conciliacao'

const units = [
  { id: 'mar', cnpj: '01704079000102', city: 'Maravilha', state: 'SC', zip: '89874000' },
  { id: 'ita', cnpj: '01704079000447', city: 'Itajaí', state: 'SC', zip: '88316002' },
]
const base = { senderDoc: '01704079000447', cityIni: 'ITAJAI', ufIni: 'SC', cityFim: 'MARAVILHA', ufFim: 'SC' }

describe('payerRoute (recebido a pagar)', () => {
  it('filial de destino paga: tabela dela, rota até a cidade de origem', () => {
    const r = payerRoute({ ...base, cityIni: 'Itajaí', tomadorDoc: '01704079000102' }, units)
    expect(r).toMatchObject({ payer: { id: 'mar' }, destZip: '88316002', destCity: 'Itajaí', destUf: 'SC' })
    expect(payerRoute({ ...base, tomadorDoc: '01704079000102' }, units)?.payer.id).toBe('mar')
  })
  it('quem envia paga (CIF) ou o tomador não é filial: regra normal', () => {
    expect(payerRoute({ ...base, tomadorDoc: '01704079000447' }, units)).toBeNull()
    expect(payerRoute({ ...base, tomadorDoc: '99999999000199' }, units)).toBeNull()
  })
  it('sem CEP da filial de origem: regra normal', () => {
    expect(payerRoute({ ...base, cityIni: 'Itajaí', tomadorDoc: '01704079000102' }, [units[0]!, { ...units[1]!, zip: null }])).toBeNull()
  })
})
