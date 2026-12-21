/**
 * Histórico que o WhatsApp manda quando o número é conectado de novo pelo QR Code (evento messages.set da Evolution).
 * Recupera as mensagens das últimas horas que não chegaram ao CRM (ex.: sessão caída): entram com a data original e
 * sem nenhuma ação automática. Regras sem banco (testadas em whatsapp-historico.spec.ts).
 */
import { answersClient, isClosingMessage } from './envio'
import { type ParsedMessage, parseMessage, phoneFromDigits, previewOf } from './mensagens'

/** Até quantas horas para trás o histórico entra: cobre a queda de uma noite ou de um dia sem trazer de volta conversas antigas. */
export const HISTORY_HOURS = 48

/** "Importar mensagens do aparelho": períodos que a tela oferece (dias) e o padrão. */
export const IMPORT_DAYS_OPTIONS = [2, 7, 15, 30] as const
export const IMPORT_DAYS_DEFAULT = 15

/** Período válido (2 a 30 dias); qualquer outro valor vira o padrão de 15. */
export function importDays(v: unknown) {
  const d = Number(v)
  return Number.isInteger(d) && d >= 2 && d <= 30 ? d : IMPORT_DAYS_DEFAULT
}

/** Janela do histórico do número: com "Importar mensagens do aparelho" ligado, o período escolhido; desligado, as 48 h de sempre. */
export function historyHours(n: { importHistory: boolean; importHistoryDays: number }) {
  return n.importHistory ? importDays(n.importHistoryDays) * 24 : HISTORY_HOURS
}

/**
 * Mensagem antiga do histórico (fora das últimas 48 h): entra só como registro. Não conta como não lida, não reabre a
 * conversa e não entra no tempo de espera; nada dispara por ela.
 */
export function isOldHistory(at: Date, now: Date) {
  return now.getTime() - at.getTime() > HISTORY_HOURS * 3_600_000
}

/**
 * Chave da conversa de uma mensagem do histórico: (número, contato). O mesmo contato em dois números são duas
 * conversas; nada do histórico do número A entra em conversa do número B. Também é a fila de gravação (uma por conversa).
 */
export function historyConvKey(numberId: string, p: Pick<ParsedMessage, 'phoneDigits' | 'jid'>) {
  return `${numberId}:${phoneFromDigits(p.phoneDigits) ?? p.jid}`
}

/** Onde procurar a conversa da mensagem: sempre dentro do número que recebeu (pelo contato, pelo telefone ou pelo @lid). */
export function historyConvWhere(numberId: string, p: Pick<ParsedMessage, 'phoneDigits' | 'jid'>) {
  const phone = phoneFromDigits(p.phoneDigits)
  const or: ({ jid: string } | { phone: string } | { lid: string })[] = [{ jid: p.jid }]
  if (phone) or.push({ phone })
  if (p.jid.endsWith('@lid')) or.push({ lid: p.jid })
  return { numberId, OR: or }
}

type ConvCandidate = { id: string; numberId: string; jid: string; phone: string | null; lid: string | null }

/**
 * Escolhe a conversa entre as candidatas: só as do próprio número (mesmo que venham outras), primeiro pelo contato
 * (jid), depois pelo telefone e por fim pelo @lid. Nenhuma: a mensagem abre conversa nova neste número.
 */
export function matchHistoryConversation<C extends ConvCandidate>(candidates: C[], numberId: string, p: Pick<ParsedMessage, 'phoneDigits' | 'jid'>): C | null {
  const own = candidates.filter((c) => c.numberId === numberId)
  const phone = phoneFromDigits(p.phoneDigits)
  return own.find((c) => c.jid === p.jid) ?? (phone ? own.find((c) => c.phone === phone) : undefined) ?? (p.jid.endsWith('@lid') ? own.find((c) => c.lid === p.jid) : undefined) ?? null
}

/**
 * De quem é cada @lid: a conversa do telefone (do mesmo número) onde já estão mensagens dele. Mais de uma conversa
 * diferente para o mesmo @lid: não decide (fica como está).
 */
export function lidOwners(lidIds: Map<string, string[]>, found: { waId: string; conversationId: string }[]) {
  const byWa = new Map<string, Set<string>>()
  for (const f of found) byWa.set(f.waId, (byWa.get(f.waId) ?? new Set()).add(f.conversationId))
  const out = new Map<string, string>()
  for (const [lid, ids] of lidIds) {
    const convs = new Set<string>()
    for (const id of ids) for (const c of byWa.get(id) ?? []) convs.add(c)
    if (convs.size === 1) out.set(lid, [...convs][0]!)
  }
  return out
}

/** Mensagens já gravadas: a busca é só nas conversas do número que recebeu (o mesmo id em outro número não conta). */
export function historyKnownWhere(tenantId: string, numberId: string, waIds: string[]) {
  return { tenantId, waId: { in: waIds }, conversation: { numberId } }
}

