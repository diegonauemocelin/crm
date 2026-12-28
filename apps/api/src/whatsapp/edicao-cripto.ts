import { parseSecretEdit, type ParsedSecretEdit } from './mensagens'

/**
 * Edição criptografada do WhatsApp (secretEncryptedMessage): partes puras do caminho até abrir a edição.
 * O registro do servidor nunca leva a chave nem o texto: só ids de mensagem, o tipo do contato e a etapa que falhou.
 */

type Obj = Record<string, unknown>
const obj = (v: unknown): Obj | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : null)
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 120) : null)

/**
 * Edições criptografadas que vêm nos eventos próprios da Evolution (messages.update e messages.edited), em vez do
 * messages.upsert. Formatos: { key, message }, { key, update: { message } } e { keyId, remoteJid, fromMe, message },
 * com o secretEncryptedMessage direto ou dentro do editedMessage.
 */
export function parseSecretEditEvent(event: string, data: unknown): ParsedSecretEdit[] {
  if (event !== 'messages.update' && event !== 'messages.edited') return []
  const out: ParsedSecretEdit[] = []
  for (const raw of (Array.isArray(data) ? data : [data]).slice(0, 50)) {
    const d = obj(raw)
    if (!d) continue
    const key = obj(d.key) ?? (str(d.keyId) ? { id: d.keyId, remoteJid: d.remoteJid, fromMe: d.fromMe, participant: d.participant } : null)
    const update = obj(d.update)
    const messages = [obj(d.message), obj(update?.message), obj(d.protocolMessage) ? { protocolMessage: d.protocolMessage } : null]
    for (const m of messages) {
      if (!m) continue
      const edited = obj(obj(m.editedMessage)?.message)
      const e = parseSecretEdit({ key, message: m }) ?? (edited ? parseSecretEdit({ key, message: edited }) : null)
      if (e) {
        out.push(e)
        break
      }
    }
  }
  return out
}

/** Conversa da mensagem original, como está no CRM. */
export interface EditConversation {
  jid: string
  phone: string | null
  lid: string | null
}

/**
 * Formas de quem escreveu a original e de quem editou (só a própria pessoa edita): as do evento, as da conversa
 * (telefone, @lid e o jid), as guardadas na mensagem (grupo) e o número da empresa quando a edição é dela. A
 * autenticação do AES-GCM garante que só a combinação certa abre, então sobrar candidato não faz mal; faltar, sim.
 */
export function secretEditSenders(e: Pick<ParsedSecretEdit, 'fromMe' | 'senders'>, ctx: { ownPhone: string | null; conversation: EditConversation; messageSenders?: string[] }): string[] {
  const digits = (p: string | null) => (p ? p.replace(/\D/g, '') : '')
  const own = digits(ctx.ownPhone) ? `${digits(ctx.ownPhone)}@s.whatsapp.net` : null
  const c = ctx.conversation
  const contact = c.jid.endsWith('@g.us') ? [] : [c.jid, c.lid, digits(c.phone) ? `${digits(c.phone)}@s.whatsapp.net` : null]
  const list = e.fromMe ? [own, ...e.senders, ...(ctx.messageSenders ?? []), ...contact] : [...e.senders, ...(ctx.messageSenders ?? []), ...contact, own]
  return [...new Set(list.filter((x): x is string => !!x && !x.endsWith('@g.us')).map((x) => x.replace(/:\d+@/, '@')))]
}

/** Original com chave primeiro (a mesma mensagem pode estar em duas conversas: a do @lid e a do telefone). */
export function pickOriginal<T extends { secret: string | null }>(list: T[]): T | null {
  return list.find((m) => !!m.secret) ?? list[0] ?? null
}

/** Tipo do endereço para o registro (sem o número). */
export function addressKind(jid: string | null | undefined): string {
  if (!jid) return 'sem endereço'
  if (jid.endsWith('@g.us')) return 'grupo'
  if (jid.endsWith('@lid')) return '@lid'
  if (jid.endsWith('@s.whatsapp.net')) return 'telefone'
  return 'outro'
}

/**
 * Por que a original não tem a chave (para o registro): enviada pelo CRM (a resposta do envio não trouxe a chave),
 * enviada pelo celular da empresa ou recebida sem ela (histórico, mensagem antiga ou formato sem messageContextInfo).
 */
export function missingSecretHint(m: { fromMe: boolean; sentById: string | null; status: string | null }): string {
  if (m.fromMe && (m.sentById || m.status)) return 'enviada pelo CRM e a resposta do envio veio sem a chave'
  if (m.fromMe) return 'enviada pelo celular da empresa e chegou sem a chave'
  return 'recebida sem a chave (messageContextInfo ausente no evento ou no histórico)'
}

