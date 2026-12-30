/**
 * Situação do pedido na Magazord pelo rastreio dos Fretes (funções puras, testadas em test/magazord-situacao.test.ts).
 *
 * Quando o rastreio do pedido de frete mostra a mercadoria em transporte ou entregue, o CRM muda a situação do pedido
 * na Magazord (PUT /v2/site/pedido/{codigo}/situacao): 7 - Transporte (transporte 1 - Em Transporte) ou 8 - Entregue
 * (transporte 2 - Entregue). Transportadoras de marketplace (Ebazar/Mercado Livre, shpsx/Shopee, Magalu) ficam de fora:
 * lá quem muda a situação é o próprio marketplace.
 */

export type MzTarget = 'TRANSPORTE' | 'ENTREGUE'

/** Códigos da Magazord: situação do pedido e situação do transporte (pedidoRastreio). */
export const MZ_ORDER_STATUS: Record<MzTarget, number> = { TRANSPORTE: 7, ENTREGUE: 8 }
export const MZ_TRACKING_STATUS: Record<MzTarget, number> = { TRANSPORTE: 1, ENTREGUE: 2 }
export const MZ_TARGET_LABEL: Record<MzTarget, string> = { TRANSPORTE: '7 - Transporte', ENTREGUE: '8 - Entregue' }

export const DEFAULT_EXCLUDED_CARRIERS = ['Ebazar', 'shpsx', 'Magalu', 'Mercado Livre']

export interface MagazordSituacaoSettings {
  enabled: boolean
  /** Transportadoras que não mudam a situação na Magazord (parte do nome, sem diferença de maiúsculas e acentos). */
  excluded: string[]
}

export const DEFAULT_MAGAZORD_SITUACAO: MagazordSituacaoSettings = { enabled: false, excluded: DEFAULT_EXCLUDED_CARRIERS }

const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()

/** Lista de transportadoras excluídas limpa: sem vazios nem repetidas, até 30 nomes de 60 letras. */
export function cleanExcluded(list: unknown): string[] {
  if (!Array.isArray(list)) return [...DEFAULT_EXCLUDED_CARRIERS]
  const out: string[] = []
  for (const v of list) {
    if (typeof v !== 'string') continue
    const t = v.trim().replace(/\s+/g, ' ').slice(0, 60)
    if (t && !out.some((o) => fold(o) === fold(t))) out.push(t)
  }
  return out.slice(0, 30)
}

/** A transportadora está na lista de excluídas? (parte do nome, sem diferença de maiúsculas e acentos). */
export function isExcludedCarrier(name: string | null | undefined, list: string[] = DEFAULT_EXCLUDED_CARRIERS): boolean {
  if (!name?.trim()) return false
  const n = fold(name)
  return list.some((x) => {
    const f = fold(x)
    return !!f && n.includes(f)
  })
}

/** Ocorrências que não são movimento (nota emitida, aguardando coleta, etiqueta/pré-postagem criada). */
const NOT_MOVEMENT = /aguardando|emiss[aã]o|emitid|cadastrad|pr[eé][\s-]?postag|etiqueta|criad|registrad[oa] no sistema/i

/** O rastreio mostra a mercadoria andando (coletada, em trânsito, saiu para entrega)? */
export function hasMovement(events: { occurrence: string; description?: string | null }[]): boolean {
  return events.some((e) => !NOT_MOVEMENT.test(`${e.occurrence} ${e.description ?? ''}`))
}

/**
 * Situação que o pedido deve ter na Magazord pela situação do pedido de frete e pelo rastreio: entregue → Entregue;
 * despachado, em trânsito ou com ocorrência → Transporte; aprovado/aguardando coleta só quando o rastreio já mostra
 * movimento (coletado). Antes disso, nada.
 */
export function targetFor(shipment: { status: string; deliveredAt?: Date | string | null }, tracking?: { deliveredAt: string | null; found: boolean; events: { occurrence: string; description?: string | null }[] } | null): MzTarget | null {
  if (shipment.status === 'CANCELADO') return null
  if (tracking?.deliveredAt || shipment.deliveredAt || shipment.status === 'ENTREGUE') return 'ENTREGUE'
  if (['DESPACHADO', 'EM_TRANSITO', 'COM_OCORRENCIA'].includes(shipment.status)) return 'TRANSPORTE'
  if (['APROVADO', 'AGUARDANDO_COLETA'].includes(shipment.status) && tracking?.found && hasMovement(tracking.events)) return 'TRANSPORTE'
  return null
}

/** Situações da Magazord de pedido cancelado (2 Cancelado Pagamento, 14 e 24 cancelamentos, 26 NF cancelada). */
const CANCELLED_CODES = new Set([2, 14, 24, 26])

