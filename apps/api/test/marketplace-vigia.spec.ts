import { describe, expect, it } from 'vitest'
import { alertText, shouldAlert, watchStatus } from '../src/marketplaces/precos/vigia'

describe('marketplaces: vigia de preço', () => {
  it('situação pelo lucro no preço atual', () => {
    expect(watchStatus(24.5, 30)).toBe('ABAIXO')
    expect(watchStatus(30, 30)).toBe('OK')
    expect(watchStatus(null, 30)).toBe('SEM_DADO')
  })

  it('avisa ao ficar abaixo e quando o preço sugerido muda R$ 1 ou mais; não repete o mesmo aviso', () => {
    expect(shouldAlert({ status: 'OK', alertedPrice: null }, { status: 'ABAIXO', suggested: 199.9 })).toBe(true)
    expect(shouldAlert({ status: 'ABAIXO', alertedPrice: 199.9 }, { status: 'ABAIXO', suggested: 200.3 })).toBe(false)
    expect(shouldAlert({ status: 'ABAIXO', alertedPrice: 199.9 }, { status: 'ABAIXO', suggested: 205 })).toBe(true)
    expect(shouldAlert({ status: 'ABAIXO', alertedPrice: 199.9 }, { status: 'OK', suggested: null })).toBe(false)
    expect(shouldAlert({ status: 'OK', alertedPrice: null }, { status: 'ABAIXO', suggested: null })).toBe(false)
  })

  it('texto do aviso', () => {
    const t = alertText([
      { title: 'Filtro de óleo', pct: 22.4, min: 30, suggested: 189.9 },
      { title: 'Correia', pct: 10, min: 30, suggested: 99.9 },
    ])
    expect(t.title).toBe('2 anúncios abaixo do lucro mínimo no Mercado Livre')
    expect(t.body).toContain('Filtro de óleo: 22,4% (mín. 30%), sugerido R$')
  })
})
