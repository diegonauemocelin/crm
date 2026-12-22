import { createHash } from 'node:crypto'

/**
 * Público da Meta (lista de clientes) mantido pelo CRM. Única exceção à regra "integrações de anúncios são só leitura"
 * (decisão do usuário em 22/12/2026): o CRM só troca as pessoas de UM público personalizado escolhido; campanhas,
 * conjuntos, anúncios e orçamentos nunca são alterados.
 *
 * Documentação usada (Marketing API, Custom Audiences): POST /{audience_id}/usersreplace troca todas as pessoas do
 * público pelas enviadas, em lotes de até 10.000 na mesma sessão (session_id, batch_seq a partir de 1, last_batch_flag
 * no último), sem reiniciar o aprendizado dos conjuntos. Dados normalizados e com hash SHA-256 (hex minúsculo).
 */

export const SCHEMA = ['EMAIL', 'PHONE', 'FN', 'LN', 'CT', 'ST', 'COUNTRY'] as const
/** Máximo de pessoas por chamada (documentação da Meta). */
export const BATCH = 10_000

export interface PublicoMetaConfig {
  enabled: boolean
  /** Conta de anúncio (act_…) do público; uma das contas da integração Meta Ads. */
  adAccountId: string | null
  audienceId: string | null
  audienceName: string | null
  lastRun: PublicoMetaRun | null
}

export interface PublicoMetaRun {
  at: string
  ok: boolean
  sent: number
  invalid: number
  message: string
}

export const DEFAULT_PUBLICO_META: PublicoMetaConfig = { enabled: false, adAccountId: null, audienceId: null, audienceName: null, lastRun: null }

export interface LeadForAudience {
  name: string | null
  email: string | null
  phone: string | null
  city: string | null
  state: string | null
  country: string | null
}

const sha = (v: string) => (v ? createHash('sha256').update(v, 'utf8').digest('hex') : '')
const noAccents = (v: string) => v.normalize('NFD').replace(/[\u0300-\u036f]/g, '')

export function normEmail(v: string | null): string {
  const e = (v ?? '').trim().toLowerCase()
  return /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/.test(e) ? e : ''
}

/** Só números, com o código do país (55 no Brasil, quando falta) e sem zeros à esquerda. */
export function normPhone(v: string | null, country: string): string {
  let d = (v ?? '').replace(/\D/g, '').replace(/^0+/, '')
  if (country === 'br') {
    if ((d.length === 10 || d.length === 11) && !d.startsWith('55')) d = `55${d}`
    return d.startsWith('55') && (d.length === 12 || d.length === 13) ? d : ''
  }
  return d.length >= 8 && d.length <= 15 ? d : ''
}