/**
 * Pode mandar a situação? Nunca volta (pedido já Entregue não vai para Transporte), não repete a mesma situação e não
 * mexe em pedido cancelado ou devolvido.
 */
export function shouldSend(current: { code: number | null; name?: string | null }, target: MzTarget): { send: boolean; reason: string } {
  const code = current.code ?? 0
  if (CANCELLED_CODES.has(code) || /cancel|devolu|devolvid|estorn|reembols/i.test(current.name ?? '')) return { send: false, reason: `Pedido cancelado ou devolvido na Magazord (${current.name || `situação ${code}`}).` }
  if (code === MZ_ORDER_STATUS.ENTREGUE) return { send: false, reason: 'O pedido já está Entregue na Magazord.' }
  if (code === MZ_ORDER_STATUS[target]) return { send: false, reason: `O pedido já está em ${MZ_TARGET_LABEL[target]} na Magazord.` }
  return { send: true, reason: '' }
}

/**
 * Corpo do PUT /v2/site/pedido/{codigo}/situacao.
 *
 * ATENÇÃO: a documentação da Magazord não mostra o formato exato do corpo. Sabe-se que `situacao` é obrigatório e que
 * há uma referência à entrega (o erro "PedidoRastreioId {pedidoRastreio} não encontrado ou não relacionado ao pedido"
 * e o changelog: "pedidoRasteio" passou de Array para Object). Os nomes abaixo precisam ser confirmados no
 * "Testar em 1 pedido" (Configurações › Loja virtual): se a Magazord recusar, ajuste SÓ esta função.
 * O aviso ao cliente ("Envia notificação" no painel) não tem campo documentado: fica o padrão da loja.
 */
export function situacaoBody(target: MzTarget, entregaId: number | string) {
  return {
    situacao: MZ_ORDER_STATUS[target],
    pedidoRastreio: { id: Number(entregaId) || entregaId, situacao: MZ_TRACKING_STATUS[target] },
  }
}

// ─────────── Leitura do detalhe do pedido (GET /v2/site/pedido/{codigo}) ───────────

export interface NfRefs {
  keys: string[]
  numbers: { number: string; series: string | null }[]
}

const onlyDigits = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v).replace(/\D/g, '') : '')

/**
 * Notas fiscais citadas num pedaço do pedido da Magazord: chaves de 44 dígitos (em qualquer campo) e número/série de
 * objetos de nota (campos com "nota"/"nf" no caminho, ex.: notaFiscal.numero e notaFiscal.serie).
 */
export function nfRefsOf(v: unknown): NfRefs {
  const keys = new Set<string>()
  const numbers: NfRefs['numbers'] = []
  const walk = (x: unknown, path: string, depth: number) => {
    if (depth > 7 || x === null || x === undefined) return
    if (typeof x === 'string') {
      const d = x.replace(/\s/g, '')
      if (/^\d{44}$/.test(d)) keys.add(d)
      return
    }
    if (typeof x !== 'object') return
    if (Array.isArray(x)) {
      for (const i of x.slice(0, 50)) walk(i, path, depth + 1)
      return
    }
    if (typeof x !== 'object') return
    const o = x as Record<string, unknown>
    if (/nota|(^|\.)nfe?($|[A-Z_.])|fiscal/i.test(path)) {
      const n = onlyDigits(o.numero ?? o.numeroNota ?? o.numeroNf ?? o.nfNumero)
      const s = onlyDigits(o.serie ?? o.serieNota ?? o.nfSerie)
      if (n && n.length <= 9) numbers.push({ number: n.replace(/^0+/, '') || '0', series: s ? s.replace(/^0+/, '') || '0' : null })
    }
    for (const [k, i] of Object.entries(o)) walk(i, `${path}.${k}`, depth + 1)
  }
  walk(v, '', 0)
  return { keys: [...keys], numbers }
}

/** A NF do pedido de frete bate com as notas do pedido da Magazord? 'sim', 'nao' (outra nota) ou 'sem-nota' (o pedido não traz). */
export function nfMatch(refs: NfRefs, nf: { key: string | null; number: string | null; series: string | null }): 'sim' | 'nao' | 'sem-nota' {
  if (nf.key && refs.keys.length) return refs.keys.includes(nf.key) ? 'sim' : 'nao'
  const num = nf.number?.replace(/\D/g, '').replace(/^0+/, '')
  if (num && refs.numbers.length) {
    const ser = nf.series?.replace(/\D/g, '').replace(/^0+/, '') || null
    return refs.numbers.some((r) => r.number === num && (!ser || !r.series || (r.series || '0') === (ser || '0'))) ? 'sim' : 'nao'
  }
  if (nf.key && refs.numbers.length) {
    const fromKey = { number: nf.key.slice(25, 34).replace(/^0+/, ''), series: nf.key.slice(22, 25).replace(/^0+/, '') || '0' }
    return refs.numbers.some((r) => r.number === fromKey.number && (!r.series || r.series === fromKey.series)) ? 'sim' : 'nao'
  }
  return 'sem-nota'
}

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null)

