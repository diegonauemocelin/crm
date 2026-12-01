import { BadRequestException, Injectable } from '@nestjs/common'
import type { RequestCtx } from '../common/decorators'
import type { AuthUser } from '../common/types'
import { PrismaService } from '../prisma/prisma.service'
import { SettingsService } from '../settings/settings.service'
import { EmailService } from './email.service'
import { systemPrompt } from './ia'
import { EmailAiService } from './ia.service'
import { type EmailPlanInput, type EmailPlanItem, emailPlanBlocks, emailPlanPrompt, emailRedoPrompt, parseEmailPlan, type ProductSignal } from './plano-ia'

const DAY_MS = 86_400_000

/**
 * Plano de e-mail marketing com IA (como o calendário das Postagens): junta os resultados das campanhas, os produtos
 * vistos no site e nos carrinhos abandonados (só contagens, sem dados de clientes) e cria as campanhas em rascunho.
 */
@Injectable()
export class EmailPlanService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly ai: EmailAiService,
    private readonly email: EmailService,
  ) {}

  private async system(tenantId: string) {
    const company = (await this.settings.branding(tenantId)).appName
    return systemPrompt(company, await this.ai.about(tenantId))
  }

  /** Resultados das campanhas enviadas nos últimos 180 dias. */
  private async campaigns(tenantId: string) {
    const rows = await this.prisma.emailCampaign.findMany({
      where: { tenantId, kind: 'CAMPANHA', sent: { gt: 0 }, startedAt: { gte: new Date(Date.now() - 180 * DAY_MS) } },
      orderBy: { startedAt: 'desc' },
      take: 30,
      select: { subject: true, startedAt: true, sent: true, opens: true, clicks: true },
    })
    return rows.map((r) => ({ subject: r.subject, date: (r.startedAt ?? new Date()).toISOString().slice(0, 10), sent: r.sent, opens: r.opens, clicks: r.clicks }))
  }

  /** Produtos com interesse (visualizações no site e carrinhos abandonados nos últimos 30 dias), com preço e estoque. */
  private async products(tenantId: string): Promise<ProductSignal[]> {
    const since = new Date(Date.now() - 30 * DAY_MS)
    const [views, carts] = await Promise.all([
      this.prisma.$queryRaw<{ sku: string; views: bigint }[]>`
        SELECT p."externalId" AS sku, COUNT(*) AS views
        FROM site_pageviews v JOIN store_products p ON p."tenantId" = v."tenantId" AND p.path = v.path
        WHERE v."tenantId" = ${tenantId}::uuid AND v."occurredAt" >= ${since} AND v.path IS NOT NULL AND p.active
        GROUP BY p."externalId" ORDER BY views DESC LIMIT 80`,
      this.prisma.ecommerceCart.findMany({ where: { tenantId, orderCode: null, lastActivityAt: { gte: since } }, select: { items: true }, take: 2000 }),
    ])
    const cartCount = new Map<string, number>()
    for (const c of carts) for (const it of (Array.isArray(c.items) ? c.items : []) as { code?: string }[]) if (it?.code) cartCount.set(String(it.code), (cartCount.get(String(it.code)) ?? 0) + 1)
    const codes = [...new Set([...views.map((v) => v.sku), ...cartCount.keys()])].slice(0, 300)
    if (!codes.length) return []
    const catalog = await this.prisma.storeProduct.findMany({ where: { tenantId, active: true, OR: [{ externalId: { in: codes } }, { code: { in: codes } }] }, select: { externalId: true, code: true, name: true, price: true, stock: true } })
    return catalog.map((p) => ({
      sku: p.externalId,
      name: p.name,
      price: p.price === null ? null : Number(p.price),
      stock: p.stock,
      views: Number(views.find((v) => v.sku === p.externalId)?.views ?? 0),
      carts: (cartCount.get(p.externalId) ?? 0) + (p.code !== p.externalId ? (cartCount.get(p.code) ?? 0) : 0),
    }))
  }

  private async input(tenantId: string, d: { from: string; to: string; perWeek?: number; themes?: string; times?: string[] }): Promise<EmailPlanInput> {
    const [campaigns, products] = await Promise.all([this.campaigns(tenantId), this.products(tenantId)])
    return {
      from: d.from,
      to: d.to,
      perWeek: Math.min(7, Math.max(1, Math.round(Number(d.perWeek) || 1))),
      themes: (d.themes ?? '').slice(0, 800),
      times: (d.times ?? []).filter((t) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t)).slice(0, 4),
      campaigns,
      products,
    }
  }

  /** O que a IA vai olhar (para a tela mostrar antes de gerar). */
  async signals(user: AuthUser) {
    this.email.assertCan(user, 'view')
    const [campaigns, products] = await Promise.all([this.campaigns(user.tenantId), this.products(user.tenantId)])
    const top = [...products].filter((p) => (p.stock ?? 1) > 0).sort((a, b) => b.carts * 3 + b.views - (a.carts * 3 + a.views)).slice(0, 8)
    return { campaigns: campaigns.length, products: products.length, top }
  }

  async plan(user: AuthUser, d: { from: string; to: string; perWeek?: number; themes?: string; times?: string[] }) {
    this.email.assertCan(user, 'create')
    if (d.from > d.to) throw new BadRequestException('Escolha o período (de / até).')
    if (Date.parse(d.to) - Date.parse(d.from) > 62 * DAY_MS) throw new BadRequestException('Período de no máximo 2 meses por vez.')
    const input = await this.input(user.tenantId, d)
    const raw = await this.ai.complete(user.tenantId, await this.system(user.tenantId), emailPlanPrompt(input), 12000)
    const items = parseEmailPlan(raw, input, new Set(input.products.map((p) => p.sku)))
    if (!items.length) throw new BadRequestException('A IA não devolveu um plano válido. Tente de novo (ou diminua o período).')
    return { items, products: input.products.map((p) => ({ sku: p.sku, name: p.name, price: p.price })) }
  }

  async redo(user: AuthUser, d: { item: EmailPlanItem; instruction?: string }) {
    this.email.assertCan(user, 'create')
    const it = d.item
    const input = await this.input(user.tenantId, { from: it.date, to: it.date, times: [it.time] })
    const raw = await this.ai.complete(user.tenantId, await this.system(user.tenantId), emailRedoPrompt(it, (d.instruction ?? '').trim().slice(0, 800), input), 3000)
    const item = parseEmailPlan(raw, input, new Set(input.products.map((p) => p.sku)))[0]
    if (!item) throw new BadRequestException('A IA não devolveu o e-mail refeito. Tente de novo ou mude a instrução.')
    return { item: { ...item, date: it.date, time: it.time } }
  }

  /** Cria as campanhas em rascunho (título, texto, produtos do catálogo e botão), para revisar, escolher o segmento e agendar. */
  async createDrafts(user: AuthUser, d: { items: EmailPlanItem[] }, ctx: RequestCtx) {
    this.email.assertCan(user, 'create')
    const store = await this.settings.get<{ siteUrl?: string }>(user.tenantId, 'magazord', {})
    const siteUrl = /^https:\/\//.test(store.siteUrl ?? '') ? store.siteUrl! : null
    const skus = [...new Set(d.items.flatMap((i) => i.skus))]
    const catalog = skus.length ? await this.prisma.storeProduct.findMany({ where: { tenantId: user.tenantId, externalId: { in: skus } }, select: { externalId: true, name: true, image: true, price: true, priceFrom: true, url: true } }) : []
    let n = 0
    for (const it of d.items.slice(0, 30)) {
      const products = it.skus.map((s) => catalog.find((c) => c.externalId === s)).filter((c) => !!c).map((c) => ({ name: c.name, image: c.image, price: c.price === null ? null : Number(c.price), priceFrom: c.priceFrom === null ? null : Number(c.priceFrom), url: c.url }))
      const day = `${it.date.slice(8, 10)}/${it.date.slice(5, 7)}`
      await this.email.save(user, null, { name: `${day} ${it.time} · ${it.subject}`.slice(0, 120), subject: it.subject.slice(0, 200), preheader: it.preheader || null, blocks: emailPlanBlocks(it, products, siteUrl), kind: 'CAMPANHA' } as never, ctx)
      n++
    }
    return { ok: true, created: n, message: `${n} campanha(s) criada(s) em rascunho. Revise cada uma, escolha o segmento e agende o envio para a data sugerida.` }
  }
}
