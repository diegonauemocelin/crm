import { describe, expect, it } from 'vitest'
import { heaviestVolume } from '../src/fretes/motor'

describe('fretes: limite de peso por volume', () => {
  it('vale o volume mais pesado (peso por unidade), não o total', () => {
    // cotação 304: 9 volumes, 152 kg no total; nenhum volume passa de 70 kg
    const vols = [
      { quantity: 3, weight: 12, length: 47, width: 22, height: 16 },
      { quantity: 1, weight: 30, length: 90, width: 36, height: 14 },
      { quantity: 1, weight: 10, length: 62, width: 33, height: 10 },
      { quantity: 3, weight: 18, length: 47, width: 28, height: 30 },
      { quantity: 1, weight: 22, length: 70, width: 29, height: 30 },
    ]
    expect(heaviestVolume(vols, 152, 9)).toBe(30)
  })
  it('sem peso por volume: o total dividido pela quantidade', () => {
    expect(heaviestVolume([{ quantity: 9, weight: 0 }], 152, 9)).toBeCloseTo(16.89, 2)
    expect(heaviestVolume(undefined, 80, 0)).toBe(80)
  })
})

describe('fretes: SSW com aviso', () => {
  it('aviso com valor (área de risco) não vira erro; a mensagem sai sem HTML', async () => {
    const { parseSswQuote } = await import('../src/fretes/integracoes')
    const inner = '<cotacao><erro>-1</erro><mensagem>&amp;nbsp;Entrega em &amp;aacute;rea de risco (opc 304).&lt;br&gt;</mensagem><totalFrete>161,67</totalFrete><prazo>5</prazo></cotacao>'
    const soap = `<soap><return>${inner.replace(/</g, '&lt;').replace(/>/g, '&gt;')}</return></soap>`
    expect(parseSswQuote(soap)).toEqual({ price: 161.67, deadlineDays: 5, error: null, warning: 'Entrega em área de risco (opc 304).' })
    const semValor = `<soap><return>${'<cotacao><erro>-1</erro><mensagem>Cliente nao possui tabela de frete negociada.</mensagem><totalFrete>0</totalFrete></cotacao>'.replace(/</g, '&lt;').replace(/>/g, '&gt;')}</return></soap>`
    expect(parseSswQuote(semValor)).toMatchObject({ price: null, error: 'Cliente nao possui tabela de frete negociada.' })
  })
})
