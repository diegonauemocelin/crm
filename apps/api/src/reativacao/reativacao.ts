/**
 * Reativação de clientes adormecidos (funções puras, testadas em test/reativacao.spec.ts): leitura da planilha do ERP,
 * situação de cada cliente, horário de envio e o texto da mensagem.
 */
import { normalizePhone } from '../atendimento/br'
import { decodeText, maybeGunzip, readTable } from '../leads/arquivo'

export const LIST_KINDS = { CONSUMIDOR: 'Consumidor final', REVENDA: 'Revenda', OUTRO: 'Outro' } as const
export type ListKind = keyof typeof LIST_KINDS

export interface SheetRow {
  code: string
  name: string
  seller: string | null
  state: string | null
  branch: string | null
  registeredAt: string | null
  lastSaleAt: string | null
  revenue360: number | null
  phone: string | null
  /** Telefone que veio na planilha mas não é um número válido. */
  badPhone: string | null
}

const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()

const decodeHtml = (s: string) =>
  s
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCharCode(Number(n)))
    .replace(/\s+/g, ' ')
    .trim()

/**
 * Tabela de um .xls que na verdade é HTML (o "Excel" exportado pela Tcar e por outros ERPs). Respeita colspan e
 * rowspan (a Tcar agrupa o vendedor numa célula só para todos os clientes dele).
 */
