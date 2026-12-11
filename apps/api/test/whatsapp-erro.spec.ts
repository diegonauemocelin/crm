import { describe, expect, it } from 'vitest'
import { evolutionErrorText } from '../src/whatsapp/evolution'

describe('evolutionErrorText', () => {
  it('número sem WhatsApp vira texto claro (não [object Object])', () => {
    expect(evolutionErrorText({ message: [{ jid: '5511987654321@s.whatsapp.net', exists: false, number: '5511987654321' }] })).toBe('o número 5511987654321 não tem WhatsApp')
  })
  it('lista de textos, texto simples e objeto desconhecido', () => {
    expect(evolutionErrorText({ message: ['a', 'b'] })).toBe('a; b')
    expect(evolutionErrorText('Bad Request')).toBe('Bad Request')
    expect(evolutionErrorText({ foo: 1 })).toBe('{"foo":1}')
  })
})
