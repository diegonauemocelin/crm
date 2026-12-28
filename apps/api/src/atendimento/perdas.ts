/**
 * Relatório mensal das pré-vendas perdidas (funções puras, testadas em test/perdas.spec.ts): totais por motivo,
 * comparação com o mês anterior, por marca, tipo de peça e vendedor, e o que vira aviso para Compras (falta de
 * estoque, preço e prazo).
 */

export type LossCategory = 'estoque' | 'preco' | 'prazo' | 'frete' | 'cliente' | 'outro'

export const LOSS_CATEGORY_LABEL: Record<LossCategory, string> = {
  estoque: 'Falta de estoque',
  preco: 'Preço',
  prazo: 'Prazo / urgência',
  frete: 'Frete',
  cliente: 'Cliente (não respondeu, indeciso, desqualificado)',
  outro: 'Outro',
}

/** Categorias que viram aviso para Compras. */
export const PURCHASE_CATEGORIES: LossCategory[] = ['estoque', 'preco', 'prazo']

/** Categoria do motivo pelo nome cadastrado (Cadastros › Motivos de perda). */
export function lossCategory(name: string | null | undefined): LossCategory {
  const n = (name ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  if (/sem produto|estoque|falta|indisponi|nao tem|nao tinha/.test(n)) return 'estoque'
  if (/preco|caro|valor|desconto/.test(n)) return 'preco'
  if (/urgencia|prazo|demora|entrega|rapido/.test(n)) return 'prazo'
  if (/frete/.test(n)) return 'frete'
  if (/respond|indecis|desqualific|sumiu|desist/.test(n)) return 'cliente'
  return 'outro'
}

/** "AAAA-MM" válido ou o mês atual (Brasília). */
export function monthOf(raw: string | undefined, now = new Date()): { key: string; from: Date; to: Date; prevFrom: Date } {
  const br = new Date(now.getTime() - 3 * 3_600_000)
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(raw ?? '')
  const y = m ? Number(m[1]) : br.getUTCFullYear()
  const mo = m ? Number(m[2]) - 1 : br.getUTCMonth()
  const at = (yy: number, mm: number) => new Date(Date.UTC(yy, mm, 1, 3, 0, 0))
  return { key: `${y}-${String(mo + 1).padStart(2, '0')}`, from: at(y, mo), to: at(y, mo + 1), prevFrom: at(y, mo - 1) }
}

export interface LossRow {
  id: string
  name: string
  reason: string | null
  seller: string | null
  brands: string[]
  parts: string[]
  notes: string | null
  at: Date
}

export interface CountItem {
  name: string
  count: number
  prev: number
}

const tally = (rows: LossRow[], prev: LossRow[], keyOf: (r: LossRow) => string[]): CountItem[] => {
  const cur = new Map<string, number>()
  const old = new Map<string, number>()
  for (const r of rows) for (const k of keyOf(r)) cur.set(k, (cur.get(k) ?? 0) + 1)
  for (const r of prev) for (const k of keyOf(r)) old.set(k, (old.get(k) ?? 0) + 1)
  return [...cur.entries()].map(([name, count]) => ({ name, count, prev: old.get(name) ?? 0 })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'pt-BR'))
}

/** Grupo de perdas que vai para Compras: mesma categoria + marca + tipo de peça. */
export interface PurchaseLossGroup {
  key: string
  category: LossCategory
  brand: string
  part: string
  count: number
  records: { id: string; name: string; notes: string | null; at: Date }[]
}

export function lossReport(rows: LossRow[], prev: LossRow[], totalRecords: number) {
  const byCategory = tally(rows, prev, (r) => [lossCategory(r.reason)]).map((c) => ({ ...c, category: c.name as LossCategory, label: LOSS_CATEGORY_LABEL[c.name as LossCategory] }))
  const groups = new Map<string, PurchaseLossGroup>()
  for (const r of rows) {
    const category = lossCategory(r.reason)
    if (!PURCHASE_CATEGORIES.includes(category)) continue
    const brand = r.brands[0] ?? 'Sem marca'
    const part = r.parts[0] ?? 'Sem tipo de peça'
    const key = `${category}|${brand}|${part}`
    const g = groups.get(key) ?? { key, category, brand, part, count: 0, records: [] }
    g.count++
    if (g.records.length < 20) g.records.push({ id: r.id, name: r.name, notes: r.notes?.slice(0, 300) ?? null, at: r.at })
    groups.set(key, g)
  }
  return {
    total: rows.length,
    prevTotal: prev.length,
    /** Perdidas sobre todas as pré-vendas com resultado no mês (0 a 1). */
    lossRate: totalRecords ? rows.length / totalRecords : 0,
    byReason: tally(rows, prev, (r) => [r.reason ?? 'Sem motivo']),
    byCategory,
    byBrand: tally(rows, prev, (r) => (r.brands.length ? r.brands : ['Sem marca'])).slice(0, 15),
    byPart: tally(rows, prev, (r) => (r.parts.length ? r.parts : ['Sem tipo de peça'])).slice(0, 15),
    bySeller: tally(rows, prev, (r) => [r.seller ?? 'Sem vendedor']),
    purchase: [...groups.values()].sort((a, b) => b.count - a.count),
  }
}
