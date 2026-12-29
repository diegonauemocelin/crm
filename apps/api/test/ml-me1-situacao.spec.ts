import { describe, expect, it } from 'vitest'
import { eligible, isMlOrderNumber, isMlTracking, me1TargetFor, mlShipmentInfo, parseLinks, plan, sellerNotificationBody, sellerNotificationPath, trackingFor } from '../src/fretes/ml-me1-situacao'

const KEY = '42261201704079000155550010001543131000000017'
const carrierTracking = (o: Partial<{ deliveredAt: string | null; events: { occurrence: string }[]; found: boolean; carrier: string | null }> = {}) => ({ found: true, carrier: 'ATUAL', deliveredAt: null, events: [], ...o })

describe('envio do Mercado Livre', () => {
  it('lê o formato novo (logistic) e o antigo (mode / logistic_type)', () => {
    expect(mlShipmentInfo({ id: 44123456789, status: 'ready_to_ship', substatus: 'printed', logistic: { mode: 'me1', type: 'default' }, tracking_number: null })).toEqual({ id: '44123456789', mode: 'me1', logisticType: 'default', status: 'ready_to_ship', substatus: 'printed', trackingNumber: null })
    const old = mlShipmentInfo({ id: '44123456789', mode: 'ME2', logistic_type: 'drop_off', status: 'shipped', tracking_number: 'AB123' })
    expect(old.mode).toBe('me2')
    expect(old.logisticType).toBe('drop_off')
    expect(old.trackingNumber).toBe('AB123')
    expect(mlShipmentInfo(null).mode).toBeNull()
  })

  it('só Mercado Envios 1 ou envio próprio', () => {
    expect(eligible(mlShipmentInfo({ logistic: { mode: 'me1', type: 'default' } })).ok).toBe(true)
    expect(eligible(mlShipmentInfo({ mode: 'custom' })).ok).toBe(true)
    for (const type of ['drop_off', 'xd_drop_off', 'cross_docking', 'fulfillment', 'self_service']) expect(eligible(mlShipmentInfo({ logistic: { mode: 'me2', type } })).ok).toBe(false)
    expect(eligible(mlShipmentInfo({ logistic: { mode: 'me1', type: 'fulfillment' } })).ok).toBe(false)
    expect(eligible(mlShipmentInfo({ logistic: { mode: 'not_specified' } })).ok).toBe(false)
    const none = eligible(mlShipmentInfo({ status: 'pending' }))
    expect(none.ok).toBe(false)
    expect(none.reason).toMatch(/modo/)
  })
})

describe('situação pelo rastreio da transportadora', () => {
  it('entregue só com a entrega no rastreio da transportadora', () => {
    expect(me1TargetFor({ status: 'EM_TRANSITO' }, carrierTracking({ deliveredAt: '2026-12-20T10:00:00-03:00' }))).toBe('delivered')
    // Entregue digitado no CRM, sem a entrega no rastreio: só enviado.
    expect(me1TargetFor({ status: 'ENTREGUE' }, null)).toBe('shipped')
    // Rastreio do próprio Mercado Livre não serve de prova.
    expect(me1TargetFor({ status: 'EM_TRANSITO' }, carrierTracking({ carrier: 'Mercado Envios (Atual)', deliveredAt: '2026-12-20T10:00:00-03:00' }))).toBe('shipped')
    expect(me1TargetFor({ status: 'EM_TRANSITO' }, carrierTracking({ found: false, deliveredAt: '2026-12-20T10:00:00-03:00' }))).toBe('shipped')
  })

  it('enviado: despachado/em trânsito; aguardando coleta só com movimento', () => {
    expect(me1TargetFor({ status: 'DESPACHADO' }, null)).toBe('shipped')
    expect(me1TargetFor({ status: 'COM_OCORRENCIA' }, null)).toBe('shipped')
    expect(me1TargetFor({ status: 'AGUARDANDO_COLETA' }, carrierTracking({ events: [{ occurrence: 'AGUARDANDO COLETA' }] }))).toBeNull()
    expect(me1TargetFor({ status: 'AGUARDANDO_COLETA' }, carrierTracking({ events: [{ occurrence: 'MERCADORIA EM TRANSFERENCIA' }] }))).toBe('shipped')
    expect(me1TargetFor({ status: 'APROVADO' }, null)).toBeNull()
    expect(me1TargetFor({ status: 'CANCELADO' }, carrierTracking({ deliveredAt: '2026-12-20T10:00:00-03:00' }))).toBeNull()
  })

  it('reconhece o rastreio do Mercado Livre', () => {
    expect(isMlTracking({ carrier: 'Mercado Envios' })).toBe(true)
    expect(isMlTracking({ carrier: 'TWT' })).toBe(false)
    expect(isMlTracking(null)).toBe(false)
  })
})