/** Nome: minúsculas, sem pontuação nem números (letras acentuadas ficam, em UTF-8, como a Meta aceita). */
export function splitName(v: string | null): { fn: string; ln: string } {
  const parts = (v ?? '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean)
  return { fn: parts[0] ?? '', ln: parts.length > 1 ? (parts[parts.length - 1] ?? '') : '' }
}

/** Cidade: a-z, sem acento, espaço nem pontuação. */
export const normCity = (v: string | null) => noAccents((v ?? '').toLowerCase()).replace(/[^a-z]/g, '')
/** UF de 2 letras, minúscula. */
export const normState = (v: string | null) => {
  const s = noAccents((v ?? '').toLowerCase()).replace(/[^a-z]/g, '')
  return s.length === 2 ? s : ''
}
/** País ISO de 2 letras, minúsculo (BR quando vazio). */
export const normCountry = (v: string | null) => {
  const c = (v ?? '').trim().toLowerCase()
  return /^[a-z]{2}$/.test(c) ? c : 'br'
}

/**
 * Linha do público na ordem de SCHEMA, com hash; null sem e-mail nem telefone válidos (não há como achar a pessoa).
 * Campo sem dado vai vazio, sem hash, como a Meta pede.
 */
export function audienceRow(l: LeadForAudience): string[] | null {
  const country = normCountry(l.country)
  const email = normEmail(l.email)
  const phone = normPhone(l.phone, country)
  if (!email && !phone) return null
  const { fn, ln } = splitName(l.name)
  return [email, phone, fn, ln, normCity(l.city), normState(l.state), country].map(sha)
}

/** Linhas sem repetir pessoa (mesmo e-mail ou mesmo telefone). */
export function audienceRows(leads: LeadForAudience[]): string[][] {
  const out: string[][] = []
  const seen = new Set<string>()
  for (const l of leads) {
    const r = audienceRow(l)
    if (!r) continue
    const keys = [r[0] && `e:${r[0]}`, r[1] && `p:${r[1]}`].filter(Boolean) as string[]
    const dup = keys.some((k) => seen.has(k))
    // A mesma pessoa com outro dado (ex.: e-mail já visto e telefone novo): o telefone também fica marcado.
    keys.forEach((k) => seen.add(k))
    if (!dup) out.push(r)
  }
  return out
}

/** Lotes da sessão de troca (usersreplace): até BATCH linhas cada, o último marcado. */
export function replaceBatches(rows: string[][], sessionId: number, size = BATCH) {
  const total = Math.max(1, Math.ceil(rows.length / size))
  return Array.from({ length: total }, (_, i) => ({
    payload: { schema: [...SCHEMA], data: rows.slice(i * size, (i + 1) * size) },
    session: { session_id: sessionId, batch_seq: i + 1, last_batch_flag: i === total - 1, estimated_num_total: rows.length },
  }))
}

/** Limpa o que vem da tela. */
export function cleanPublicoMeta(raw: Record<string, unknown>, base: PublicoMetaConfig): PublicoMetaConfig {
  const act = typeof raw.adAccountId === 'string' ? raw.adAccountId.trim().match(/^(?:act_)?(\d{5,20})$/) : null
  const aud = typeof raw.audienceId === 'string' ? raw.audienceId.trim().match(/^\d{5,25}$/) : null
  return {
    enabled: 'enabled' in raw ? raw.enabled === true : base.enabled,
    adAccountId: 'adAccountId' in raw ? (act ? `act_${act[1]}` : null) : base.adAccountId,
    audienceId: 'audienceId' in raw ? (aud ? aud[0] : null) : base.audienceId,
    audienceName: 'audienceName' in raw ? (typeof raw.audienceName === 'string' ? raw.audienceName.trim().slice(0, 200) || null : null) : base.audienceName,
    lastRun: base.lastRun,
  }
}

/** Roda de novo depois de 24 horas da última tentativa. */
export const due = (c: PublicoMetaConfig, now: number) => c.enabled && !!c.audienceId && (!c.lastRun || now - Date.parse(c.lastRun.at) >= 24 * 3_600_000)

export interface GraphError {
  error?: { message?: string; code?: number; error_subcode?: number }
}

/** Mensagem em português para os erros mais comuns da Meta. */
export function metaError(e: GraphError['error'], status: number): string {
  const sub = e?.error_subcode
  if (sub === 1870090) return 'A conta de anúncio ainda não aceitou os Termos de Públicos Personalizados da Meta (Gerenciador de Públicos › criar público por lista aceita os termos).'
  if (sub === 1870050) return 'Sem permissão no público: confira se a conta de anúncio está no Business Manager e se o usuário do sistema tem acesso a ela.'
  if (sub === 1870145) return 'A Meta ainda está processando a troca anterior deste público. Tente de novo mais tarde.'
  if (e?.code === 190) return 'Token da Meta inválido ou vencido (Configurações › Marketing › Meta Ads).'
  if (e?.code === 200 || e?.code === 10) return 'O token da Meta não tem a permissão ads_management para alterar públicos. Gere o token do usuário do sistema de novo marcando ads_management.'
  if (e?.code === 80003) return 'Limite de chamadas da Meta para a conta de anúncio. A próxima tentativa é automática.'
  return `Meta: ${e?.message ?? `erro HTTP ${status}`}`
}
