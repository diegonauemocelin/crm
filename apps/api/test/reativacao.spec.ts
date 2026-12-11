import { describe, expect, it } from 'vitest'
import { brNumber, fillText, htmlTable, isAutoReply, isOptOut, reactivationLimits, startOfDayBr, isLandline, matchSeller, membersCsv, memberStatus, nextBusinessTime, parseSheet } from '../src/reativacao/reativacao'

const TCAR = `<html><body><table>
<tr><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td>Medidas</td></tr>
<tr><td>Vendedor</td><td>Código Cliente</td><td>Nome</td><td>Estado</td><td>Data Cadastro</td><td>Data Ult.Venda</td><td>Ramo cliente</td><td>Contagem</td><td>Qtd.Dia Ultima Venda</td><td>Faturamento 90 Dias</td><td>Faturamento 180 Dias</td><td>Faturamento 270 Dias</td><td>Faturamento 360 Dias</td></tr>
<tr><td rowspan="2">ANA PAULA SOUZA</td><td>1234</td><td>OFICINA TESTE</td><td>SC</td><td>01/02/2020</td><td>10/08/2026</td><td>CONSUMIDOR</td><td>1</td><td>120</td><td>0</td><td>0</td><td>0</td><td>1.234,56</td></tr>
<tr><td>5678</td><td>JOSE DA SILVA</td><td>PR</td><td>05/05/2021</td><td>01/07/2026</td><td>CONSUMIDOR</td><td>1</td><td>150</td><td>0</td><td>0</td><td>0</td><td>800</td></tr>
<tr><td>Total</td><td>Total</td><td></td></tr>
</table></body></html>`

describe('reativação: planilha do ERP', () => {
  it('lê o .xls em HTML da Tcar, com o vendedor agrupado (rowspan) e a linha de total ignorada', () => {
    const r = parseSheet(htmlTable(TCAR))
    expect(r.missing).toEqual([])
    expect(r.rows).toHaveLength(2)
    expect(r.rows[1]).toMatchObject({ code: '5678', name: 'JOSE DA SILVA', seller: 'ANA PAULA SOUZA', state: 'PR', lastSaleAt: '2026-07-01', revenue360: 800, phone: null })
    expect(r.rows[0]!.revenue360).toBe(1234.56)
  })

  it('lê a coluna de telefone quando vem, e separa os inválidos', () => {
    const r = parseSheet([['Código Cliente', 'Nome', 'Celular'], ['1', 'A', '(49) 99999-0000'], ['2', 'B', '123']])
    expect(r.rows[0]!.phone).toBe('+5549999990000')
    expect(r.rows[1]).toMatchObject({ phone: null, badPhone: '123' })
  })

  it('números e vendedor', () => {
    expect(brNumber('1.234,5')).toBe(1234.5)
    expect(brNumber('')).toBeNull()
    const sellers = [{ id: '1', name: 'Ana Paula Souza' }, { id: '2', name: 'Rafael Simonetti' }]
    expect(matchSeller(sellers, 'ANA PAULA SOUZA')?.id).toBe('1')
    expect(matchSeller(sellers, 'RAFAEL L SIMONETTI')?.id).toBe('2')
    expect(matchSeller(sellers, 'Outro')).toBeNull()
  })
})