/** Mensagens por lote na gravação do histórico. */
export const HISTORY_BATCH = 200

/** Lotes da gravação: a importação grava e mostra o andamento a cada lote, sem segurar o servidor num pedido gigante. */
export function chunks<T>(list: T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < list.length; i += Math.max(1, size)) out.push(list.slice(i, i + Math.max(1, size)))
  return out
}

/** O WhatsApp avisa no último pedaço do histórico (isLatest ou progresso 100%). */
export function historyIsLast(extra: { isLatest?: unknown; progress?: unknown }) {
  return extra.isLatest === true || Number(extra.progress) >= 100
}

export type HistoryStatus = 'AGUARDANDO' | 'IMPORTANDO' | 'CONCLUIDO'

/** Sem pedaço novo do histórico por este tempo, a importação é dada por terminada (o aviso de fim pode não vir). */
export const HISTORY_IDLE_MS = 10 * 60_000
/** Conectado e o WhatsApp não mandou nada do histórico neste tempo: não há o que importar. */
export const HISTORY_WAIT_MS = 15 * 60_000

/** A conferência periódica encerra a importação parada? */
export function historyStale(
  n: { historyStatus: string | null; historyUpdatedAt: Date | null; status: string; connectedAt: Date | null },
  now: Date,
) {
  if (n.historyStatus === 'IMPORTANDO') return !n.historyUpdatedAt || now.getTime() - n.historyUpdatedAt.getTime() > HISTORY_IDLE_MS
  if (n.historyStatus === 'AGUARDANDO') return n.status === 'CONECTADO' && !!n.connectedAt && now.getTime() - n.connectedAt.getTime() > HISTORY_WAIT_MS
  return false
}

/** Nome que aparece na nota deixada nas conversas que receberam mensagens do histórico. */
export const HISTORY_NAME = 'Histórico do WhatsApp'

/**
 * Datas-limite da janela do número: sem "Importar mensagens do aparelho", nada de antes do cadastro do número no CRM
 * (só o que faltou de uma sessão caída). Com a importação ligada, vale o período escolhido, mesmo antes do cadastro:
 * é justamente o que se quer trazer do celular ao ligar um número novo.
 */
export function historyFloors(n: { importHistory: boolean; createdAt: Date }) {
  return n.importHistory ? [] : [n.createdAt]
}

/** Começo da janela: as últimas HISTORY_HOURS, nunca antes das datas-limite (cadastro do número, lead apagado pela LGPD). */
export function historyFrom(now: Date, floors: (Date | null | undefined)[] = [], hours = HISTORY_HOURS) {
  return new Date(Math.max(now.getTime() - hours * 3_600_000, ...floors.filter((d): d is Date => !!d).map((d) => d.getTime())))
}

export interface HistoryPick {
  /** Mensagens de conversa dentro da janela, sem repetição, da mais antiga para a mais nova. */
  items: ParsedMessage[]
  recebidas: number
  foraDaJanela: number
  /** Grupos ficam de fora: o histórico de grupo não mexe nas não lidas da aba Grupos. */
  grupos: number
  /** Reação, aviso do sistema, status, canal ou mensagem repetida no mesmo pedido. */
  ignoradas: number
  /**
   * Contatos que vieram só pelo identificador escondido (@lid, sem telefone): os ids das mensagens deles no pedido
   * (todas, também as de fora da janela) e das que eles responderam. Se alguma já está na conversa do telefone, é a
   * mesma pessoa: as mensagens do histórico vão para lá em vez de abrir uma conversa "Contato".
   */
  lidIds: Map<string, string[]>
}

/** Lê o pedido messages.set (lista de mensagens no formato do messages.upsert, sem o telefone das conversas @lid). */
export function pickHistory(data: unknown, from: Date): HistoryPick {
  const list = Array.isArray(data) ? data : []
  const out: HistoryPick = { items: [], recebidas: list.length, foraDaJanela: 0, grupos: 0, ignoradas: 0, lidIds: new Map() }
  const seen = new Set<string>()
  // O WhatsApp manda cada conversa da mais nova para a mais antiga: lendo de trás para frente, empate fica na ordem de envio.
  for (let i = list.length - 1; i >= 0; i--) {
    const p = parseMessage(list[i])
    if (p) {
      const st = (list[i] as { status?: unknown } | null)?.status
      p.phoneStatus = typeof st === 'string' ? st : null
    }
    if (!p || seen.has(p.waId)) {
      out.ignoradas++
      continue
    }
    seen.add(p.waId)
    if (!p.group && !p.phoneDigits && p.jid.endsWith('@lid')) {
      const ids = out.lidIds.get(p.jid) ?? []
      if (ids.length < 300) ids.push(p.waId, ...(p.quoted?.waId ? [p.quoted.waId] : []))
      out.lidIds.set(p.jid, ids)
    }
    if (p.group) out.grupos++
    else if (p.at < from) out.foraDaJanela++
    else out.items.push(p)
  }
  out.items.sort((a, b) => a.at.getTime() - b.at.getTime())
  return out
}

