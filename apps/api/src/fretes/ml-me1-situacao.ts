/**
 * Situação do envio no Mercado Livre pelo rastreio dos Fretes, só para envios do Mercado Envios 1 (ME1) ou envio
 * próprio ("custom"): a empresa despacha com a transportadora dela (ex.: Atual Cargas) e o Mercado Livre precisa saber
 * que saiu e que chegou. Funções puras, testadas em test/ml-me1-situacao.spec.ts.
 *
 * Mercado Livre ("Status de pedidos e rastreamento", Mercado Envios 1):
 *   POST /v2/shipments/{SHIPMENT_ID}/seller_notifications
 *   { "tracking_number": "...", "tracking_url": "...", "status": "shipped" | "delivered" | "not_delivered", "substatus": null }
 * status é obrigatório; tracking_number é opcional, mas quando vai, tracking_url também vai. "delivered" é FINAL e não
 * tem volta. Envios do Mercado Envios 2 (coleta, agência, Full, Flex) o próprio Mercado Livre atualiza: nunca mexer.
 */
import { hasMovement } from '../integracoes/magazord-situacao'

export type MlTarget = 'shipped' | 'delivered'

export const ML_TARGET_LABEL: Record<MlTarget, string> = { shipped: 'Enviado (shipped)', delivered: 'Entregue (delivered)' }

export interface TrackingLink {
  /** Parte do nome da transportadora (sem diferença de maiúsculas e acentos). */
  carrier: string
  /** Endereço com {rastreio}, {nf} ou {chave}, ex.: https://transportadora.com.br/rastreio?nf={nf} */
  url: string
}

export interface MlMe1Settings {
  enabled: boolean
  /** Link de rastreio por transportadora: sem link, vai só a situação (sem tracking_number nem tracking_url). */
  links: TrackingLink[]
}

export const DEFAULT_ML_ME1: MlMe1Settings = { enabled: false, links: [] }

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null)
const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()

// ─────────── Envio do Mercado Livre (GET /shipments/{id}, com ou sem x-format-new) ───────────

export interface MlShipmentInfo {
  id: string | null
  /** me1, me2, custom, not_specified... */
  mode: string | null
  /** default, drop_off, xd_drop_off, cross_docking, fulfillment, self_service (Flex)... */
  logisticType: string | null
  status: string | null
  substatus: string | null
  trackingNumber: string | null
}

/** Lê o envio nos dois formatos: novo (logistic.mode / logistic.type) e antigo (mode / logistic_type). */
export function mlShipmentInfo(body: unknown): MlShipmentInfo {
  const b = (body ?? {}) as Record<string, unknown>
  const logistic = (b.logistic && typeof b.logistic === 'object' ? b.logistic : {}) as Record<string, unknown>
  const id = b.id === null || b.id === undefined ? null : String(b.id)
  return {
    id: id && /^\d{5,20}$/.test(id) ? id : null,
    mode: (str(logistic.mode) ?? str(b.mode))?.toLowerCase() ?? null,
    logisticType: (str(logistic.type) ?? str(b.logistic_type))?.toLowerCase() ?? null,
    status: str(b.status)?.toLowerCase() ?? null,
    substatus: str(b.substatus)?.toLowerCase() ?? null,
    trackingNumber: str(b.tracking_number),
  }
}

/** Modos em que a empresa despacha e o Mercado Livre espera o aviso do vendedor. */
const SELLER_MODES = new Set(['me1', 'custom'])
/** Logísticas que o Mercado Livre cuida sozinho (Mercado Envios 2): nunca avisar. */
const ML_LOGISTICS = new Set(['fulfillment', 'self_service', 'flex', 'cross_docking', 'drop_off', 'xd_drop_off', 'xd_same_day', 'turbo'])

