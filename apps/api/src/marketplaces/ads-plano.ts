/**
 * Mercado Livre Ads › Planejamento com IA: divide o investimento diário de hoje em campanhas com objetivos diferentes
 * (escalar, testar, rentabilizar, rever), com ROAS/ACOS alvo e uma ESTIMATIVA de retorno pelo histórico.
 * Funções puras (sem banco e sem rede), testadas em test/marketplace-ads-plano.spec.ts.
 *
 * Só leitura: o plano é uma sugestão. Quem cria as campanhas é o usuário, no Mercado Livre; o CRM não altera a conta.
 */

export const PLAN_PERIODS = [7, 30, 60, 90] as const
export type PlanPeriod = (typeof PLAN_PERIODS)[number]

/** Quantos produtos (anúncios) vão para o Gemini, os de mais investimento/receita. */
export const AI_MAX_PRODUCTS = 150
/** Dias do mês usados na estimativa mensal. */
export const MONTH_DAYS = 30
/** A verba além do que o grupo já gastava rende menos (retorno decrescente): fração do ROAS histórico. */
export const EXTRA_BUDGET_EFFICIENCY = 0.6
/** Limite do ROAS usado na estimativa (vezes o ROAS geral da conta), para não prometer milagre. */
export const ROAS_CAP_FACTOR = 2.5
export const ROAS_MIN = 0.5
export const ROAS_MAX = 50

/** Somas de um anúncio (grupo de anúncios do Product Ads) no período, mais as metades para a tendência. */
export interface AdHistory {
  id: string
  title: string
  itemId: string | null
  campaign: string | null
  cost: number
  revenue: number
  clicks: number
  impressions: number
  units: number
  /** Receita atribuída na primeira e na segunda metade do período. */
  revenueFirst: number
  revenueSecond: number
  /** Dias de cada metade (com 7 dias: 3 e 4). A tendência compara a receita por dia, não a soma. */
  daysFirst?: number
  daysSecond?: number
}

export interface ProductStat {
  id: string
  title: string
  itemId: string | null
  campaign: string | null
  cost: number
  revenue: number
  clicks: number
  impressions: number
  units: number
  roas: number | null
  acos: number | null
  /** Variação da receita por dia da 2ª metade do período contra a 1ª (%). null = sem base. */
  trend: number | null
}

export type GroupKey = 'campeoes' | 'potencial' | 'rentabilizar' | 'rever'

export interface PlanCampaign {
  key: string
  name: string
  objective: string
  rationale: string
  productIds: string[]
  dailyBudget: number
  targetRoas: number
  targetAcos: number
  /** Histórico dos produtos da campanha no período. */
  historyCost: number
  historyRevenue: number
  historyRoas: number | null
  historyDailyCost: number
  /** Estimativa mensal (30 dias) pelo ROAS histórico, com limite e retorno decrescente. */
  estMonthlyCost: number
  estMonthlyRevenue: number
  estRoas: number | null
}

export interface AdsPlan {
  days: number
  /** Dias do período com dados (do primeiro ao último dia sincronizado): base do investimento diário. */
  dataDays: number
  from: string
  to: string
  dailyInvestment: number
  totalCost: number
  totalRevenue: number
  roas: number | null
  acos: number | null
  products: ProductStat[]
  campaigns: PlanCampaign[]
  /** Produtos com investimento que ficaram fora das campanhas sugeridas. */
  unassigned: string[]
  source: 'gemini' | 'base'
  note: string | null
}

const round = (v: number, d = 2) => Math.round(v * 10 ** d) / 10 ** d
const div = (a: number, b: number) => (b > 0 ? a / b : null)
const fin = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : Number(v) || 0)

export function productStats(rows: AdHistory[]): ProductStat[] {
  return rows
    .map((r) => {
      const cost = round(fin(r.cost))
      const revenue = round(fin(r.revenue))
      const first = fin(r.revenueFirst) / Math.max(1, fin(r.daysFirst ?? 1))
      const second = fin(r.revenueSecond) / Math.max(1, fin(r.daysSecond ?? 1))
      const roas = div(revenue, cost)
      const acos = div(cost * 100, revenue)
      return {
        id: r.id,
        title: r.title,
        itemId: r.itemId,
        campaign: r.campaign,
        cost,
        revenue,
        clicks: fin(r.clicks),
        impressions: fin(r.impressions),
        units: fin(r.units),
        roas: roas === null ? null : round(roas),
        acos: acos === null ? null : round(acos, 1),
        trend: first > 0 ? round(((second - first) / first) * 100, 1) : null,
      }
    })
    .sort((a, b) => b.cost - a.cost || b.revenue - a.revenue)
}

