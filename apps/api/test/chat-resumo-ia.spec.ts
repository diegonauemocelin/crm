import { describe, expect, it } from 'vitest'
import { parseSummary, summaryLine, summaryNote, summaryPrompt } from '../src/whatsapp/ia-chat'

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

  it('lê o que o atendente já fez (orçamento em print) e os áudios', () => {
    const s = parseSummary('{"quer":"100 unhas PC200","pecas":["unha PC200"],"feito":["Orçamento nº 131419 enviado (print)"],"falta":[],"proximo":"Acompanhar a resposta do cliente"}')
    expect(s?.feito).toEqual(['Orçamento nº 131419 enviado (print)'])
    expect(summaryNote(s!)).toContain('Já feito: Orçamento nº 131419 enviado (print)')
    expect(summaryLine({ fromMe: true, type: 'imagem', text: null, transcript: null }, 2)).toEqual({ fromMe: true, text: '[imagem: anexo 2]', anexo: 2 })
    expect(summaryLine({ fromMe: false, type: 'audio', text: null, transcript: 'quero 100 unhas' })?.text).toBe('(áudio transcrito) quero 100 unhas')
    expect(summaryLine({ fromMe: false, type: 'audio', text: null, transcript: null })?.text).toBe('[áudio sem transcrição]')
    expect(summaryLine({ fromMe: true, type: 'documento', text: 'segue', transcript: null, fileName: 'orcamento.pdf' })?.text).toBe('[documento "orcamento.pdf"] segue')
    expect(summaryLine({ fromMe: false, type: 'texto', text: '', transcript: null })).toBeNull()
    const p = summaryPrompt({ company: 'Usaparts', lines: [{ fromMe: true, text: '[imagem: anexo 1]', anexo: 1 }, { fromMe: false, text: 'Blz' }] })
    expect(p).toContain('anexo 1')
    expect(p).toContain('JÁ FEZ')
    expect(p).toContain('"feito"')
  })
})
