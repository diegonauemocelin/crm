/**
 * SEO automático dos produtos da loja (Magazord): regras puras (testadas em test/seo-automatico.spec.ts).
 *
 * Pedido do usuário (30/12/2026): aplicar o SEO em todos os produtos de uma vez, com conferência diária, mudando só a
 * descrição e os demais campos, **nunca os títulos**. Então o modo automático só mexe na Meta-Description e na
 * Descrição resumida (e, se a pessoa marcar, nas palavras de busca). Títulos (Título SEO, Título página de produto,
 * Título da Descrição Geral), a URL e a Descrição Geral (texto completo, que é da "Descrição em blocos") ficam de fora.
 */
import type { SeoField, SeoFields } from '../integracoes/seo'

/** Campos que o modo automático pode enviar sempre. */
export const AUTO_FIELDS = ['metaDescription', 'summary'] as const satisfies readonly SeoField[]
/** Campo opcional (desligado por padrão): a Magazord não informa as atuais e enviar substitui. */
export const AUTO_OPTIONAL_FIELD = 'searchKeywords' as const satisfies SeoField
/** Nunca enviados pelo modo automático. */
export const AUTO_NEVER: readonly SeoField[] = ['seoTitle', 'pageTitle', 'title', 'url', 'description']

/** Produto já tratado pelo automático nestes dias fica de fora do "Aplicar em todos" (a não ser em "refazer"). */
export const AUTO_SKIP_DAYS = 30

export interface SeoAutoConfig {
  /** Enviar direto para a loja (padrão) ou só gerar para revisar. */
  mode: 'enviar' | 'revisar'
  /** Também enviar as palavras de busca da loja. */
  searchKeywords: boolean
  /** Conferência diária: texto mudado fora do CRM volta sozinho ao que o CRM enviou. */
  resend: boolean
  /** Conferência diária: produtos novos da loja entram na fila do automático. */
  includeNew: boolean
}
export const DEFAULT_SEO_AUTO: SeoAutoConfig = { mode: 'enviar', searchKeywords: false, resend: true, includeNew: true }

export function cleanSeoAutoConfig(raw: Partial<Record<keyof SeoAutoConfig, unknown>> | null | undefined, base: SeoAutoConfig = DEFAULT_SEO_AUTO): SeoAutoConfig {
  const r = raw ?? {}
  const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d)
  return {
    mode: r.mode === 'revisar' || r.mode === 'enviar' ? r.mode : base.mode,
    searchKeywords: bool(r.searchKeywords, base.searchKeywords),
    resend: bool(r.resend, base.resend),
    includeNew: bool(r.includeNew, base.includeNew),
  }
}

/** Campos que o automático pode mexer com esta configuração. */
export function autoFields(cfg: Pick<SeoAutoConfig, 'searchKeywords'>): SeoField[] {
  return cfg.searchKeywords ? [...AUTO_FIELDS, AUTO_OPTIONAL_FIELD] : [...AUTO_FIELDS]
}

/** Filtra uma lista de campos para só os permitidos no automático (títulos, URL e descrição nunca passam). */
export function onlyAutoFields(fields: readonly string[], cfg: Pick<SeoAutoConfig, 'searchKeywords'>): SeoField[] {
  const ok = new Set<string>(autoFields(cfg))
  return [...new Set(fields)].filter((f): f is SeoField => ok.has(f) && !AUTO_NEVER.includes(f as SeoField))
}

const norm = (v: string | undefined | null) => (v ?? '').replace(/\s+/g, ' ').trim()

/**
 * O que vai para a Magazord a partir da resposta da IA: só os campos permitidos que mudaram de verdade e não vieram
 * vazios. As palavras de busca (quando ligadas) vão sempre que a IA escrever algo, porque as atuais não são lidas.
 */
export function autoPayload(current: Partial<SeoFields>, answer: Partial<SeoFields>, cfg: Pick<SeoAutoConfig, 'searchKeywords'>) {
  const fields = onlyAutoFields(Object.keys(answer), cfg).filter((k) => {
    const v = norm(answer[k])
    if (!v) return false
    return k === 'searchKeywords' ? true : v !== norm(current[k])
  })
  const payload = Object.fromEntries(fields.map((k) => [k, answer[k]!.trim()])) as Partial<SeoFields>
  return { fields, payload }
}

export type DriftAction = 'ok' | 'reenviar' | 'revisar'

