import { describe, expect, it } from 'vitest'
import { leadRegion } from '../src/atendimento/br'
import { countryOptions, phoneWithCountry } from '../src/captura/paises'
import { type FormField, validateSubmission } from '../src/captura/regras'

const FIELDS: FormField[] = [
  { key: 'name', label: 'Nombre', required: true },
  { key: 'country', label: 'País', required: true, type: 'country' },
  { key: 'phone', label: 'WhatsApp', required: true },
]

describe('Captura: pop-up da loja internacional', () => {
  it('telefone com o código do país escolhido', () => {
    // Argentina: o WhatsApp do celular leva o 9 depois do 54.
    expect(phoneWithCountry('11 2345-6789', 'AR')).toBe('+5491123456789')
    expect(phoneWithCountry('+54 9 11 2345-6789', 'AR')).toBe('+5491123456789')
    expect(phoneWithCountry('5491123456789', 'AR')).toBe('+5491123456789')
    expect(phoneWithCountry('0981 123 456', 'PY')).toBe('+595981123456')
    expect(phoneWithCountry('55 1234 5678', 'MX')).toBe('+525512345678')
    // Brasil: regra de sempre (DDD + número).
    expect(phoneWithCountry('(49) 98863-2548', 'BR')).toBe('+5549988632548')
    expect(phoneWithCountry('123', 'CL')).toBeNull()
  })

  it('país válido, mensagens em espanhol e região Internacional', () => {
    const ok = validateSubmission(FIELDS, { name: 'Juan', country: 'pe', phone: '987 654 321' }, 'es')
    if ('errors' in ok) throw new Error(JSON.stringify(ok.errors))
    expect(ok.data.contact).toMatchObject({ name: 'Juan', country: 'PE', phone: '+51987654321', state: null })
    expect(leadRegion(ok.data.contact.country, ok.data.contact.state, ok.data.contact.phone)).toBe('INTERNACIONAL')
    const bad = validateSubmission(FIELDS, { name: '', country: 'XX', phone: '1' }, 'es')
    expect('errors' in bad && bad.errors).toEqual({ name: 'Completa este campo.', country: 'Elige el país.', phone: 'Teléfono no válido.' })
    expect(validateSubmission(FIELDS, { name: 'Ana', country: 'CO', phone: '12' }, 'es')).toEqual({ errors: { phone: 'Teléfono no válido. Escribe el número con el código de área.' } })
    // Sem idioma: português, como sempre.
    const pt = validateSubmission([{ key: 'phone', label: 'WhatsApp', required: true }], { phone: '' })
    expect('errors' in pt && pt.errors.phone).toBe('Preencha este campo.')
  })

  it('lista de países em ordem alfabética no idioma do formulário', () => {
    const es = countryOptions('es').map((c) => c.name)
    expect(es[0]).toBe('Alemania')
    expect(es).toContain('México')
    expect(countryOptions('en').find((c) => c.code === 'BR')?.name).toBe('Brazil')
  })
})
