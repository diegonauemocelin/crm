import { describe, expect, it } from 'vitest'
import { addBusinessDays, azulAwbBody, azulDims, azulLabels, azulNfe, cleanAzulEmission, DEFAULT_AZUL_EMISSION, parseAzulAwb, parseAzulUnits, partyProblems, withoutToken } from '../src/fretes/azul-etiqueta'

const KEY = '42261201704079000102550010000123451000123456'
const xml = `<?xml version="1.0" encoding="UTF-8"?><nfeProc><NFe><infNFe Id="NFe${KEY}" versao="4.00">
<ide><nNF>12345</nNF><serie>1</serie><dhEmi>2026-12-08T10:30:00-03:00</dhEmi></ide>
<emit><CNPJ>01704079000102</CNPJ><xNome>USAPARTS IMPORTADORA DE PECAS PARA TRATORES LTDA</xNome><enderEmit><xLgr>ROD BR 282</xLgr><nro>KM 606</nro><xBairro>INDUSTRIAL</xBairro><cMun>4210506</cMun><xMun>MARAVILHA</xMun><UF>SC</UF><CEP>89874000</CEP><fone>4936640888</fone></enderEmit><IE>255555555</IE></emit>
<dest><CNPJ>11222333000181</CNPJ><xNome>CLIENTE EXEMPLO LTDA</xNome><enderDest><xLgr>RUA EXEMPLO</xLgr><nro>123</nro><xCpl>SALA 4</xCpl><xBairro>CENTRO</xBairro><cMun>3550308</cMun><xMun>SAO PAULO</xMun><UF>SP</UF><CEP>01001000</CEP><fone>1100000000</fone></enderDest><IE>ISENTO</IE><email>compras@exemplo.com.br</email></dest>
<total><ICMSTot><vNF>1500.00</vNF></ICMSTot></total></infNFe></NFe></nfeProc>`

