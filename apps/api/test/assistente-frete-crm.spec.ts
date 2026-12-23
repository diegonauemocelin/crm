import { describe, expect, it } from 'vitest'
import { buildAnswer, crmFreightOptions } from '../src/assistente/frete'

const r = (carrierName: string, total: number, deadlineDays: number | null, extra: Record<string, unknown> = {}) => ({ status: 'OK', total, deadlineDays, carrierName, ...extra })

describe('Assistente ML: frete pela cotação do CRM', () => {
  const results = [
    r('Correios', 80, 6, { online: 'CORREIOS', quoteName: 'Correios · SEDEX' }),
    r('Correios', 45, 9, { online: 'CORREIOS', quoteName: 'Correios · PAC' }),
    r('J&T Express', 52, 7, { online: 'JT', quoteName: 'J&T Express · Standard' }),
    r('Rodonaves', 120, 3),
    r('Braspress', 70, 4, { campaign: { customerPrice: 0 } }),
    { status: 'SEM_COBERTURA', total: null, deadlineDays: null, carrierName: 'Alfa' },
  ]

  it('Correios e J&T (a mais barata de cada) e a mais rápida entre as outras, com o valor ao cliente', () => {
    expect(crmFreightOptions(results)).toEqual([
      { name: 'Correios PAC', price: 45, days: 9 },
      { name: 'J&T Express Standard', price: 52, days: 7 },
      { name: 'Rodonaves', price: 120, days: 3 },
    ])
  })

  it('sem Correios ou J&T, as vagas vão para as mais rápidas', () => {
    const o = crmFreightOptions(results.filter((x) => !String(x.carrierName).startsWith('J&T')))
    expect(o.map((x) => x.name)).toEqual(['Correios PAC', 'Rodonaves', 'Braspress'])
    expect(o[2]!.price).toBe(0)
  })

  it('monta a resposta com transportadora, valor e prazo', () => {
    const t = buildAnswer({ intro: 'Para o CEP {cep}, as opções de envio são:', outro: '' }, '89874000', crmFreightOptions(results))
    expect(t).toContain('Para o CEP 89874-000')
    expect(t).toContain('- Correios PAC: R$ 45,00, entrega em até 9 dias úteis')
  })
})
