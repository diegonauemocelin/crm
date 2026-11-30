import { Logger } from '@nestjs/common'
import { geminiErrors, geminiKeyError, geminiModelsFor } from './gemini-modelos'

const log = new Logger('Gemini')

export interface GroundedOptions {
  /** Pesquisa do Google (padrão: sim). */
  search?: boolean
  /** Tempo máximo de cada modelo (ms). */
  timeoutMs?: number
  /** Quantos modelos tentar no máximo. */
  maxTries?: number
  /** Hora limite (Date.now()) para todas as tentativas. */
  deadline?: number
}

/** Gemini (plano gratuito do Google) com a pesquisa do Google: o texto da resposta e os links que ele leu. */
const GEMINI_API = 'https://generativelanguage.googleapis.com/v1beta/models'

export async function geminiGrounded(apiKey: string, models: string[], prompt: string, images: { mime: string; data: string }[] = [], opts: GroundedOptions = {}): Promise<{ text: string; sources: string[]; model: string }> {
  const { search = true, timeoutMs = 3 * 60_000, maxTries = 6, deadline } = opts
  let tries = 0
  const errors: { model: string; message: string }[] = []
  for (const model of await geminiModelsFor(apiKey, models)) {
    // Limite de tentativas e de tempo total: a tela espera, e o proxy corta pedidos longos.
    const left = deadline ? deadline - Date.now() : timeoutMs
    if (tries++ >= maxTries) break
    if (left < 10_000) {
      errors.push({ model, message: 'tempo esgotado' })
      break
    }
    const started = Date.now()
    let res: Response
    try {
      res = await fetch(`${GEMINI_API}/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify({ contents: [{ role: 'user', parts: [...images.map((i) => ({ inline_data: { mime_type: i.mime, data: i.data } })), { text: prompt }] }], ...(search ? { tools: [{ google_search: {} }] } : {}), generationConfig: { temperature: 0.3, maxOutputTokens: 8192 } }),
        signal: AbortSignal.timeout(Math.min(timeoutMs, left)),
      })
    } catch (e) {
      const message = (e as Error).name === 'TimeoutError' ? `sem resposta em ${Math.round((Date.now() - started) / 1000)} s` : (e as Error).message
      errors.push({ model, message })
      log.warn(`Gemini ${model}: ${message}`)
      continue
    }
    const data = (await res.json().catch(() => ({}))) as {
      error?: { message?: string }
      candidates?: { content?: { parts?: { text?: string }[] }; groundingMetadata?: { groundingChunks?: { web?: { uri?: string; title?: string } }[] } }[]
      modelVersion?: string
    }
    if (!res.ok) {
      const message = data.error?.message ?? `HTTP ${res.status}`
      if (geminiKeyError(res.status, message)) throw new Error(`O Gemini recusou a chave: ${message}`)
      // Modelo aposentado, sem cota ou ocupado: tenta o próximo.
      errors.push({ model, message })
      log.warn(`Gemini ${model}: HTTP ${res.status} ${message.slice(0, 200)}`)
      continue
    }
    const cand = data.candidates?.[0]
    const text = (cand?.content?.parts ?? []).map((p) => p.text ?? '').join('')
    if (!text.trim()) {
      errors.push({ model, message: 'resposta vazia' })
      continue
    }
    const sources = (cand?.groundingMetadata?.groundingChunks ?? []).map((c) => c.web?.uri ?? '').filter((u) => /^https:\/\//.test(u)).slice(0, 20)
    return { text, sources, model: data.modelVersion ?? model }
  }
  // Cota gratuita esgotada em todos os modelos tentados: mensagem curta em português, sem o texto longo do Google.
  if (errors.length && errors.every((e) => /quota|resource[_ ]exhausted|rate limit|exceeded/i.test(e.message))) {
    throw new Error(`A cota gratuita do Gemini acabou por hoje (modelos tentados: ${[...new Set(errors.map((e) => e.model))].join(', ')}). Use o Claude ou tente de novo amanhã.`)
  }
  throw new Error(`O Gemini não respondeu (${geminiErrors(errors) || 'sem modelos'}). No plano gratuito há limite por dia; tente mais tarde.`)
}

/** Claude com a pesquisa na web da Anthropic: o texto final da resposta e os links citados. */
export async function claudeGrounded(apiKey: string, model: string, prompt: string): Promise<{ text: string; sources: string[]; model: string }> {
  const { default: Anthropic } = await import('@anthropic-ai/sdk')
  const client = new Anthropic({ apiKey, timeout: 10 * 60_000 })
  const tools = [{ type: 'web_search_20260209', name: 'web_search', max_uses: 12, user_location: { type: 'approximate', country: 'BR' } }] as unknown as Parameters<typeof client.messages.create>[0]['tools']
  const messages: { role: 'user' | 'assistant'; content: unknown }[] = [{ role: 'user', content: prompt }]
  const sources = new Set<string>()
  for (let turn = 0; turn < 6; turn++) {
    const msg = await client.messages.create({ model, max_tokens: 16000, tools, messages } as Parameters<typeof client.messages.create>[0] & { stream?: false })
    if (msg.stop_reason === 'refusal') throw new Error('A IA recusou esta análise.')
    for (const b of msg.content as { type: string; content?: unknown; citations?: { url?: string }[] }[]) {
      if (b.type === 'web_search_tool_result' && Array.isArray(b.content)) for (const r of b.content as { url?: string }[]) if (r.url?.startsWith('https://')) sources.add(r.url)
      for (const c of b.citations ?? []) if (c.url?.startsWith('https://')) sources.add(c.url)
    }
    if (msg.stop_reason === 'pause_turn') {
      messages.push({ role: 'assistant', content: msg.content })
      continue
    }
    const text = (msg.content as { type: string; text?: string }[]).filter((b) => b.type === 'text').map((b) => b.text ?? '').join('')
    return { text, sources: [...sources].slice(0, 20), model: msg.model }
  }
  throw new Error('A IA não terminou a análise. Tente de novo.')
}

/**
 * Claude (pago, chave da Anthropic) lendo imagem e texto, sem pesquisa na web: o texto da resposta. Esforço baixo (ler
 * um print e informar medidas conhecidas não pede raciocínio longo); fallback do servidor em caso de recusa (menos no Haiku).
 */
export async function claudeVision(apiKey: string, model: string, prompt: string, images: { mime: string; data: string }[] = []): Promise<{ text: string; model: string }> {
  const { default: Anthropic } = await import('@anthropic-ai/sdk')
  const client = new Anthropic({ apiKey, timeout: 3 * 60_000, maxRetries: 1 })
  type Mime = 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif'
  try {
    const msg = await client.beta.messages
      .stream({
        model,
        max_tokens: 16000,
        output_config: { effort: 'low' },
        // O Haiku não tem fallback do servidor; os outros modelos usam.
        ...(model.startsWith('claude-haiku') ? {} : { betas: ['server-side-fallback-2026-07-01' as const], fallbacks: 'default' as const }),
        messages: [{ role: 'user', content: [...images.map((i) => ({ type: 'image' as const, source: { type: 'base64' as const, media_type: i.mime as Mime, data: i.data } })), { type: 'text' as const, text: prompt }] }],
      })
      .finalMessage()
    if (msg.stop_reason === 'refusal') throw new Error('A IA recusou esta leitura.')
    const text = (msg.content as { type: string; text?: string }[]).filter((b) => b.type === 'text').map((b) => b.text ?? '').join('')
    if (!text.trim()) throw new Error('O Claude não devolveu resposta. Tente de novo.')
    return { text, model: msg.model }
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) throw new Error('Chave da Anthropic (Claude) inválida ou revogada.')
    if (e instanceof Anthropic.PermissionDeniedError) throw new Error('A chave da Anthropic (Claude) não tem permissão.')
    if (e instanceof Anthropic.RateLimitError) throw new Error('Limite de uso da Anthropic atingido (ou saldo esgotado). Tente mais tarde.')
    if (e instanceof Anthropic.BadRequestError) throw new Error(`A Anthropic recusou o pedido: ${e.message}`)
    if (e instanceof Anthropic.APIConnectionError) throw new Error('Sem conexão com a Anthropic (Claude).')
    if (e instanceof Anthropic.APIError) throw new Error(`Erro na Anthropic (${e.status ?? 'rede'}).`)
    throw e
  }
}
