import { BadRequestException, Injectable, Logger, NotFoundException, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common'
import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import { gunzipSync } from 'node:zlib'
import { codeKey } from '../assistente/texto'
import { AuditService } from '../audit/audit.service'
import type { RequestCtx } from '../common/decorators'
import type { AuthUser } from '../common/types'
import { privateIp } from '../fretes/download'
import type { Prisma } from '../generated/prisma/client'
import { PrismaService } from '../prisma/prisma.service'
import { bestOwnMatch, isBlockPage, ownCodes, parseProductPage, parseWooProducts, platformName, productSitemap, rivalCodes, robotsAllows, robotsRules, robotsSitemaps, siteOrigin, sitemapLocs, urlKey } from './leitura'

const UA = 'Mozilla/5.0 (compatible; CRM-PrecoConcorrente/1.0)'
const MAX_SITES = 30
/** Páginas de produto lidas por site em cada leitura (com intervalo entre elas, para não pesar no site). */
const MAX_PAGES = 400
const PAGE_GAP_MS = 1500
/** Catálogo até este tamanho é lido inteiro (uma vez por semana); maior, só as páginas que batem com os seus códigos. */
const FULL_LIMIT = 800
const DAY = 86_400_000
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

interface Fetched {
  status: number
  text: string
  type: string
}

/**
 * Concorrentes do e-commerce (Loja Virtual › Concorrentes): sites de outras lojas e o preço dos produtos deles, comparado
 * com os da loja pelo código de referência. Só lê o que o site publica e o robots.txt permite; bloqueio não é contornado.
 */
@Injectable()
export class EcommerceConcorrentesService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger('ConcorrentesEcommerce')
  private timer: NodeJS.Timeout | null = null
  private running = false
  private readonly syncing = new Set<string>()

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  onApplicationBootstrap() {
    this.timer = setInterval(() => void this.tick(), 60 * 60_000)
    this.timer.unref()
    // Códigos guardados com a regra antiga (modelo de máquina casava peças diferentes): recalcula ao subir.
    setTimeout(() => void this.recomputeCodes().catch((e: unknown) => this.logger.warn(`Recalcular códigos: ${(e as Error).message}`)), 30_000).unref()
  }

  /** Recalcula os códigos dos produtos dos concorrentes pela regra atual (só os que mudaram são gravados). */
  private async recomputeCodes() {
    let cursor: string | undefined
    let changed = 0
    for (;;) {
      const rows = await this.prisma.ecomCompetitorItem.findMany({ take: 1000, ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}), orderBy: { id: 'asc' }, select: { id: true, name: true, sku: true, codes: true } })
      if (!rows.length) break
      for (const r of rows) {
        const codes = rivalCodes(r.name, r.sku)
        if (codes.join('|') !== r.codes.join('|')) {
          await this.prisma.ecomCompetitorItem.update({ where: { id: r.id }, data: { codes } })
          changed++
        }
      }
      cursor = rows[rows.length - 1]!.id
    }
    if (changed) this.logger.log(`Concorrentes do e-commerce: códigos recalculados em ${changed} produto(s).`)
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer)
  }

  /** Busca pública com proteção: sem rede interna, até 3 redirecionamentos, tamanho máximo e descompacta .gz. */
  private async get(url: string, maxBytes = 15 * 1024 * 1024): Promise<Fetched> {
    let current = url
    for (let hop = 0; hop < 4; hop++) {
      const u = new URL(current)
      if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('endereço não permitido')
      const addrs = isIP(u.hostname) ? [{ address: u.hostname }] : await lookup(u.hostname, { all: true })
      if (!addrs.length || addrs.some((a) => privateIp(a.address))) throw new Error('endereço não permitido')
      const res = await fetch(u, { redirect: 'manual', signal: AbortSignal.timeout(30_000), headers: { 'User-Agent': UA, Accept: 'text/html,application/xml,application/json;q=0.9,*/*;q=0.8' } })
      if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
        current = new URL(res.headers.get('location')!, u).toString()
        continue
      }
      const len = Number(res.headers.get('content-length') ?? 0)
      if (len > maxBytes) throw new Error('resposta grande demais')
      let buf = Buffer.from(await res.arrayBuffer())
      if (buf.length > maxBytes) throw new Error('resposta grande demais')
      if (buf[0] === 0x1f && buf[1] === 0x8b) buf = gunzipSync(buf, { maxOutputLength: maxBytes * 4 })
      const type = res.headers.get('content-type') ?? ''
      const latin = /iso-8859-1|latin1|windows-1252/i.test(type) || /encoding=["']ISO-8859-1/i.test(buf.subarray(0, 200).toString('latin1'))
      return { status: res.status, text: buf.toString(latin ? 'latin1' : 'utf8'), type }
    }
    throw new Error('redirecionamentos demais')
  }

  // ─────────── Telas ───────────

  async view(tenantId: string) {
    const list = await this.prisma.ecomCompetitor.findMany({ where: { tenantId }, orderBy: { createdAt: 'asc' } })
    const counts = await this.prisma.ecomCompetitorItem.groupBy({ by: ['competitorId'], where: { tenantId }, _count: { _all: true } })
    return {
      competitors: list.map((c) => ({ ...c, items: counts.find((x) => x.competitorId === c.id)?._count._all ?? 0, syncing: this.syncing.has(c.id) })),
    }
  }

  async add(user: AuthUser, raw: string, ctx: RequestCtx) {
    let site: string
    try {
      site = siteOrigin(raw)
    } catch (e) {
      throw new BadRequestException((e as Error).message)
    }
    if ((await this.prisma.ecomCompetitor.count({ where: { tenantId: user.tenantId } })) >= MAX_SITES) throw new BadRequestException(`Limite de ${MAX_SITES} sites: tire um da lista antes de incluir outro.`)
    const home = await this.get(`${site}/`).catch((e: unknown) => {
      throw new BadRequestException(`Não deu para abrir o site: ${(e as Error).message}`)
    })
    let platform: string = 'SITEMAP'
    if (isBlockPage(home.status, home.text)) platform = 'BLOQUEADO'
    else if (home.status >= 400) throw new BadRequestException(`O site respondeu ${home.status}. Confira o endereço.`)
    else {
      const robots = await this.get(`${site}/robots.txt`).catch(() => null)
      const rules = robots && robots.status === 200 ? robotsRules(robots.text) : []
      if (robotsAllows(rules, '/wp-json/wc/store/v1/products')) {
        const woo = await this.get(`${site}/wp-json/wc/store/v1/products?per_page=1`).catch(() => null)
        if (woo?.status === 200 && /json/.test(woo.type) && woo.text.trim().startsWith('[')) platform = 'WOOCOMMERCE'
      }
    }
    // Nome pelo título da página; na página de bloqueio ("Attention Required!", "ERROR…") fica o domínio.
    const title = platform === 'BLOQUEADO' ? null : /<title>([^<]{1,120})<\/title>/i.exec(home.text)?.[1]?.split(/[|\-–]/)[0]?.trim()
    const host = new URL(site).hostname.replace(/^www\./, '')
    const name = title && !/error|attention required|forbidden|access denied|just a moment/i.test(title) ? title : host
    const c = await this.prisma.ecomCompetitor.upsert({
      where: { tenantId_site: { tenantId: user.tenantId, site } },
      create: { tenantId: user.tenantId, site, name, platform, platformName: platform === 'WOOCOMMERCE' ? 'WooCommerce' : platformName(home.text), ...(platform === 'BLOQUEADO' ? { lastError: `O site bloqueou a leitura (resposta ${home.status}${/cloudflare/i.test(home.text) ? ', Cloudflare' : /cloudfront/i.test(home.text) ? ', CloudFront' : ''}).` } : {}) },
      update: { platform, platformName: platform === 'WOOCOMMERCE' ? 'WooCommerce' : platformName(home.text), ...(platform === 'BLOQUEADO' ? { lastError: `O site bloqueou a leitura (resposta ${home.status}${/cloudflare/i.test(home.text) ? ', Cloudflare' : /cloudfront/i.test(home.text) ? ', CloudFront' : ''}).` } : { lastError: null }), name },
    })
    await this.audit.byUser(user, ctx, 'concorrente_ecommerce.incluido', 'ecom_competitor', c.id, { site, plataforma: platform })
    if (platform !== 'BLOQUEADO') void this.sync(c.id, true)
    return c
  }

  async remove(user: AuthUser, id: string, ctx: RequestCtx) {
    const r = await this.prisma.ecomCompetitor.deleteMany({ where: { id, tenantId: user.tenantId } })
    if (!r.count) throw new NotFoundException()
    await this.audit.byUser(user, ctx, 'concorrente_ecommerce.excluido', 'ecom_competitor', id, {})
    return { ok: true }
  }

  async refresh(user: AuthUser, id: string, ctx: RequestCtx) {
    const c = await this.prisma.ecomCompetitor.findFirst({ where: { id, tenantId: user.tenantId } })
    if (!c) throw new NotFoundException()
    // Bloqueado: tenta de novo do zero (o site pode ter liberado); a resposta diz se continua bloqueado.
    if (c.platform === 'BLOQUEADO') {
      const again = await this.add(user, c.site, ctx)
      return { started: again.platform !== 'BLOQUEADO', platform: again.platform }
    }
    void this.sync(c.id, true)
    return { started: true, platform: c.platform }
  }

  /** Códigos dos produtos da loja (Magazord) → produto, para a comparação. */
  private async ownIndex(tenantId: string, onlyInStock = false) {
    const own = await this.prisma.storeProduct.findMany({ where: { tenantId, active: true, ...(onlyInStock ? { stock: { gt: 0 } } : {}) }, select: { externalId: true, code: true, name: true, price: true, url: true, stock: true } })
    type Own = (typeof own)[number]
    // Vários produtos podem ter o mesmo código (o avulso e o kit que o inclui): guarda todos e escolhe na comparação.
    const byCode = new Map<string, { p: Own; codes: string[] }[]>()
    const bySku = new Map<string, Own>()
    for (const p of own) {
      bySku.set(p.externalId, p)
      const codes = ownCodes(p)
      for (const k of codes) byCode.set(k, [...(byCode.get(k) ?? []), { p, codes }])
    }
    /** Produto da loja que corresponde ao do concorrente (kit com kit, avulso com avulso). */
    const match = (name: string | null, sku: string | null, codes: string[]) => {
      const seen = new Set<string>()
      const cands = codes.flatMap((c) => byCode.get(c) ?? []).filter((x) => !seen.has(x.p.externalId) && !!seen.add(x.p.externalId))
      return bestOwnMatch({ name, sku, codes }, cands)
    }
    return { byCode, bySku, match, codes: [...byCode.keys()] }
  }

  /** Produtos dos concorrentes, com o produto da loja de mesmo código e a diferença de preço. */
  async items(tenantId: string, q: { busca?: string; loja?: string; acompanhados?: boolean; comparados?: boolean; estoque?: boolean; pagina?: number }) {
    const busca = (q.busca ?? '').trim().slice(0, 80)
    const key = codeKey(busca)
    // Com estoque: o concorrente com preço e em estoque, e a comparação só com os produtos da loja em estoque.
    const idx = await this.ownIndex(tenantId, !!q.estoque)
    const where: Prisma.EcomCompetitorItemWhereInput = {
      tenantId,
      ...(q.estoque ? { price: { not: null }, NOT: { inStock: false } } : {}),
      ...(q.loja ? { competitorId: q.loja } : {}),
      ...(q.acompanhados ? { followed: true } : {}),
      ...(q.comparados ? { OR: [{ codes: { hasSome: idx.codes.slice(0, 20_000) } }, { linkedSku: { not: null } }] } : {}),
      ...(busca ? { AND: [{ OR: [{ name: { contains: busca, mode: 'insensitive' } }, { sku: { contains: busca, mode: 'insensitive' } }, ...(key.length >= 3 ? [{ codes: { has: key } }] : [])] }] } : {}),
    }
    const page = Math.max(1, Math.min(500, q.pagina ?? 1))
    const [total, rows] = await Promise.all([
      this.prisma.ecomCompetitorItem.count({ where }),
      this.prisma.ecomCompetitorItem.findMany({ where, orderBy: [{ followed: 'desc' }, { name: 'asc' }], skip: (page - 1) * 100, take: 100, include: { competitor: { select: { name: true } } } }),
    ])
    const n = (d: Prisma.Decimal | null) => (d === null ? null : Number(d))
    return {
      total,
      page,
      items: rows.map((r) => {
        const own = (r.linkedSku ? idx.bySku.get(r.linkedSku) : undefined) ?? idx.match(r.name, r.sku, rivalCodes(r.name, r.sku))
        const ownPrice = own ? n(own.price) : null
        const price = n(r.price)
        return {
          id: r.id,
          url: r.url,
          name: r.name,
          sku: r.sku,
          codes: r.codes,
          price,
          previousPrice: n(r.previousPrice),
          priceChangedAt: r.priceChangedAt,
          inStock: r.inStock,
          followed: r.followed,
          linked: !!r.linkedSku,
          syncedAt: r.syncedAt,
          store: r.competitor.name,
          competitorId: r.competitorId,
          own: own ? { sku: own.externalId, name: own.name, price: ownPrice, url: own.url, stock: own.stock } : null,
          diff: own && ownPrice && price ? Math.round(((price - ownPrice) / ownPrice) * 1000) / 1000 : null,
        }
      }),
    }
  }

  async follow(tenantId: string, id: string, on: boolean) {
    const r = await this.prisma.ecomCompetitorItem.updateMany({ where: { id, tenantId }, data: { followed: on } })
    if (!r.count) throw new NotFoundException()
    return { ok: true }
  }

  /** Liga à mão um produto do concorrente a um produto da loja (SKU da Magazord), ou desfaz (sku vazio). */
  async link(tenantId: string, id: string, sku: string | null) {
    // Aceita o SKU (derivação) ou o código do produto na loja, sem diferença de maiúsculas.
    const own = sku
      ? await this.prisma.storeProduct.findFirst({ where: { tenantId, OR: [{ externalId: { equals: sku, mode: 'insensitive' } }, { code: { equals: sku, mode: 'insensitive' } }] }, orderBy: { active: 'desc' }, select: { externalId: true } })
      : null
    if (sku && !own) throw new BadRequestException(`SKU ${sku} não encontrado no catálogo da loja (sincronize os produtos da loja ou confira o SKU).`)
    const r = await this.prisma.ecomCompetitorItem.updateMany({ where: { id, tenantId }, data: { linkedSku: own?.externalId ?? null, ...(own ? { followed: true } : {}) } })
    if (!r.count) throw new NotFoundException()
    return { ok: true }
  }

  /** Links de produtos colados (um por linha): lê cada página (se o site permitir) e deixa acompanhado. */
  async addLinks(user: AuthUser, text: string) {
    const urls = [...new Set(text.split(/\s+/).filter((t) => /^https?:\/\//i.test(t)))].slice(0, 100)
    if (!urls.length) throw new BadRequestException('Cole os links dos produtos (um por linha), começando com https://.')
    const sites = await this.prisma.ecomCompetitor.findMany({ where: { tenantId: user.tenantId } })
    const failed: { url: string; reason: string }[] = []
    let added = 0
    for (const url of urls) {
      let origin: string
      try {
        origin = siteOrigin(url)
      } catch {
        failed.push({ url, reason: 'endereço inválido' })
        continue
      }
      const c = sites.find((s) => s.site === origin || s.site.replace('://www.', '://') === origin.replace('://www.', '://'))
      if (!c) {
        failed.push({ url, reason: 'inclua o site do concorrente primeiro' })
        continue
      }
      if (c.platform === 'BLOQUEADO') {
        failed.push({ url, reason: 'o site bloqueia a leitura automática' })
        continue
      }
      const r = await this.readPage(c.tenantId, c.id, url, true).catch((e: unknown) => (e as Error).message)
      if (r === true) added++
      else failed.push({ url, reason: typeof r === 'string' ? r : 'a página não traz o preço marcado' })
      await sleep(500)
    }
    return { added, failed }
  }

  // ─────────── Leitura ───────────

  /** Lê uma página de produto e guarda. true = guardou; false = sem preço marcado. */
  private async readPage(tenantId: string, competitorId: string, url: string, follow = false) {
    const page = await this.get(url, 5 * 1024 * 1024)
    if (isBlockPage(page.status, page.text)) throw new Error('o site bloqueou a leitura')
    if (page.status === 404 || page.status === 410) {
      await this.prisma.ecomCompetitorItem.updateMany({ where: { competitorId, url }, data: { inStock: false, syncedAt: new Date() } })
      return false
    }
    const p = parseProductPage(page.text)
    if (!p) return false
    await this.store(tenantId, competitorId, { url, name: p.name, sku: p.sku, price: p.price, inStock: p.inStock }, follow)
    return true
  }

  private async store(tenantId: string, competitorId: string, it: { url: string; name: string | null; sku: string | null; price: number | null; inStock: boolean | null }, follow = false) {
    const now = new Date()
    const old = await this.prisma.ecomCompetitorItem.findUnique({ where: { competitorId_url: { competitorId, url: it.url } }, select: { price: true } })
    const changed = old?.price != null && it.price != null && Number(old.price) !== it.price
    const data = { name: it.name?.slice(0, 300) ?? null, sku: it.sku?.slice(0, 80) ?? null, codes: rivalCodes(it.name, it.sku), price: it.price, inStock: it.inStock, syncedAt: now, ...(changed ? { previousPrice: old.price, priceChangedAt: now } : {}), ...(follow ? { followed: true } : {}) }
    await this.prisma.ecomCompetitorItem.upsert({ where: { competitorId_url: { competitorId, url: it.url } }, create: { tenantId, competitorId, url: it.url, ...data }, update: data })
  }

  /** A cada hora: lê o site mais antigo que passou de um dia sem leitura (um por vez). */
  async tick() {
    if (this.running) return
    this.running = true
    try {
      const due = await this.prisma.ecomCompetitor.findMany({ where: { platform: { not: 'BLOQUEADO' }, OR: [{ lastSyncAt: null }, { lastSyncAt: { lt: new Date(Date.now() - DAY) } }] }, orderBy: { lastSyncAt: { sort: 'asc', nulls: 'first' } }, take: 2, select: { id: true } })
      for (const d of due) await this.sync(d.id)
    } catch (err) {
      this.logger.warn(`Concorrentes do e-commerce: ${(err as Error).message}`)
    } finally {
      this.running = false
    }
  }

  /** Lê um site: vitrine aberta inteira (WooCommerce) ou o mapa do site e as páginas de produto escolhidas. */
  async sync(id: string, manual = false) {
    if (this.syncing.has(id)) return
    this.syncing.add(id)
    const c = await this.prisma.ecomCompetitor.findUnique({ where: { id } })
    try {
      if (!c) return
      let read = 0
      let urlsFound = 0
      let full = false
      if (c.platform === 'WOOCOMMERCE') {
        full = true
        for (let page = 1; page <= 60; page++) {
          const r = await this.get(`${c.site}/wp-json/wc/store/v1/products?per_page=100&page=${page}`)
          if (r.status === 400 || r.status === 404) break
          if (isBlockPage(r.status, r.text)) throw new Error('o site bloqueou a leitura')
          if (r.status !== 200) throw new Error(`a vitrine respondeu ${r.status}`)
          const list = parseWooProducts(JSON.parse(r.text))
          if (!list.length) break
          for (const it of list) await this.store(c.tenantId, c.id, it)
          read += list.length
          urlsFound += list.length
          await sleep(1000)
        }
      } else {
        const robots = await this.get(`${c.site}/robots.txt`).catch(() => null)
        const rulesTxt = robots && robots.status === 200 ? robots.text : ''
        const rules = robotsRules(rulesTxt)
        // Sitemaps: os do robots.txt ou /sitemap.xml; índices são abertos (até 40 arquivos) e só os de produtos ficam.
        const queue = robotsSitemaps(rulesTxt)
        if (!queue.length) queue.push(`${c.site}/sitemap.xml`)
        const seenMaps = new Set<string>()
        const urls = new Set<string>()
        while (queue.length && seenMaps.size < 40 && urls.size < 60_000) {
          const m = queue.shift()!
          if (seenMaps.has(m)) continue
          seenMaps.add(m)
          const r = await this.get(m).catch(() => null)
          if (!r || r.status !== 200) continue
          const { sitemaps, urls: pages } = sitemapLocs(r.text)
          queue.push(...sitemaps.filter(productSitemap))
          for (const u of pages) urls.add(u)
        }
        const host = new URL(c.site).hostname.replace(/^www\./, '')
        const allowed = [...urls].filter((u) => {
          try {
            const x = new URL(u)
            return x.hostname.replace(/^www\./, '') === host && robotsAllows(rules, x.pathname + x.search)
          } catch {
            return false
          }
        })
        urlsFound = allowed.length
        // O que ler agora: catálogo pequeno inteiro uma vez por semana; senão os acompanhados, os já comparados e as
        // páginas cujo endereço tem um código dos seus produtos.
        full = allowed.length <= FULL_LIMIT && (!c.lastFullAt || Date.now() - c.lastFullAt.getTime() > 7 * DAY)
        const keep = await this.prisma.ecomCompetitorItem.findMany({ where: { competitorId: c.id, OR: [{ followed: true }, { linkedSku: { not: null } }] }, select: { url: true } })
        const targets = new Set(keep.map((k) => k.url))
        if (full) for (const u of allowed) targets.add(u)
        else {
          const idx = await this.ownIndex(c.tenantId)
          const codes = idx.codes.filter((k) => k.length >= 5)
          const known = await this.prisma.ecomCompetitorItem.findMany({ where: { competitorId: c.id, codes: { hasSome: idx.codes.slice(0, 20_000) } }, select: { url: true } })
          for (const k of known) targets.add(k.url)
          for (const u of allowed) {
            if (targets.size >= MAX_PAGES) break
            const k = urlKey(u)
            if (codes.some((code) => k.includes(code))) targets.add(u)
          }
        }
        for (const u of [...targets].slice(0, MAX_PAGES)) {
          if (await this.readPage(c.tenantId, c.id, u).catch((e: unknown) => {
            if (/bloque/.test((e as Error).message)) throw e
            return false
          }))
            read++
          await sleep(PAGE_GAP_MS)
        }
      }
      await this.prisma.ecomCompetitor.update({
        where: { id: c.id },
        data: {
          productUrls: urlsFound,
          itemsRead: read,
          lastSyncAt: new Date(),
          ...(full ? { lastFullAt: new Date() } : {}),
          lastError: read ? null : urlsFound ? 'Nenhuma página de produto trouxe o preço marcado (ou nenhuma bateu com os códigos dos seus produtos).' : 'O mapa do site não trouxe páginas de produto que possam ser lidas.',
        },
      })
      if (manual) this.logger.log(`Concorrente ${c.site}: ${read} produto(s) lido(s) de ${urlsFound} endereço(s).`)
    } catch (err) {
      const msg = (err as Error).message.slice(0, 300)
      this.logger.warn(`Concorrente ${c?.site ?? id}: ${msg}`)
      if (c) await this.prisma.ecomCompetitor.update({ where: { id: c.id }, data: { lastError: msg, lastSyncAt: new Date(), ...(/bloque/.test(msg) ? { platform: 'BLOQUEADO' } : {}) } }).catch(() => undefined)
    } finally {
      this.syncing.delete(id)
    }
  }
}
