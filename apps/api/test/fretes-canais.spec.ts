import { describe, expect, it } from 'vitest'
import { autoChannel, channelOf, channelPanel, type ChannelFact, sellerKey } from '../src/fretes/canais'

const f = (p: Partial<ChannelFact>): ChannelFact => ({ month: '2026-11', unit: 'Matriz', carrier: 'Azul', seller: null, cost: 10, sales: 100, charged: 0, ...p })

describe('frete por canal de venda', () => {
  it('canal pelo vendedor da nota', () => {
    expect(autoChannel('E-COMMERCE')).toBe('Site')
    expect(autoChannel('Mercado Livre')).toBe('Mercado Livre')
    expect(autoChannel('SHOPEE')).toBe('Shopee')
    expect(autoChannel('JOÃO DA SILVA')).toBe('Vendedores')
    expect(autoChannel(null)).toBe('Sem vendedor na nota')
    expect(channelOf('JOAO DA SILVA', { [sellerKey('João da Silva')]: 'Site' })).toBe('Site')
  })

  it('soma frete e notas por canal, mês, filial e transportadora', () => {
    const p = channelPanel(
      [
        f({ seller: 'E-COMMERCE', cost: 20, sales: 200, charged: 15 }),
        f({ seller: 'E-COMMERCE', cost: 10, sales: 100, month: '2026-12' }),
        f({ seller: 'MERCADO LIVRE', cost: 30, sales: 150, carrier: 'Jadlog', unit: 'Itajaí' }),
        f({ seller: 'Pedro', cost: 5, sales: 500 }),
      ],
      {},
    )
    expect(p.total).toMatchObject({ ctes: 4, frete: 65, vendas: 950 })
    expect(p.channels.map((c) => c.name)).toEqual(['Site', 'Mercado Livre', 'Vendedores'])
    expect(p.channels[0]).toMatchObject({ frete: 30, vendas: 300, pct: 10, cobradoCliente: 15, absorvido: 15 })
    expect(p.channels[1]!.pct).toBe(20)
    expect(p.months.map((m) => m.month)).toEqual(['2026-11', '2026-12'])
    expect(p.units[0]!.name).toBe('Matriz')
    expect(p.carriers.find((c) => c.name === 'Jadlog')!.channels['Mercado Livre']!.frete).toBe(30)
    expect(p.sellers.find((s) => s.key === 'MERCADO LIVRE')).toMatchObject({ seller: 'MERCADO LIVRE', channel: 'Mercado Livre', chosen: false })
  })
})