/** Nome do contato: sem nome no histórico, a Evolution manda os dígitos do número (não servem de nome da conversa). */
export function historyName(pushName: string | null) {
  return pushName && !/^\+?[\d\s().-]+$/.test(pushName) ? pushName : null
}

type HistoryConv = {
  lastMessageAt: Date | null
  lastInboundAt: Date | null
  lastFromMe: boolean
  noReplyNeeded: boolean
  closedAt: Date | null
  botFlowId: string | null
  phone: string | null
  name: string | null
}

/**
 * O que muda na conversa com uma mensagem do histórico (gravada fora de ordem, depois de outras mais novas):
 * - resumo da lista (última mensagem, prévia) só quando ela é a mais nova da conversa;
 * - mensagem do cliente que é a última dele (não escreveu de novo depois) conta como não lida e reabre o atendimento:
 *   ninguém a viu no CRM, mesmo que a conversa tenha sido finalizada depois (só a despedida logo depois do fim não reabre);
 * - resposta pelo celular depois da última mensagem do cliente zera as não lidas e para o tempo de espera.
 * Não liga lead, não abre pré-venda, não muda atendente e não tira o robô da conversa.
 */
export function historyPatch(conv: HistoryConv, p: Pick<ParsedMessage, 'at' | 'fromMe' | 'type' | 'text'>, o: { phone: string | null; name: string | null; old?: boolean }) {
  const later = !conv.lastMessageAt || p.at >= conv.lastMessageAt
  const newestInbound = !conv.lastInboundAt || p.at >= conv.lastInboundAt
  // Mensagem antiga (importação de dias atrás): só o registro e o resumo; o cliente não fica "esperando" por ela.
  if (o.old) {
    return {
      ...(o.phone && !conv.phone ? { phone: o.phone } : {}),
      ...(o.name && !conv.name ? { name: o.name } : {}),
      ...(later ? { lastMessageAt: p.at, lastPreview: previewOf(p), lastFromMe: p.fromMe } : {}),
      ...(!p.fromMe && newestInbound ? { lastInboundAt: p.at, noReplyNeeded: true } : {}),
    }
  }
  const goodbye = !p.fromMe && (conv.lastFromMe || conv.noReplyNeeded) && isClosingMessage(p)
  const staysClosed = goodbye && !!conv.closedAt && p.at.getTime() - conv.closedAt.getTime() < 2 * 86_400_000
  const reply = p.fromMe ? (newestInbound ? { unread: 0, ...(!conv.botFlowId && answersClient(p) ? { noReplyNeeded: true } : {}) } : {}) : {}
  const inbound = !p.fromMe && newestInbound ? { lastInboundAt: p.at, noReplyNeeded: false, ...(staysClosed ? {} : { unread: { increment: 1 }, status: 'ABERTA', closedAt: null, closedByName: null }) } : {}
  return {
    ...(o.phone && !conv.phone ? { phone: o.phone } : {}),
    ...(o.name && !conv.name ? { name: o.name } : {}),
    ...(later ? { lastMessageAt: p.at, lastPreview: previewOf(p), lastFromMe: p.fromMe } : {}),
    ...reply,
    ...inbound,
  }
}

/** Nota interna na conversa: quem atende entende por que apareceram mensagens antigas e que nada automático saiu. */
export function historyNote(count: number, importDaysChosen?: number) {
  if (importDaysChosen) {
    const what = count === 1 ? '1 mensagem foi importada' : `${count} mensagens foram importadas`
    return `${what} do aparelho (Importar mensagens do aparelho, últimos ${importDaysChosen} dias), com a data e a hora originais. Não foi aberto lead nem pré-venda e nenhuma resposta automática foi enviada. A conversa fica no chat com as não lidas como estão no celular; mensagens com mais de 2 dias não entram no tempo de espera.`
  }
  const what = count === 1 ? '1 mensagem que não tinha chegado ao CRM foi recuperada' : `${count} mensagens que não tinham chegado ao CRM foram recuperadas`
  return `${what} do histórico do WhatsApp (número conectado de novo pelo QR Code), com a data e a hora originais. Não foi aberto lead nem pré-venda e nenhuma resposta automática foi enviada: confira se o cliente ainda espera retorno.`
}

/** Totais da importação, somados a cada pedaço que o WhatsApp manda (aparecem no cartão do número). */
export interface HistoryStats {
  pedacos: number
  recebidas: number
  grupos: number
  foraDaJanela: number
  ignoradas: number
  jaNoCrm: number
  gravadas: number
}

