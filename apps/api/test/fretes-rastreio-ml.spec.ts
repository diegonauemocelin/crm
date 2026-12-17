import { describe, expect, it } from 'vitest'
import { mlOrderIdOf } from '../src/integracoes/magazord'
import { isMlId, mlShipmentIdOf, mlStatusText, mlTracking } from '../src/fretes/rastreio-ml'

describe('rastreio dos envios do Mercado Livre', () => {
  it('acha o número do Mercado Livre no pedido da Magazord (prefere o campo de marketplace)', () => {
    expect(mlOrderIdOf({ codigo: '0012610070626', marketplace: { nome: 'Mercado Livre', identificador: '2000020289543920' } })).toBe('2000020289543920')
    expect(mlOrderIdOf({ itens: [{ id: 2000012345678901 }], pedidoMarketplace: { codigo: '2000020289543920' } })).toBe('2000020289543920')
    expect(mlOrderIdOf({ codigo: '0012610070626', valor: 648 })).toBeNull()
    expect(isMlId('2000020289543920')).toBe(true)
    expect(isMlId('12610070626')).toBe(false)
  })
  it('envio do pedido ou do pack', () => {
    expect(mlShipmentIdOf({ shipping: { id: 41297142475 } })).toBe('41297142475')
    expect(mlShipmentIdOf({ shipment: { id: 43729529445 }, orders: [] })).toBe('43729529445')
    expect(mlShipmentIdOf({ shipping: { id: null } })).toBeNull()
  })
  it('situação em português e entrega pelo histórico', () => {
    expect(mlStatusText('ready_to_ship', 'in_hub')).toBe('No centro de distribuição')
    expect(mlStatusText('shipped', 'xyz')).toBe('A caminho')
    expect(mlStatusText('delivered', 'xyz')).toBe('Entregue')
    const r = mlTracking({ status: 'delivered', tracking_number: 'JT123', last_updated: '2026-12-20T10:00:00.000-03:00' }, [
      { status: 'handling', substatus: 'waiting_for_label_generation', date: '2026-12-17T12:00:00.000Z' },
      { status: 'delivered', substatus: null, date: '2026-12-19T15:00:00.000Z' },
      { status: 'shipped', substatus: null, date: '2026-12-18T09:00:00.000Z' },
    ], 'J&T Express')
    expect(r.found).toBe(true)
    expect(r.carrier).toBe('Mercado Envios (J&T Express)')
    expect(r.events.map((e) => e.occurrence)).toEqual(['Entregue', 'A caminho', 'Gerando a etiqueta'])
    expect(r.events[0]!.description).toBe('Rastreio JT123')
    expect(r.deliveredAt).toBe('2026-12-19T15:00:00.000Z')
  })
  it('sem histórico usa a situação do envio; sem nada, não achou', () => {
    const r = mlTracking({ status: 'shipped', last_updated: '2026-12-18T09:00:00.000Z' }, null)
    expect(r.events[0]).toMatchObject({ occurrence: 'A caminho', at: '2026-12-18T09:00:00.000Z' })
    expect(r.deliveredAt).toBeNull()
    expect(mlTracking({}, []).found).toBe(false)
  })
})