/** O envio é do Mercado Envios 1 (ou próprio), despachado pela empresa? Só esses recebem o aviso. */
export function eligible(s: MlShipmentInfo): { ok: boolean; reason: string } {
  if (!s.mode) return { ok: false, reason: 'O Mercado Livre não informou o modo do envio (logistic.mode).' }
  if (!SELLER_MODES.has(s.mode)) return { ok: false, reason: `Envio ${s.mode.toUpperCase()}${s.logisticType ? ` (${s.logisticType})` : ''}: a situação é atualizada pelo próprio Mercado Livre.` }
  if (s.logisticType && ML_LOGISTICS.has(s.logisticType)) return { ok: false, reason: `Envio com logística ${s.logisticType}: a situação é atualizada pelo próprio Mercado Livre.` }
  return { ok: true, reason: '' }
}

// ─────────── Decisão ───────────

interface TrackingLike {
  found: boolean
  carrier: string | null
  deliveredAt: string | null
  events: { occurrence: string; description?: string | null }[]
}

/** Rastreio que veio do próprio Mercado Livre (não serve de prova da transportadora). */
export const isMlTracking = (t: Pick<TrackingLike, 'carrier'> | null | undefined) => /^mercado envios/i.test(t?.carrier ?? '')

/**
 * Situação a avisar pelo pedido de frete e pelo rastreio da transportadora: entregue só com a entrega confirmada no
 * rastreio da transportadora (nunca pela situação digitada no CRM nem pelo rastreio do próprio Mercado Livre);
 * despachado, em trânsito, com ocorrência ou entregue no CRM → enviado; aprovado/aguardando coleta só quando o
 * rastreio já mostra a mercadoria andando.
 */
export function me1TargetFor(shipment: { status: string }, tracking?: TrackingLike | null): MlTarget | null {
  if (shipment.status === 'CANCELADO') return null
  const carrierTracking = tracking && tracking.found && !isMlTracking(tracking) ? tracking : null
  if (carrierTracking?.deliveredAt) return 'delivered'
  if (['DESPACHADO', 'EM_TRANSITO', 'COM_OCORRENCIA', 'ENTREGUE'].includes(shipment.status)) return 'shipped'
  if (['APROVADO', 'AGUARDANDO_COLETA'].includes(shipment.status) && carrierTracking && hasMovement(carrierTracking.events)) return 'shipped'
  return null
}

const ML_STATUS_LABEL: Record<string, string> = {
  pending: 'pendente',
  handling: 'em preparação',
  ready_to_ship: 'pronto para envio',
  shipped: 'enviado',
  delivered: 'entregue',
  not_delivered: 'não entregue',
  cancelled: 'cancelado',
  to_be_agreed: 'a combinar',
}
const BEFORE_SHIPPED = new Set(['pending', 'handling', 'ready_to_ship'])

/**
 * Avisos a mandar, em ordem, pela situação atual do envio no Mercado Livre. Nunca volta (entregue, não entregue ou
 * cancelado não recebem nada), não repete enviado (só para acrescentar o rastreio que o Mercado Livre ainda não tem) e,
 * para entregue com o envio ainda antes de enviado, avisa enviado primeiro.
 */
export function plan(current: Pick<MlShipmentInfo, 'status' | 'trackingNumber'>, target: MlTarget, hasTracking: boolean): { steps: MlTarget[]; reason: string } {
  const st = current.status ?? ''
  const label = ML_STATUS_LABEL[st] ?? (st || 'sem situação')
  if (st === 'delivered' || st === 'not_delivered' || st === 'cancelled') return { steps: [], reason: `O envio já está ${label} no Mercado Livre.` }
  if (st === 'shipped') {
    if (target === 'delivered') return { steps: ['delivered'], reason: '' }
    if (hasTracking && !current.trackingNumber) return { steps: ['shipped'], reason: '' }
    return { steps: [], reason: 'O envio já está enviado no Mercado Livre.' }
  }
  if (!BEFORE_SHIPPED.has(st)) return { steps: [], reason: `Situação do envio no Mercado Livre não permite o aviso (${label}).` }
  return { steps: target === 'delivered' ? ['shipped', 'delivered'] : ['shipped'], reason: '' }
}