/** ACOS (%) a partir do ROAS: ACOS = 100 ÷ ROAS. */
export const acosFromRoas = (roas: number) => round(100 / roas, 1)
const clampRoas = (v: number) => round(Math.min(ROAS_MAX, Math.max(ROAS_MIN, v)), 1)

/** Grupo de cada produto pela regra fixa (base do plano, usada também quando o Gemini não responde). */
export function classify(p: ProductStat, overallRoas: number, medianCost: number): GroupKey {
  const r = p.roas ?? 0
  if (overallRoas <= 0) return p.revenue > 0 ? 'potencial' : 'rever'
  if (r >= overallRoas * 1.2) return p.units >= 2 && p.cost >= medianCost ? 'campeoes' : 'potencial'
  if ((p.trend ?? 0) >= 20 && r >= overallRoas * 0.8) return 'potencial'
  if (r >= overallRoas * 0.5) return 'rentabilizar'
  return 'rever'
}

const GROUPS: Record<GroupKey, { name: string; objective: string; rationale: string; weight: number; roas: (hist: number, overall: number) => number }> = {
  campeoes: {
    name: 'Campeões — escalar',
    objective: 'Escalar as vendas dos produtos que já vendem bem com retorno alto.',
    rationale: 'ROAS acima da média da conta e vendas recorrentes: recebem mais verba e um ROAS alvo um pouco menor para ganhar volume.',
    weight: 1.3,
    roas: (h, o) => Math.max(h * 0.9, o),
  },
  potencial: {
    name: 'Potencial — testar mais verba',
    objective: 'Testar mais verba em produtos com bom retorno, mas pouco volume ou em alta.',
    rationale: 'Retorno bom (ou crescendo) com pouco investimento: vale testar mais verba com um ROAS alvo mais flexível.',
    weight: 1.2,
    roas: (h, o) => Math.max(h * 0.8, o * 0.9),
  },
  rentabilizar: {
    name: 'Rentabilizar — ACOS alvo menor',
    objective: 'Manter a presença e melhorar a rentabilidade com um ACOS alvo menor.',
    rationale: 'Retorno perto ou abaixo da média: o ROAS alvo maior (ACOS menor) evita pagar caro por venda.',
    weight: 0.9,
    roas: (h, o) => Math.max(h * 1.25, o),
  },
  rever: {
    name: 'Rever ou pausar',
    objective: 'Reduzir o gasto em produtos que vendem pouco pelos anúncios.',
    rationale: 'Retorno muito abaixo da média ou sem venda atribuída: verba mínima com ROAS alvo alto; conferir preço, estoque, fotos e ficha antes de investir de novo.',
    weight: 0.4,
    roas: (h, o) => Math.max(h * 1.5, o),
  },
}
const ORDER: GroupKey[] = ['campeoes', 'potencial', 'rentabilizar', 'rever']

/** Distribui o total entre as partes pelos pesos, em centavos, somando exatamente o total. */
export function splitBudget(total: number, weights: number[]): number[] {
  const cents = Math.round(total * 100)
  const sum = weights.reduce((s, w) => s + Math.max(0, w), 0)
  if (!weights.length) return []
  const raw = weights.map((w) => (sum > 0 ? (Math.max(0, w) / sum) * cents : cents / weights.length))
  const out = raw.map((v) => Math.floor(v))
  let rest = cents - out.reduce((s, v) => s + v, 0)
  const order = raw.map((v, i) => ({ i, frac: v - Math.floor(v) })).sort((a, b) => b.frac - a.frac)
  for (let k = 0; rest > 0 && order.length; k++, rest--) {
    const idx = order[k % order.length]?.i ?? 0
    out[idx] = (out[idx] ?? 0) + 1
  }
  return out.map((c) => c / 100)
}

/** Estimativa mensal de uma campanha pelo histórico dos seus produtos (o CRM calcula, nunca a IA). */
export function estimate(products: ProductStat[], dailyBudget: number, days: number, overallRoas: number) {
  const cost = products.reduce((s, p) => s + p.cost, 0)
  const revenue = products.reduce((s, p) => s + p.revenue, 0)
  const histRoas = div(revenue, cost)
  const histDaily = days > 0 ? cost / days : 0
  const cap = overallRoas > 0 ? overallRoas * ROAS_CAP_FACTOR : 0
  const roas = histRoas === null ? 0 : Math.min(histRoas, cap)
  const perDay = Math.min(dailyBudget, histDaily) * roas + Math.max(0, dailyBudget - histDaily) * roas * EXTRA_BUDGET_EFFICIENCY
  const estMonthlyCost = round(dailyBudget * MONTH_DAYS)
  const estMonthlyRevenue = round(perDay * MONTH_DAYS)
  return {
    historyCost: round(cost),
    historyRevenue: round(revenue),
    historyRoas: histRoas === null ? null : round(histRoas),
    historyDailyCost: round(histDaily),
    estMonthlyCost,
    estMonthlyRevenue,
    estRoas: estMonthlyCost > 0 ? round(estMonthlyRevenue / estMonthlyCost) : null,
  }
}

