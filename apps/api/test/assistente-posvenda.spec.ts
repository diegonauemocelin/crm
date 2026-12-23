import { describe, expect, it } from 'vitest'
import { askCepMessage, classifyPostSale, freightMessage, POSVENDA_MAX, trackingMessage } from '../src/assistente/posvenda'

describe('Assistente ML: pós-venda automático', () => {
  it('separa quando chega (rastreio) de frete a combinar', () => {
    expect(classifyPostSale('Boa tarde, quando chega minha peça?')).toBe('rastreio')
    expect(classifyPostSale('Já foi enviado? Tem código de rastreio?')).toBe('rastreio')
    expect(classifyPostSale('Quanto fica o frete para o CEP 89874-000?')).toBe('frete')
    expect(classifyPostSale('89874000')).toBe('frete')
    expect(classifyPostSale('Obrigado!')).toBeNull()
  })

  it('mensagem de frete com até 3 opções, sem quebra de linha e dentro de 350 caracteres', () => {
    const t = freightMessage('89874000', [
      { name: 'Correios PAC', price: 45, days: 9 },
      { name: 'J&T Express', price: 52.5, days: 7 },
      { name: 'Rodonaves', price: 120, days: 3 },
      { name: 'Outra', price: 1, days: 1 },
    ])
    expect(t).toContain('CEP 89874-000')
    expect(t).toContain('1) Correios PAC: R$ 45,00, até 9 dias úteis')
    expect(t).not.toContain('Outra')
    expect(t).not.toMatch(/\n/)
    expect(t.length).toBeLessThanOrEqual(POSVENDA_MAX)
    expect(askCepMessage()).toMatch(/CEP/)
  })

  it('rastreio: com código e previsão; entregue; sem envio fica para uma pessoa', () => {
    const t = trackingMessage({ carrier: 'Rodonaves', code: 'ABC123', shippedAt: new Date('2026-12-20T15:00:00Z'), expected: new Date('2026-12-28T15:00:00Z'), delivered: null, status: 'EM_TRANSITO' })!
    expect(t).toContain('pela Rodonaves')
    expect(t).toContain('Código de rastreio: ABC123')
    expect(t).toContain('Previsão de entrega: 28/12')
    expect(trackingMessage({ carrier: null, code: null, shippedAt: null, expected: null, delivered: null, status: 'APROVADO' })).toBeNull()
    expect(trackingMessage({ carrier: 'Braspress', code: null, shippedAt: null, expected: null, delivered: new Date('2026-12-22T15:00:00Z'), status: 'ENTREGUE' })).toMatch(/entregue em 22\/12/)
  })
})
