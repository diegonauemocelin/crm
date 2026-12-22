/**
 * Marketing › App da loja: números do app (Google Analytics 4) e notificações para quem tem o app da loja instalado
 * (Firebase Cloud Messaging HTTP v1). Regras puras, sem Nest: configuração, validação da campanha, montagem exata da
 * mensagem (só campos da documentação oficial), tamanho, erros do Google em português e leitura dos números do GA4.
 *
 * Documentação conferida em 22/12/2026:
 * - envio: https://firebase.google.com/docs/reference/fcm/rest/v1/projects.messages/send
 * - mensagem: https://firebase.google.com/docs/reference/fcm/rest/v1/projects.messages
 * - erros: https://firebase.google.com/docs/reference/fcm/rest/v1/ErrorCode
 * - rótulo: https://firebase.google.com/docs/cloud-messaging/understand-delivery
 * A API do FCM não envia para "todos que têm o app" (isso é só do console): o destino é um tópico ou uma condição.
 */
import { httpsUrl } from '../webpush/webpush'

export const SETTINGS_KEY = 'app_loja'
export const FCM_SCOPE = 'https://www.googleapis.com/auth/firebase.messaging'
export const FCM_API = 'https://fcm.googleapis.com/v1'
/** Papel que a conta de serviço precisa no projeto do Firebase (documentação "control-access"). */
export const FCM_ROLE = 'Firebase Cloud Messaging API Admin'

export const NAME_MAX = 80
export const TITLE_MAX = 100
export const BODY_MAX = 500
export const DATA_MAX = 10
export const DATA_KEY_MAX = 50
export const DATA_VALUE_MAX = 300
/** Envio para tópico: até 2048 bytes de carga (chaves e valores), segundo a documentação de erros. */
export const TOPIC_PAYLOAD_MAX = 2048

/** Expiração: o mesmo valor vira android.ttl ("Ns") e o cabeçalho apns-expiration (data em segundos). */
export const TTL_OPTIONS = [
  { seconds: 3600, label: '1 hora' },
  { seconds: 86_400, label: '1 dia' },
  { seconds: 3 * 86_400, label: '3 dias' },
  { seconds: 7 * 86_400, label: '1 semana' },
  { seconds: 2_419_200, label: '4 semanas' },
] as const
export const TTL_MAX = 2_419_200

export interface AppLojaSettings {
  enabled: boolean
  /** ID do projeto do Firebase (Configurações do projeto › Geral), não o nome de exibição. */
  projectId: string
  /** Tópico em que o app inscreve os aparelhos (sem /topics/). */
  topic: string
  /** Alternativa ao tópico: condição com até 5 tópicos ("'a' in topics && 'b' in topics"). */
  condition: string
  /** Conta de serviço: a do Google Analytics (padrão) ou uma chave própria para o Firebase. */
  credential: 'ga4' | 'propria'
  clientEmail: string
  privateKeyEnc: string | null
  /** Projeto do Google Cloud dono da chave própria (onde a API do FCM precisa estar ativada). */
  keyProjectId: string
  /** Propriedade do GA4 ligada ao Firebase (pode não ser a do site). Vazio: a do Google Analytics. */
  ga4PropertyId: string
  /** Canal de notificações do Android padrão (o app precisa ter criado; se não existir, vale o do app). */
  channelId: string
  updatedAt: string | null
}

export const DEFAULT_SETTINGS: AppLojaSettings = {
  enabled: false,
  projectId: '',
  topic: '',
  condition: '',
  credential: 'ga4',
  clientEmail: '',
  privateKeyEnc: null,
  keyProjectId: '',
  ga4PropertyId: '',
  channelId: '',
  updatedAt: null,
}

/** ID do projeto do Google Cloud/Firebase: 6 a 30 letras minúsculas, números e hífens, começando com letra. */
export function cleanProjectId(raw: unknown): string | null {
  const v = typeof raw === 'string' ? raw.trim().toLowerCase() : ''
  return /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(v) ? v : null
}