function totalsOf(products: ProductStat[], days: number) {
  const totalCost = round(products.reduce((s, p) => s + p.cost, 0))
  const totalRevenue = round(products.reduce((s, p) => s + p.revenue, 0))
  const roas = div(totalRevenue, totalCost)
  const acos = div(totalCost * 100, totalRevenue)
  return { totalCost, totalRevenue, roas: roas === null ? null : round(roas), acos: acos === null ? null : round(acos, 1), dailyInvestment: days > 0 ? round(totalCost / days) : 0 }
}

/**
 * Plano base (regra fixa): até 4 campanhas, verba diária somando o investimento diário de hoje. dataDays = dias do
 * período com dados (dias ainda não sincronizados ou antes do histórico da conta não entram na média diária).
 */
export function basePlan(rows: AdHistory[], days: number, from: string, to: string, dataDays = days): AdsPlan {
  const products = productStats(rows)
  const spent = products.filter((p) => p.cost > 0)
  const perDay = Math.max(1, Math.min(days, Math.round(dataDays) || days))
  const t = totalsOf(products, perDay)
  const overall = t.roas ?? 0
  const costs = spent.map((p) => p.cost).sort((a, b) => a - b)
  const median = costs[Math.floor(costs.length / 2)] ?? 0
  const groups = new Map<GroupKey, ProductStat[]>()
  for (const p of spent) {
    const g = classify(p, overall, median)
    groups.set(g, [...(groups.get(g) ?? []), p])
  }
  const keys = ORDER.filter((k) => groups.get(k)?.length)
  const budgets = splitBudget(
    t.dailyInvestment,
    keys.map((k) => (groups.get(k) ?? []).reduce((s, p) => s + p.cost, 0) * GROUPS[k].weight),
  )
  const campaigns = keys.map((k, i): PlanCampaign => {
    const ps = groups.get(k) ?? []
    const budget = budgets[i] ?? 0
    const est = estimate(ps, budget, perDay, overall)
    const targetRoas = clampRoas(GROUPS[k].roas(est.historyRoas ?? 0, overall || 1))
    return { key: k, name: GROUPS[k].name, objective: GROUPS[k].objective, rationale: GROUPS[k].rationale, productIds: ps.map((p) => p.id), dailyBudget: budget, targetRoas, targetAcos: acosFromRoas(targetRoas), ...est }
  })
  return { days, dataDays: perDay, from, to, ...t, products, campaigns, unassigned: [], source: 'base', note: null }
}

// ---------- Gemini ----------

/** Pedido ao Gemini: a tabela dos produtos (top por investimento/receita) e a verba diária atual. */
export function aiPrompt(plan: AdsPlan): string {
  const top = topForAi(plan.products)
  const brl = (v: number) => v.toFixed(2)
  const lines = top.map((p) => [p.id, p.title.replace(/[|\n\r]/g, ' ').slice(0, 90), brl(p.cost), brl(p.revenue), p.roas ?? '', p.acos ?? '', p.units, p.clicks, p.trend ?? ''].join(' | '))
  return [
    'Você é especialista em Mercado Livre Ads (Product Ads) de uma loja de peças para máquinas pesadas.',
    `Hoje existe praticamente uma campanha com todos os produtos e um orçamento diário único. Nos últimos ${plan.dataDays} dias com dados o investimento foi R$ ${brl(plan.totalCost)}, a receita atribuída R$ ${brl(plan.totalRevenue)} (ROAS ${plan.roas ?? 'sem dado'}, ACOS ${plan.acos ?? 'sem dado'}%). Investimento diário atual: R$ ${brl(plan.dailyInvestment)}.`,
    'Objetivo: dividir ESSE MESMO investimento diário em 3 a 5 campanhas com potencial de aumentar as vendas, cada uma com ROAS e ACOS alvo diferentes (ex.: escalar campeões, testar potenciais, rentabilizar, rever/pausar).',
    'Regras: use apenas os ids da tabela; cada produto em no máximo uma campanha; a soma dos orçamentos diários deve ser igual ao investimento diário atual; ACOS alvo (%) = 100 ÷ ROAS alvo. Não invente dados.',
    'Responda SOMENTE com JSON neste formato: {"campaigns":[{"name":"...","objective":"...","products":["id",...],"dailyBudget":0,"targetRoas":0,"targetAcos":0,"rationale":"..."}]}. Textos em português do Brasil, curtos.',
    '',
    'Tabela (id | anúncio | investido R$ | receita R$ | ROAS | ACOS % | unidades | cliques | tendência % da receita por dia 2ª metade x 1ª; os últimos dias ainda podem ganhar receita atribuída, então uma queda pequena não é sinal forte):',
    ...lines,
  ].join('\n')
}

