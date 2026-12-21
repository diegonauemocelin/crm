import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { labelFromNfe, labelTarget } from '../src/fretes/etiqueta-correios'
import { isJtCarrier, isJtCode, jtCustomerDigest, jtHeaderDigest, jtOrderBody, jtOrderResult, jtProblems, jtQuoteBody, jtRequest, parseJtQuote, parseJtTracking } from '../src/fretes/jt'

const xml = `<?xml version="1.0"?><nfeProc><NFe><infNFe Id="NFe42261201704079000102550010001538031591980184"><ide><serie>1</serie><nNF>153803</nNF><dhEmi>2026-12-17T14:58:21-03:00</dhEmi></ide>
<emit><CNPJ>01704079000102</CNPJ><xNome>EMPRESA TESTE LTDA</xNome><enderEmit><xLgr>RODOVIA BR 282 KM 606</xLgr><nro>SN</nro><xBairro>INDUSTRIAL</xBairro><xMun>MARAVILHA</xMun><UF>SC</UF><CEP>89874000</CEP><fone>4936640888</fone></enderEmit><IE>253463106</IE></emit>
<dest><CPF>12345678909</CPF><xNome>CLIENTE TESTE</xNome><enderDest><xLgr>RUA A</xLgr><nro>125</nro><xBairro>CENTRO</xBairro><xMun>SAO JERONIMO DA SERRA</xMun><UF>PR</UF><CEP>86270001</CEP><fone>43991692602</fone></enderDest></dest>
<entrega><CPF>12345678909</CPF><xNome>CLIENTE TESTE</xNome><xLgr>RUA B</xLgr><nro>1924</nro><xCpl>TRANSPORTADORA</xCpl><xBairro>JARDIM</xBairro><xMun>CAMBE</xMun><UF>PR</UF><CEP>86187025</CEP></entrega>
<det nItem="1"><prod><xProd>DENTE CENTRAL</xProd><qCom>1.0000</qCom><vUnCom>77.55</vUnCom></prod></det>
<total><ICMSTot><vNF>77.55</vNF></ICMSTot></total><transp><vol><qVol>1</qVol><pesoB>3.200</pesoB></vol></transp></infNFe></NFe></nfeProc>`

const md5b64 = (s: string) => createHash('md5').update(s).digest('base64')

describe('J&T Express', () => {
  it('assinaturas do cabeçalho e do cliente (como na documentação)', () => {
    expect(jtHeaderDigest('{"a":1}', 'k')).toBe(md5b64('{"a":1}k'))
    const secret = createHash('md5').update('H5CD3zE6jadada236t2').digest('hex').toUpperCase()
    expect(jtCustomerDigest('J0086474299', 'H5CD3zE6', 'pk')).toBe(md5b64(`J0086474299${secret}pk`))
    const r = jtRequest({ a: 1 }, { apiAccount: '123', privateKey: 'k', now: 5 })
    expect(r.headers).toMatchObject({ apiAccount: '123', digest: md5b64('{"a":1}k'), timestamp: '5' })
    expect(new URLSearchParams(r.body).get('bizContent')).toBe('{"a":1}')
  })

  it('cotação: frete com seguro, prazo e CEP sem atendimento', () => {
    const body = jtQuoteBody({ customerCode: 'C', digest: 'D', serviceType: '01' }, '89874000', '01010000', { weightKg: 45, heightCm: 1, widthCm: 1, lengthCm: 1, value: 100 }, 'EZ')
    expect(body).toMatchObject({ productTypeCode: 'EZ', weight: '30', insuredAmount: '100.00', originZipCode: '89874000' })
    expect(parseJtQuote({ code: '1', data: { cost: '20.5', riskPremiumWaybillFee: '22.1', aging: 4 } }, 'EZ')).toMatchObject({ source: 'JT', price: 22.1, deadlineDays: 4, error: null })
    expect(parseJtQuote({ code: '1', data: { cost: '0', aging: 0 } }, 'EZ').error).toMatch(/não devolveu frete/)
    expect(parseJtQuote({ code: '145003030', msg: 'Headers签名失败' }, 'EZ').error).toMatch(/145003030/)
  })

  it('pedido com a NF-e para o local de entrega, com IE, série e data', () => {
    const n = labelFromNfe(xml)
    expect(n).toMatchObject({ series: '1', issuedAt: '2026-12-17 14:58:21' })
    expect(n.sender.ie).toBe('253463106')
    const t = labelTarget(n)
    expect(jtProblems(n, t)).toEqual([])
    const b = jtOrderBody({ customerCode: 'C', digest: 'D', serviceType: '01' }, n, t, { orderId: 'CRM1-NF153803', type: 'EZ', weightKg: 3.2, length: 30.4, width: 20, height: 15 })
    expect(b).toMatchObject({ txlogisticId: 'CRM1-NF153803', expressType: 'EZ', orderType: '2', payType: 'PP_PM', weight: '3.2', length: 30, invoiceNumber: '153803', invoiceSerialNumber: '1', invoiceMoney: '77.55', taxCode: '01704079000102', invoiceAccessKey: n.key, documentNumber: '153803', invoiceType: 'NFe' })
    expect(b.receiver).toMatchObject({ city: 'CAMBE', postCode: '86187025', streetNumber: '1924', mobile: '43991692602' })
    expect(b.sender).toMatchObject({ ieNumber: '253463106', taxNumber: '01704079000102', company: 'EMPRESA TESTE LTDA' })
    expect(jtOrderResult({ code: '1', data: { sortingCode: 'SP002', orderList: [{ billCode: 'U88030070945065' }] } })).toEqual({ ok: true, billCode: 'U88030070945065', sortingCode: 'SP002' })
    expect(jtOrderResult({ code: '0', msg: 'falhou' })).toMatchObject({ ok: false })
  })

  it('rastreio pela chave e reconhecimento da transportadora', () => {
    const r = parseJtTracking({
      code: '1',
      data: [{ billCode: 'U1', details: [{ scanTime: '2026-12-20 09:00:00', desc: 'Coletado', scanCode: '10', scanType: 'x' }, { scanTime: '2026-12-22 15:30:00', desc: 'Entregue', scanCode: '100', signer: 'MARIA', scanNetworkCity: 'Cambe', scanNetworkProvince: 'PR' }] }],
    })
    expect(r.found).toBe(true)
    expect(r.events[0]).toMatchObject({ occurrence: 'Entregue', kind: 'ENTREGUE', receiver: 'MARIA', city: 'Cambe/PR', at: '2026-12-22T15:30:00-03:00' })
    expect(r.deliveredAt).toBe('2026-12-22T15:30:00-03:00')
    expect(parseJtTracking({ code: '1', data: [{ billCode: 'U1', details: [] }] }).message).toMatch(/sem eventos/)
    expect(isJtCarrier('J&T Express')).toBe(true)
    expect(isJtCarrier('JT EXPRESS BRASIL')).toBe(true)
    expect(isJtCarrier('Jadlog')).toBe(false)
    expect(isJtCode('U88030070945065')).toBe(true)
    expect(isJtCode('AB123456789BR')).toBe(false)
  })
})
