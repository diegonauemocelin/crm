/**
 * Avisos para Compras (funções puras, testadas em test/compras-avisos.spec.ts): ruptura (produto que vende bem com
 * estoque para poucos dias, com a quantidade sugerida) e o que fica escondido depois de "Resolvido".
 */

export interface RuptureConfig {
  /** Janela de vendas olhada (dias). */
  windowDays: number
  /** Vendas mínimas na janela para contar como "vende bem". */
  minSold: number
  /** Avisa quando o estoque cobre menos que estes dias de venda. */
  alertDays: number
  /** Quantidade sugerida = o que cobre estes dias de venda, menos o estoque. */
  targetDays: number
}

export const DEFAULT_RUPTURE: RuptureConfig = { windowDays: 30, minSold: 3, alertDays: 20, targetDays: 60 }

export function cleanRupture(raw: Partial<Record<keyof RuptureConfig, unknown>> | null | undefined): RuptureConfig {
  const n = (v: unknown, min: number, max: number, d: number) => (typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : d)
  const c = {
    windowDays: n(raw?.windowDays, 7, 180, DEFAULT_RUPTURE.windowDays),
    minSold: n(raw?.minSold, 1, 1000, DEFAULT_RUPTURE.minSold),
    alertDays: n(raw?.alertDays, 1, 180, DEFAULT_RUPTURE.alertDays),
    targetDays: n(raw?.targetDays, 1, 365, DEFAULT_RUPTURE.targetDays),
  }
  if (c.targetDays < c.alertDays) c.targetDays = c.alertDays
  return c
}

export interface RuptureInput {
  sku: string
  name: string
  stock: number
  sold: number
  /** Vendas na janela por canal (Site, Mercado Livre...). */
  channels: Record<string, number>
}

export interface Rupture extends RuptureInput {
  perDay: number
  /** Dias que o estoque cobre (0 = sem estoque). */
  coverDays: number
  suggested: number
}

/** Produtos em ruptura: vende bem na janela e o estoque cobre menos que alertDays. Os sem estoque primeiro. */
export function ruptures(items: RuptureInput[], c: RuptureConfig): Rupture[] {
  return items
    .filter((i) => i.sold >= c.minSold)
    .map((i) => {
      const perDay = i.sold / c.windowDays
      const stock = Math.max(0, i.stock)
      const coverDays = perDay > 0 ? Math.floor(stock / perDay) : Infinity
      return { ...i, stock, perDay: Math.round(perDay * 100) / 100, coverDays, suggested: Math.max(0, Math.ceil(perDay * c.targetDays) - stock) }
    })
    .filter((r) => r.coverDays < c.alertDays && r.suggested > 0)
    .sort((a, b) => a.coverDays - b.coverDays || b.sold - a.sold)
}

export interface Resolved {
  by: string
  at: string
}

/** Aviso resolvido fica escondido por 15 dias (se o problema continuar, volta). */
export const RESOLVED_DAYS = 15
export function isHidden(r: Resolved | undefined, now = Date.now()) {
  return !!r && now - Date.parse(r.at) < RESOLVED_DAYS * 86_400_000
}
