import { describe, expect, it } from 'vitest'
import { alfaBody, alfaKeyFor, parseAlfaQuote } from '../src/fretes/integracoes'
import { nfFromKey, parseAlfaTracking } from '../src/fretes/rastreio'

describe('Alfa Transportes: cotação', () => {
  it('monta o pedido (PJ, m³ e volumes) e lê o total e o prazo', () => {
    const b = alfaBody({ key: 'CHAVE', from: '89874000', to: '68510310', senderDoc: '01704079000134', recipientDoc: '24728374000196' }, { weightKg: 90, heightCm: 32, widthCm: 47, lengthCm: 72, value: 3967.8, cubicM3: 0.1083, count: 1 })
    expect(b).toMatchObject({ idr: 'CHAVE', cliTip: 1, cliCnpj: '24728374000196', cliCep: '68510310', merVlr: 3967.8, merPeso: 90, merM3: 0.1083, merVol: 1, cepRem: '89874000', cnpjRem: '01704079000134', modoJson: 1 })
    expect(alfaBody({ key: 'K', from: '1', to: '2', senderDoc: null, recipientDoc: '12345678901' }, { weightKg: 1, heightCm: 10, widthCm: 10, lengthCm: 10, value: 10 }).cliTip).toBe(2)
    const ok = { status: { numero: 1, descricao: 'COTACAO CONCLUIDA COM SUCESSO' }, cotacao: { emissao: { valoresCotacao: { valorTotal: 344.59 }, diasEntrega: '3 DIAS UTEIS' } } }
    expect(parseAlfaQuote(ok)).toMatchObject({ price: 344.59, deadlineDays: 3, error: null })
  })

  it('praça não atendida é erro; atendida por terceiro com valor vira aviso', () => {
    expect(parseAlfaQuote({ status: { numero: 15, descricao: 'PRACA DESTINO NAO ATENDIDA' } })).toMatchObject({ price: null, error: 'PRACA DESTINO NAO ATENDIDA' })
    const terc = parseAlfaQuote({ status: { numero: 14, descricao: 'PRACA DESTINO ATENDIDA POR TERCEIRO' }, cotacao: { emissao: { valoresCotacao: { valorTotal: 500 }, diasEntrega: '8 DIAS UTEIS' } } })
    expect(terc).toMatchObject({ price: 500, deadlineDays: 8, error: null })
    expect(terc.warning).toMatch(/terceiro/)
  })

  it('chave da filial ou a geral', () => {
    const c = { enabled: true, keyEnc: 'g', units: [{ unitId: 'u1', keyEnc: 'f1' }] }
    expect(alfaKeyFor(c, 'u1')).toEqual({ keyEnc: 'f1', unit: true })
    expect(alfaKeyFor(c, 'u2')).toEqual({ keyEnc: 'g', unit: false })
  })
})

describe('Alfa Transportes: rastreamento', () => {
  it('lê ocorrências, viagens e a entrega', () => {
    const r = parseAlfaTracking({
      status: 2,
      nome: 'RASTREAMENTO CONCLUIDO COM SUCESSO',
      dadosCte: { cidadeEntrega: 'LOANDA' },
      dadosEmbarque: [{ cidadeOrigem: 'RIBEIRAO PRETO', cidadeDestino: 'GOIANIA', horaSaida: '2025-08-07 -- 22:06', horaChegada: '2025-08-08 -- 14:21' }],
      dadosEntrega: { recebedorMercadoria: 'Fulano', dataEntrega: '2025-08-12 15:03:00' },
      ocorrenciasExtras: [{ dataOcorrencia: '07/08/2025 03:41', descricaoOcorrencia: 'PROCESSO DE TRANSPORTE INICIADO' }],
    })
    expect(r.found).toBe(true)
    expect(r.deliveredAt).toBe(new Date('2025-08-12T15:03:00-03:00').toISOString())
    expect(r.events[0]).toMatchObject({ occurrence: 'MERCADORIA ENTREGUE', receiver: 'Fulano' })
    expect(r.events.map((e) => e.occurrence)).toContain('SAIDA DE RIBEIRAO PRETO PARA GOIANIA')
    expect(parseAlfaTracking({ status: 9, nome: 'NOTA FISCAL NAO ENCONTRADA NESTE CNPJ.' })).toMatchObject({ found: false, message: 'NOTA FISCAL NAO ENCONTRADA NESTE CNPJ.' })
  })

  it('número da NF e CNPJ a partir da chave da NF-e', () => {
    expect(nfFromKey('42261201704079000134550010000123451000123456')).toEqual({ number: '12345', cnpj: '01704079000134' })
    expect(nfFromKey('123')).toBeNull()
  })
})
