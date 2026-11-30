import { describe, expect, it } from 'vitest'
import { geminiErrors, geminiKeyError, mergeGeminiModels } from '../src/mercado/gemini-modelos'

const m = (name: string) => ({ name: `models/${name}`, supportedGenerationMethods: ['generateContent'] })

describe('Modelos do Gemini da chave', () => {
  it('usa os preferidos que a chave tem e depois os outros Flash', () => {
    const out = mergeGeminiModels(['gemini-3.8-flash', 'gemini-2.5-flash', 'gemini-flash-latest'], [m('gemini-3.8-flash'), m('gemini-flash-latest'), m('gemini-4.0-flash'), m('gemini-3.8-flash-image'), m('text-embedding-004')])
    expect(out[0]).toBe('gemini-3.8-flash')
    expect(out).toContain('gemini-4.0-flash')
    expect(out).not.toContain('gemini-2.5-flash')
    expect(out).not.toContain('gemini-3.8-flash-image')
  })

  it('sem a lista do Google: os preferidos e os apelidos -latest', () => {
    expect(mergeGeminiModels(['gemini-3.8-flash'], null)).toEqual(['gemini-3.8-flash', 'gemini-flash-latest', 'gemini-flash-lite-latest'])
  })

  it('erro de chave para na hora; modelo aposentado tenta o próximo', () => {
    expect(geminiKeyError(400, 'API key not valid. Please pass a valid API key.')).toBe(true)
    expect(geminiKeyError(400, 'This model models/gemini-2.5-flash is no longer available to new users.')).toBe(false)
    expect(geminiKeyError(429, 'quota')).toBe(false)
  })

  it('resumo dos erros mostra cada motivo uma vez', () => {
    expect(geminiErrors([{ model: 'a', message: 'quota' }, { model: 'b', message: 'quota' }, { model: 'c', message: 'no longer available' }])).toBe('a: quota · c: no longer available')
  })
})