export function addHistoryStats(prev: unknown, p: Pick<HistoryPick, 'recebidas' | 'grupos' | 'foraDaJanela' | 'ignoradas'>, saved: { jaNoCrm?: number; gravadas?: number } | null): HistoryStats {
  const o = (prev && typeof prev === 'object' ? prev : {}) as Partial<HistoryStats>
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
  return {
    pedacos: n(o.pedacos) + 1,
    recebidas: n(o.recebidas) + p.recebidas,
    grupos: n(o.grupos) + p.grupos,
    foraDaJanela: n(o.foraDaJanela) + p.foraDaJanela,
    ignoradas: n(o.ignoradas) + p.ignoradas,
    jaNoCrm: n(o.jaNoCrm) + (saved?.jaNoCrm ?? 0),
    gravadas: n(o.gravadas) + (saved?.gravadas ?? 0),
  }
}

/** Formato do primeiro item que o CRM não leu (só nomes de campos e o tipo do contato, sem conteúdo), para o log. */
export function historyShape(data: unknown) {
  const first = Array.isArray(data) ? data[0] : data
  if (!first || typeof first !== 'object') return `sem itens (${Array.isArray(data) ? 'lista vazia' : typeof data})`
  const o = first as Record<string, unknown>
  const key = (o.key ?? {}) as Record<string, unknown>
  const remote = typeof key.remoteJid === 'string' ? key.remoteJid.replace(/^[^@]*/, '…') : String(key.remoteJid)
  return `campos [${Object.keys(o).join(', ')}] · key [${Object.keys(key).join(', ')}] · contato ${remote} · message [${Object.keys((o.message ?? {}) as object).slice(0, 5).join(', ')}] · data ${typeof o.messageTimestamp}`
}

/** Campos pesados que o CRM não usa (miniaturas em base64): saem do histórico antes de entrar na fila. */
const HEAVY_KEYS = new Set(['jpegThumbnail', 'pngThumbnail', 'thumbnail', 'thumbnailDirectPath', 'base64', 'streamingSidecar', 'midQualityFileSha256', 'scansSidecar', 'waveform'])

function strip(v: unknown, depth = 0): unknown {
  if (depth > 12 || v === null || typeof v !== 'object') return v
  if (Array.isArray(v)) return v.map((x) => strip(x, depth + 1))
  const out: Record<string, unknown> = {}
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) if (!HEAVY_KEYS.has(k)) out[k] = strip(x, depth + 1)
  return out
}

/**
 * Pedaço do histórico enxugado assim que chega (cada pedaço tem até 5 mil mensagens e dezenas de MB): ficam só as
 * mensagens de conversa dentro do período, sem miniaturas, e as contagens do que ficou de fora. O pedaço inteiro não
 * fica na memória esperando a vez (vários juntos derrubavam o servidor no meio da importação).
 */
export function slimHistory(data: unknown, from: Date): { items: unknown[]; recebidas: number; grupos: number; foraDaJanela: number } {
  const list = Array.isArray(data) ? data : []
  const out = { items: [] as unknown[], recebidas: list.length, grupos: 0, foraDaJanela: 0 }
  for (const raw of list) {
    const r = raw as { key?: { remoteJid?: unknown }; messageTimestamp?: unknown } | null
    const jid = typeof r?.key?.remoteJid === 'string' ? r.key.remoteJid : ''
    if (jid.endsWith('@g.us')) {
      out.grupos++
      continue
    }
    const ts = Number(r?.messageTimestamp)
    if (Number.isFinite(ts) && ts > 0 && ts * 1000 < from.getTime()) {
      out.foraDaJanela++
      continue
    }
    out.items.push(strip(raw))
  }
  return out
}

/** Mensagem recebida que já foi lida no celular (o WhatsApp marca READ ou PLAYED, no áudio). */
export const readOnPhone = (s: string | null | undefined) => s === 'READ' || s === 'PLAYED'

/**
 * Não lidas como estão no celular, para cada conversa do pedaço: mensagens do cliente depois da última resposta da
 * empresa que o celular ainda não marcou como lidas. Devolve também a hora da mais nova (para não mexer numa conversa
 * que já teve mensagem mais nova, ao vivo).
 */
export function phoneUnread(items: Pick<ParsedMessage, 'at' | 'fromMe' | 'phoneStatus'>[]) {
  const sorted = [...items].sort((a, b) => a.at.getTime() - b.at.getTime())
  let unread = 0
  for (const m of sorted) {
    if (m.fromMe) unread = 0
    else if (!readOnPhone(m.phoneStatus)) unread++
  }
  return { unread, newest: sorted.at(-1)?.at ?? null }
}
