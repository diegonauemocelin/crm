// Kits e Combos: regras das sugestões de kit (sem banco e sem rede; testes em test/kits.spec.ts).
//
// Duas fontes de sugestão:
//  1. Comprados juntos: peças que saem no mesmo pedido da loja (Magazord) ou na mesma nota de venda (todos os canais).
//  2. Por máquina: o cadastro da Tcar (nome, aplicação e "usado em") diz a marca e o modelo da máquina; as peças de
//     cada máquina viram kits pelo tipo (filtros, manutenção, revisão de motor, componentes de bomba).
// Preço, estoque e descontos vêm do cadastro e das faixas que a empresa define: nada é inventado aqui.

export type KitKind = 'COMPRADOS_JUNTOS' | 'FILTROS' | 'MANUTENCAO' | 'REVISAO_MOTOR' | 'REPARO_BOMBA' | 'MANUAL'
export const KIT_KIND_LABEL: Record<KitKind, string> = {
  COMPRADOS_JUNTOS: 'Comprados juntos',
  FILTROS: 'Kit de filtros',
  MANUTENCAO: 'Kit de manutenção',
  REVISAO_MOTOR: 'Kit de revisão de motor',
  REPARO_BOMBA: 'Componentes para manutenção de bomba',
  MANUAL: 'Montado à mão',
}

/** Produto para montar kits (cadastro da Tcar, com o que a loja tem). */
export interface KitProduct {
  code: string
  name: string
  brand: string | null
  /** Aplicação, "usado em" e grupo (texto livre do cadastro). */
  application: string | null
  price: number | null
  stock: number | null
  /** Quantas vezes vendeu (pedidos + notas) no período analisado. */
  sold: number
}

export interface KitItem {
  code: string
  name: string
  quantity: number
  price: number | null
  stock: number | null
  /** Tipo da peça no kit (ex.: FILTRO_AR), quando veio da regra por máquina. */
  part?: string | null
}

export interface KitSuggestion {
  kind: KitKind
  name: string
  machineBrand: string | null
  machineModel: string | null
  items: KitItem[]
  /** Vezes em que as peças saíram juntas (comprados juntos) ou soma das vendas das peças (por máquina). */
  score: number
  /** Chave para não repetir a mesma sugestão (tipo + códigos em ordem). */
  key: string
}

// ─────────── Texto ───────────

export const fold = (s: string | null | undefined) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()

