import { describe, expect, it } from 'vitest'
import { checkSellerMessage, cleanQualityConfig, DEFAULT_QUALITY, isRateLimit, parseAi, scrub, spokenText, transcript } from '../src/whatsapp/qualidade'

describe('qualidade do atendimento: regras', () => {
  it('sem estoque e sem alternativa → vermelho', () => {
    expect(checkSellerMessage('Não tenho esse filtro')).toMatchObject({ code: 'SEM_ESTOQUE', level: 'VERMELHO' })
    expect(checkSellerMessage('Infelizmente estamos sem estoque')).toMatchObject({ code: 'SEM_ESTOQUE' })
    expect(checkSellerMessage('não trabalhamos com essa marca')).toMatchObject({ code: 'SEM_ESTOQUE' })
  })

  it('ofereceu alternativa (na mesma mensagem ou logo depois) → não marca', () => {
    expect(checkSellerMessage('Não tenho o original, mas tenho um similar de ótima qualidade')).toBeNull()
    expect(checkSellerMessage('Sem estoque no momento, previsão de chegada semana que vem')).toBeNull()
    expect(checkSellerMessage('Não temos', ['posso encomendar pra você, chega em 5 dias úteis'])).toBeNull()
    expect(checkSellerMessage('Não tenho, vou verificar com o fornecedor')).toBeNull()
  })

  it('resposta seca → vermelho; conversa normal → nada', () => {
    expect(checkSellerMessage('Não temos.')).toMatchObject({ code: 'RESPOSTA_SECA' })
    expect(checkSellerMessage('Bom dia! O filtro sai por R$ 120,00, envio hoje.')).toBeNull()
    expect(checkSellerMessage('não')).toBeNull()
  })

  it('tira dados pessoais antes da IA', () => {
    const t = scrub('Meu CPF 123.456.789-09, fone (49) 99863-2548, email a@b.com')
    expect(t).not.toMatch(/123\.456|99863|a@b\.com/)
    expect(transcript([{ fromMe: false, text: 'tem filtro?' }, { fromMe: true, text: 'não tenho' }])).toBe('Cliente: tem filtro?\nVendedor: não tenho')
  })

  it('resultado da IA e configuração', () => {
    expect(parseAi({ problema: true, nivel: 'critico', motivo: 'x', trecho: 'y' })).toMatchObject({ problema: true, nivel: 'critico' })
    expect(parseAi({ problema: true, nivel: 'ok', motivo: '', trecho: '' })?.problema).toBe(false)
    expect(parseAi({})).toBeNull()
    expect(cleanQualityConfig({ mode: 'IA_DIARIA', dailyHour: 30 }, DEFAULT_QUALITY)).toMatchObject({ mode: 'IA_DIARIA', dailyHour: 19 })
  })

  it('áudio: usa a transcrição; sem ela fica de fora', () => {
    expect(spokenText({ type: 'audio', text: null, transcript: ' não tenho essa peça ' })).toBe('[áudio] não tenho essa peça')
    expect(spokenText({ type: 'audio', text: null, transcript: null })).toBeNull()
    expect(spokenText({ type: 'texto', text: 'tem filtro?', transcript: null })).toBe('tem filtro?')
    // a regra vale para o que foi falado no áudio
    expect(checkSellerMessage('não tenho essa peça')).toMatchObject({ code: 'SEM_ESTOQUE' })
    expect(cleanQualityConfig({}, DEFAULT_QUALITY).audio).toBe(true)
    expect(cleanQualityConfig({ audio: false }, DEFAULT_QUALITY).audio).toBe(false)
    expect(isRateLimit('HTTP 429: Resource has been exhausted (e.g. check quota).')).toBe(true)
    expect(isRateLimit('API key not valid')).toBe(false)
  })
})
