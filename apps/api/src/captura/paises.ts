/**
 * Países do campo "País" dos formulários (pop-up da loja internacional): código ISO, nome em português, espanhol e
 * inglês e o código de discagem (DDI). Américas primeiro (a loja internacional atende a América Latina), depois os
 * demais. Funções puras, testadas em test/captura-internacional.spec.ts.
 */
import { internationalPhone, normalizePhone } from '../atendimento/br'

export type FormLanguage = 'pt' | 'es' | 'en'
export const FORM_LANGUAGES: FormLanguage[] = ['pt', 'es', 'en']

export interface Country {
  code: string
  pt: string
  es: string
  en: string
  dial: string
}

export const COUNTRIES: Country[] = [
  { code: 'AR', pt: 'Argentina', es: 'Argentina', en: 'Argentina', dial: '54' },
  { code: 'BO', pt: 'Bolívia', es: 'Bolivia', en: 'Bolivia', dial: '591' },
  { code: 'BR', pt: 'Brasil', es: 'Brasil', en: 'Brazil', dial: '55' },
  { code: 'CL', pt: 'Chile', es: 'Chile', en: 'Chile', dial: '56' },
  { code: 'CO', pt: 'Colômbia', es: 'Colombia', en: 'Colombia', dial: '57' },
  { code: 'CR', pt: 'Costa Rica', es: 'Costa Rica', en: 'Costa Rica', dial: '506' },
  { code: 'CU', pt: 'Cuba', es: 'Cuba', en: 'Cuba', dial: '53' },
  { code: 'EC', pt: 'Equador', es: 'Ecuador', en: 'Ecuador', dial: '593' },
  { code: 'SV', pt: 'El Salvador', es: 'El Salvador', en: 'El Salvador', dial: '503' },
  { code: 'GT', pt: 'Guatemala', es: 'Guatemala', en: 'Guatemala', dial: '502' },
  { code: 'HN', pt: 'Honduras', es: 'Honduras', en: 'Honduras', dial: '504' },
  { code: 'MX', pt: 'México', es: 'México', en: 'Mexico', dial: '52' },
  { code: 'NI', pt: 'Nicarágua', es: 'Nicaragua', en: 'Nicaragua', dial: '505' },
  { code: 'PA', pt: 'Panamá', es: 'Panamá', en: 'Panama', dial: '507' },
  { code: 'PY', pt: 'Paraguai', es: 'Paraguay', en: 'Paraguay', dial: '595' },
  { code: 'PE', pt: 'Peru', es: 'Perú', en: 'Peru', dial: '51' },
  { code: 'PR', pt: 'Porto Rico', es: 'Puerto Rico', en: 'Puerto Rico', dial: '1' },
  { code: 'DO', pt: 'República Dominicana', es: 'República Dominicana', en: 'Dominican Republic', dial: '1' },
  { code: 'UY', pt: 'Uruguai', es: 'Uruguay', en: 'Uruguay', dial: '598' },
  { code: 'VE', pt: 'Venezuela', es: 'Venezuela', en: 'Venezuela', dial: '58' },
  { code: 'US', pt: 'Estados Unidos', es: 'Estados Unidos', en: 'United States', dial: '1' },
  { code: 'CA', pt: 'Canadá', es: 'Canadá', en: 'Canada', dial: '1' },
  { code: 'GY', pt: 'Guiana', es: 'Guyana', en: 'Guyana', dial: '592' },
  { code: 'SR', pt: 'Suriname', es: 'Surinam', en: 'Suriname', dial: '597' },
  { code: 'HT', pt: 'Haiti', es: 'Haití', en: 'Haiti', dial: '509' },
  { code: 'JM', pt: 'Jamaica', es: 'Jamaica', en: 'Jamaica', dial: '1' },
  { code: 'TT', pt: 'Trinidad e Tobago', es: 'Trinidad y Tobago', en: 'Trinidad and Tobago', dial: '1' },
  { code: 'ES', pt: 'Espanha', es: 'España', en: 'Spain', dial: '34' },
  { code: 'PT', pt: 'Portugal', es: 'Portugal', en: 'Portugal', dial: '351' },
  { code: 'IT', pt: 'Itália', es: 'Italia', en: 'Italy', dial: '39' },
  { code: 'FR', pt: 'França', es: 'Francia', en: 'France', dial: '33' },
  { code: 'DE', pt: 'Alemanha', es: 'Alemania', en: 'Germany', dial: '49' },
  { code: 'GB', pt: 'Reino Unido', es: 'Reino Unido', en: 'United Kingdom', dial: '44' },
  { code: 'AO', pt: 'Angola', es: 'Angola', en: 'Angola', dial: '244' },
  { code: 'MZ', pt: 'Moçambique', es: 'Mozambique', en: 'Mozambique', dial: '258' },
  { code: 'ZA', pt: 'África do Sul', es: 'Sudáfrica', en: 'South Africa', dial: '27' },
]

export const countryOf = (code: string | null | undefined) => COUNTRIES.find((c) => c.code === (code ?? '').toUpperCase()) ?? null

