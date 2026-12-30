import { describe, expect, it } from 'vitest'
import { seoPrompt } from '../src/integracoes/seo'
import {
  AUTO_FIELDS,
  AUTO_NEVER,
  autoFields,
  autoPayload,
  classifyAiError,
  cleanSeoAutoConfig,
  dailyCheckDue,
  DEFAULT_SEO_AUTO,
  driftDecision,
  onlyAutoFields,
  quotaResumeAt,
  shouldQueue,
  spClock,
} from '../src/seo/seo-automatico'

const facts = { name: 'Filtro', code: 'F1', brand: null, categories: [], attributes: [], ean: null }

describe('SEO automático: campos permitidos', () => {
  it('só meta-description e descrição resumida; palavras de busca só se ligadas', () => {
    expect(AUTO_FIELDS).toEqual(['metaDescription', 'summary'])
    expect(autoFields({ searchKeywords: false })).toEqual(['metaDescription', 'summary'])
    expect(autoFields({ searchKeywords: true })).toEqual(['metaDescription', 'summary', 'searchKeywords'])
    for (const k of ['seoTitle', 'pageTitle', 'title', 'url', 'description']) expect(AUTO_NEVER).toContain(k)
  })

  it('títulos, URL e descrição completa nunca passam no filtro', () => {
    const all = ['seoTitle', 'pageTitle', 'title', 'url', 'description', 'metaDescription', 'summary', 'searchKeywords', 'tituloComplemento']
    expect(onlyAutoFields(all, { searchKeywords: false })).toEqual(['metaDescription', 'summary'])
    expect(onlyAutoFields(all, { searchKeywords: true })).toEqual(['metaDescription', 'summary', 'searchKeywords'])
  })

  it('o que vai para a loja: só campos permitidos que mudaram e não vieram vazios', () => {
    const current = { seoTitle: 'Antigo', metaDescription: 'Meta  igual', summary: 'Resumo velho', title: 'T', description: '<p>x</p>', url: 'a' }
    const answer = { seoTitle: 'Novo título', pageTitle: 'P', title: 'Outro', url: 'nova-url', description: '<p>nova</p>', metaDescription: 'Meta igual', summary: 'Resumo novo', searchKeywords: 'filtro, óleo' }
    expect(autoPayload(current, answer, { searchKeywords: false })).toEqual({ fields: ['summary'], payload: { summary: 'Resumo novo' } })
    expect(autoPayload(current, answer, { searchKeywords: true }).fields).toEqual(['summary', 'searchKeywords'])
    expect(autoPayload(current, { metaDescription: '  ', summary: '' }, { searchKeywords: false }).fields).toEqual([])
  })

  it('configuração: padrão enviar direto, sem palavras de busca, reenviar sozinho e incluir novos', () => {
    expect(DEFAULT_SEO_AUTO).toEqual({ mode: 'enviar', searchKeywords: false, resend: true, includeNew: true })
    expect(cleanSeoAutoConfig({ mode: 'x', resend: 'sim', searchKeywords: true })).toEqual({ mode: 'enviar', searchKeywords: true, resend: true, includeNew: true })
    expect(cleanSeoAutoConfig({ mode: 'revisar', resend: false })).toMatchObject({ mode: 'revisar', resend: false })
  })

  it('pedido para a IA restrito aos campos do automático não pede títulos nem URL', () => {
    const p = seoPrompt(facts, { summary: 'Resumo' }, '', ['metaDescription', 'summary'])
    expect(p).toContain('Formato: {"metaDescription":"","summary":""}')
    expect(p).toContain('Descrição resumida atual: Resumo')
    expect(p).not.toMatch(/- seoTitle:|- url:|- pageTitle:|- title:|- description:/)
    // Sem restrição, o pedido continua com todos os campos.
    expect(seoPrompt(facts, {})).toContain('"seoTitle":""')
  })
})