export function htmlTable(html: string): string[][] {
  const rows: string[][] = []
  const carry: { left: number; value: string }[] = []
  for (const tr of html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells: string[] = []
    const take = () => {
      while (carry[cells.length]?.left) {
        const c = carry[cells.length]!
        c.left--
        cells.push(c.value)
      }
    }
    for (const td of tr[1]!.matchAll(/<t[dh]([^>]*)>([\s\S]*?)<\/t[dh]>/gi)) {
      take()
      const value = decodeHtml(td[2]!)
      const cols = Math.min(50, Number(/colspan\s*=\s*"?(\d+)/i.exec(td[1]!)?.[1] ?? 1))
      const down = Math.min(5000, Number(/rowspan\s*=\s*"?(\d+)/i.exec(td[1]!)?.[1] ?? 1))
      for (let i = 0; i < cols; i++) {
        if (down > 1) carry[cells.length] = { left: down - 1, value }
        cells.push(i === 0 ? value : '')
      }
    }
    take()
    if (cells.length) rows.push(cells)
  }
  return rows
}

/** Linhas da planilha: .xls em HTML, .xlsx ou .csv. */
export async function sheetRows(buf: Buffer): Promise<string[][]> {
  const raw = maybeGunzip(buf)
  const head = raw.subarray(0, 2000).toString('latin1').toLowerCase()
  if (head.includes('<html') || head.includes('<table')) {
    const html = decodeText(raw)
    // "Página da Web" salva pelo Excel: o .xls é só a capa, os dados ficam na pasta "..._arquivos" (sheet001.htm).
    if (/<frameset/i.test(html) && /sheet\d+\.htm/i.test(html) && htmlTable(html).length < 5) throw new Error('este arquivo é só a capa de uma "Página da Web" do Excel; os dados ficam na pasta "_arquivos" que não veio junto. Abra no Excel e salve como "Pasta de Trabalho do Excel (.xlsx)", ou exporte de novo do ERP')
    return htmlTable(html)
  }
  return readTable(raw)
}

const COLS: Record<keyof Omit<SheetRow, 'badPhone'>, RegExp> = {
  code: /^(codigo|cod)( do)? cliente$|^codigo$|^cod$/,
  name: /^(nome|razao social|cliente|nome cliente)$/,
  seller: /^vendedor/,
  state: /^(estado|uf)$/,
  branch: /^ramo/,
  registeredAt: /^data cadastro/,
  lastSaleAt: /^data ult|^ultima venda|^data da ultima venda/,
  revenue360: /^faturamento 360|^faturamento 12 meses/,
  phone: /celular|whats|telefone|^fone|^tel\b/,
}

/** Acha a linha de títulos (a que tem o código e o nome do cliente) e lê os clientes. */
export function parseSheet(rows: string[][]): { rows: SheetRow[]; missing: string[] } {
  const hi = rows.findIndex((r) => {
    const f = r.map((c) => fold(c))
    return f.some((c) => COLS.code.test(c)) && f.some((c) => COLS.name.test(c))
  })
  if (hi < 0) return { rows: [], missing: ['Código Cliente', 'Nome'] }
  const header = rows[hi]!.map((c) => fold(c))
  const idx = Object.fromEntries((Object.keys(COLS) as (keyof typeof COLS)[]).map((k) => [k, header.findIndex((h) => COLS[k].test(h))])) as Record<keyof typeof COLS, number>
  const out: SheetRow[] = []
  const seen = new Set<string>()
  for (const r of rows.slice(hi + 1)) {
    const get = (k: keyof typeof COLS) => (idx[k] >= 0 ? (r[idx[k]] ?? '').trim() : '')
    const code = get('code').replace(/\.0$/, '')
    const name = get('name')
    if (!code || !name || seen.has(code)) continue
    seen.add(code)
    const rawPhone = get('phone')
    const phone = rawPhone ? normalizePhone(rawPhone) : null
    out.push({
      code: code.slice(0, 40),
      name: name.slice(0, 160),
      seller: get('seller').slice(0, 120) || null,
      state: /^[A-Za-z]{2}$/.test(get('state')) ? get('state').toUpperCase() : null,
      branch: get('branch').slice(0, 80) || null,
      registeredAt: brDate(get('registeredAt')),
      lastSaleAt: brDate(get('lastSaleAt')),
      revenue360: brNumber(get('revenue360')),
      phone,
      badPhone: rawPhone && !phone ? rawPhone.slice(0, 40) : null,
    })
  }
  return { rows: out, missing: (['code', 'name'] as const).filter((k) => idx[k] < 0).map((k) => (k === 'code' ? 'Código Cliente' : 'Nome')) }
}

/** "31/12/2026" ou "2026-12-31" → "2026-12-31". */
export function brDate(v: string): string | null {
  const br = /^(\d{2})\/(\d{2})\/(\d{4})/.exec(v)
  if (br) return `${br[3]}-${br[2]}-${br[1]}`
  return /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null
}

/** "1.234,56" ou "1234.56" → número. */
export function brNumber(v: string): number | null {
  const s = v.replace(/[R$\s]/g, '')
  if (!s) return null
  const n = Number(/,\d{1,2}$/.test(s) ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, ''))
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null
}

/** Vendedor da planilha → vendedor do CRM pelo nome (igual; senão o primeiro e o último nome). */
export function matchSeller<T extends { id: string; name: string }>(sellers: T[], name: string | null): T | null {
  if (!name) return null
  const k = fold(name)
  const exact = sellers.find((s) => fold(s.name) === k)
  if (exact) return exact
  const parts = k.split(' ')
  const fl = `${parts[0]} ${parts[parts.length - 1]}`
  const loose = sellers.filter((s) => {
    const p = fold(s.name).split(' ')
    return `${p[0]} ${p[p.length - 1]}` === fl || fold(s.name).startsWith(k) || k.startsWith(fold(s.name))
  })
  return loose.length === 1 ? loose[0]! : null
}

export const MEMBER_STATUS = {
  SEM_TELEFONE: 'Sem WhatsApp',
  NAO_ENVIADO: 'Não enviado',
  ENVIADO: 'Enviado, sem resposta',
  RESPONDEU: 'Respondeu',
  PRE_VENDA: 'Em atendimento',
  PERDEU: 'Perdida',
  VENDEU: 'Comprou',
} as const
export type MemberStatus = keyof typeof MEMBER_STATUS

/** Situação do cliente na reativação (a mais avançada). */
export function memberStatus(m: { phone: string | null; leadPhone?: string | null; firstSentAt: Date | null; respondedAt: Date | null; recordId: string | null; sold?: boolean; lost?: boolean }): MemberStatus {
  if (m.sold) return 'VENDEU'
  // Pré-venda finalizada como perdida: sai de "em atendimento".
  if (m.lost) return 'PERDEU'
  if (m.recordId) return 'PRE_VENDA'
  if (m.respondedAt) return 'RESPONDEU'
  if (m.firstSentAt) return 'ENVIADO'
  return m.phone || m.leadPhone ? 'NAO_ENVIADO' : 'SEM_TELEFONE'
}

/** Telefone fixo do Brasil (DDD + 8 dígitos): quase sempre sem WhatsApp. */
export const isLandline = (phone: string | null | undefined) => !!phone && /^\+55\d{2}[2-5]\d{7}$/.test(phone)

/** Dias sem comprar (pela última venda da planilha). */
export function daysSince(date: Date | null, now = new Date()) {
  return date ? Math.max(0, Math.floor((now.getTime() - date.getTime()) / 86_400_000)) : null
}

/** Envio só em horário comercial: segunda a sexta, das 8h às 18h (Brasília). Fora disso, a próxima abertura. */
export function nextBusinessTime(now = new Date()): Date | null {
  const sp = new Date(now.getTime() - 3 * 3_600_000)
  const day = sp.getUTCDay()
  const hour = sp.getUTCHours()
  if (day >= 1 && day <= 5 && hour >= 8 && hour < 18) return null
  const d = new Date(Date.UTC(sp.getUTCFullYear(), sp.getUTCMonth(), sp.getUTCDate(), 8 + 3, 0, 0))
  if (day >= 1 && day <= 5 && hour < 8) return d
  do d.setUTCDate(d.getUTCDate() + 1)
  while ([0, 6].includes(new Date(d.getTime() - 3 * 3_600_000).getUTCDay()))
  return d
}

/** Variáveis do texto: {nome} (primeiro nome do cliente ou da empresa) e {vendedor} (primeiro nome do vendedor). */
export function fillText(text: string, v: { name: string | null; seller: string | null }) {
  // Primeira palavra de verdade: pula números e documentos no começo ("51.985.651 ROBSON ..." → Robson).
  const first = (s: string | null) => (s ? (s.trim().split(/\s+/).find((w) => /^\p{L}/u.test(w) && !/\d/.test(w)) ?? '').replace(/^./, (c) => c.toUpperCase()) : '')
  const cap = (s: string) => s.toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase())
  return text
    .replace(/\{nome\}/gi, first(v.name ? cap(v.name) : null) || 'cliente')
    .replace(/\{vendedor\}/gi, first(v.seller ? cap(v.seller) : null) || 'a equipe')
    .trim()
}

/** Célula do CSV (ponto e vírgula, para o Excel em português); texto que começa com = + - @ não vira fórmula. */
function csvCell(v: unknown) {
  const s = v === null || v === undefined ? '' : String(v)
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s
  return /[;"\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

export interface ExportMember {
  code: string
  name: string
  sellerName: string | null
  state: string | null
  branch: string | null
  phone: string | null
  landline: boolean
  registeredAt: Date | null
  lastSaleAt: Date | null
  daysWithoutPurchase: number | null
  revenue360: number | null
  status: MemberStatus
  firstSentAt: Date | null
  lastSentAt: Date | null
  sentCount: number
  respondedAt: Date | null
  replyNote?: string | null
  recordId: string | null
  saleValue: number | null
}

/** Lista da reativação em CSV (abre no Excel), com a situação de cada cliente. */
export function membersCsv(rows: ExportMember[]): string {
  const day = (d: Date | null) => (d ? new Intl.DateTimeFormat('pt-BR', { timeZone: 'UTC' }).format(d) : '')
  const at = (d: Date | null) => (d ? new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' }).format(d) : '')
  const money = (v: number | null) => (v === null ? '' : v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }))
  // "55 11 98765-4321": o Excel lê como texto (sem "+" no começo).
  const phone = (p: string | null) => {
    if (!p) return ''
    const br = /^\+55(\d{2})(\d{4,5})(\d{4})$/.exec(p)
    return br ? `55 ${br[1]} ${br[2]}-${br[3]}` : p.replace(/\D/g, '')
  }
  const header = ['Código', 'Cliente', 'Vendedor', 'Estado', 'Filial', 'Telefone', 'Tipo de telefone', 'Cadastro', 'Última compra', 'Dias sem comprar', 'Comprou nos 12 meses antes de parar (R$)', 'Situação', 'Primeiro envio', 'Último envio', 'Mensagens enviadas', 'Respondeu em', 'Observação da resposta', 'Pré-venda aberta', 'Valor vendido (R$)']
  const lines = rows.map((m) =>
    [
      m.code, m.name, m.sellerName, m.state, m.branch, phone(m.phone), m.phone ? (m.landline ? 'Fixo' : 'Celular') : '', day(m.registeredAt), day(m.lastSaleAt), m.daysWithoutPurchase ?? '',
      money(m.revenue360), MEMBER_STATUS[m.status], at(m.firstSentAt), at(m.lastSentAt), m.sentCount, at(m.respondedAt), m.respondedAt ? '' : (m.replyNote ?? ''), m.recordId ? 'Sim' : '', money(m.saleValue),
    ]
      .map(csvCell)
      .join(';'),
  )
  return '﻿' + [header.join(';'), ...lines].join('\r\n')
}

const AUTO_REPLY = /(agradece(mos)?( o| pelo| o seu| seu)? (seu )?contato|obrigad[oa] (pelo|por) (seu |entrar em )?contato|em breve (entraremos|retornaremos|responderemos|daremos|um de nossos|nossa equipe|algu[eé]m)|retornaremos (o mais breve|assim que|em breve)|mensagem autom[aá]tica|resposta autom[aá]tica|fora do (nosso )?hor[aá]rio|no momento (n[aã]o )?(estamos|podemos|conseguimos)|hor[aá]rio de atendimento|aguarde,? (que )?(em breve|j[aá])|seja bem[- ]vind[oa]|como podemos (te )?ajudar\?)/i

/**
 * Resposta automática do WhatsApp Business do cliente ("Agradecemos o contato, em breve retornaremos"): não conta como
 * resposta. Vale o texto típico ou a resposta em poucos segundos (ninguém lê e responde tão rápido).
 */
export function isAutoReply(text: string | null | undefined, secondsAfter: number) {
  if (secondsAfter >= 0 && secondsAfter < 8) return true
  return !!text && AUTO_REPLY.test(text)
}

/** Linha de saída no fim da mensagem: quem responde SAIR não recebe mais (reduz denúncias de spam). */
export const OPT_OUT_LINE = 'Se não quiser mais receber estas mensagens, responda SAIR.'

/** O cliente pediu para não receber mais ("SAIR", "parar", "não quero mais receber"...). */
export function isOptOut(text: string | null | undefined) {
  const t = (text ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase().replace(/[.!]+$/, '')
  return /^(sair|parar|pare|stop|cancelar|remover|descadastrar|nao quero( mais)?( receber)?( mensagens?)?|nao envie mais|nao mande mais)$/.test(t)
}

/** Limites dos envios de reativação por número: mensagens por dia e intervalo (minutos) entre elas. */
export interface ReactivationLimits {
  porDia: number
  min: number
  max: number
}

export function reactivationLimits(raw: Partial<ReactivationLimits> | null | undefined): ReactivationLimits {
  const n = (v: unknown, d: number, lo: number, hi: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : d)
  const min = n(raw?.min, 8, 2, 60)
  return { porDia: n(raw?.porDia, 15, 1, 100), min, max: Math.max(min, n(raw?.max, 20, 2, 120)) }
}

/** Início do dia em Brasília (UTC-3), para contar os envios do dia. */
export function startOfDayBr(now = new Date()) {
  const br = new Date(now.getTime() - 3 * 3_600_000)
  return new Date(Date.UTC(br.getUTCFullYear(), br.getUTCMonth(), br.getUTCDate()) + 3 * 3_600_000)
}