describe('reativação: situação, horário e texto', () => {
  it('situação do cliente', () => {
    const at = new Date()
    expect(memberStatus({ phone: null, firstSentAt: null, respondedAt: null, recordId: null })).toBe('SEM_TELEFONE')
    expect(memberStatus({ phone: '+5549999990000', firstSentAt: null, respondedAt: null, recordId: null })).toBe('NAO_ENVIADO')
    expect(memberStatus({ phone: '+5549999990000', firstSentAt: at, respondedAt: null, recordId: null })).toBe('ENVIADO')
    expect(memberStatus({ phone: '+5549999990000', firstSentAt: at, respondedAt: at, recordId: null })).toBe('RESPONDEU')
    expect(memberStatus({ phone: '+5549999990000', firstSentAt: at, respondedAt: at, recordId: 'r', sold: true })).toBe('VENDEU')
    expect(memberStatus({ phone: '+5549999990000', firstSentAt: at, respondedAt: at, recordId: 'r', lost: true })).toBe('PERDEU')
    expect(memberStatus({ phone: '+5549999990000', firstSentAt: at, respondedAt: at, recordId: 'r' })).toBe('PRE_VENDA')
  })

  it('só envia de segunda a sexta, das 8h às 18h (Brasília)', () => {
    expect(nextBusinessTime(new Date('2026-12-10T13:00:00Z'))).toBeNull()
    expect(nextBusinessTime(new Date('2026-12-10T22:00:00Z'))?.toISOString()).toBe('2026-12-11T11:00:00.000Z')
    expect(nextBusinessTime(new Date('2026-12-12T13:00:00Z'))?.toISOString()).toBe('2026-12-14T11:00:00.000Z')
    expect(nextBusinessTime(new Date('2026-12-10T09:00:00Z'))?.toISOString()).toBe('2026-12-10T11:00:00.000Z')
  })

  it('variáveis do texto', () => {
    expect(fillText('Olá, {nome}! Aqui é o {vendedor}.', { name: 'JOSE DA SILVA', seller: 'ANA PAULA SOUZA' })).toBe('Olá, Jose! Aqui é o Ana.')
    expect(fillText('Olá, {nome}!', { name: '51.985.651 ROBSON ALI ODES DA COSTA', seller: null })).toBe('Olá, Robson!')
    expect(fillText('Olá, {nome}!', { name: '12.345.678/0001-90', seller: null })).toBe('Olá, cliente!')
  })
  it('telefone fixo não conta como WhatsApp', () => {
    expect(isLandline('+554933334444')).toBe(true)
    expect(isLandline('+5549999990000')).toBe(false)
  })
})

describe('membersCsv', () => {
  it('gera o CSV do Excel com situação, telefone como texto e valores em reais', () => {
    const csv = membersCsv([
      { code: '123', name: 'Cliente =Teste', sellerName: 'Diego', state: 'RS', branch: null, phone: '+5511987654321', landline: false, registeredAt: null, lastSaleAt: new Date('2026-08-01T00:00:00Z'), daysWithoutPurchase: 131, revenue360: 1234.5, status: 'RESPONDEU', firstSentAt: null, lastSentAt: null, sentCount: 1, respondedAt: null, recordId: 'r1', saleValue: null },
    ])
    expect(csv.startsWith('﻿Código;Cliente;')).toBe(true)
    const line = csv.split('\r\n')[1]!
    expect(line).toContain('Cliente =Teste;Diego;RS;;55 11 98765-4321;Celular;;01/08/2026;131;1.234,50;Respondeu;')
    expect(line.endsWith(';1;;;Sim;')).toBe(true)
  })
})

describe('isAutoReply', () => {
  it('reconhece a resposta automática do WhatsApp Business e não confunde com resposta de verdade', () => {
    expect(isAutoReply('AT&R agradece o seu contato! Em breve, entraremos em contato. Como podemos ajudar?', 60)).toBe(true)
    expect(isAutoReply('Olá! No momento não estamos disponíveis, retornaremos assim que possível.', 300)).toBe(true)
    expect(isAutoReply('Bom dia, preciso de um filtro', 3)).toBe(true)
    expect(isAutoReply('Bom dia, preciso de um filtro de óleo da 320D', 90)).toBe(false)
    expect(isAutoReply('Obrigado, vou ver o material', 600)).toBe(false)
  })
})

describe('proteção do número', () => {
  it('reconhece o pedido para sair', () => {
    expect(isOptOut('SAIR')).toBe(true)
    expect(isOptOut(' sair. ')).toBe(true)
    expect(isOptOut('Não quero mais receber')).toBe(true)
    expect(isOptOut('Parar')).toBe(true)
    expect(isOptOut('vou sair agora, depois falo')).toBe(false)
    expect(isOptOut('Preciso de peça')).toBe(false)
  })
  it('limites com padrão e faixas', () => {
    expect(reactivationLimits({})).toEqual({ porDia: 15, min: 8, max: 20 })
    expect(reactivationLimits({ porDia: 0, min: 30, max: 10 })).toEqual({ porDia: 1, min: 30, max: 30 })
  })
  it('início do dia em Brasília', () => {
    expect(startOfDayBr(new Date('2026-12-11T02:00:00Z')).toISOString()).toBe('2026-12-10T03:00:00.000Z')
    expect(startOfDayBr(new Date('2026-12-11T15:00:00Z')).toISOString()).toBe('2026-12-11T03:00:00.000Z')
  })
})
