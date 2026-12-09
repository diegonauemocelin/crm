/**
 * Rastreamento pela chave da NF-e no SSW (TW Transportes e as outras transportadoras que usam o sistema SSW): API
 * pública, sem senha. Funções puras, testadas em test/fretes-rastreio.spec.ts.
 */
export const SSW_TRACKING_URL = 'https://ssw.inf.br/api/trackingdanfe'

export interface TrackingEvent {
  at: string | null
  city: string | null
  unit: string | null
  occurrence: string
  description: string | null
  kind: string | null
  receiver: string | null
}

export interface TrackingResult {
  found: boolean
  message: string
  /** Domínio da transportadora no SSW (ex.: TWT). */
  carrier: string | null
  events: TrackingEvent[]
  /** Data da entrega, quando o rastreamento já mostra a mercadoria entregue. */
  deliveredAt: string | null
}

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null)

/** "2020-07-20T10:36:12" (hora de Brasília) → ISO com o fuso. */
function spIso(v: unknown) {
  const s = str(v)
  if (!s || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(s)) return null
  const d = new Date(`${s.length === 16 ? `${s}:00` : s}-03:00`)
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}

/** Ocorrência de entrega feita (não conta pré-entrega). */
export function isDelivery(e: Pick<TrackingEvent, 'kind' | 'occurrence'>) {
  if (/pre-?entrega/i.test(e.kind ?? '') || /PRE-?ENTREGUE/i.test(e.occurrence)) return false
  return /^entrega$/i.test(e.kind ?? '') || /^MERCADORIA ENTREGUE\b/i.test(e.occurrence)
}

export function parseSswTracking(body: unknown): TrackingResult {
  const b = (body ?? {}) as Record<string, unknown>
  const message = str(b.message) ?? (b.success ? '' : 'Sem resposta do rastreamento.')
  if (b.success !== true) return { found: false, message, carrier: null, events: [], deliveredAt: null }
  const doc = (b.documento ?? {}) as Record<string, unknown>
  const list = Array.isArray(doc.tracking) ? (doc.tracking as Record<string, unknown>[]) : []
  const events: TrackingEvent[] = list
    .map((t) => ({
      at: spIso(t.data_hora) ?? spIso(t.data_hora_efetiva),
      city: str(t.cidade),
      unit: str(t.filial),
      occurrence: str(t.ocorrencia) ?? 'Ocorrência',
      description: str(t.descricao),
      kind: str(t.tipo),
      receiver: str(t.nome_recebedor),
    }))
    .sort((a, c) => (c.at ?? '').localeCompare(a.at ?? ''))
  const delivered = events.find(isDelivery)
  const firstWithCarrier = list.find((t) => str(t.dominio))
  return { found: true, message, carrier: firstWithCarrier ? str(firstWithCarrier.dominio) : null, events, deliveredAt: delivered ? (spIso(list.find((t) => str(t.ocorrencia) === delivered.occurrence)?.data_hora_efetiva) ?? delivered.at) : null }
}

/** Resumo de uma linha para a lista de pedidos: a ocorrência mais recente. */
export function trackingLine(r: TrackingResult) {
  const e = r.events[0]
  if (!r.found || !e) return null
  return `${e.occurrence.replace(/\s*\(\d+\)$/, '')}${e.city ? ` · ${e.city}` : ''}`.slice(0, 200)
}

// ─────────── Alfa Transportes (API de Rastreamento v1.3, pelo número da NF) ───────────

/** "19/02/2024 03:41", "2025-08-07 -- 22:06" ou "2023-04-05 15:03:00" (hora de Brasília) → ISO com o fuso. */
function alfaDate(v: unknown) {
  const s = str(v)?.replace(/\s*--\s*/, ' ')
  if (!s) return null
  const br = /^(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}):(\d{2}))?/.exec(s)
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:\s+(\d{2}):(\d{2}))?/.exec(s)
  const m = br ? [br[3], br[2], br[1], br[4], br[5]] : iso ? [iso[1], iso[2], iso[3], iso[4], iso[5]] : null
  if (!m) return null
  const d = new Date(`${m[0]}-${m[1]}-${m[2]}T${m[3] ?? '12'}:${m[4] ?? '00'}:00-03:00`)
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}

/** Resposta do rastreamento da Alfa: status 2 = encontrado; ocorrências, viagens entre unidades e a entrega. */
export function parseAlfaTracking(body: unknown): TrackingResult {
  const b = (body ?? {}) as Record<string, unknown>
  const message = str(b.nome) ?? 'Sem resposta do rastreamento da Alfa.'
  if (Number(b.status) !== 2) return { found: false, message, carrier: 'Alfa Transportes', events: [], deliveredAt: null }
  const events: TrackingEvent[] = []
  const ev = (at: string | null, occurrence: string, city: string | null = null, extra: Partial<TrackingEvent> = {}) => events.push({ at, city, unit: null, occurrence, description: null, kind: null, receiver: null, ...extra })
  for (const o of Array.isArray(b.ocorrenciasExtras) ? (b.ocorrenciasExtras as Record<string, unknown>[]) : []) ev(alfaDate(o.dataOcorrencia), str(o.descricaoOcorrencia) ?? 'Ocorrência')
  for (const t of Array.isArray(b.dadosEmbarque) ? (b.dadosEmbarque as Record<string, unknown>[]) : []) {
    const from = str(t.cidadeOrigem)
    const to = str(t.cidadeDestino)
    if (t.horaSaida) ev(alfaDate(t.horaSaida), `SAIDA DE ${from ?? '?'} PARA ${to ?? '?'}`, from)
    if (t.horaChegada) ev(alfaDate(t.horaChegada), `CHEGADA EM ${to ?? '?'}`, to)
  }
  const ent = (b.dadosEntrega ?? {}) as Record<string, unknown>
  const cte = (b.dadosCte ?? {}) as Record<string, unknown>
  const deliveredAt = alfaDate(ent.dataEntrega)
  if (deliveredAt) ev(deliveredAt, 'MERCADORIA ENTREGUE', str(cte.cidadeEntrega), { kind: 'Entrega', receiver: str(ent.recebedorMercadoria), description: str(ent.urlComprovante) })
  events.sort((a, c) => (c.at ?? '').localeCompare(a.at ?? ''))
  return { found: true, message, carrier: 'Alfa Transportes', events, deliveredAt }
}

/** Número da NF (nNF) dentro da chave da NF-e (posições 26 a 34) e o CNPJ do emitente (7 a 20). */
export function nfFromKey(key: string | null | undefined): { number: string; cnpj: string } | null {
  const k = (key ?? '').replace(/\D/g, '')
  if (k.length !== 44) return null
  return { number: String(Number(k.slice(25, 34))), cnpj: k.slice(6, 20) }
}
