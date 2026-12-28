import type { PermissionSet } from '../common/permissions'

/**
 * Painel do gestor no app do celular (regras puras, testadas sem o Nest): quem vê, os períodos de hoje e de ontem,
 * a comparação, os vendedores sem retorno agrupados e quando avisar no celular que a fila parou.
 */

/** Gestor: vê todas as pré-vendas (escopo "Todos") ou os dashboards e relatórios. Administrador sempre. */
export function isManager(perms: PermissionSet, isSystem: boolean) {
  if (isSystem) return true
  const pre = perms.pre_vendas
  return (pre?.view === true && pre.scope === 'ALL') || perms.relatorios?.view === true
}

/** Dia em Brasília (UTC-3): hoje até agora, ontem inteiro e ontem até a mesma hora (comparação justa). */
export function dayRanges(now = new Date()) {
  const day = new Date(now.getTime() - 3 * 3_600_000).toISOString().slice(0, 10)
  const today = new Date(`${day}T00:00:00-03:00`)
  const yesterday = new Date(today.getTime() - 86_400_000)
  return {
    day,
    today: { from: today, to: new Date(today.getTime() + 86_400_000) },
    yesterday: { from: yesterday, to: today },
    yesterdayUntilNow: { from: yesterday, to: new Date(now.getTime() - 86_400_000) },
  }
}

/** Variação em % (arredondada); sem base de comparação: null. */
export function variation(current: number, previous: number): number | null {
  if (!previous) return null
  return Math.round(((current - previous) / previous) * 100)
}

export interface SellerGroup {
  sellerId: string | null
  count: number
  oldest: Date | null
}
export interface OverdueItem {
  id: string
  name: string
  forwardedAt: Date | null
  sellerId: string | null
}
export interface SellerInfo {
  id: string
  name: string
  phone: string | null
}

/**
 * Vendedores sem retorno: um por vendedor (sem vendedor fica "Sem vendedor"), quem tem o caso mais antigo primeiro e,
 * empatando, quem tem mais casos. Cada um leva até `maxItems` clientes, os mais antigos.
 */
export function groupSellers(groups: SellerGroup[], items: OverdueItem[], sellers: SellerInfo[], maxItems = 3) {
  const byId = new Map(sellers.map((s) => [s.id, s]))
  return groups
    .filter((g) => g.count > 0)
    .map((g) => {
      const s = g.sellerId ? byId.get(g.sellerId) : undefined
      const mine = items
        .filter((i) => i.sellerId === g.sellerId)
        .sort((a, b) => (a.forwardedAt?.getTime() ?? 0) - (b.forwardedAt?.getTime() ?? 0))
        .slice(0, maxItems)
        .map((i) => ({ id: i.id, name: i.name, forwardedAt: i.forwardedAt }))
      return { sellerId: g.sellerId, name: s?.name ?? (g.sellerId ? 'Vendedor' : 'Sem vendedor'), phone: s?.phone ?? null, count: g.count, oldest: g.oldest, items: mine }
    })
    .sort((a, b) => (a.oldest?.getTime() ?? Infinity) - (b.oldest?.getTime() ?? Infinity) || b.count - a.count)
}

/** Aviso no celular quando a fila para: liga/desliga por gestor e um limite (clientes parados) da empresa. */
export interface GestorAviso {
  /** Gestores que pediram o aviso. */
  userIds: string[]
  /** A partir de quantos (pré-vendas novas paradas + clientes esperando resposta) avisa. */
  threshold: number
  /** Último aviso enviado (no máximo um por hora). */
  lastSentAt: string | null
}
export const DEFAULT_AVISO: GestorAviso = { userIds: [], threshold: 5, lastSentAt: null }

export function cleanAviso(raw: Partial<GestorAviso> | null | undefined): GestorAviso {
  const r = raw ?? {}
  const t = Number(r.threshold)
  return {
    userIds: Array.isArray(r.userIds) ? [...new Set(r.userIds.filter((x): x is string => typeof x === 'string' && x.length > 0))].slice(0, 200) : [],
    threshold: Number.isInteger(t) && t >= 1 && t <= 500 ? t : DEFAULT_AVISO.threshold,
    lastSentAt: typeof r.lastSentAt === 'string' && !Number.isNaN(Date.parse(r.lastSentAt)) ? r.lastSentAt : null,
  }
}

export const AVISO_INTERVAL_MS = 3_600_000

/** Avisa quando a fila chega ao limite, dentro do horário comercial, no máximo uma vez por hora. */
export function shouldNotify(total: number, aviso: GestorAviso, open: boolean, now = Date.now()) {
  if (!open || !aviso.userIds.length || total < aviso.threshold) return false
  return !aviso.lastSentAt || now - Date.parse(aviso.lastSentAt) >= AVISO_INTERVAL_MS
}

/** Texto do aviso: o que está parado, sem dado de cliente. */
export function avisoMessage(preVendas: number, conversas: number) {
  const parts = [preVendas ? `${preVendas} pré-venda(s) nova(s) sem atendimento` : null, conversas ? `${conversas} cliente(s) esperando resposta no WhatsApp` : null].filter(Boolean)
  return { title: 'Fila parada', body: `${parts.join(' e ')}. Toque para ver no painel do gestor.` }
}