/** Nome da transportadora de uma entrega (campos com "transportadora" ou "formaEntrega": texto ou objeto com nome). */
export function carrierNameOf(entrega: unknown): string | null {
  const names: string[] = []
  const walk = (x: unknown, key: string, depth: number) => {
    if (depth > 3 || !x || typeof x !== 'object' || Array.isArray(x)) return
    for (const [k, v] of Object.entries(x as Record<string, unknown>)) {
      if (/transportador|formaentrega|forma_entrega|servicoentrega/i.test(k)) {
        // Só nomes: valor do frete (24.35) e datas (2027-01-21 00:00:00-03) também vêm em campos transportador*/formaEntrega*.
        if (str(v) && !/^[\d.,\s]+$/.test(str(v)!) && !/^\d{4}-\d{2}-\d{2}/.test(str(v)!)) names.push(str(v)!)
        else if (v && typeof v === 'object' && !Array.isArray(v)) {
          const o = v as Record<string, unknown>
          const n = str(o.nome) ?? str(o.nomeFantasia) ?? str(o.razaoSocial) ?? str(o.descricao)
          if (n) names.push(n)
        }
      } else if (v && typeof v === 'object' && !/item|produto/i.test(k)) walk(v, `${key}.${k}`, depth + 1)
    }
  }
  walk(entrega, '', 0)
  return names.length ? [...new Set(names)].join(' / ').slice(0, 200) : null
}

export interface MzEntrega {
  id: number | string
  carrier: string | null
  nf: 'sim' | 'nao' | 'sem-nota'
}

/** Entregas do pedido (arrayPedidoRastreio[]): id, transportadora e se a nota bate. */
export function entregasOf(detail: unknown, nf: { key: string | null; number: string | null; series: string | null }): MzEntrega[] {
  const d = detail as { arrayPedidoRastreio?: unknown } | null
  const list = Array.isArray(d?.arrayPedidoRastreio) ? (d.arrayPedidoRastreio as unknown[]) : []
  const out: MzEntrega[] = []
  for (const raw of list) {
    if (!raw || typeof raw !== 'object') continue
    const r = raw as Record<string, unknown>
    const id = [r.id, r.pedidoRastreioId, r.idPedidoRastreio].find((v) => (typeof v === 'number' && v > 0) || (typeof v === 'string' && /^\d+$/.test(v.trim())))
    if (id === undefined) continue
    const { pedidoItem: _items, ...rest } = r
    out.push({ id: typeof id === 'string' ? id.trim() : (id as number), carrier: carrierNameOf(rest), nf: nfMatch(nfRefsOf(rest), nf) })
  }
  return out
}

/**
 * A entrega do pedido que é a do pedido de frete: a única; com várias, a que tem a mesma nota. null = não dá para saber
 * (nenhuma, ou várias sem a nota) e o motivo.
 */
export function pickEntrega(list: MzEntrega[]): { entrega: MzEntrega | null; reason: string } {
  if (!list.length) return { entrega: null, reason: 'O pedido da Magazord não tem entrega (arrayPedidoRastreio) com ID.' }
  const same = list.filter((e) => e.nf === 'sim')
  if (same.length === 1) return { entrega: same[0]!, reason: '' }
  if (list.length === 1) return list[0]!.nf === 'nao' ? { entrega: null, reason: 'A entrega do pedido da Magazord tem outra nota fiscal.' } : { entrega: list[0]!, reason: '' }
  return { entrega: null, reason: `O pedido da Magazord tem ${list.length} entregas e não deu para saber qual é a desta nota.` }
}

/** Situação atual do pedido no detalhe da Magazord (pedidoSituacao e a descrição). */
export function orderStatusOf(detail: unknown): { code: number | null; name: string | null } {
  const d = (detail ?? {}) as Record<string, unknown>
  const raw = d.pedidoSituacao ?? d.situacao ?? d.pedidoSituacaoId
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null
  const code = Number(obj ? obj.id ?? obj.codigo : raw)
  const name = str(d.pedidoSituacaoDescricao) ?? str(d.situacaoDescricao) ?? (obj ? str(obj.descricao) ?? str(obj.nome) : null)
  return { code: Number.isFinite(code) && code > 0 ? code : null, name }
}

/** Variações do código do pedido da loja escrito na nota ("0012610070626" ou sem os zeros). */
export function orderCodeVariants(code: string): string[] {
  const raw = code.trim()
  const bare = raw.replace(/^0+/, '')
  return [...new Set([raw, bare, bare.padStart(13, '0')].filter(Boolean))]
}