/**
 * Edições à espera da mensagem original (a edição pode chegar antes: eventos em paralelo, a original ainda na fila
 * da conversa, ou ela só vem depois pelo histórico/eco do envio). Fica alguns minutos; o que vence sai no prune.
 */
export class PendingEdits<T> {
  private readonly items = new Map<string, { item: T; at: number; tries: number }>()

  constructor(
    private readonly ttlMs = 10 * 60_000,
    private readonly max = 500,
  ) {}

  /**
   * Guarda (ou troca) a edição desta mensagem; devolve as que venceram ou saíram por falta de espaço. `since` mantém
   * a hora em que a edição começou a esperar (a que volta à espera não ganha mais 10 minutos).
   */
  add(key: string, item: T, now: number, since?: number): T[] {
    const prev = this.items.get(key)
    this.items.delete(key)
    this.items.set(key, { item, at: since ?? prev?.at ?? now, tries: (prev?.tries ?? 0) + 1 })
    const dropped = this.prune(now)
    while (this.items.size > this.max) {
      const first = this.items.keys().next().value as string
      dropped.push(this.items.get(first)!.item)
      this.items.delete(first)
    }
    return dropped
  }

  /** Tira a edição desta mensagem (se ainda vale). */
  take(key: string, now: number): T | null {
    return this.takeEntry(key, now)?.item ?? null
  }

  /** Tira a edição desta mensagem com a hora em que começou a esperar (se ainda vale). */
  takeEntry(key: string, now: number): { item: T; at: number } | null {
    const v = this.items.get(key)
    if (!v) return null
    this.items.delete(key)
    return now - v.at > this.ttlMs ? null : { item: v.item, at: v.at }
  }

  /** Tira esta edição da espera, se ela ainda estiver lá (false: outro caminho já a pegou). */
  remove(key: string, item: T): boolean {
    if (this.items.get(key)?.item !== item) return false
    this.items.delete(key)
    return true
  }

  /** Quantas vezes esta edição já entrou na espera (para não girar sem fim). */
  tries(key: string): number {
    return this.items.get(key)?.tries ?? 0
  }

  /** Tira as vencidas e devolve-as (para o registro). */
  prune(now: number): T[] {
    const out: T[] = []
    for (const [k, v] of this.items) {
      if (now - v.at <= this.ttlMs) continue
      out.push(v.item)
      this.items.delete(k)
    }
    return out
  }

  get size() {
    return this.items.size
  }
}

/** Chave da espera: número do WhatsApp + id da mensagem original. */
export const pendingKey = (numberId: string, waId: string) => `${numberId}:${waId}`

/** Chave da mensagem (messageSecret) na resposta do envio da Evolution (a mensagem inteira, como o WhatsApp gravou). */
export function secretOfSent(r: unknown): string | null {
  const m = obj(obj(r)?.message)
  const s = obj(m?.messageContextInfo)?.messageSecret
  if (typeof s === 'string') return s.trim() ? s.trim() : null
  const o = obj(s)
  if (!o) return null
  const bytes = Array.isArray(o.data) ? (o.data as number[]) : Object.keys(o).every((k) => /^\d+$/.test(k)) ? Object.keys(o).sort((a, b) => Number(a) - Number(b)).map((k) => Number(o[k]) & 0xff) : null
  return bytes?.length ? Buffer.from(bytes).toString('base64') : null
}

/**
 * O que fazer com a edição conforme a original no CRM: esperar a original, esperar a chave dela (fica marcada como
 * editada enquanto isso) ou abrir.
 */
export function secretEditStep(m: { secret: string | null } | null): 'original' | 'chave' | 'abrir' {
  if (!m) return 'original'
  return m.secret ? 'abrir' : 'chave'
}

/**
 * Chaves que o histórico traz para mensagens já gravadas sem ela: casa as do histórico (com chave) com as linhas do
 * banco que estão sem a chave. Uma atualização por linha, só para as que precisam.
 */
export function secretFills(items: { waId: string; secret?: string | null }[], missing: { id: string; waId: string }[]): { id: string; waId: string; secret: string }[] {
  const byWaId = new Map<string, string>()
  for (const p of items) if (p.secret && !byWaId.has(p.waId)) byWaId.set(p.waId, p.secret)
  const out: { id: string; waId: string; secret: string }[] = []
  for (const r of missing) {
    const secret = byWaId.get(r.waId)
    if (secret) out.push({ id: r.id, waId: r.waId, secret })
  }
  return out
}
