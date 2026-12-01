/**
 * Plano de e-mail marketing com IA: lê os resultados das campanhas, os produtos mais vistos no site, os que ficaram em
 * carrinhos abandonados e o estoque, e sugere os e-mails do período (assunto, pré-cabeçalho, texto, produtos e botão),
 * que viram campanhas em rascunho no editor. Só dados agregados vão para a IA (nunca nome ou e-mail de cliente).
 * Funções puras, testadas em test/email-plano-ia.spec.ts.
 */
import type { Block, ProductItem } from './blocos'

export const EMAIL_GOALS = ['OFERTA', 'RECUPERAR', 'LANCAMENTO', 'CONTEUDO', 'RELACIONAMENTO'] as const
export type EmailGoal = (typeof EMAIL_GOALS)[number]
export const GOAL_LABEL: Record<EmailGoal, string> = {
  OFERTA: 'Oferta de produtos',
  RECUPERAR: 'Recuperar interesse (vistos e carrinhos)',
  LANCAMENTO: 'Novidade / chegou no estoque',
  CONTEUDO: 'Conteúdo e dicas',
  RELACIONAMENTO: 'Relacionamento / institucional',
}

export interface CampaignResult {
  subject: string
  date: string
  sent: number
  opens: number
  clicks: number
}

export interface ProductSignal {
  sku: string
  name: string
  price: number | null
  stock: number | null
  views: number
  carts: number
}

export interface EmailPlanInput {
  from: string
  to: string
  perWeek: number
  themes: string
  times: string[]
  campaigns: CampaignResult[]
  products: ProductSignal[]
}

export interface EmailPlanItem {
  date: string
  time: string
  goal: EmailGoal
  subject: string
  preheader: string
  headline: string
  body: string
  cta: string
  /** SKUs dos produtos do e-mail (só os da lista enviada para a IA). */
  skus: string[]
  /** Público sugerido (para escolher o segmento). */
  audience: string
  /** Por que este e-mail: os dados que levaram à sugestão. */
  reason: string
}

const DAY = /^\d{4}-\d{2}-\d{2}$/
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/
const pct = (a: number, b: number) => (b > 0 ? `${Math.round((a / b) * 1000) / 10}%` : '—')
const brl = (v: number | null) => (v === null ? 's/ preço' : `R$ ${v.toFixed(2).replace('.', ',')}`)

/** Resultados das campanhas (taxa de abertura e de clique), as melhores marcadas com ★. */
export function campaignsText(list: CampaignResult[], max = 15) {
  const sent = list.filter((c) => c.sent >= 20).sort((a, b) => b.date.localeCompare(a.date)).slice(0, max)
  if (!sent.length) return ''
  const rate = (c: CampaignResult) => (c.sent ? c.clicks / c.sent : 0)
  const top = new Set([...sent].sort((a, b) => rate(b) - rate(a)).slice(0, Math.max(1, Math.round(sent.length / 4))).filter((c) => c.clicks > 0))
  return ['Últimas campanhas (abertura · clique; ★ = melhores):', ...sent.map((c) => `- ${c.date}${top.has(c) ? ' ★' : ''}: "${c.subject}" · ${pct(c.opens, c.sent)} · ${pct(c.clicks, c.sent)}`)].join('\n')
}

/** Produtos com sinais (vistos no site, em carrinhos abandonados) e em estoque: as oportunidades. */
export function productsText(list: ProductSignal[], max = 40) {
  const ranked = list
    .filter((p) => (p.stock ?? 1) > 0)
    .sort((a, b) => b.carts * 3 + b.views - (a.carts * 3 + a.views))
    .slice(0, max)
  if (!ranked.length) return ''
  return [
    'Produtos com interesse nos últimos 30 dias e em estoque (use só estes SKUs em "skus"):',
    ...ranked.map((p) => `- SKU ${p.sku} · ${p.name} · ${brl(p.price)} · ${p.views} visualizações · ${p.carts} carrinhos abandonados${p.stock !== null ? ` · estoque ${p.stock}` : ''}`),
  ].join('\n')
}

export function emailPlanPrompt(d: EmailPlanInput) {
  const camp = campaignsText(d.campaigns)
  const prod = productsText(d.products)
  return [
    `Monte o plano de e-mail marketing de ${d.from} a ${d.to}, com cerca de ${d.perWeek} e-mail(s) por semana.`,
    `O que a empresa quer para o período: ${d.themes || 'vender os produtos com mais interesse, recuperar quem viu e não comprou, e manter o relacionamento'}.`,
    `Horários preferidos de envio: ${d.times.join(', ') || '09:00, 14:00'}. Evite sábado à tarde e domingo.`,
    camp ? `${camp}\nRepita o estilo dos assuntos marcados com ★ (sem copiar) e evite o que teve clique baixo.` : 'Ainda não há resultados de campanhas.',
    prod || 'Sem dados de produtos vistos ou carrinhos: sugira e-mails de conteúdo e relacionamento.',
    'Oportunidades: produto muito visto ou em vários carrinhos abandonados merece e-mail de "recuperar interesse"; agrupe produtos parecidos no mesmo e-mail (2 a 6).',
    'Em cada e-mail: assunto de até 60 caracteres, concreto (produto, modelo, benefício), sem CAIXA ALTA e sem promessas que a empresa não confirmou (não invente desconto, prazo ou frete grátis); pré-cabeçalho de até 90 caracteres que completa o assunto; título curto; texto de 2 a 4 frases curtas; um único botão.',
    'goal: OFERTA, RECUPERAR, LANCAMENTO, CONTEUDO ou RELACIONAMENTO. audience: para quem mandar (ex.: "quem viu filtros nos últimos 30 dias"). reason: em uma frase, os dados que levaram ao e-mail.',
    'Responda SÓ com JSON, sem texto fora dele, no formato:',
    '{"emails":[{"date":"AAAA-MM-DD","time":"HH:MM","goal":"OFERTA","subject":"...","preheader":"...","headline":"...","body":"...","cta":"Ver produtos","skus":["..."],"audience":"...","reason":"..."}]}',
  ].join('\n')
}