describe('fretes: minuta e etiqueta da Azul', () => {
  const nfe = azulNfe(xml)

  it('lê da NF-e a chave, o valor e os endereços completos de emitente e destinatário', () => {
    expect(nfe).toMatchObject({ key: KEY, number: '12345', value: 1500 })
    expect(nfe.dest).toMatchObject({ doc: '11222333000181', name: 'CLIENTE EXEMPLO LTDA', street: 'RUA EXEMPLO', number: '123', complement: 'SALA 4', district: 'CENTRO', city: 'SAO PAULO', ibge: '3550308', uf: 'SP', zip: '01001000', email: 'compras@exemplo.com.br' })
    expect(nfe.emit).toMatchObject({ doc: '01704079000102', ie: '255555555', number: 'KM 606' })
    expect(partyProblems(nfe.dest, 'Destinatário')).toEqual([])
    expect(partyProblems({ ...nfe.dest, district: '', zip: '123' }, 'Destinatário')).toEqual(['Destinatário: bairro', 'Destinatário: CEP'])
    expect(() => azulNfe('<x/>')).toThrow(/XML de uma NF-e/)
    expect(() => azulNfe('<!DOCTYPE x><infNFe/>')).toThrow(/DOCTYPE/)
  })

  it('pedido da minuta: conta corrente (PX), NF-e, embalagens, participantes e bases', () => {
    const b = azulAwbBody({
      token: 'T',
      nfe,
      payer: nfe.emit,
      service: 'EXPRESSO',
      originBase: 'XAP',
      destBase: 'SAO30',
      volumes: [{ quantity: 2, weight: 6.25, length: 10, width: 10, height: 10 }],
      pickup: false,
      orderNumber: '98765',
      note: null,
      cfg: { ...DEFAULT_AZUL_EMISSION, account: '01.704.079/0001-02' },
    })
    expect(b).toMatchObject({ Token: 'T', FormaPagamento: 'PX', ContaCorrente: '01704079000102', TipoEntrega: 'Domicilio', SiglaServico: 'EXPRESSO', UnidadeOrigemSigla: 'XAP', UnidadeDestinoSigla: 'SAO30', ProdutoNatureza: 'PEÇAS AUTOMOTIVAS', SeguroProprio: '0', CodigoManuseio: 'NOR', NumeroPedido: '98765', TaxaColeta: false })
    expect(b.ListaDocumentos[0]).toMatchObject({ TipoDocumento: 'NFe', ChaveAcesso: KEY, ValorTotal: 1500, DataEmissao: '2026-12-08 10:30:00.000' })
    // soma das medidas de no mínimo 45 cm
    expect(b.ListaEmbalagens[0]).toMatchObject({ ItemNumero: 1, Quantidade: 2, PesoRealUnitario: 6.25 })
    const e = b.ListaEmbalagens[0]!
    expect(e.Altura + e.Largura + e.Comprimento).toBe(45)
    expect(b.ListaParticipantes.map((p) => p.Tipo)).toEqual(['Destinatário', 'Emitente', 'Tomador'])
    expect(b.ListaParticipantes[0]!.Endereco).toMatchObject({ Cep: '01001000', MunicipioCodigoIbge: '3550308', Bairro: 'CENTRO' })
    // sem conta corrente no PP; o pedido guardado não leva o token
    const pp = azulAwbBody({ token: 'T', nfe, payer: nfe.emit, service: 'STANDARD', originBase: 'A1', destBase: 'B1', volumes: [{ quantity: 1, weight: 1, length: 30, width: 20, height: 10 }], pickup: true, cfg: { ...DEFAULT_AZUL_EMISSION, payment: 'PP', ownInsurance: true, policy: '0552100102', insurer: '1' } })
    expect(pp).not.toHaveProperty('ContaCorrente')
    expect(pp).toMatchObject({ SeguroProprio: '1', SeguroApolice: '0552100102', TaxaColeta: true })
    expect(withoutToken(pp)).not.toHaveProperty('Token')
  })

  it('resposta: número da minuta, unidades e etiquetas (uma por volume)', () => {
    expect(parseAzulAwb({ ErrorText: null, HasErrors: false, Value: '50112300' })).toBe('50112300')
    expect(parseAzulAwb({ ErrorText: 'Por favor, preencha os dados da Minuta.', HasErrors: true, Value: null })).toBeNull()
    expect(parseAzulUnits({ HasErrors: false, Value: [{ Base: 'CPQ01', Nome: 'CPQ01- JD DO TREVO / SP', Cidade: 'CAMPINAS', Estado: 'SP', CEP: ' 13040000', Servicos: 'ECOMM, EXPRESSO' }] })).toEqual([{ base: 'CPQ01', name: 'CPQ01- JD DO TREVO / SP', city: 'CAMPINAS', uf: 'SP', zip: '13040000', services: ['ECOMM', 'EXPRESSO'] }])
    const labels = azulLabels({ awb: '50112300', service: 'EXPRESSO', originBase: 'XAP', destBase: 'SAO30', volumes: [{ quantity: 2, weight: 6, length: 42, width: 29, height: 18 }, { quantity: 1, weight: 3, length: 20, width: 20, height: 20 }], handling: 'NOR', nfe, orderNumber: null, issuedAt: '2026-12-08', deliveryBy: '2026-12-11', homologation: true })
    expect(labels.map((l) => `${l.volume}/${l.volumes} ${l.realWeight} ${l.measures}`)).toEqual(['1/3 6 42x29x18 cm', '2/3 6 42x29x18 cm', '3/3 3 20x20x20 cm'])
    expect(labels[0]!.dest).toMatchObject({ name: 'CLIENTE EXEMPLO LTDA', street: 'RUA EXEMPLO, 123, SALA 4' })
    expect(azulDims({ quantity: 1, weight: 1, length: 0, width: 0, height: 0 })).toEqual({ h: 1, w: 1, l: 43 })
  })

  it('previsão em dias úteis e configuração da emissão', () => {
    expect(addBusinessDays(new Date('2026-12-11T12:00:00Z'), 1)).toBe('2026-12-14')
    const c = cleanAzulEmission({ payment: 'XX' as never, account: '01.704.079/0001-02', nature: 'peças automotivas', originBases: { '0b6a2f9e-1c2d-4e5f-8a9b-0c1d2e3f4a5b': 'xap', bad: 'X' } }, DEFAULT_AZUL_EMISSION)
    expect(c).toMatchObject({ payment: 'PX', account: '01704079000102', nature: 'PEÇAS AUTOMOTIVAS', originBases: { '0b6a2f9e-1c2d-4e5f-8a9b-0c1d2e3f4a5b': 'XAP' } })
  })
})
