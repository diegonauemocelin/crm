import { describe, expect, it } from 'vitest'
import { carrierNameOf, cleanExcluded, entregasOf, hasMovement, isExcludedCarrier, nfMatch, nfRefsOf, orderCodeVariants, orderStatusOf, pickEntrega, shouldSend, situacaoBody, targetFor } from '../src/integracoes/magazord-situacao'

const KEY = '42261201704079000155550010001543131000000017'

describe('transportadoras excluídas', () => {
  it('parte do nome, sem maiúsculas nem acentos', () => {
    expect(isExcludedCarrier('EBAZAR.COM.BR LTDA')).toBe(true)
    expect(isExcludedCarrier('Shpsx Serviços')).toBe(true)
    expect(isExcludedCarrier('Magalu Entregas')).toBe(true)
    expect(isExcludedCarrier('MAGALÚ')).toBe(true)
    expect(isExcludedCarrier('TW Transportes')).toBe(false)
    expect(isExcludedCarrier(null)).toBe(false)
    expect(isExcludedCarrier('Jadlog', ['jádlog'])).toBe(true)
    expect(isExcludedCarrier('Jadlog', ['', '  '])).toBe(false)
  })
  it('limpa a lista', () => {
    expect(cleanExcluded([' Ebazar ', 'ebazar', '', 3, 'Magalu'])).toEqual(['Ebazar', 'Magalu'])
    expect(cleanExcluded(null)).toEqual(['Ebazar', 'shpsx', 'Magalu', 'Mercado Livre'])
  })
})

describe('situação pelo rastreio', () => {
  const ev = (occurrence: string) => ({ occurrence })
  it('entregue → Entregue', () => {
    expect(targetFor({ status: 'EM_TRANSITO' }, { deliveredAt: '2026-12-20T10:00:00-03:00', found: true, events: [] })).toBe('ENTREGUE')
    expect(targetFor({ status: 'ENTREGUE' }, null)).toBe('ENTREGUE')
  })
  it('em trânsito → Transporte; aguardando coleta só com movimento', () => {
    expect(targetFor({ status: 'DESPACHADO' }, null)).toBe('TRANSPORTE')
    expect(targetFor({ status: 'AGUARDANDO_COLETA' }, { deliveredAt: null, found: true, events: [ev('Aguardando coleta')] })).toBeNull()
    expect(targetFor({ status: 'AGUARDANDO_COLETA' }, { deliveredAt: null, found: true, events: [ev('Coletado'), ev('Documento emitido')] })).toBe('TRANSPORTE')
    expect(targetFor({ status: 'APROVADO' }, { deliveredAt: null, found: false, events: [] })).toBeNull()
    expect(targetFor({ status: 'CANCELADO' }, { deliveredAt: '2026-12-20', found: true, events: [] })).toBeNull()
  })
  it('movimento', () => {
    expect(hasMovement([ev('Saiu para entrega')])).toBe(true)
    expect(hasMovement([ev('Etiqueta criada'), ev('Pré-postagem')])).toBe(false)
  })
})

describe('shouldSend', () => {
  it('não volta, não repete, não mexe em cancelado', () => {
    expect(shouldSend({ code: 8 }, 'TRANSPORTE').send).toBe(false)
    expect(shouldSend({ code: 8 }, 'ENTREGUE').send).toBe(false)
    expect(shouldSend({ code: 7 }, 'TRANSPORTE').send).toBe(false)
    expect(shouldSend({ code: 7 }, 'ENTREGUE').send).toBe(true)
    expect(shouldSend({ code: 5, name: 'Faturado' }, 'TRANSPORTE').send).toBe(true)
    expect(shouldSend({ code: 26 }, 'ENTREGUE').send).toBe(false)
    expect(shouldSend({ code: 30, name: 'Devolvido' }, 'ENTREGUE').send).toBe(false)
  })
})

describe('corpo do PUT', () => {
  it('situação e entrega', () => {
    expect(situacaoBody('ENTREGUE', 3469)).toEqual({ situacao: 8, pedidoRastreio: { id: 3469, situacao: 2 } })
    expect(situacaoBody('TRANSPORTE', '3469')).toEqual({ situacao: 7, pedidoRastreio: { id: 3469, situacao: 1 } })
  })
})

describe('detalhe do pedido', () => {
  const detail = {
    pedidoSituacao: 5,
    pedidoSituacaoDescricao: 'Faturado',
    arrayPedidoRastreio: [
      { id: 3469, transportadora: { nome: 'TW Transportes' }, notaFiscal: { numero: '154313', serie: '1', chave: KEY }, pedidoItem: [{ produtoNome: 'Filtro' }] },
      { id: 3470, transportadoraNome: 'Ebazar', notaFiscal: { numero: '154400', serie: '1' } },
    ],
  }
  it('notas do pedido', () => {
    const refs = nfRefsOf(detail)
    expect(refs.keys).toEqual([KEY])
    expect(refs.numbers).toContainEqual({ number: '154313', series: '1' })
  })
  it('nota bate pela chave, pelo número e série, ou não há nota', () => {
    expect(nfMatch(nfRefsOf(detail.arrayPedidoRastreio[0]), { key: KEY, number: null, series: null })).toBe('sim')
    expect(nfMatch(nfRefsOf(detail.arrayPedidoRastreio[1]), { key: null, number: '154400', series: '1' })).toBe('sim')
    expect(nfMatch(nfRefsOf(detail.arrayPedidoRastreio[1]), { key: KEY, number: null, series: null })).toBe('nao')
    expect(nfMatch(nfRefsOf({ id: 1 }), { key: KEY, number: '154313', series: '1' })).toBe('sem-nota')
  })
  it('entregas e a escolhida', () => {
    const list = entregasOf(detail, { key: KEY, number: '154313', series: '1' })
    expect(list.map((e) => [e.id, e.carrier, e.nf])).toEqual([
      [3469, 'TW Transportes', 'sim'],
      [3470, 'Ebazar', 'nao'],
    ])
    expect(pickEntrega(list).entrega?.id).toBe(3469)
    expect(pickEntrega([{ id: 1, carrier: null, nf: 'sem-nota' }]).entrega?.id).toBe(1)
    expect(pickEntrega([{ id: 1, carrier: null, nf: 'sem-nota' }, { id: 2, carrier: null, nf: 'sem-nota' }]).entrega).toBeNull()
    expect(pickEntrega([]).entrega).toBeNull()
  })
  it('situação atual e códigos', () => {
    expect(orderStatusOf(detail)).toEqual({ code: 5, name: 'Faturado' })
    expect(orderCodeVariants('0012610070626')).toEqual(['0012610070626', '12610070626'])
  })

  it('nome da transportadora sem valor do frete nem data, e Mercado Livre fora por padrão', () => {
    const e = { transportadoraValor: '24.35', formaEntregaPrazo: '2027-01-21 00:00:00-03', formaEntregaNome: 'Mercado Livre Coletas' }
    expect(carrierNameOf(e)).toBe('Mercado Livre Coletas')
    expect(isExcludedCarrier('Mercado Livre Coletas')).toBe(true)
    expect(isExcludedCarrier('J&T Express')).toBe(false)
  })
})
