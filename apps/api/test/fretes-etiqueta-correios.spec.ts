import { describe, expect, it } from 'vitest'
import { correiosMsg, labelFromNfe, labelProblems, pdfOf, prePostagemBody, prePostCodeFor, prePostItems, reciboOf } from '../src/fretes/etiqueta-correios'

const xml = `<?xml version="1.0"?><nfeProc><NFe><infNFe Id="NFe42261201704079000102550010001536611844602584"><ide><nNF>153661</nNF></ide>
<emit><CNPJ>01704079000102</CNPJ><xNome>USAPARTS IMPORTADORA DE PECAS</xNome><enderEmit><xLgr>RODOVIA BR 282 KM 606</xLgr><nro>SN</nro><xBairro>INDUSTRIAL</xBairro><xMun>MARAVILHA</xMun><UF>SC</UF><CEP>89874000</CEP><fone>4936640888</fone></enderEmit></emit>
<dest><CPF>12345678909</CPF><xNome>CLIENTE TESTE DA SILVA</xNome><enderDest><xLgr>RUA PIONEIRA GENOVEVA GIUNTA</xLgr><nro>736</nro><xCpl>CASA</xCpl><xBairro>PARQUE TARUMA</xBairro><xMun>MARINGA</xMun><UF>PR</UF><CEP>87053680</CEP><fone>44998235335</fone></enderDest><email>cliente@exemplo.com</email></dest>
<det nItem="1"><prod><xProd>ATUADOR MOTOR PASSO</xProd><qCom>1.0000</qCom><vUnCom>3084.89</vUnCom></prod></det>
<total><ICMSTot><vNF>3185.15</vNF></ICMSTot></total><transp><vol><qVol>1</qVol><pesoB>3.200</pesoB></vol></transp></infNFe></NFe></nfeProc>`