/** Nome do tópico como a API pede: sem "/topics/" e só [a-zA-Z0-9-_.~%] (até 900). */
export function cleanTopic(raw: unknown): string | null {
  const v = typeof raw === 'string' ? raw.trim().replace(/^\/?topics\//, '') : ''
  return /^[A-Za-z0-9_.~%-]{1,900}$/.test(v) ? v : null
}

/**
 * Condição com tópicos: "'a' in topics && ('b' in topics || 'c' in topics)". A documentação mostra só &&, || e
 * parênteses, com até 5 tópicos. Devolve o texto normalizado ou o motivo da recusa.
 */
export function cleanCondition(raw: unknown): { value: string } | { error: string } {
  const v = typeof raw === 'string' ? raw.trim().replace(/\s+/g, ' ') : ''
  if (!v) return { error: 'Escreva a condição.' }
  if (v.length > 1000) return { error: 'Condição longa demais.' }
  const topics = [...v.matchAll(/'([^']*)' in topics/g)].map((m) => m[1]!)
  if (!topics.length) return { error: "Use o formato 'nome' in topics, ligando com && ou ||." }
  if (topics.length > 5) return { error: 'A condição aceita no máximo 5 tópicos.' }
  if (topics.some((t) => !cleanTopic(t))) return { error: 'Nome de tópico inválido na condição: use letras, números e - _ . ~ %.' }
  const rest = v.replace(/'[^']*' in topics/g, ' T ').replace(/&&|\|\||[()]/g, ' ').trim()
  if (rest.split(/\s+/).some((w) => w !== 'T')) return { error: "A condição só pode ter 'tópico' in topics, &&, || e parênteses." }
  let depth = 0
  for (const ch of v) {
    if (ch === '(') depth++
    if (ch === ')' && --depth < 0) return { error: 'Parênteses fora de ordem na condição.' }
  }
  if (depth) return { error: 'Faltou fechar um parêntese na condição.' }
  return { value: v }
}

/** Rótulo de análise (fcm_options.analytics_label): ^[a-zA-Z0-9-_.~%]{1,50}$. Vazio: sem rótulo. */
export function cleanLabel(raw: unknown): string | null | undefined {
  const v = typeof raw === 'string' ? raw.trim() : ''
  if (!v) return undefined
  return /^[A-Za-z0-9_.~%-]{1,50}$/.test(v) ? v : null
}

/** Rótulo automático a partir do nome da campanha (para achar nos relatórios do Firebase). */
export function labelFromName(name: string, id: string): string {
  const base = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
  return `${base || 'campanha'}-${id.replace(/-/g, '').slice(0, 8)}`.slice(0, 50)
}

export interface DataPair {
  key: string
  value: string
}

/** Chaves reservadas do FCM (referência e página de erros): from, message_type, google.*, gcm.*. */
export function reservedDataKey(key: string) {
  const k = key.toLowerCase()
  return k === 'from' || k === 'message_type' || k === 'collapse_key' || k.startsWith('google') || k.startsWith('gcm')
}

/** Dados personalizados: texto→texto, sem chave repetida nem reservada. */
export function cleanData(pairs: unknown): { value: Record<string, string> } | { error: string } {
  if (!Array.isArray(pairs)) return { value: {} }
  const out: Record<string, string> = {}
  for (const p of pairs) {
    const key = typeof (p as DataPair)?.key === 'string' ? (p as DataPair).key.trim() : ''
    const value = typeof (p as DataPair)?.value === 'string' ? (p as DataPair).value : ''
    if (!key && !value) continue
    if (!key) return { error: 'Dado personalizado sem chave.' }
    if (key.length > DATA_KEY_MAX || !/^[A-Za-z0-9_.-]+$/.test(key)) return { error: `Chave "${key.slice(0, 30)}" inválida: use letras, números, ponto, hífen ou sublinhado (até ${DATA_KEY_MAX}).` }
    if (reservedDataKey(key)) return { error: `A chave "${key}" é reservada pelo Firebase (from, message_type, google… e gcm…).` }
    if (key in out) return { error: `A chave "${key}" aparece duas vezes.` }
    if (value.length > DATA_VALUE_MAX) return { error: `O valor de "${key}" passa de ${DATA_VALUE_MAX} caracteres.` }
    out[key] = value
  }
  if (Object.keys(out).length > DATA_MAX) return { error: `No máximo ${DATA_MAX} dados personalizados.` }
  return { value: out }
}

export interface CampaignInput {
  name: string
  title: string
  body: string
  imageUrl?: string | null
  channelId?: string | null
  ttlSeconds?: number | null
  analyticsLabel?: string | null
  data?: unknown
}

/** Rascunho só precisa do nome; para enviar, título e texto também. */
export function campaignError(c: CampaignInput, forSending: boolean): string | null {
  const name = c.name?.trim() ?? ''
  if (!name) return 'Dê um nome para achar a notificação depois.'
  if (name.length > NAME_MAX) return `Nome com até ${NAME_MAX} caracteres.`
  if ((c.title ?? '').length > TITLE_MAX) return `Título com até ${TITLE_MAX} caracteres.`
  if ((c.body ?? '').length > BODY_MAX) return `Texto com até ${BODY_MAX} caracteres.`
  if (c.imageUrl && !httpsUrl(c.imageUrl)) return 'A imagem precisa ser um endereço https.'
  if (c.channelId && !/^[A-Za-z0-9_.-]{1,100}$/.test(c.channelId)) return 'Canal do Android: use letras, números, ponto, hífen ou sublinhado.'
  if (c.ttlSeconds != null && (!Number.isInteger(c.ttlSeconds) || c.ttlSeconds < 0 || c.ttlSeconds > TTL_MAX)) return 'Expiração entre 0 e 4 semanas.'
  if (cleanLabel(c.analyticsLabel) === null) return 'Rótulo de análise: até 50 caracteres, só letras, números e - _ . ~ %.'
  const data = cleanData(c.data)
  if ('error' in data) return data.error
  if (forSending) {
    if (!c.title?.trim()) return 'Escreva o título da notificação.'
    if (!c.body?.trim()) return 'Escreva o texto da notificação.'
  }
  return null
}

export type Target = { topic: string } | { condition: string }

/** Destino configurado: tópico (preferido) ou condição. Null: ainda não dá para enviar. */
export function targetOf(s: Pick<AppLojaSettings, 'topic' | 'condition'>): Target | null {
  const topic = cleanTopic(s.topic)
  if (topic) return { topic }
  const cond = s.condition ? cleanCondition(s.condition) : null
  return cond && 'value' in cond ? { condition: cond.value } : null
}

export function targetLabel(t: Target) {
  return 'topic' in t ? `tópico ${t.topic}` : `condição ${t.condition}`
}

export interface MessageInput {
  title: string
  body: string
  imageUrl?: string | null
  channelId?: string | null
  sound: boolean
  ttlSeconds?: number | null
  analyticsLabel?: string | null
  data?: Record<string, string>
}

/**
 * Corpo de projects.messages.send. Só campos documentados: notification (title, body, image), data, android (ttl,
 * notification.channel_id/sound/image), apns (headers apns-expiration, payload.aps sound/mutable-content,
 * fcm_options.image) e fcm_options.analytics_label. Som desligado = sem a chave sound (a API não tem "mudo").
 */
export function buildSendBody(m: MessageInput, target: Target, now: Date, validateOnly = false) {
  const image = m.imageUrl ? httpsUrl(m.imageUrl) : null
  const ttl = m.ttlSeconds ?? null
  const androidNotification: Record<string, string> = {}
  if (m.channelId) androidNotification.channel_id = m.channelId
  if (m.sound) androidNotification.sound = 'default'
  if (image) androidNotification.image = image
  const aps: Record<string, string | number> = {}
  if (m.sound) aps.sound = 'default'
  // Imagem no iOS: o app precisa da extensão de serviço de notificação; mutable-content 1 a entrega para ela.
  if (image) aps['mutable-content'] = 1
  const apns: Record<string, unknown> = { payload: { aps } }
  if (ttl != null) apns.headers = { 'apns-expiration': String(Math.floor(now.getTime() / 1000) + ttl) }
  if (image) apns.fcm_options = { image }
  const android: Record<string, unknown> = {}
  if (ttl != null) android.ttl = `${ttl}s`
  if (Object.keys(androidNotification).length) android.notification = androidNotification
  const message: Record<string, unknown> = {
    ...target,
    notification: { title: m.title, body: m.body, ...(image ? { image } : {}) },
    ...(m.data && Object.keys(m.data).length ? { data: m.data } : {}),
    ...(Object.keys(android).length ? { android } : {}),
    apns,
    ...(m.analyticsLabel ? { fcm_options: { analytics_label: m.analyticsLabel } } : {}),
  }
  return { ...(validateOnly ? { validate_only: true } : {}), message }
}

/** Bytes da carga que contam no limite de 2048 do tópico (título, texto e dados, chaves e valores). */
export function payloadBytes(m: Pick<MessageInput, 'title' | 'body' | 'data'>) {
  const enc = (s: string) => Buffer.byteLength(s, 'utf8')
  let n = enc('title') + enc(m.title) + enc('body') + enc(m.body)
  for (const [k, v] of Object.entries(m.data ?? {})) n += enc(k) + enc(v)
  return n
}

/** Id da mensagem (texto opaco) a partir do name "projects/x/messages/<id>". */
export function messageIdOf(name: unknown): string | null {
  if (typeof name !== 'string') return null
  const m = name.match(/^projects\/[^/]+\/messages\/(.+)$/)
  return m ? m[1]!.slice(0, 200) : null
}

interface GoogleErrorBody {
  error?: {
    code?: number
    status?: string
    message?: string
    details?: { '@type'?: string; errorCode?: string; reason?: string; metadata?: Record<string, string> }[]
  }
}

/** Erros do envio em português, com o que fazer. Recebe o e-mail da conta para dizer a quem dar acesso. */
export function fcmError(status: number, raw: unknown, clientEmail: string, projectId: string): string {
  const e = (raw as GoogleErrorBody | null)?.error
  const details = e?.details ?? []
  const fcm = details.find((d) => d.errorCode)?.errorCode
  const info = details.find((d) => d.reason)
  const msg = (e?.message ?? '').slice(0, 200)
  if (info?.reason === 'SERVICE_DISABLED' || /has not been used|is disabled/i.test(msg)) {
    const where = info?.metadata?.consumer ? ` (${info.metadata.consumer})` : ''
    return `A "Firebase Cloud Messaging API" está desativada no projeto do Google Cloud da conta de serviço${where}. Ative-a em APIs e serviços › Biblioteca e tente de novo em alguns minutos.`
  }
  if (info?.reason === 'ACCESS_TOKEN_SCOPE_INSUFFICIENT') return 'O Google recusou a permissão de envio desta conta de serviço. Gere a chave de novo e envie o arquivo.'
  if (status === 401 || e?.status === 'UNAUTHENTICATED') {
    if (fcm === 'THIRD_PARTY_AUTH_ERROR') return 'O Firebase não aceitou o certificado da Apple (APNs) ou a chave de web push do projeto. Isso se ajusta no console do Firebase › Cloud Messaging, por quem cuida do app.'
    return 'O Google não aceitou a credencial. Confira se a chave da conta de serviço não foi apagada no Google Cloud e se o relógio do servidor está certo.'
  }
  if (status === 403 || e?.status === 'PERMISSION_DENIED') return `A conta de serviço ${clientEmail} não tem permissão para enviar pelo projeto ${projectId}. No Google Cloud do projeto do Firebase, em IAM e administrador › IAM, dê a ela o papel "${FCM_ROLE}".`
  if (status === 404 || e?.status === 'NOT_FOUND') return `Projeto "${projectId}" não encontrado no Firebase. Use o ID do projeto (Configurações do projeto › Geral), não o nome de exibição.`
  if (status === 429 || fcm === 'QUOTA_EXCEEDED') return 'O Firebase limitou os envios agora (cota). Espere pelo menos 1 minuto antes de tentar de novo.'
  if (status === 400 || fcm === 'INVALID_ARGUMENT') {
    if (/too big|payload/i.test(msg)) return 'A notificação ficou grande demais para o envio por tópico (até 2048 bytes de título, texto e dados).'
    return `O Firebase recusou a notificação: ${msg || 'dados inválidos'}.`
  }
  if (status >= 500) return 'O Firebase não respondeu agora. Confira no console do Firebase se a notificação saiu antes de tentar de novo, para não mandar duas vezes.'
  return `O Firebase respondeu com erro ${status}${msg ? `: ${msg}` : ''}.`
}

/** Lê o project_id do arquivo da conta de serviço (o parseKeyFile do GA4 devolve só e-mail e chave). */
export function keyFileProject(text: string): string {
  try {
    const j = JSON.parse(text) as { project_id?: unknown }
    return typeof j.project_id === 'string' ? j.project_id.slice(0, 60) : ''
  } catch {
    return ''
  }
}

// ---------- Números do app (GA4) ----------

export type Platform = 'Android' | 'iOS'
export const APP_PLATFORMS: Platform[] = ['Android', 'iOS']
/** Eventos automáticos do Firebase ligados às notificações (receive e dismiss só no Android). */
export const NOTIFICATION_EVENTS = ['notification_receive', 'notification_foreground', 'notification_open', 'notification_dismiss'] as const

const isApp = (p: unknown): p is Platform => p === 'Android' || p === 'iOS'

export interface AppTotals {
  activeUsers: number
  newUsers: number
  sessions: number
}

/** Totais por plataforma (só Android e iOS; o site fica de fora mesmo se a propriedade misturar os dois). */
export function totalsByPlatform(rows: Record<string, string | number>[]) {
  const out: Record<Platform, AppTotals> = { Android: { activeUsers: 0, newUsers: 0, sessions: 0 }, iOS: { activeUsers: 0, newUsers: 0, sessions: 0 } }
  for (const r of rows) {
    if (!isApp(r.platform)) continue
    out[r.platform].activeUsers += Number(r.activeUsers) || 0
    out[r.platform].newUsers += Number(r.newUsers) || 0
    out[r.platform].sessions += Number(r.sessions) || 0
  }
  return out
}

/** Série diária de usuários ativos por plataforma, com os dias sem dado em zero. */
export function dailySeries(rows: Record<string, string | number>[], from: string, to: string) {
  const byDay = new Map<string, { Android: number; iOS: number }>()
  for (let d = new Date(`${from}T12:00:00Z`); d.toISOString().slice(0, 10) <= to; d = new Date(d.getTime() + 86_400_000)) {
    byDay.set(d.toISOString().slice(0, 10), { Android: 0, iOS: 0 })
  }
  for (const r of rows) {
    const day = String(r.date ?? '')
    if (!isApp(r.platform) || !byDay.has(day)) continue
    byDay.get(day)![r.platform] += Number(r.activeUsers) || 0
  }
  return [...byDay.entries()].map(([date, v]) => ({ date, ...v }))
}

/** Eventos de notificação por plataforma. */
export function notificationEvents(rows: Record<string, string | number>[]) {
  const out: Record<string, Record<Platform, number>> = {}
  for (const ev of NOTIFICATION_EVENTS) out[ev] = { Android: 0, iOS: 0 }
  for (const r of rows) {
    const ev = String(r.eventName ?? '')
    if (!isApp(r.platform) || !(ev in out)) continue
    out[ev]![r.platform] += Number(r.eventCount) || 0
  }
  return out
}

/** Período AAAA-MM-DD válido, no máximo 1 ano, terminando até hoje. */
export function cleanRange(from: unknown, to: unknown, today: string): { from: string; to: string } | null {
  const ok = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T12:00:00Z`))
  if (!ok(from) || !ok(to) || from > to || to > today) return null
  if (Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`) > 366 * 86_400_000) return null
  return { from, to }
}
