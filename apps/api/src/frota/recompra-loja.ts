/**
 * Recompra pela loja (funções puras, testadas em test/recompra-loja.spec.ts): o ciclo de troca de cada linha de
 * reposição (filtros, FPS, vedações...) é aprendido do intervalo real entre compras dos clientes na loja virtual
 * (Magazord, sem os pedidos de marketplace), e o cliente recebe o aviso no WhatsApp quando chega a época.
 */

export interface RepurchaseLine {
  key: string
  label: string
  /** Palavras do nome do produto que colocam o item na linha. */
  keywords: string[]
  /** Ciclo em dias quando o histórico ainda não dá para calcular (vazio = só o aprendido). */
  defaultDays: number | null
}

export const DEFAULT_LINES: RepurchaseLine[] = [
  { key: 'filtros', label: 'Filtros', keywords: ['filtro', 'elemento filtrante', 'kit de filtros'], defaultDays: null },
  { key: 'fps', label: 'FPS (dentes, unhas, pinos)', keywords: ['dente', 'unha', 'pino', 'adaptador', 'ponteira', 'lâmina', 'canto'], defaultDays: null },
  { key: 'vedacoes', label: 'Vedações e reparos', keywords: ['vedação', 'vedacao', 'retentor', 'kit de reparo', 'reparo', 'o-ring', 'oring', 'junta'], defaultDays: null },
]

export const DEFAULT_TEMPLATE =
  'Olá, {nome}! Aqui é da {empresa}. Na sua última compra na nossa loja, em {data}, você levou {item}. Pelo tempo de uso, já está chegando a hora da troca. Quer que a gente separe para você? É só responder aqui.'

/** Canais que são marketplace (ficam fora): Mercado Livre, Shopee, Amazon, Magalu e outros. */
export function isMarketplace(channel: string | null | undefined) {
  return /mercado ?livre|meli|shopee|amazon|magalu|magazine luiza|americanas|via ?varejo|casas bahia|carrefour|tiktok|shein|aliexpress|olx|marketplace/i.test(channel ?? '')
}

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')

/** Linha do item pelo nome (a primeira que combina). */
export function lineOf(name: string, lines: RepurchaseLine[]): string | null {
  const n = norm(name)
  return lines.find((l) => l.keywords.some((k) => k.trim() && n.includes(norm(k.trim()))))?.key ?? null
}

/** Mediana (dias inteiros). */
export function median(xs: number[]) {
  if (!xs.length) return null
  const s = [...xs].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return Math.round(s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2)
}

/** Compras de 15 dias para cima de distância contam como recompra (menos que isso é o mesmo pedido em partes). */
export const MIN_GAP_DAYS = 15
/** Intervalos mínimos para o ciclo aprendido valer. */
export const MIN_SAMPLES = 3

export interface Purchase {
  leadId: string
  line: string
  at: Date
  orderId: string
  item: string
}

/** Ciclo de cada linha: mediana dos intervalos entre compras da mesma linha pelo mesmo cliente. */
export function learnCycles(purchases: Purchase[], lines: RepurchaseLine[]) {
  const by = new Map<string, Date[]>()
  for (const p of purchases) {
    const k = `${p.line}|${p.leadId}`
    by.set(k, [...(by.get(k) ?? []), p.at])
  }
  const gaps = new Map<string, number[]>()
  for (const [k, dates] of by) {
    const line = k.split('|')[0]!
    const s = [...dates].sort((a, b) => a.getTime() - b.getTime())
    for (let i = 1; i < s.length; i++) {
      const d = (s[i]!.getTime() - s[i - 1]!.getTime()) / 86_400_000
      if (d >= MIN_GAP_DAYS && d <= 730) gaps.set(line, [...(gaps.get(line) ?? []), d])
    }
  }
  return lines.map((l) => {
    const g = gaps.get(l.key) ?? []
    const learned = g.length >= MIN_SAMPLES ? median(g) : null
    return { key: l.key, label: l.label, samples: g.length, learned, days: learned ?? l.defaultDays }
  })
}

export interface DueReminder {
  leadId: string
  line: string
  orderId: string
  lastAt: Date
  item: string
  dueAt: Date
}

