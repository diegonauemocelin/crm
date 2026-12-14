import { describe, expect, it } from 'vitest'
import { aiPrompt, keepOnlyKnown, lineIn, parseAi, plainText, sourceHash } from '../src/shopify/shopify-ia'

const src = { code: '034161', name: 'ALAVANCA REVERSAO MARCHA CATERPILLAR 416E 2612207', brand: 'CATERPILLAR', categories: ['Caterpillar', 'Elétrico'], attributes: [], description: '<p>APLICACAO:<br>CATERPILLAR<br>416E</p>' }

describe('Shopify: cadastro com o Gemini', () => {
  it('prompt com as regras e o cadastro', () => {
    const p = aiPrompt(src, 'es')
    expect(p).toContain('espanhol')
    expect(p).toContain('Não invente')
    expect(p).toContain('2612207')
    expect(plainText(src.description)).toBe('APLICACAO:\nCATERPILLAR\n416E')
  })

  it('lê o JSON e descarta código e modelo que não estão no cadastro', () => {
    const ai = parseAi('```json\n{"title":"Palanca","descriptionHtml":"<p>x</p>","line":"elétrico","oem":"261-2207","models":["416E","420F"],"seoTitle":"a","seoDescription":"b","tags":["a","a","b"]}\n```')!
    expect(ai.line).toBe('Elétrico')
    expect(ai.tags).toEqual(['a', 'b'])
    const k = keepOnlyKnown(ai, src)
    expect(k.oem).toBe('261-2207')
    expect(k.models).toEqual(['416E'])
    expect(keepOnlyKnown({ ...ai, oem: '9999999' }, src).oem).toBeNull()
    expect(parseAi('sem json')).toBeNull()
    expect(parseAi('{"title":""}')).toBeNull()
  })

  it('refaz quando o cadastro ou o idioma mudam', () => {
    expect(sourceHash(src, 'es')).not.toBe(sourceHash(src, 'pt'))
    expect(sourceHash(src, 'es')).toBe(sourceHash({ ...src }, 'es'))
  })
})

describe('Shopify: linha no idioma da loja', () => {
  it('espanhol para a América Latina', () => {
    expect(lineIn('Elétrico', 'es')).toBe('Eléctrico')
    expect(lineIn('Material Rodante', 'es')).toBe('Tren de Rodaje')
    expect(lineIn('Elétrico', 'pt')).toBe('Elétrico')
    expect(lineIn('Categoria X', 'es')).toBe('Categoria X')
    expect(lineIn(null, 'es')).toBeNull()
  })
})