// ─────────── Link de rastreio ───────────

/** Linhas "Transportadora = https://...{nf}" → lista limpa (até 20, só https, com {rastreio}, {nf} ou {chave}). */
export function parseLinks(input: unknown): TrackingLink[] {
  const rows: unknown[] = typeof input === 'string' ? input.split(/\r?\n/) : Array.isArray(input) ? input : []
  const out: TrackingLink[] = []
  for (const r of rows) {
    let carrier: string | null = null
    let url: string | null = null
    if (typeof r === 'string') {
      const i = r.indexOf('=')
      if (i < 0) continue
      carrier = str(r.slice(0, i))
      url = str(r.slice(i + 1))
    } else if (r && typeof r === 'object') {
      carrier = str((r as TrackingLink).carrier)
      url = str((r as TrackingLink).url)
    }
    if (!carrier || !url || !/^https:\/\/[^\s]+$/i.test(url) || !/\{(rastreio|nf|chave)\}/.test(url)) continue
    const c = carrier.replace(/\s+/g, ' ').slice(0, 60)
    if (out.some((o) => fold(o.carrier) === fold(c))) continue
    out.push({ carrier: c, url: url.slice(0, 300) })
  }
  return out.slice(0, 20)
}

/**
 * Número e link de rastreio do pedido de frete: o link configurado para a transportadora com o código de rastreio (ou o
 * número da NF), a NF e a chave. Sem link para a transportadora → null (vai só a situação).
 */
export function trackingFor(carrierName: string | null | undefined, s: { trackingCode?: string | null; invoiceNumber?: string | null; invoiceKey?: string | null }, links: TrackingLink[]): { number: string; url: string } | null {
  if (!carrierName?.trim()) return null
  const n = fold(carrierName)
  const link = links.find((l) => fold(l.carrier) && n.includes(fold(l.carrier)))
  if (!link) return null
  const nf = s.invoiceNumber?.replace(/\D/g, '').replace(/^0+/, '') || ''
  const key = s.invoiceKey?.replace(/\D/g, '') || ''
  const number = str(s.trackingCode) ?? nf
  if (!number) return null
  if (link.url.includes('{nf}') && !nf) return null
  if (link.url.includes('{chave}') && key.length !== 44) return null
  const url = link.url
    .replaceAll('{rastreio}', encodeURIComponent(number))
    .replaceAll('{nf}', nf)
    .replaceAll('{chave}', key)
  return { number: number.slice(0, 60), url }
}

// ─────────── Pedido do Mercado Livre ───────────

/** Endereço do aviso (versão 2; a documentação antiga usava /shipments/{id}/seller_notifications, sem /v2). */
export const sellerNotificationPath = (shipmentId: string) => `/v2/shipments/${encodeURIComponent(shipmentId)}/seller_notifications`

/**
 * Corpo do POST /v2/shipments/{id}/seller_notifications.
 *
 * ATENÇÃO: montado pela documentação do Mercado Livre lida por busca (a página não abriu daqui). Confirme no
 * "Testar em 1 pedido" (Configurações › Marketplaces › Conexões): se o Mercado Livre recusar, ajuste SÓ esta função
 * (e o endereço acima). tracking_number só vai junto com tracking_url.
 */
export function sellerNotificationBody(status: MlTarget, tracking?: { number: string; url: string } | null) {
  return tracking?.number && tracking.url ? { tracking_number: tracking.number, tracking_url: tracking.url, status, substatus: null } : { status, substatus: null }
}

/** O número digitado é de pedido (ou pack) do Mercado Livre? (16 dígitos começando com 2000). */
export const isMlOrderNumber = (v: string) => /^2000\d{12}$/.test(v.trim())
