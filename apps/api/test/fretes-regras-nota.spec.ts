import { describe, expect, it } from 'vitest'
import { bestCampaign, cleanCampaigns } from '../src/fretes/campanhas'
import { agreementExpected, agreementFor, agreementLabel, reconcileByAgreement } from '../src/fretes/regras-nota'

const Z = '11111111-1111-1111-1111-111111111111'
const U = '22222222-2222-2222-2222-222222222222'
let n = 0
const id = () => `00000000-0000-0000-0000-00000000000${++n}`
const list = cleanCampaigns(
  [
    { name: 'Zanotelli e Urbam 5% da NF', mode: 'ACORDO_CTE', value: 5, carrierIds: [Z, U] },
    { name: 'Urbam fixo SC', mode: 'ACORDO_CTE', agreementBase: 'VALOR', value: 80, carrierIds: [U], ufs: ['SC'], validateIn: ['CONFERENCIA'] },
  ],
  id,
)
const t = (carrierId: string, destUf = 'RS') => ({ carrierId, destUf, destCity: 'Porto Alegre', cargoValue: 2000, date: '2026-12-04' })

describe('acordo com a transportadora (campanha ACORDO_CTE)', () => {
  it('limpa a campanha com base e lugares', () => {
    expect(list[0]).toMatchObject({ mode: 'ACORDO_CTE', value: 5, agreementBase: 'PERCENT_NF', validateIn: ['CONCILIACAO', 'CONFERENCIA'] })
    expect(list[1]).toMatchObject({ agreementBase: 'VALOR', value: 80, validateIn: ['CONFERENCIA'] })
  })

  it('não entra na cotação', () => {
    expect(bestCampaign(list, t(Z), 300)).toBeNull()
  })

  it('escolhe o acordo pelo lugar e pelo destino (UF antes do geral)', () => {
    expect(agreementFor(list, t(Z), 'CONCILIACAO')?.name).toBe('Zanotelli e Urbam 5% da NF')
    expect(agreementFor(list, t(U, 'SC'), 'CONFERENCIA')?.name).toBe('Urbam fixo SC')
    expect(agreementFor(list, t(U, 'SC'), 'CONCILIACAO')?.name).toBe('Zanotelli e Urbam 5% da NF')
    expect(agreementFor(list, t('33333333-3333-3333-3333-333333333333'), 'CONCILIACAO')).toBeNull()
  })

  it('CT-e de 5% da NF confere; acima diverge; abaixo não bloqueia', () => {
    const z = list[0]!
    expect(agreementLabel(z)).toBe('5% da NF')
    expect(agreementExpected(z, 2000)).toBe(100)
    const tol = { value: 1, percent: 1 }
    expect(reconcileByAgreement(z, 2000, 'NF 1', 100.5, tol).status).toBe('CONCILIADO')
    const r = reconcileByAgreement(z, 2000, 'NF 1', 120, tol)
    expect(r.status).toBe('DIVERGENTE')
    expect(r.difference).toBe(20)
    expect(reconcileByAgreement(z, 2000, 'NF 1', 90, tol)).toMatchObject({ status: 'CONCILIADO', types: ['COBRADO_A_MENOR'] })
    expect(agreementExpected(list[1]!, 5000)).toBe(80)
    expect(agreementLabel(list[1]!)).toBe('R$ 80,00 por CT-e')
  })
})
