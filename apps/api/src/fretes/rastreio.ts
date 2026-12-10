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

// ─────────── Jadlog, Braspress e Rodonaves (APIs das transportadoras, pela NF) ───────────

/** Data/hora das APIs: "2023-03-22 15:12:06", "22/03/2023 15:12", "2023-03-22T15:12:06" (hora de Brasília). */
export function carrierDate(v: unknown) {
  const s = str(v)
  if (!s) return null
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s) && /(Z|[+-]\d{2}:?\d{2})$/.test(s)) {
    const d = new Date(s)
    return Number.isNaN(d.getTime()) ? null : d.toISOString()
  }
  return alfaDate(s.replace('T', ' '))
}

const fail = (message: string, carrier: string): TrackingResult => ({ found: false, message, carrier, events: [], deliveredAt: null })
const newest = (events: TrackingEvent[]) => events.sort((a, c) => (c.at ?? '').localeCompare(a.at ?? ''))

/** Jadlog (API do Embarcador, Consulta do Tracking): consulta[0].tracking.eventos[] {data, status, unidade}. */
export function parseJadlogTracking(body: unknown): TrackingResult {
  const b = (body ?? {}) as Record<string, unknown>
  const item = (Array.isArray(b.consulta) ? (b.consulta[0] as Record<string, unknown>) : null) ?? {}
  const err = (item.erro ?? b.erro) as Record<string, unknown> | undefined
  if (err) return fail(str(err.descricao) ?? 'A Jadlog não encontrou o envio.', 'Jadlog')
  const t = (item.tracking ?? {}) as Record<string, unknown>
  const list = Array.isArray(t.eventos) ? (t.eventos as Record<string, unknown>[]) : []
  if (!list.length && !str(t.status)) return fail('A Jadlog não encontrou o envio desta NF.', 'Jadlog')
  const events = newest(list.map((e) => ({ at: carrierDate(e.data), city: null, unit: str(e.unidade), occurrence: str(e.status) ?? 'Ocorrência', description: null, kind: /^ENTREGUE$/i.test(str(e.status) ?? '') ? 'Entrega' : null, receiver: null })))
  const done = events.find((e) => e.kind === 'Entrega')
  const deliveredAt = done?.at ?? (/^ENTREGUE$/i.test(str(t.status) ?? '') ? (events[0]?.at ?? null) : null)
  return { found: true, message: '', carrier: 'Jadlog', events, deliveredAt }
}

/** Braspress (tracking v3 por NF): conhecimentos[0] com timeline/ocorrencias {descricao, data} e dataEntrega. */
export function parseBraspressTracking(body: unknown): TrackingResult {
  const b = (body ?? {}) as Record<string, unknown>
  const list = Array.isArray(b.conhecimentos) ? (b.conhecimentos as Record<string, unknown>[]) : []
  if (!list.length) return fail(str(b.message) ?? 'A Braspress não encontrou a NF (consulta dos últimos 90 dias).', 'Braspress')
  const c = list[0]!
  const raw = [...(Array.isArray(c.ocorrencias) ? (c.ocorrencias as Record<string, unknown>[]) : []), ...(Array.isArray(c.timeline) ? (c.timeline as Record<string, unknown>[]) : [])]
  const seen = new Set<string>()
  const events = newest(
    raw
      .map((e) => ({ at: carrierDate(e.data), city: null, unit: null, occurrence: str(e.descricao) ?? 'Ocorrência', description: null, kind: null, receiver: null }))
      .filter((e) => !seen.has(`${e.at}|${e.occurrence}`) && !!seen.add(`${e.at}|${e.occurrence}`)),
  )
  if (!events.length && str(c.ultimaOcorrencia)) events.push({ at: carrierDate(c.dataOcorrencia), city: str(c.cidade), unit: null, occurrence: str(c.ultimaOcorrencia)!, description: null, kind: null, receiver: null })
  const deliveredAt = carrierDate(c.dataEntrega)
  if (deliveredAt && !events.some((e) => e.at === deliveredAt)) events.unshift({ at: deliveredAt, city: str(c.cidade), unit: null, occurrence: 'MERCADORIA ENTREGUE', description: null, kind: 'Entrega', receiver: null })
  return { found: true, message: '', carrier: 'Braspress', events: newest(events), deliveredAt }
}

/** Códigos Proceda de entrega feita (a Rodonaves manda usar o ProcedaCode: 1 = entrega normal, 2 = fora da data...). */
const RODONAVES_DELIVERED = new Set([1, 2, 31, 105])

/** Rodonaves (Tracking API v1): Events[] {Date, Description, ProcedaCode, OccurrenceDate}. */
export function parseRodonavesTracking(body: unknown): TrackingResult {
  const b = (Array.isArray(body) ? body[0] : body ?? {}) as Record<string, unknown>
  const list = Array.isArray(b.Events) ? (b.Events as Record<string, unknown>[]) : []
  if (!list.length) return fail(str(b.Message) ?? str(b.message) ?? 'A Rodonaves não encontrou a NF.', 'Rodonaves')
  const events = newest(
    list.map((e) => {
      const done = RODONAVES_DELIVERED.has(Number(e.ProcedaCode))
      return { at: carrierDate(e.OccurrenceDate) ?? carrierDate(e.Date), city: null, unit: null, occurrence: str(e.Description) ?? 'Ocorrência', description: str(e.Reason), kind: done ? 'Entrega' : null, receiver: null }
    }),
  )
  return { found: true, message: '', carrier: 'Rodonaves', events, deliveredAt: events.find((e) => e.kind === 'Entrega')?.at ?? null }
}

/**
 * Azul Cargo (toolkit, /api/Rastreio/Consultar pela chave da NF-e): Value[0] com Ocorrencias {Codigo, Descricao,
 * Comentario, DataHora, UnidadeMunicipio, UnidadeUf} e DataHoraEntrega. Código 1 = entregue (Door Delivered).
 */
export function parseAzulTracking(body: unknown): TrackingResult {
  const b = (body ?? {}) as Record<string, unknown>
  const list = Array.isArray(b.Value) ? (b.Value as Record<string, unknown>[]) : []
  if (b.HasErrors || !list.length) return fail(str(b.ErrorText) ?? 'A Azul não encontrou o envio desta NF.', 'Azul Cargo')
  const a = list[0]!
  const raw = Array.isArray(a.Ocorrencias) ? (a.Ocorrencias as Record<string, unknown>[]) : []
  const events = newest(
    raw.map((e) => {
      const city = [str(e.UnidadeMunicipio), str(e.UnidadeUf)].filter(Boolean).join('/') || null
      return { at: carrierDate(e.DataHora), city, unit: str(e.Unidade), occurrence: str(e.Descricao) ?? 'Ocorrência', description: str(e.Comentario), kind: str(e.Codigo) === '1' ? 'Entrega' : null, receiver: null }
    }),
  )
  const deliveredAt = carrierDate(a.DataHoraEntrega) ?? events.find((e) => e.kind === 'Entrega')?.at ?? null
  return { found: true, message: '', carrier: 'Azul Cargo', events, deliveredAt }
}
