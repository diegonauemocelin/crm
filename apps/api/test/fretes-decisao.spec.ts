import { describe, expect, it } from 'vitest'
import { decisionPanel, icmsGroup, kindOf, type DecisionFact } from '../src/fretes/decisao'

const f = (o: Partial<DecisionFact>): DecisionFact => ({
  month: '2026-11', roles: ['TOMADOR', 'REMETENTE'], ufIni: 'SC', ufFim: 'PR', carrier: 'A', total: 100, cargo: 1000, weight: 10,
  icmsValue: 12, icmsCst: '00', expected: 100, difference: 0, decision: null, approved: null, credit: null, contest: null, recStatus: 'CONCILIADO', ...o,
})

describe('painel de decisão dos fretes', () => {
  it('separa venda e compra pelo papel da empresa', () => {
    expect(kindOf(['TOMADOR', 'REMETENTE'])).toBe('venda')
    expect(kindOf(['TOMADOR', 'DESTINATARIO'])).toBe('compra')
    expect(kindOf(['TOMADOR'])).toBe('outro')
    expect(icmsGroup('60')).toBe('st')
    expect(icmsGroup('41')).toBe('isento')
  })

  it('soma frete, ICMS, economia e estados', () => {
    const p = decisionPanel([
      f({}),
      f({ ufFim: 'PR', total: 50, cargo: null, icmsValue: 6, roles: ['REMETENTE'] }),
      f({ roles: ['TOMADOR', 'DESTINATARIO'], ufIni: 'SP', ufFim: 'SC', total: 200, difference: 30, contest: 'ACEITA', credit: 30, decision: 'CONTESTADO' }),
      f({ ufFim: 'RS', total: 80, difference: 20, decision: 'APROVADO_COTADO', approved: 60 }),
      f({ ufFim: 'RS', total: 70, difference: 10, recStatus: 'DIVERGENTE', carrier: 'B' }),
    ])
    expect(p.venda.ctes).toBe(4)
    expect(p.compra.frete).toBe(200)
    expect(p.venda.pctCarga).toBe(8.33)
    expect(p.icms.total).toBe(54)
    expect(p.icms.pagoPelaEmpresa).toBe(48)
    // Crédito só do que a empresa é tomadora; o destacado nos CT-es pagos por outros fica à parte e fora da tabela.
    expect(p.icms.credito).toBe(48)
    expect(p.icms.semCredito).toBe(6)
    expect(p.icms.ctesSemCredito).toBe(1)
    expect(p.icms.grupos.reduce((t, g) => t + g.ctes, 0)).toBe(4)
    expect(p.economia.recuperado).toBe(30)
    expect(p.economia.pagoPeloCotado).toBe(20)
    expect(p.economia.realizada).toBe(50)
    expect(p.economia.acimaPendente).toBe(10)
    expect(p.ufVenda.map((u) => u.uf)).toEqual(['PR', 'RS'])
    expect(p.ufCompra[0]).toMatchObject({ uf: 'SP', ctes: 1 })
    expect(p.transportadoras[0]).toMatchObject({ name: 'A', ctes: 4 })
    expect(p.transportadoras.find((t) => t.name === 'B')?.divergentes).toBe(1)
  })
})