describe('etiqueta dos Correios pela NF-e', () => {
  it('lê remetente, destinatário, peso, valor e itens', () => {
    const n = labelFromNfe(xml)
    expect(n).toMatchObject({ key: '42261201704079000102550010001536611844602584', number: '153661', value: 3185.15, weightKg: 3.2 })
    expect(n.sender.endereco).toMatchObject({ numero: 'S/N', cidade: 'MARAVILHA', uf: 'SC', cep: '89874000' })
    expect(n.recipient).toMatchObject({ nome: 'CLIENTE TESTE DA SILVA', doc: '12345678909', fone: '44998235335', email: 'cliente@exemplo.com' })
    expect(n.items).toEqual([{ conteudo: 'ATUADOR MOTOR PASSO', quantidade: 1, valor: 3084.89 }])
    expect(() => labelFromNfe('<x/>')).toThrow('XML de uma NF-e')
  })
  it('monta a pré-postagem e aponta o que falta', () => {
    const n = labelFromNfe(xml)
    expect(labelProblems(n, { weightKg: 3.2, length: null, width: null, height: null, service: '03298' })).toEqual(['Informe as medidas da caixa.'])
    const b = prePostagemBody(n, { service: '03298', weightKg: 3.2, length: 30.4, width: 20, height: 15 })
    expect(b).toMatchObject({ codigoServico: '03298', chaveNFe: n.key, numeroNotaFiscal: '153661', pesoInformado: '3200', codigoFormatoObjetoInformado: '2', comprimentoInformado: '30', cienteObjetoNaoProibido: '1' })
    expect(b.destinatario).toMatchObject({ cpfCnpj: '12345678909', dddCelular: '44', celular: '998235335', endereco: { complemento: 'CASA', regiao: 'PR' } })
    expect(b.remetente).toMatchObject({ dddTelefone: '49', telefone: '36640888' })
    expect(b.itensDeclaracaoConteudo).toEqual([{ conteudo: 'ATUADOR MOTOR PASSO', quantidade: '1', valor: '3084.89' }])
  })
  it('local de entrega da nota: padrão da etiqueta, com troca pelo operador', () => {
    const withEntrega = xml.replace('<det ', '<entrega><CPF>12345678909</CPF><xNome>CLIENTE TESTE DA SILVA</xNome><xLgr>RUA JOSE CARLOS MUFATTO</xLgr><nro>1924</nro><xCpl>EXPRESSO SAO MIGUEL</xCpl><xBairro>JARDIM RIVIERA</xBairro><xMun>CAMBE</xMun><UF>PR</UF><CEP>86187025</CEP></entrega><det ')
    const n = labelFromNfe(withEntrega)
    expect(n.useDelivery).toBe(true)
    expect(n.delivery).toMatchObject({ nome: 'CLIENTE TESTE DA SILVA', fone: '44998235335', endereco: { cidade: 'CAMBE', cep: '86187025', complemento: 'EXPRESSO SAO MIGUEL' } })
    expect(prePostagemBody(n, { service: '03298', weightKg: 3, length: 30, width: 20, height: 15 }).destinatario.endereco).toMatchObject({ cidade: 'CAMBE', cep: '86187025' })
    expect(prePostagemBody({ ...n, useDelivery: false }, { service: '03298', weightKg: 3, length: 30, width: 20, height: 15 }).destinatario.endereco).toMatchObject({ cidade: 'MARINGA' })
    expect(labelFromNfe(xml)).toMatchObject({ delivery: null, useDelivery: false })
  })
  it('acha o código da nota nas pré-postagens do contrato', () => {
    const key = '42261201704079000102550010001535541591980184'
    const p = prePostItems({
      itens: [
        { codigoObjeto: 'AP930926702BR', chaveNFe: key, statusAtual: 3, destinatario: { cpfCnpj: '46190218000157' } },
        { codigoObjeto: 'AP000000001BR', numeroNotaFiscal: '000153444', statusAtual: 2, destinatario: { cpfCnpj: '15.357.089/0001-15' } },
        { codigoObjeto: 'AP000000002BR', chaveNFe: '42261201704079000102550010001530000000000000', statusAtual: 5 },
      ],
      page: { next: true },
    })
    expect(p.next).toBe(true)
    expect(p.items).toHaveLength(2)
    expect(prePostCodeFor(p.items, { key, number: '153554', doc: null })).toBe('AP930926702BR')
    expect(prePostCodeFor(p.items, { key: null, number: '153444', doc: '15357089000115' })).toBe('AP000000001BR')
    expect(prePostCodeFor(p.items, { key: null, number: '153444', doc: '00000000000000' })).toBeNull()
  })
  it('recibo, PDF e erro nas respostas', () => {
    expect(reciboOf({ idRecibo: 'abc' })).toBe('abc')
    expect(pdfOf({ nome: 'x.pdf', dados: 'JVBERi0xLjQK' })).toBe('JVBERi0xLjQK')
    expect(pdfOf({ dados: 'abc' })).toBeNull()
    expect(correiosMsg({ msgs: ['CEP inválido'] }, 400)).toBe('CEP inválido')
    expect(correiosMsg(null, 500)).toBe('HTTP 500')
  })
})

describe('rastreio dos Correios (SRO)', () => {
  it('eventos e entrega', async () => {
    const { isCorreiosCode, parseCorreiosTracking } = await import('../src/fretes/etiqueta-correios')
    expect(isCorreiosCode('ab123456789br')).toBe(true)
    expect(isCorreiosCode('123')).toBe(false)
    const r = parseCorreiosTracking({ objetos: [{ codObjeto: 'AB123456789BR', eventos: [
      { codigo: 'PO', tipo: '01', dtHrCriado: '2026-12-18T10:00:00', descricao: 'Objeto postado', unidade: { nome: 'AC MARAVILHA', endereco: { cidade: 'MARAVILHA', uf: 'SC' } } },
      { codigo: 'BDE', tipo: '01', dtHrCriado: '2026-12-21T15:30:00', descricao: 'Objeto entregue ao destinatário', unidade: { endereco: { cidade: 'MARINGA', uf: 'PR' } }, recebedor: { nome: 'FULANO' } },
    ] }] })
    expect(r.found).toBe(true)
    expect(r.events[0]).toMatchObject({ occurrence: 'Objeto entregue ao destinatário', city: 'MARINGA/PR', kind: 'ENTREGUE', receiver: 'FULANO' })
    expect(r.deliveredAt).toBe('2026-12-21T15:30:00')
    expect(parseCorreiosTracking({ objetos: [{ mensagem: 'SRO-020: Objeto não encontrado' }] })).toMatchObject({ found: false, message: 'SRO-020: Objeto não encontrado' })
  })
})
