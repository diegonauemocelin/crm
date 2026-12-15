import { describe, expect, it } from 'vitest'
import { azulBody, azulError, onlineIntegrationFor, packageOf, parseAzulQuote, parseAzulToken } from '../src/fretes/integracoes'

describe('fretes: cotação online da Azul Cargo (Integração Fácil)', () => {
  it('token: Value quando HasErrors é false', () => {
    expect(parseAzulToken({ ErrorText: null, HasErrors: false, Value: '5B2144EA3C3149F6B1565F0463876BA6' })).toBe('5B2144EA3C3149F6B1565F0463876BA6')
    expect(parseAzulToken({ ErrorText: 'Usuário inválido', HasErrors: true, Value: '' })).toBeNull()
    expect(azulError({ ErrorText: 'Token inválido.', HasErrors: true, Value: null })).toBe('Token inválido.')
  })

  it('pedido: CEPs só com números, peso real, medidas com soma mínima de 45 cm, entrega no domicílio', () => {
    const p = packageOf({ realWeight: 12.5, volumes: [{ quantity: 1, height: 10, width: 10, length: 10 }] }, 1500)
    const b = azulBody({ token: 'T', from: '89874-000', to: '05766-310' }, p, { pickup: false, cubageFactor: 0 })
    expect(b).toMatchObject({ Token: 'T', CEPOrigem: '89874000', CEPDestino: '05766310', PesoReal: 12.5, PesoCubado: 12.5, ValorTotal: 1500, TipoEntrega: 'DOMICILIO', TaxaColeta: false, Coleta: false, Volume: 1 })
    const it0 = b.Itens[0]!
    expect(it0.Altura + it0.Largura + it0.Comprimento).toBeGreaterThanOrEqual(45)
    // com fator de cubagem: peso cubado pelas medidas (m³ × kg/m³)
    const c = azulBody({ token: 'T', from: '1', to: '2' }, { weightKg: 5, heightCm: 50, widthCm: 40, lengthCm: 30, value: 100 }, { pickup: true, cubageFactor: 166.7 })
    expect(c.PesoCubado).toBeCloseTo(0.06 * 166.7, 2)
    expect(c).toMatchObject({ TaxaColeta: true, Coleta: true })
  })

  it('resposta: um preço por serviço, prazo (Premium sem prazo) e filtro pelos serviços escolhidos', () => {
    const body = {
      ErrorText: null,
      HasErrors: false,
      Value: [
        { ID_Cotacao: 0, NomeServico: 'EXPRESSO', PesoTaxado: 688.02, Prazo: 5, Total: 996.9, Frete: 688.02 },
        { ID_Cotacao: 0, NomeServico: 'STANDARD', PesoTaxado: 435, Prazo: 8, Total: 807.44, Frete: 435 },
        { ID_Cotacao: 0, NomeServico: 'PREMIUM', Prazo: null, Total: 1200 },
      ],
    }
    const all = parseAzulQuote(body)
    expect(all.map((q) => [q.service, q.price, q.deadlineDays])).toEqual([
      ['EXPRESSO', 996.9, 5],
      ['STANDARD', 807.44, 8],
      ['PREMIUM', 1200, null],
    ])
    expect(all[0]).toMatchObject({ source: 'AZUL', carrier: 'Azul Cargo', error: null })
    expect(parseAzulQuote(body, ['standard']).map((q) => q.service)).toEqual(['STANDARD'])
    expect(parseAzulQuote({ HasErrors: false, Value: [{ NomeServico: 'ECOMM', Total: 0 }] })[0]).toMatchObject({ price: null, error: 'Sem preço para este serviço.' })
    expect(parseAzulQuote(null)).toEqual([])
  })

  it('CT-e da Azul segue conferido pela tabela (a integração não aprova o CT-e sozinha)', () => {
    expect(onlineIntegrationFor({ azul: { enabled: true, email: 'a', passwordEnc: 'x', sandbox: false, pickup: false, services: [], cubageFactor: 0 } }, 'AZUL LINHAS AEREAS BRASILEIRAS S.A.')).toBeNull()
  })
})

describe('fretes: Braspress com login por filial', () => {
  it('usa o login da filial (com senha); sem ele, o geral', async () => {
    const { braspressLoginFor } = await import('../src/fretes/integracoes')
    const c = { enabled: true, user: 'GERAL', passwordEnc: 'g', modal: 'R' as const, units: [{ unitId: 'u1', user: 'F1_PRD', passwordEnc: 'f1' }, { unitId: 'u2', user: 'F2_PRD', passwordEnc: null }] }
    expect(braspressLoginFor(c, 'u1')).toEqual({ user: 'F1_PRD', passwordEnc: 'f1', unit: true })
    expect(braspressLoginFor(c, 'u2')).toEqual({ user: 'GERAL', passwordEnc: 'g', unit: false })
    expect(braspressLoginFor(c, null)).toMatchObject({ user: 'GERAL', unit: false })
    expect(braspressLoginFor({ ...c, units: undefined }, 'u1')).toMatchObject({ user: 'GERAL' })
  })
})

describe('fretes: conferência do CT-e da Azul pela recotação na API', () => {
  it('escolhe o serviço mais perto do cobrado e soma o deslocamento cadastrado', async () => {
    const { azulExpected, isDisplacement, isAzulCarrier } = await import('../src/fretes/integracoes')
    expect(isDisplacement('DS/DESLOCAMENTO')).toBe(true)
    expect(isDisplacement('FRETE')).toBe(false)
    const quotes = [{ service: 'EXPRESSO', price: 95.1 }, { service: 'STANDARD', price: 74.2 }, { service: 'ECOMM', price: null }]
    expect(azulExpected(quotes, 121.63, 45, 45)).toEqual({ service: 'STANDARD', price: 74.2, displacement: 45, total: 119.2 })
    expect(azulExpected(quotes, 80, 0, 45)).toMatchObject({ service: 'STANDARD', displacement: 0, total: 74.2 })
    expect(azulExpected([], 80, 0, 45)).toBeNull()
    const cfg = { azul: { enabled: true, email: 'a', passwordEnc: 'x', sandbox: false, pickup: false, services: [], cubageFactor: 0 } }
    expect(isAzulCarrier(cfg, 'AZUL LINHAS AEREAS BRASILEIRAS SA')).toBe(true)
    expect(isAzulCarrier(cfg, 'Braspress')).toBe(false)
    expect(isAzulCarrier({ azul: { ...cfg.azul, enabled: false } }, 'AZUL')).toBe(false)
  })
})