/** Última compra de cada cliente por linha + o ciclo = a data da troca; entram as que vencem até daysBefore. */
export function dueReminders(purchases: Purchase[], cycles: { key: string; days: number | null }[], daysBefore: number, now = new Date()): DueReminder[] {
  const last = new Map<string, Purchase>()
  for (const p of purchases) {
    const k = `${p.leadId}|${p.line}`
    const cur = last.get(k)
    if (!cur || p.at > cur.at) last.set(k, p)
  }
  const out: DueReminder[] = []
  for (const p of last.values()) {
    const days = cycles.find((c) => c.key === p.line)?.days
    if (!days) continue
    const dueAt = new Date(p.at.getTime() + days * 86_400_000)
    // Vence até daysBefore à frente; muito atrasado (mais de 60 dias) não manda (o cliente já resolveu).
    if (dueAt.getTime() - daysBefore * 86_400_000 <= now.getTime() && now.getTime() - dueAt.getTime() <= 60 * 86_400_000) out.push({ leadId: p.leadId, line: p.line, orderId: p.orderId, lastAt: p.at, item: p.item, dueAt })
  }
  return out.sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime())
}

const firstName = (n: string | null) => (n ?? '').trim().split(/\s+/)[0] || 'tudo bem'

/** Mensagem do aviso com {nome}, {empresa}, {data} e {item}. */
export function repurchaseMessage(template: string, v: { name: string | null; company: string; lastAt: Date; item: string }) {
  const data = v.lastAt.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })
  return template.replace(/\{nome\}/g, firstName(v.name)).replace(/\{empresa\}/g, v.company).replace(/\{data\}/g, data).replace(/\{item\}/g, v.item.slice(0, 120)).slice(0, 1000)
}

export interface RecompraLojaConfig {
  enabled: boolean
  numberId: string | null
  daysBefore: number
  template: string
  gapMin: number
  gapMax: number
  lines: RepurchaseLine[]
}

export const RECOMPRA_LOJA_DEFAULTS: RecompraLojaConfig = { enabled: false, numberId: null, daysBefore: 7, template: DEFAULT_TEMPLATE, gapMin: 2, gapMax: 10, lines: DEFAULT_LINES }

export function cleanRecompraLoja(raw: Partial<RecompraLojaConfig> | null | undefined, base: RecompraLojaConfig = RECOMPRA_LOJA_DEFAULTS): RecompraLojaConfig {
  const r = raw ?? {}
  const int = (v: unknown, min: number, max: number, d: number) => {
    const n = Math.round(Number(v))
    return v !== undefined && v !== null && Number.isFinite(n) && n >= min && n <= max ? n : d
  }
  let gapMin = int(r.gapMin, 1, 120, base.gapMin)
  let gapMax = int(r.gapMax, 1, 120, base.gapMax)
  if (gapMax < gapMin) [gapMin, gapMax] = [gapMax, gapMin]
  const lines = Array.isArray(r.lines)
    ? r.lines
        .map((l, i) => ({
          key: typeof l?.key === 'string' && /^[a-z0-9_-]{1,30}$/.test(l.key) ? l.key : `linha${i + 1}`,
          label: typeof l?.label === 'string' && l.label.trim() ? l.label.trim().slice(0, 60) : `Linha ${i + 1}`,
          keywords: (Array.isArray(l?.keywords) ? l.keywords : []).filter((k): k is string => typeof k === 'string' && !!k.trim()).map((k) => k.trim().slice(0, 40)).slice(0, 20),
          defaultDays: l?.defaultDays == null || (l.defaultDays as unknown) === '' ? null : int(l.defaultDays, 7, 730, 0) || null,
        }))
        .filter((l) => l.keywords.length)
        .slice(0, 12)
    : base.lines
  return {
    enabled: typeof r.enabled === 'boolean' ? r.enabled : base.enabled,
    numberId: r.numberId === undefined ? base.numberId : typeof r.numberId === 'string' && r.numberId ? r.numberId : null,
    daysBefore: int(r.daysBefore, 0, 60, base.daysBefore),
    template: typeof r.template === 'string' && r.template.trim() ? r.template.trim().slice(0, 1000) : base.template,
    gapMin,
    gapMax,
    lines,
  }
}