/** Pedido para refazer um e-mail do plano conforme a instrução, com a versão atual (editada ou não). */
export function emailRedoPrompt(cur: EmailPlanItem, instruction: string, d: EmailPlanInput) {
  const plan = emailPlanPrompt(d)
    .split('\n')
    .filter((l) => !l.startsWith('Monte o plano') && !l.startsWith('Horários preferidos'))
  return [
    `Refaça UM e-mail do plano (envio em ${cur.date} às ${cur.time}).`,
    `Versão atual (pode ter sido editada): assunto "${cur.subject}"; pré-cabeçalho "${cur.preheader}"; título "${cur.headline}"; texto "${cur.body}"; botão "${cur.cta}"; produtos ${cur.skus.join(', ') || 'nenhum'}.`,
    instruction ? `O que mudar (siga à risca): ${instruction}` : 'Melhore o e-mail mantendo o assunto.',
    'Use os dados da empresa e mantenha o que a versão atual tem de bom e não foi pedido para mudar.',
    ...plan,
    'Devolva só um e-mail em "emails", com a mesma data e o mesmo horário.',
  ].join('\n')
}

/** Lê o JSON do plano: só datas do período, SKUs da lista e no máximo 30 e-mails. */
export function parseEmailPlan(raw: string, d: Pick<EmailPlanInput, 'from' | 'to' | 'times'>, knownSkus: Set<string>): EmailPlanItem[] {
  const start = raw.indexOf('{')
  const end = raw.lastIndexOf('}')
  if (start < 0 || end <= start) return []
  let data: unknown
  try {
    data = JSON.parse(raw.slice(start, end + 1))
  } catch {
    return []
  }
  const list = (data as { emails?: unknown }).emails
  if (!Array.isArray(list)) return []
  const txt = (v: unknown, max: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
  const out: EmailPlanItem[] = []
  for (const it of list as Record<string, unknown>[]) {
    const date = String(it?.date ?? '')
    if (!DAY.test(date) || date < d.from || date > d.to) continue
    const subject = txt(it.subject, 120)
    if (!subject) continue
    const goal = String(it.goal ?? '').toUpperCase()
    const time = String(it.time ?? '')
    out.push({
      date,
      time: TIME.test(time) ? time : (d.times[0] ?? '09:00'),
      goal: (EMAIL_GOALS as readonly string[]).includes(goal) ? (goal as EmailGoal) : 'OFERTA',
      subject,
      preheader: txt(it.preheader, 150),
      headline: txt(it.headline, 120) || subject,
      body: String(it.body ?? '').trim().slice(0, 1500),
      cta: txt(it.cta, 40) || 'Ver produtos',
      skus: [...new Set((Array.isArray(it.skus) ? it.skus : []).map((s) => String(s).trim()))].filter((s) => knownSkus.has(s)).slice(0, 6),
      audience: txt(it.audience, 200),
      reason: txt(it.reason, 300),
    })
    if (out.length >= 30) break
  }
  return out.sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`))
}

const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const money = (v: number | null) => (v === null ? undefined : v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }))

/** Blocos do e-mail no editor: título, texto, produtos (do catálogo) e o botão. */
export function emailPlanBlocks(it: EmailPlanItem, products: { name: string; image: string | null; price: number | null; priceFrom: number | null; url: string | null }[], siteUrl: string | null): Block[] {
  const paragraphs = it.body
    .split(/\n{2,}|\n/)
    .map((p) => p.trim())
    .filter(Boolean)
  const blocks: Block[] = [
    { type: 'titulo', html: esc(it.headline), align: 'center' },
    { type: 'texto', html: paragraphs.map((p) => `<p>${esc(p)}</p>`).join('') || '<p></p>' },
  ]
  const items: ProductItem[] = products.map((p) => ({ name: p.name, image: p.image ?? undefined, price: money(p.price), oldPrice: p.priceFrom && p.price && p.priceFrom > p.price ? money(p.priceFrom) : undefined, url: p.url ?? undefined }))
  if (items.length) blocks.push({ type: 'produtos', items, columns: items.length === 2 || items.length === 4 ? 2 : 3 })
  const url = (products.length === 1 ? products[0]!.url : null) ?? siteUrl
  if (url) blocks.push({ type: 'botao', text: it.cta, url, align: 'center' })
  return blocks
}
