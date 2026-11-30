// Modelos do Gemini que a chave pode usar. O Google aposenta modelos para chaves novas (ex.: o gemini-2.5-flash
// deixou de valer em 11/2026): em vez de depender só da lista fixa, consulta os modelos da chave (cache de 1 hora) e
// tenta os da lista que existem, depois os outros Flash disponíveis. Funções puras testadas em
// test/gemini-modelos.spec.ts.
import { createHash } from 'node:crypto'
import { type GeminiModel, rankModels } from '../email/ia'

const LIST_URL = 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000'
/** Apelidos que o Google mantém apontando para o Flash atual (usados quando a lista não abre). */
export const GEMINI_ALIASES = ['gemini-flash-latest', 'gemini-flash-lite-latest']

/** Ordem final: os preferidos que a chave tem, depois os outros Flash da chave. Sem lista: preferidos + apelidos. */
export function mergeGeminiModels(preferred: readonly string[], available: GeminiModel[] | null): string[] {
  if (!available?.length) return [...new Set([...preferred, ...GEMINI_ALIASES])]
  const names = new Set(available.filter((m) => (m.supportedGenerationMethods ?? []).includes('generateContent')).map((m) => m.name.replace(/^models\//, '')))
  const ranked = rankModels(available, 'caprichado')
  const out = [...preferred.filter((m) => names.has(m)), ...ranked]
  return [...new Set(out.length ? out : [...preferred, ...GEMINI_ALIASES])]
}

/** Resumo dos erros por modelo (o primeiro de cada mensagem diferente), para o usuário entender o motivo. */
export function geminiErrors(errors: { model: string; message: string }[]) {
  const seen = new Set<string>()
  const parts: string[] = []
  for (const e of errors) {
    const msg = e.message.replace(/\s+/g, ' ').trim().slice(0, 220)
    if (seen.has(msg)) continue
    seen.add(msg)
    parts.push(`${e.model}: ${msg}`)
  }
  return parts.slice(0, 3).join(' · ')
}

/** Erro que vale para qualquer modelo (chave inválida ou sem permissão): não adianta tentar o próximo. */
export const geminiKeyError = (status: number, message: string) => status === 401 || status === 403 || (status === 400 && /api[ _-]?key/i.test(message))

const cache = new Map<string, { at: number; models: GeminiModel[] | null }>()

/** Modelos para tentar, nesta ordem, com a chave informada. */
export async function geminiModelsFor(apiKey: string, preferred: readonly string[]): Promise<string[]> {
  const k = createHash('sha256').update(apiKey).digest('hex').slice(0, 16)
  const hit = cache.get(k)
  if (hit && Date.now() - hit.at < 3_600_000) return mergeGeminiModels(preferred, hit.models)
  let models: GeminiModel[] | null = null
  try {
    const res = await fetch(LIST_URL, { headers: { 'x-goog-api-key': apiKey }, signal: AbortSignal.timeout(15_000) })
    if (res.ok) models = ((await res.json()) as { models?: GeminiModel[] }).models ?? null
  } catch {
    models = null
  }
  // Falha na lista: guarda por pouco tempo (5 min) para tentar de novo logo.
  cache.set(k, { at: models ? Date.now() : Date.now() - 3_300_000, models })
  return mergeGeminiModels(preferred, models)
}