describe('SEO automático: conferência diária', () => {
  it('detecta texto mudado fora do CRM e decide reenviar ou revisar', () => {
    const sent = { metaDescription: 'Meta do CRM', summary: 'Resumo do CRM' }
    expect(driftDecision(sent, { metaDescription: 'Meta do CRM ', summary: 'Resumo  do CRM' }, true)).toEqual({ fields: [], action: 'ok' })
    expect(driftDecision(sent, { metaDescription: 'Meta do Tcar', summary: 'Resumo do CRM' }, true)).toEqual({ fields: ['metaDescription'], action: 'reenviar' })
    expect(driftDecision(sent, { metaDescription: '', summary: 'Outro' }, false)).toEqual({ fields: ['metaDescription', 'summary'], action: 'revisar' })
  })

  it('não confere palavras de busca nem campos fora do automático', () => {
    expect(driftDecision({ searchKeywords: 'a', seoTitle: 'X', description: 'Y' } as never, {}, true)).toEqual({ fields: [], action: 'ok' })
    expect(driftDecision(null, { summary: 'x' }, true).action).toBe('ok')
  })

  it('roda uma vez por dia, a partir das 4h de São Paulo', () => {
    const at = (iso: string) => Date.parse(iso)
    expect(spClock(at('2026-12-30T06:59:00Z'))).toEqual({ day: '2026-12-30', hour: 3 })
    expect(dailyCheckDue(null, at('2026-12-30T06:59:00Z'))).toBe(false)
    expect(dailyCheckDue(null, at('2026-12-30T07:00:00Z'))).toBe(true)
    expect(dailyCheckDue('2026-12-30', at('2026-12-30T15:00:00Z'))).toBe(false)
    expect(dailyCheckDue('2026-12-29', at('2026-12-30T15:00:00Z'))).toBe(true)
    // 1h de São Paulo do dia 31 ainda é antes das 4h.
    expect(dailyCheckDue('2026-12-30', at('2026-12-31T04:00:00Z'))).toBe(false)
  })

  it('fila: pula quem o automático tratou há pouco, a não ser em refazer', () => {
    const now = Date.parse('2026-12-30T12:00:00Z')
    const recent = { status: 'ENVIADO', processedAt: new Date(now - 5 * 86_400_000) }
    expect(shouldQueue(null, false, now)).toBe(true)
    expect(shouldQueue(recent, false, now)).toBe(false)
    expect(shouldQueue(recent, true, now)).toBe(true)
    expect(shouldQueue({ status: 'ERRO', processedAt: recent.processedAt }, false, now)).toBe(true)
    expect(shouldQueue({ status: 'SEM_MUDANCA', processedAt: new Date(now - 31 * 86_400_000) }, false, now)).toBe(true)
  })
})

describe('SEO automático: erros da IA', () => {
  it('limite do Gemini pausa a fila; erro temporário tenta de novo; chave e integração pausam; o resto é do produto', () => {
    expect(classifyAiError('Limite do plano gratuito do Gemini atingido. Tente de novo em alguns minutos.')).toBe('cota')
    expect(classifyAiError('Gemini 429 RESOURCE_EXHAUSTED')).toBe('cota')
    expect(classifyAiError('O Gemini não respondeu agora. Tente de novo em instantes.')).toBe('temporario')
    expect(classifyAiError('O Gemini demorou demais para responder. Tente de novo.')).toBe('temporario')
    expect(classifyAiError('Magazord respondeu 503')).toBe('temporario')
    expect(classifyAiError('Para usar a IA, cadastre a chave do Gemini em Configurações › E-mail marketing (é gratuita no Google AI Studio).')).toBe('config')
    expect(classifyAiError('A chave do Gemini não foi aceita. Confira a chave em Configurações → E-mail marketing.')).toBe('config')
    expect(classifyAiError('Integração com a Magazord desligada.')).toBe('config')
    expect(classifyAiError('a IA não respondeu no formato esperado')).toBe('produto')
    expect(classifyAiError('Produto X não encontrado na consulta detalhada da Magazord')).toBe('produto')
  })

  it('pausa pela cota: 10 min, depois 1 h, depois até a virada da cota diária', () => {
    const now = Date.parse('2026-12-30T15:00:00Z')
    expect(quotaResumeAt(1, now) - now).toBe(10 * 60_000)
    expect(quotaResumeAt(2, now) - now).toBe(60 * 60_000)
    expect(new Date(quotaResumeAt(3, now)).toISOString()).toBe('2026-12-31T08:30:00.000Z')
    expect(new Date(quotaResumeAt(3, Date.parse('2026-12-30T02:00:00Z'))).toISOString()).toBe('2026-12-30T08:30:00.000Z')
  })
})