export function topForAi(products: ProductStat[]) {
  const spent = products.filter((p) => p.cost > 0 || p.revenue > 0)
  const byCost = [...spent].sort((a, b) => b.cost - a.cost)
  const byRevenue = [...spent].sort((a, b) => b.revenue - a.revenue)
  const out = new Map<string, ProductStat>()
  for (let i = 0; out.size < AI_MAX_PRODUCTS && (i < byCost.length || i < byRevenue.length); i++) {
    const c = byCost[i]
    const r = byRevenue[i]
    if (c) out.set(c.id, c)
    if (out.size < AI_MAX_PRODUCTS && r) out.set(r.id, r)
  }
  return [...out.values()]
}

/** Tira o JSON da resposta (com ou sem bloco ```json). */
export function parseAiJson(text: string): unknown {
  const t = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
  const start = t.indexOf('{')
  const end = t.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  try {
    return JSON.parse(t.slice(start, end + 1))
  } catch {
    return null
  }
}

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '')

/**
 * Valida a resposta do Gemini e monta o plano final: só ids conhecidos, cada produto uma vez, orçamentos >= 0
 * reescalados para somar o investimento diário atual, ROAS/ACOS coerentes e a estimativa recalculada pelo CRM.
 * Resposta inútil: null (fica o plano base).
 */
export function applyAi(base: AdsPlan, raw: unknown): AdsPlan | null {
  const list = (raw as { campaigns?: unknown } | null)?.campaigns
  if (!Array.isArray(list)) return null
  const byId = new Map(base.products.filter((p) => p.cost > 0 || p.revenue > 0).map((p) => [p.id, p]))
  const used = new Set<string>()
  const overall = base.roas ?? 0
  const drafts: { name: string; objective: string; rationale: string; products: ProductStat[]; budget: number; roas: number | null }[] = []
  for (const c of list.slice(0, 8)) {
    if (!c || typeof c !== 'object') continue
    const o = c as Record<string, unknown>
    const ids = Array.isArray(o.products) ? o.products.map((x) => String(x).trim()) : []
    const products: ProductStat[] = []
    for (const id of ids) {
      const p = byId.get(id)
      if (p && !used.has(id)) {
        used.add(id)
        products.push(p)
      }
    }
    if (!products.length) continue
    const budget = fin(o.dailyBudget)
    const r = fin(o.targetRoas)
    const a = fin(o.targetAcos)
    const roas = r > 0 ? r : a > 0 ? 100 / a : null
    drafts.push({ name: str(o.name, 80) || `Campanha ${drafts.length + 1}`, objective: str(o.objective, 240), rationale: str(o.rationale, 500), products, budget: budget > 0 ? budget : 0, roas })
  }
  if (!drafts.length) return null
  const weights = drafts.some((d) => d.budget > 0) ? drafts.map((d) => d.budget) : drafts.map((d) => d.products.reduce((s, p) => s + p.cost, 0))
  const budgets = splitBudget(base.dailyInvestment, weights)
  const campaigns = drafts.map((d, i): PlanCampaign => {
    const budget = budgets[i] ?? 0
    const est = estimate(d.products, budget, base.dataDays, overall)
    const targetRoas = clampRoas(d.roas ?? est.historyRoas ?? (overall || 1))
    return { key: `ia-${i + 1}`, name: d.name, objective: d.objective, rationale: d.rationale, productIds: d.products.map((p) => p.id), dailyBudget: budget, targetRoas, targetAcos: acosFromRoas(targetRoas), ...est }
  })
  const unassigned = base.products.filter((p) => p.cost > 0 && !used.has(p.id)).map((p) => p.id)
  return { ...base, campaigns, unassigned, source: 'gemini', note: null }
}