describe('plano dos avisos', () => {
  it('nunca volta', () => {
    for (const status of ['delivered', 'not_delivered', 'cancelled']) {
      expect(plan({ status, trackingNumber: null }, 'shipped', true).steps).toEqual([])
      expect(plan({ status, trackingNumber: null }, 'delivered', true).steps).toEqual([])
    }
  })
  it('enviado não repete, só acrescenta o rastreio', () => {
    expect(plan({ status: 'shipped', trackingNumber: null }, 'shipped', false).steps).toEqual([])
    expect(plan({ status: 'shipped', trackingNumber: 'X1' }, 'shipped', true).steps).toEqual([])
    expect(plan({ status: 'shipped', trackingNumber: null }, 'shipped', true).steps).toEqual(['shipped'])
  })
  it('entregue antes de enviado avisa enviado primeiro', () => {
    expect(plan({ status: 'ready_to_ship', trackingNumber: null }, 'delivered', false).steps).toEqual(['shipped', 'delivered'])
    expect(plan({ status: 'handling', trackingNumber: null }, 'shipped', false).steps).toEqual(['shipped'])
    expect(plan({ status: 'shipped', trackingNumber: null }, 'delivered', false).steps).toEqual(['delivered'])
  })
  it('situação desconhecida ou a combinar: nada', () => {
    expect(plan({ status: 'to_be_agreed', trackingNumber: null }, 'shipped', false).steps).toEqual([])
    expect(plan({ status: null, trackingNumber: null }, 'shipped', false).steps).toEqual([])
  })
})

describe('link de rastreio', () => {
  it('lê as linhas e descarta as inválidas', () => {
    const links = parseLinks('Atual Cargas = https://rastreio.exemplo.com.br/?nf={nf}\nsem igual\nTW = http://inseguro/{nf}\nJadlog = https://jadlog.exemplo/sem-marcador\natual cargas = https://outro/{nf}\n')
    expect(links).toEqual([{ carrier: 'Atual Cargas', url: 'https://rastreio.exemplo.com.br/?nf={nf}' }])
    expect(parseLinks([{ carrier: 'Correios', url: 'https://c.exemplo/{rastreio}' }, 3])).toEqual([{ carrier: 'Correios', url: 'https://c.exemplo/{rastreio}' }])
    expect(parseLinks(null)).toEqual([])
  })
  it('monta número e link pela transportadora', () => {
    const links = parseLinks('Atual = https://r.exemplo/?nf={nf}&k={chave}\nCorreios = https://c.exemplo/{rastreio}')
    expect(trackingFor('ATUAL CARGAS LTDA', { invoiceNumber: '000154313', invoiceKey: KEY }, links)).toEqual({ number: '154313', url: `https://r.exemplo/?nf=154313&k=${KEY}` })
    expect(trackingFor('Correios', { trackingCode: 'AB123456789BR', invoiceNumber: '1' }, links)).toEqual({ number: 'AB123456789BR', url: 'https://c.exemplo/AB123456789BR' })
    expect(trackingFor('TW Transportes', { invoiceNumber: '1' }, links)).toBeNull()
    expect(trackingFor('Atual', { invoiceNumber: '1', invoiceKey: null }, links)).toBeNull()
    expect(trackingFor(null, { invoiceNumber: '1' }, links)).toBeNull()
  })
})

describe('aviso ao Mercado Livre', () => {
  it('sem link vai só a situação; com link, número e link juntos', () => {
    expect(sellerNotificationBody('shipped')).toEqual({ status: 'shipped', substatus: null })
    expect(sellerNotificationBody('delivered', { number: '154313', url: 'https://r.exemplo/154313' })).toEqual({ tracking_number: '154313', tracking_url: 'https://r.exemplo/154313', status: 'delivered', substatus: null })
    expect(sellerNotificationBody('shipped', { number: '', url: 'https://r' })).toEqual({ status: 'shipped', substatus: null })
    expect(sellerNotificationPath('44123456789')).toBe('/v2/shipments/44123456789/seller_notifications')
  })
  it('número do pedido do Mercado Livre', () => {
    expect(isMlOrderNumber('2000012345678901')).toBe(true)
    expect(isMlOrderNumber('0012610070626')).toBe(false)
  })
})