/** Países em ordem alfabética no idioma do formulário (para o campo de lista). */
export function countryOptions(lang: FormLanguage) {
  return [...COUNTRIES].sort((a, b) => a[lang].localeCompare(b[lang], lang)).map((c) => ({ code: c.code, name: c[lang] }))
}

/**
 * Telefone com o país escolhido: fora do Brasil, número sem "+" ganha o DDI do país (o cliente digita o número como
 * no país dele). No Brasil, a regra de sempre (DDD + número).
 */
export function phoneWithCountry(raw: string, country: string | null): string | null {
  const c = countryOf(country)
  if (!c || c.code === 'BR') return normalizePhone(raw)
  const t = raw.trim()
  if (/^(\+|00)/.test(t)) return internationalPhone(t) ?? (t.replace(/\D/g, '').startsWith('55') ? normalizePhone(t) : null)
  let digits = t.replace(/\D/g, '')
  // Já começa com o DDI e tem o tamanho de um número completo (ex.: "5491123456789"): não repete o código.
  if (!(digits.startsWith(c.dial) && digits.length >= c.dial.length + 8)) digits = `${c.dial}${digits.replace(/^0+/, '')}`
  // Argentina: no WhatsApp o celular leva o 9 depois do 54 (+54 9 + código de área + número, 10 dígitos).
  if (c.code === 'AR' && digits.length === 12 && !digits.startsWith('549')) digits = `549${digits.slice(2)}`
  return internationalPhone(`+${digits}`)
}

/** Textos fixos do formulário no idioma escolhido (as perguntas e o botão vêm do cadastro do formulário). */
export const FORM_TEXTS: Record<FormLanguage, { required: string; invalidEmail: string; invalidPhone: string; invalidPhoneIntl: string; invalidState: string; invalidCountry: string; pickOption: string; tooLong: string; needContact: string; checkFields: string; received: string; select: string; fillRequired: string; sendFail: string; sent: string; privacy: string; privacyLink: string; phonePlaceholder: string; phonePlaceholderIntl: string; close: string }> = {
  pt: {
    required: 'Preencha este campo.',
    invalidEmail: 'E-mail inválido.',
    invalidPhone: 'Telefone inválido. Use DDD + número.',
    invalidPhoneIntl: 'Telefone inválido. Use o número com o código de área.',
    invalidState: 'Estado inválido.',
    invalidCountry: 'Escolha o país.',
    pickOption: 'Escolha uma das opções.',
    tooLong: 'Texto muito longo.',
    needContact: 'Informe o e-mail ou o WhatsApp.',
    checkFields: 'Confira os campos destacados.',
    received: 'Recebido.',
    select: 'Selecione',
    fillRequired: 'Preencha os campos obrigatórios (*).',
    sendFail: 'Não foi possível enviar agora. Tente novamente.',
    sent: 'Enviado!',
    privacy: 'Seus dados são tratados conforme a nossa ',
    privacyLink: 'Política de Privacidade',
    phonePlaceholder: '(00) 00000-0000',
    phonePlaceholderIntl: 'Código de área + número',
    close: 'Fechar',
  },
  es: {
    required: 'Completa este campo.',
    invalidEmail: 'Correo electrónico no válido.',
    invalidPhone: 'Teléfono no válido.',
    invalidPhoneIntl: 'Teléfono no válido. Escribe el número con el código de área.',
    invalidState: 'Estado no válido.',
    invalidCountry: 'Elige el país.',
    pickOption: 'Elige una de las opciones.',
    tooLong: 'Texto demasiado largo.',
    needContact: 'Informa el correo o el WhatsApp.',
    checkFields: 'Revisa los campos marcados.',
    received: 'Recibido.',
    select: 'Selecciona',
    fillRequired: 'Completa los campos obligatorios (*).',
    sendFail: 'No fue posible enviar ahora. Inténtalo de nuevo.',
    sent: '¡Enviado!',
    privacy: 'Tus datos se tratan según nuestra ',
    privacyLink: 'Política de Privacidad',
    phonePlaceholder: 'Código de área + número',
    phonePlaceholderIntl: 'Código de área + número',
    close: 'Cerrar',
  },
  en: {
    required: 'Please fill in this field.',
    invalidEmail: 'Invalid email.',
    invalidPhone: 'Invalid phone number.',
    invalidPhoneIntl: 'Invalid phone number. Include the area code.',
    invalidState: 'Invalid state.',
    invalidCountry: 'Choose your country.',
    pickOption: 'Choose one of the options.',
    tooLong: 'Text is too long.',
    needContact: 'Enter your email or WhatsApp.',
    checkFields: 'Please check the highlighted fields.',
    received: 'Received.',
    select: 'Select',
    fillRequired: 'Please fill in the required fields (*).',
    sendFail: 'Could not send right now. Please try again.',
    sent: 'Sent!',
    privacy: 'Your data is handled according to our ',
    privacyLink: 'Privacy Policy',
    phonePlaceholder: 'Area code + number',
    phonePlaceholderIntl: 'Area code + number',
    close: 'Close',
  },
}

export const formLanguage = (v: unknown): FormLanguage => (FORM_LANGUAGES.includes(v as FormLanguage) ? (v as FormLanguage) : 'pt')