/** Código para comparar (sem pontuação e sem zeros à esquerda): "038526" = "38526". */
export const codeKey = (v: string | null | undefined) =>
  String(v ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .replace(/^0+(?=.)/, '')

// ─────────── Máquina (marca e modelo) ───────────

/** Marcas de máquina e de motor que a empresa atende, com os jeitos como aparecem no cadastro. */
export const MACHINE_BRANDS: { name: string; re: RegExp; engine?: boolean }[] = [
  { name: 'Caterpillar', re: /\b(caterpillar|cat)\b/ },
  { name: 'Komatsu', re: /\bkomatsu\b/ },
  { name: 'Volvo', re: /\bvolvo\b/ },
  { name: 'Hyundai', re: /\bhyundai\b/ },
  { name: 'JCB', re: /\bjcb\b/ },
  { name: 'John Deere', re: /\b(john deere|deere)\b/ },
  { name: 'Case', re: /\bcase\b/ },
  { name: 'New Holland', re: /\b(new holland|newholland)\b/ },
  { name: 'XCMG', re: /\bxcmg\b/ },
  { name: 'Liugong', re: /\b(liugong|liu gong)\b/ },
  { name: 'Sany', re: /\bsany\b/ },
  { name: 'Kawasaki', re: /\bkawasaki\b/ },
  { name: 'Isuzu', re: /\bisuzu\b/, engine: true },
  { name: 'Yanmar', re: /\byanmar\b/, engine: true },
  { name: 'Perkins', re: /\bperkins\b/, engine: true },
  { name: 'Cummins', re: /\bcummins\b/, engine: true },
]

const MODEL_STOP = new Set(['mm', 'kg', 'pol', 'cv', 'hp', 'pcs', 'pc', 'un', 'jg', 'kit'])

/**
 * Marca e modelo da máquina num texto do cadastro ("FILTRO AR JCB 3CX 4CX" → JCB, 3CX). O modelo é a primeira
 * palavra com número, logo depois da marca (até 3 palavras), com 2 a 12 caracteres.
 */
export function machineOf(text: string | null | undefined): { brand: string; model: string | null; engine: boolean } | null {
  const t = fold(text)
  if (!t) return null
  for (const b of MACHINE_BRANDS) {
    const m = b.re.exec(t)
    if (!m) continue
    const after = t
      .slice(m.index + m[0].length)
      .split(' ')
      .filter(Boolean)
      .slice(0, 3)
    const model = after.find((w) => /\d/.test(w) && /^[a-z0-9]{2,12}$/.test(w) && !MODEL_STOP.has(w.replace(/\d+/g, '')) && !/^\d{1,2}$/.test(w) && !/^\d+(mm|kg|cm)$/.test(w))
    return { brand: b.name, model: model ? model.toUpperCase() : null, engine: !!b.engine }
  }
  return null
}

// ─────────── Tipo da peça ───────────

export const PART_RULES: { part: string; label: string; re: RegExp }[] = [
  { part: 'FILTRO_AR', label: 'Filtro de ar', re: /\bfiltro\b.*\bar\b|\belemento\b.*\bar\b/ },
  { part: 'FILTRO_OLEO', label: 'Filtro de óleo', re: /\bfiltro\b.*\b(oleo|lubrificante|lubrif)\b/ },
  { part: 'FILTRO_COMBUSTIVEL', label: 'Filtro de combustível', re: /\bfiltro\b.*\b(combustivel|diesel|racor|separador)\b|\bseparador\b.*\bagua\b/ },
  { part: 'FILTRO_HIDRAULICO', label: 'Filtro hidráulico', re: /\bfiltro\b.*\b(hidraulico|retorno|transmissao|piloto)\b/ },
  { part: 'CORREIA', label: 'Correia', re: /\bcorreia\b/ },
  { part: 'JUNTA', label: 'Juntas', re: /\b(jogo de juntas|junta)\b/ },
  { part: 'ANEL', label: 'Anéis', re: /\b(aneis|anel de segmento|jogo de aneis)\b/ },
  { part: 'BRONZINA', label: 'Bronzinas', re: /\bbronzina\b/ },
  { part: 'PISTAO', label: 'Pistão', re: /\b(pistao|camisa)\b/ },
  { part: 'RETENTOR', label: 'Retentor', re: /\bretentor\b/ },
  { part: 'VEDACAO', label: 'Vedações', re: /\b(kit reparo|jogo de reparo|reparo|vedacao|vedacoes|o ring|oring)\b/ },
  { part: 'BOMBA_PECA', label: 'Componente de bomba', re: /\b(sapata|placa valvula|placa de valvula|bloco de cilindro|eixo da bomba|rolamento da bomba)\b/ },
]

/** Tipo da peça pelo nome (o primeiro que casar, na ordem acima). */
export function partOf(name: string | null | undefined): string | null {
  const t = fold(name)
  for (const r of PART_RULES) if (r.re.test(t)) return r.part
  return null
}

const FILTERS = ['FILTRO_AR', 'FILTRO_OLEO', 'FILTRO_COMBUSTIVEL', 'FILTRO_HIDRAULICO']
const ENGINE = ['JUNTA', 'ANEL', 'BRONZINA', 'PISTAO', 'RETENTOR']
const PUMP = ['VEDACAO', 'BOMBA_PECA', 'PISTAO', 'RETENTOR']

const item = (p: KitProduct, part: string | null = null): KitItem => ({ code: p.code, name: p.name, quantity: 1, price: p.price, stock: p.stock, part })
export const kitKey = (kind: KitKind, items: { code: string }[]) =>
  `${kind}:${items
    .map((i) => codeKey(i.code))
    .sort()
    .join('+')}`

/** A melhor peça de cada tipo: a que mais vendeu; no empate, a com estoque. */
function best(list: KitProduct[]) {
  return [...list].sort((a, b) => b.sold - a.sold || (b.stock ?? 0) - (a.stock ?? 0) || a.code.localeCompare(b.code))[0]!
}

/**
 * Kits por máquina: agrupa as peças pela marca e modelo (do nome, da aplicação ou do "usado em") e monta os kits pelo
 * tipo. Só monta com pelo menos 2 tipos de peça diferentes (uma de cada tipo, a que mais vende).
 */
export function machineKits(products: KitProduct[]): KitSuggestion[] {
  const groups = new Map<string, { brand: string; model: string | null; engine: boolean; byPart: Map<string, KitProduct[]>; pumpText: boolean }>()
  for (const p of products) {
    const m = machineOf(`${p.name} ${p.application ?? ''}`)
    if (!m || !m.model) continue
    const part = partOf(p.name)
    if (!part) continue
    const k = `${m.brand}|${m.model}`
    const g = groups.get(k) ?? { brand: m.brand, model: m.model, engine: m.engine, byPart: new Map(), pumpText: false }
    g.byPart.set(part, [...(g.byPart.get(part) ?? []), p])
    if (/\bbomba\b/.test(fold(p.name))) g.pumpText = true
    groups.set(k, g)
  }
  const out: KitSuggestion[] = []
  for (const g of groups.values()) {
    const pick = (parts: string[]) => parts.filter((pt) => g.byPart.has(pt)).map((pt) => item(best(g.byPart.get(pt)!), pt))
    const machine = `${g.brand} ${g.model}`
    const push = (kind: KitKind, items: KitItem[], name: string) => {
      if (items.length < 2) return
      const score = items.reduce((s, i) => s + (products.find((p) => p.code === i.code)?.sold ?? 0), 0)
      out.push({ kind, name, machineBrand: g.brand, machineModel: g.model, items, score, key: kitKey(kind, items) })
    }
    const filters = pick(FILTERS)
    push('FILTROS', filters, `Kit de filtros ${machine}`)
    const maint = [...filters, ...pick(['CORREIA', 'VEDACAO'])]
    if (maint.length > filters.length && maint.length >= 3) push('MANUTENCAO', maint, `Kit de manutenção ${machine}`)
    if (g.engine || g.byPart.has('BRONZINA') || g.byPart.has('ANEL')) push('REVISAO_MOTOR', pick(ENGINE), `Kit de revisão de motor ${machine}`)
    if (g.pumpText || g.brand === 'Kawasaki') push('REPARO_BOMBA', pick(PUMP), `Componentes para manutenção de bomba ${machine}`)
  }
  return out.sort((a, b) => b.score - a.score)
}

// ─────────── Comprados juntos ───────────

/** Pares de peças que saem juntas: chave "a|b" (a < b) → vezes. Cesta = pedido ou nota (códigos distintos). */
export function pairCounts(baskets: string[][], maxItems = 15): Map<string, number> {
  const pairs = new Map<string, number>()
  for (const raw of baskets) {
    const b = [...new Set(raw.map(codeKey).filter(Boolean))].sort()
    if (b.length < 2 || b.length > maxItems) continue
    for (let i = 0; i < b.length; i++) for (let j = i + 1; j < b.length; j++) pairs.set(`${b[i]}|${b[j]}`, (pairs.get(`${b[i]}|${b[j]}`) ?? 0) + 1)
  }
  return pairs
}

const pairOf = (pairs: Map<string, number>, a: string, b: string) => pairs.get(a < b ? `${a}|${b}` : `${b}|${a}`) ?? 0

/**
 * Kits pelos comprados juntos: cada par que saiu junto pelo menos `minTimes` vezes vira semente e cresce com as peças
 * que saíram junto com todas as já escolhidas (até `maxSize`). Kits repetidos ou contidos em outro maior ficam de fora.
 */
export function boughtTogetherKits(pairs: Map<string, number>, products: Map<string, KitProduct>, opts: { minTimes?: number; maxSize?: number; limit?: number } = {}): KitSuggestion[] {
  const min = opts.minTimes ?? 3
  const maxSize = opts.maxSize ?? 5
  const seeds = [...pairs.entries()].filter(([, n]) => n >= min).sort((a, b) => b[1] - a[1])
  const neighbors = new Map<string, Set<string>>()
  for (const [k] of seeds) {
    const [a, b] = k.split('|') as [string, string]
    neighbors.set(a, (neighbors.get(a) ?? new Set()).add(b))
    neighbors.set(b, (neighbors.get(b) ?? new Set()).add(a))
  }
  const sets: { codes: string[]; score: number }[] = []
  for (const [k, n] of seeds) {
    const set = k.split('|')
    let score = n
    while (set.length < maxSize) {
      const cands = [...(neighbors.get(set[0]!) ?? [])].filter((c) => !set.includes(c) && set.every((s) => pairOf(pairs, s, c) >= min))
      if (!cands.length) break
      const next = cands.sort((x, y) => Math.min(...set.map((s) => pairOf(pairs, s, y))) - Math.min(...set.map((s) => pairOf(pairs, s, x))))[0]!
      score = Math.min(score, ...set.map((s) => pairOf(pairs, s, next)))
      set.push(next)
    }
    const codes = set.sort()
    if (sets.some((s) => codes.every((c) => s.codes.includes(c)))) continue
    sets.push({ codes, score })
    if (sets.length >= (opts.limit ?? 200)) break
  }
  return sets
    .map((s) => {
      const items = s.codes.map((c) => {
        const p = products.get(c)
        return { code: p?.code ?? c, name: p?.name ?? c, quantity: 1, price: p?.price ?? null, stock: p?.stock ?? null, part: partOf(p?.name) }
      })
      const m = items.map((i) => machineOf(`${i.name} ${products.get(codeKey(i.code))?.application ?? ''}`)).find((x) => x?.model) ?? null
      const short = (n: string) => n.split(/\s+/).slice(0, 3).join(' ')
      return {
        kind: 'COMPRADOS_JUNTOS' as const,
        name: `${items
          .map((i) => short(i.name))
          .slice(0, 3)
          .join(' + ')}${items.length > 3 ? ` + ${items.length - 3}` : ''}${m ? ` (${m.brand} ${m.model})` : ''}`.slice(0, 160),
        machineBrand: m?.brand ?? null,
        machineModel: m?.model ?? null,
        items,
        score: s.score,
        key: kitKey('COMPRADOS_JUNTOS', items),
      }
    })
    .sort((a, b) => b.score - a.score)
}

/** Complementares ("compre junto") de cada peça: as que mais saem junto com ela (até `max`, mínimo `minTimes`). */
export function complements(pairs: Map<string, number>, opts: { minTimes?: number; max?: number } = {}): Map<string, { code: string; times: number }[]> {
  const min = opts.minTimes ?? 2
  const out = new Map<string, { code: string; times: number }[]>()
  for (const [k, n] of pairs) {
    if (n < min) continue
    const [a, b] = k.split('|') as [string, string]
    out.set(a, [...(out.get(a) ?? []), { code: b, times: n }])
    out.set(b, [...(out.get(b) ?? []), { code: a, times: n }])
  }
  for (const [k, v] of out) out.set(k, v.sort((x, y) => y.times - x.times).slice(0, opts.max ?? 8))
  return out
}

// ─────────── Preço, estoque e desconto progressivo ───────────

/** Faixa de desconto progressivo: a partir de tantas peças diferentes no kit, tantos % (definido pela empresa). */
export interface DiscountTier {
  minItems: number
  pct: number
}

export function cleanTiers(raw: unknown): DiscountTier[] {
  const list = Array.isArray(raw) ? raw : []
  const out: DiscountTier[] = []
  for (const r of list.slice(0, 20) as Record<string, unknown>[]) {
    const minItems = Math.round(Number(r?.minItems))
    const pct = Math.round(Number(String(r?.pct ?? '').replace(',', '.')) * 100) / 100
    if (!(minItems >= 2 && minItems <= 50) || !(pct > 0 && pct < 90)) continue
    if (!out.some((t) => t.minItems === minItems)) out.push({ minItems, pct })
  }
  return out.sort((a, b) => a.minItems - b.minItems)
}

/** % de desconto para um kit com tantas peças diferentes: a maior faixa alcançada (0 sem faixa). */
export function tierPct(tiers: DiscountTier[], distinct: number) {
  return tiers.filter((t) => distinct >= t.minItems).reduce((m, t) => Math.max(m, t.pct), 0)
}

const r2 = (n: number) => Math.round(n * 100) / 100

/**
 * Preço e estoque do kit: soma dos preços do cadastro × quantidade (sem preço em alguma peça = sem total), desconto
 * (o do kit, se informado; senão o da faixa) e estoque = quantos kits dá para montar com o saldo de cada peça.
 */
export function kitPricing(items: KitItem[], tiers: DiscountTier[], ownPct: number | null = null) {
  const missing = items.filter((i) => i.price === null || !(i.price > 0)).map((i) => i.code)
  const full = missing.length ? null : r2(items.reduce((s, i) => s + i.price! * i.quantity, 0))
  const pct = ownPct !== null && ownPct >= 0 ? ownPct : tierPct(tiers, items.length)
  const price = full === null ? null : r2(full * (1 - pct / 100))
  const stocks = items.map((i) => (i.stock === null ? null : Math.floor(Math.max(0, i.stock) / Math.max(1, i.quantity))))
  const stock = stocks.some((s) => s === null) ? null : Math.min(...(stocks as number[]))
  return { full, pct, price, stock, missingPrice: missing }
}

// ─────────── Listas para anúncios ───────────

/** CSV (ponto e vírgula, com BOM, abre no Excel) a partir de linhas de texto. */
export function csv(rows: (string | number | null)[][]) {
  const esc = (v: string | number | null) => {
    const s = v === null ? '' : String(v)
    return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  return '\ufeff' + rows.map((r) => r.map(esc).join(';')).join('\r\n')
}
