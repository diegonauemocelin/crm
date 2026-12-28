import { describe, expect, it } from 'vitest'
import { parseSummary, summaryNote, summaryPrompt } from '../src/whatsapp/ia-chat'

describe('Chat: resumo da conversa pela IA', () => {
  it('lê o JSON do Gemini, mesmo com cerca de código', () => {
    const s = parseSummary('```json\n{"quer":"Rolete inferior para CAT 320D","pecas":["rolete inferior","CAT 320D"],"falta":["série da máquina"],"proximo":"Pedir a série"}\n```')
    expect(s).toEqual({ quer: 'Rolete inferior para CAT 320D', pecas: ['rolete inferior', 'CAT 320D'], falta: ['série da máquina'], proximo: 'Pedir a série' })
    expect(parseSummary('não sei')).toBeNull()
    expect(parseSummary('{"quer":"","pecas":[],"falta":[],"proximo":""}')).toBeNull()
  })

  it('nota do repasse e pedido sem inventar', () => {
    expect(summaryNote({ quer: 'Filtro', pecas: ['1R-0750'], falta: [], proximo: 'Enviar orçamento' })).toBe('Resumo da conversa (IA):\nQuer: Filtro\nPeças citadas: 1R-0750\nPróximo passo: Enviar orçamento')
    const p = summaryPrompt({ company: 'Usaparts', lines: [{ fromMe: false, text: 'Preciso do filtro 1R-0750' }] })
    expect(p).toContain('Cliente: Preciso do filtro 1R-0750')
    expect(p).toContain('não invente preço')
  })
})