/**
 * Conferência diária: compara o que o CRM enviou por último com o que está na loja agora. Campo diferente foi mudado
 * fora do CRM (alguém no painel ou o ERP, como o Tcar). Com "Reenviar sozinho", volta ao texto do CRM; sem, fica na
 * lista para revisar. As palavras de busca não entram (a Magazord não informa as atuais).
 */
export function driftDecision(sent: Partial<SeoFields> | null | undefined, store: Partial<SeoFields>, resend: boolean): { fields: SeoField[]; action: DriftAction } {
  const fields = (Object.keys(sent ?? {}) as SeoField[]).filter((k) => k !== 'searchKeywords' && !AUTO_NEVER.includes(k) && typeof sent![k] === 'string' && norm(sent![k]) !== norm(store[k]))
  if (!fields.length) return { fields, action: 'ok' }
  return { fields, action: resend ? 'reenviar' : 'revisar' }
}

/** Produto entra no "Aplicar em todos"? Fica de fora quem o automático tratou há menos de AUTO_SKIP_DAYS (sem "refazer"). */
export function shouldQueue(item: { status: string; processedAt: Date | null } | null | undefined, redo: boolean, now = Date.now(), days = AUTO_SKIP_DAYS): boolean {
  if (redo || !item || !item.processedAt) return true
  if (!['ENVIADO', 'SEM_MUDANCA', 'REVISAR'].includes(item.status)) return true
  return now - item.processedAt.getTime() >= days * 86_400_000
}

export type AiErrorKind = 'cota' | 'temporario' | 'config' | 'produto'

/**
 * Tipo de erro da IA (ou da Magazord) para decidir o que fazer:
 *  - cota: limite do plano gratuito do Gemini (429) → pausa a fila e continua mais tarde;
 *  - temporario: Gemini/Magazord fora do ar ou lento → tenta de novo em alguns minutos;
 *  - config: sem chave, chave recusada ou integração desligada → pausa até alguém arrumar;
 *  - produto: problema só daquele produto → marca erro e segue.
 */
export function classifyAiError(message: string): AiErrorKind {
  const m = message.toLowerCase()
  if (/limite do plano gratuito|429|quota|resource_exhausted|rate limit|limite de (consultas|requisi)/.test(m)) return 'cota'
  if (/cadastre a chave|chave do gemini (n[ãa]o foi aceita|inv[áa]lida)|n[ãa]o tem permiss[ãa]o para este modelo|integra[çc][ãa]o (com a magazord )?(desligada|sem endere)|recusou o token|ligue a integra/.test(m)) return 'config'
  if (/demorou demais|n[ãa]o respondeu agora|n[ãa]o foi poss[íi]vel falar com o gemini|nenhum modelo do gemini dispon|tente de novo em instantes|magazord respondeu 5\d\d|fetch failed|econnreset|etimedout|socket hang up/.test(m)) return 'temporario'
  return 'produto'
}

const SP_OFFSET_MS = 3 * 3_600_000 // São Paulo: UTC-3 (sem horário de verão desde 2019)

/** Data (AAAA-MM-DD) e hora em São Paulo. */
export function spClock(now: number) {
  const d = new Date(now - SP_OFFSET_MS)
  return { day: d.toISOString().slice(0, 10), hour: d.getUTCHours() }
}

/** Hora da conferência diária (São Paulo): das 4h em diante, uma vez por dia. */
export const DAILY_CHECK_HOUR = 4

/** A conferência de hoje já pode rodar? Uma por dia, a partir das 4h (se o servidor estava fora às 4h, roda quando voltar). */
export function dailyCheckDue(lastDay: string | null | undefined, now: number) {
  const c = spClock(now)
  return c.hour >= DAILY_CHECK_HOUR && lastDay !== c.day
}

/**
 * Quanto esperar quando a IA bate no limite. 1ª vez: 10 min (limite por minuto); 2ª: 1 h; da 3ª em diante: até as
 * 5h30 de São Paulo (8h30 UTC), depois da virada da cota diária do Gemini (meia-noite no horário do Pacífico).
 */
export function quotaResumeAt(streak: number, now: number): number {
  if (streak <= 1) return now + 10 * 60_000
  if (streak === 2) return now + 60 * 60_000
  const d = new Date(now)
  const next = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 8, 30)
  return next > now + 60 * 60_000 ? next : next + 86_400_000
}
