/**
 * Rastreio dos envios do Mercado Livre (documentação "Envios": GET /shipments/{id} com x-format-new e
 * /shipments/{id}/history, que devolve [{ status, substatus, date }]). A nota traz o pedido da loja virtual; o pedido
 * da Magazord traz o número do pedido no Mercado Livre; o pedido (ou o pack) traz o envio. Funções puras, testadas
 * em test/fretes-rastreio-ml.spec.ts.
 */
import type { TrackingEvent, TrackingResult } from './rastreio'

const STATUS: Record<string, string> = {
  to_be_agreed: 'A combinar',
  pending: 'Pendente',
  handling: 'Em preparação',
  ready_to_ship: 'Pronto para envio',
  shipped: 'A caminho',
  delivered: 'Entregue',
  not_delivered: 'Não entregue',
  cancelled: 'Cancelado',
}
const SUBSTATUS: Record<string, string> = {
  picked_up: 'A caminho (coletado)',
  authorized_by_carrier: 'A caminho (com a transportadora)',
  in_hub: 'No centro de distribuição',
  printed: 'Etiqueta impressa',
  ready_to_print: 'Etiqueta pronta para imprimir',
  waiting_for_label_generation: 'Gerando a etiqueta',
}

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null)

/** Texto da situação: o substatus conhecido, senão o status (o código cru quando não conhecido). */
export function mlStatusText(status: unknown, substatus: unknown) {
  const st = str(status) ?? ''
  const sub = str(substatus)
  if (st === 'delivered' || st === 'cancelled' || st === 'not_delivered') return STATUS[st]!
  return (sub && SUBSTATUS[sub]) || STATUS[st] || [st, sub].filter(Boolean).join(' / ') || 'Sem situação'
}

/** Número do pedido do Mercado Livre como o CRM aceita (16 dígitos começando com 2000). */
export const isMlId = (v: unknown) => /^2000\d{12}$/.test(String(v ?? '').trim())

/** Envio do pedido (GET /orders/{id}: shipping.id) ou do pack (GET /packs/{id}: shipment.id). */
export function mlShipmentIdOf(body: unknown): string | null {
  const b = (body ?? {}) as { shipping?: { id?: unknown } | null; shipment?: { id?: unknown } | null }
  const id = b.shipping?.id ?? b.shipment?.id
  return id === null || id === undefined || !/^\d{5,20}$/.test(String(id)) ? null : String(id)
}

/**
 * Rastreio no formato do CRM: o histórico (mais recente primeiro) e, se o envio já foi entregue, a data da entrega
 * (a do histórico; sem ela, a última atualização do envio).
 */
export function mlTracking(shipment: unknown, history: unknown, carrierName?: string | null): TrackingResult {
  const s = (shipment ?? {}) as { status?: unknown; substatus?: unknown; last_updated?: unknown; tracking_number?: unknown }
  const list = (Array.isArray(history) ? history : []) as { status?: unknown; substatus?: unknown; date?: unknown }[]
  const events: TrackingEvent[] = list
    .map((h) => ({ at: str(h.date), city: null, unit: null, occurrence: mlStatusText(h.status, h.substatus), description: null, kind: str(h.status), receiver: null }))
    .filter((e) => e.kind)
    .sort((a, b) => (b.at ?? '').localeCompare(a.at ?? ''))
  if (!events.length && str(s.status)) events.push({ at: str(s.last_updated), city: null, unit: null, occurrence: mlStatusText(s.status, s.substatus), description: null, kind: str(s.status), receiver: null })
  if (!events.length) return { found: false, message: 'O Mercado Livre não informou a situação deste envio.', carrier: null, events: [], deliveredAt: null }
  const tracking = str(s.tracking_number)
  if (tracking && events[0]) events[0] = { ...events[0], description: `Rastreio ${tracking}` }
  const delivered = str(s.status) === 'delivered' || events[0]?.kind === 'delivered'
  const deliveredAt = delivered ? (events.find((e) => e.kind === 'delivered')?.at ?? str(s.last_updated)) : null
  return { found: true, message: '', carrier: `Mercado Envios${carrierName ? ` (${carrierName})` : ''}`.slice(0, 60), events, deliveredAt }
}
