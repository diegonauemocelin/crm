import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common'
import sharp from 'sharp'
import { AuditService } from '../audit/audit.service'
import type { RequestCtx } from '../common/decorators'
import { can } from '../common/permissions'
import type { AuthUser } from '../common/types'
import { FilesService } from '../files/files.service'
import { Prisma } from '../generated/prisma/client'
import { PrismaService } from '../prisma/prisma.service'
import { SettingsService } from '../settings/settings.service'
import { boughtTogetherKits, cleanTiers, codeKey, complements, csv, type DiscountTier, type KitItem, type KitKind, KIT_KIND_LABEL, kitKey, kitPricing, type KitProduct, type KitSuggestion, machineKits, pairCounts, partOf } from './kits'

type Action = 'view' | 'create' | 'edit' | 'delete' | 'export'
const TIERS_KEY = 'kits.descontos'
const COMPLEMENTS_KEY = 'kits.complementares'
const ANALYSIS_KEY = 'kits.analise'
/** Período de vendas analisado (pedidos pagos da loja na Magazord). */
const SALES_DAYS = 730
const PAGE = 30

/** Peça do kit como fica guardada: código (SKU da loja), nome, quantidade e o que o cadastro diz. */
export type StoredItem = KitItem & { sku?: string | null; image?: string | null; url?: string | null }

interface CatalogRow {
  code: string
  externalId: string
  name: string
  brand: string | null
  price: number | null
  stock: number | null
  image: string | null
  url: string | null
}

/**
 * Kits e Combos: sugestões de kit pelas vendas (comprados juntos) e pela máquina (cadastro da Tcar), kits montados à
 * mão com os produtos da loja, aprovação, desconto progressivo, "compre junto" e listas para anúncios. O cadastro nas
 * lojas (Magazord e Shopify) fica no KitsPublishService.
 */
@Injectable()
export class KitsService {
  private readonly logger = new Logger(KitsService.name)
  /** Análise em andamento por empresa (em memória): a tela consulta o andamento. */
  private readonly running = new Map<string, { step: string; startedAt: number; error?: string }>()

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly files: FilesService,
    private readonly audit: AuditService,
  ) {}

  assertCan(user: AuthUser, action: Action) {
    if (!can(user.permissions, user.role.isSystem, 'kits', action)) throw new ForbiddenException('Você não tem permissão para Kits e Combos.')
  }

  // ─────────── Catálogo da loja (Magazord) ───────────

  private async catalogByCodes(tenantId: string, codes: string[]) {
    const keys = [...new Set(codes.map(codeKey).filter(Boolean))]
    if (!keys.length) return new Map<string, CatalogRow>()
    const rows = await this.prisma.$queryRaw<(CatalogRow & { price: Prisma.Decimal | null })[]>`
      SELECT "code", "externalId", "name", "brand", "price", "stock", "image", "url" FROM "store_products"
      WHERE "tenantId" = ${tenantId}::uuid AND "active"
        AND regexp_replace(regexp_replace(lower("code"), '[^a-z0-9]', '', 'g'), '^0+', '') = ANY(${keys})`
    return new Map(rows.map((r) => [codeKey(r.code), { ...r, price: r.price === null ? null : Number(r.price) }]))
  }

  /**
   * Busca de produtos da loja para montar o kit à mão: pelo SKU, pelo código, pelo nome ou por uma referência
   * (as referências vêm do cadastro da Tcar). Traz foto, preço e estoque da Magazord.
   */
  async catalogSearch(user: AuthUser, q: string) {
    this.assertCan(user, 'view')
    const term = q.trim().slice(0, 80)
    if (term.length < 2) return []
    const key = codeKey(term)
    // Referência (código original) no cadastro da Tcar → código do produto.
    const byRef =
      key.length >= 3
        ? await this.prisma.$queryRaw<{ code: string }[]>`
          SELECT "code" FROM "tcar_products" WHERE "tenantId" = ${user.tenantId}::uuid
            AND (regexp_replace(lower(coalesce("factoryCode", '')), '[^a-z0-9]', '', 'g') = ${key}
              OR EXISTS (SELECT 1 FROM unnest("refs") r WHERE regexp_replace(lower(r), '[^a-z0-9]', '', 'g') = ${key}))
          LIMIT 20`
        : []
    const like = `%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%`
    const words = term
      .split(/\s+/)
      .filter((w) => w.length >= 2)
      .slice(0, 6)
    const rows = await this.prisma.$queryRaw<(CatalogRow & { price: Prisma.Decimal | null })[]>`
      SELECT "code", "externalId", "name", "brand", "price", "stock", "image", "url" FROM "store_products"
      WHERE "tenantId" = ${user.tenantId}::uuid AND "active" AND (
        "code" ILIKE ${like} OR "externalId" = ${term}
        ${key ? Prisma.sql`OR regexp_replace(regexp_replace(lower("code"), '[^a-z0-9]', '', 'g'), '^0+', '') = ${key}` : Prisma.empty}
        ${byRef.length ? Prisma.sql`OR regexp_replace(regexp_replace(lower("code"), '[^a-z0-9]', '', 'g'), '^0+', '') = ANY(${byRef.map((r) => codeKey(r.code))})` : Prisma.empty}
        ${
          words.length
            ? Prisma.sql`OR (${Prisma.join(
                words.map((w) => Prisma.sql`"name" ILIKE ${`%${w}%`}`),
                ' AND ',
              )})`
            : Prisma.empty
        }
      )
      ORDER BY ("code" ILIKE ${term}) DESC, ("stock" > 0) DESC NULLS LAST, "name" ASC
      LIMIT 40`
    return rows.map((r) => ({ ...r, price: r.price === null ? null : Number(r.price) }))
  }

  // ─────────── Análise (sugestões) ───────────

  analysisState(user: AuthUser) {
    this.assertCan(user, 'view')
    const job = this.running.get(user.tenantId)
    return job ? { running: !job.error, step: job.step, error: job.error ?? null } : { running: false, step: null, error: null }
  }

  /** Começa a análise em segundo plano (pode levar alguns minutos com 2 anos de vendas). */
  startAnalysis(user: AuthUser) {
    this.assertCan(user, 'create')
    const cur = this.running.get(user.tenantId)
    if (cur && !cur.error) return { started: false, step: cur.step }
    const job = { step: 'Lendo as vendas da Magazord…', startedAt: Date.now() } as { step: string; startedAt: number; error?: string }
    this.running.set(user.tenantId, job)
    void this.analyze(user.tenantId, user.name, job).then(
      () => this.running.delete(user.tenantId),
      (e: unknown) => {
        job.error = (e as Error).message
        this.logger.warn(`Kits: análise falhou: ${job.error}`)
      },
    )
    return { started: true, step: job.step }
  }

  private async analyze(tenantId: string, by: string, job: { step: string }) {
    const since = new Date(Date.now() - SALES_DAYS * 86_400_000)
    // Cestas: cada pedido pago da loja na Magazord (SKU dos itens), a pedido do usuário (só as vendas da Magazord).
    const orderRows = await this.prisma.$queryRaw<{ orderId: string; sku: string }[]>`
      SELECT i."orderId", i.sku FROM "ecommerce_order_items" i JOIN "ecommerce_orders" o ON o.id = i."orderId"
      WHERE i."tenantId" = ${tenantId}::uuid AND i.sku IS NOT NULL AND o."orderedAt" >= ${since} AND o."statusGroup" = 'pago'`
    const baskets = new Map<string, string[]>()
    for (const r of orderRows) baskets.set(`o${r.orderId}`, [...(baskets.get(`o${r.orderId}`) ?? []), r.sku])

    job.step = 'Lendo o cadastro das peças…'
    const tcar = await this.prisma.tcarProduct.findMany({
      where: { tenantId },
      select: { code: true, name: true, brand: true, application: true, usedIn: true, groupName: true, subgroupName: true, stock: true, price: true },
    })
    // Catálogo inteiro da loja (Magazord), pelo código e pelo SKU da derivação: os pedidos da loja trazem o SKU e as
    // notas o código do ERP; peça sem cadastro na Tcar também entra (nome, marca, preço e estoque da loja).
    const storeRows = await this.prisma.$queryRaw<(CatalogRow & { price: Prisma.Decimal | null })[]>`
      SELECT "code", "externalId", "name", "brand", "price", "stock", "image", "url" FROM "store_products" WHERE "tenantId" = ${tenantId}::uuid AND "active"`
    const catalog = new Map<string, CatalogRow>()
    for (const r of storeRows) {
      const row = { ...r, price: r.price === null ? null : Number(r.price) }
      if (codeKey(r.code)) catalog.set(codeKey(r.code), row)
    }
    for (const r of storeRows) {
      const k = codeKey(r.externalId)
      if (k && !catalog.has(k)) catalog.set(k, { ...r, price: r.price === null ? null : Number(r.price) })
    }
    // Cada código das cestas vira o código da loja (SKU da derivação → código do produto), para contar junto.
    const canon = (v: string) => {
      const k = codeKey(v)
      const c = catalog.get(k)
      return c ? codeKey(c.code) : k
    }
    for (const [id, b] of baskets) baskets.set(id, b.map(canon).filter(Boolean))
    const sold = new Map<string, number>()
    for (const b of baskets.values()) for (const c of new Set(b)) sold.set(c, (sold.get(c) ?? 0) + 1)
    const products = new Map<string, KitProduct>()
    for (const t of tcar) {
      const c = catalog.get(codeKey(t.code))
      const k = c ? codeKey(c.code) : codeKey(t.code)
      products.set(k, {
        code: c?.code ?? t.code,
        name: c?.name ?? t.name,
        brand: t.brand,
        application: [t.application, t.usedIn, t.groupName, t.subgroupName].filter(Boolean).join(' '),
        price: c?.price ?? (t.price === null ? null : Number(t.price)),
        stock: c?.stock ?? (t.stock === null ? null : Number(t.stock)),
        sold: sold.get(k) ?? 0,
      })
    }
    for (const [k, c] of catalog) {
      if (products.has(k) || products.has(codeKey(c.code))) continue
      products.set(codeKey(c.code), { code: c.code, name: c.name, brand: c.brand, application: null, price: c.price, stock: c.stock, sold: sold.get(codeKey(c.code)) ?? 0 })
    }

    job.step = 'Montando as sugestões…'
    const pairs = pairCounts([...baskets.values()])
    const suggestions: KitSuggestion[] = [...boughtTogetherKits(pairs, products, { minTimes: 2, limit: 300 }), ...machineKits([...products.values()]).slice(0, 600)]
    // Só peças que estão na loja (kit vai para a Magazord); guarda SKU, foto e link.
    let created = 0
    let updated = 0
    let outOfStore = 0
    for (const s of suggestions) {
      const items: StoredItem[] = s.items.map((i) => {
        const c = catalog.get(codeKey(i.code))
        return { ...i, sku: c?.code ?? null, image: c?.image ?? null, url: c?.url ?? null }
      })
      if (items.filter((i) => i.sku).length < 2) {
        outOfStore++
        continue
      }
      const data = { name: s.name, machineBrand: s.machineBrand, machineModel: s.machineModel, items: items as unknown as Prisma.InputJsonValue, score: s.score }
      const before = await this.prisma.kit.findUnique({ where: { tenantId_key: { tenantId, key: s.key } }, select: { status: true } })
      if (!before) {
        await this.prisma.kit.create({ data: { tenantId, kind: s.kind, key: s.key, ...data, createdByName: 'Análise automática' } })
        created++
      } else if (before.status === 'SUGERIDO') {
        await this.prisma.kit.update({ where: { tenantId_key: { tenantId, key: s.key } }, data })
        updated++
      }
    }

    job.step = 'Guardando os complementares…'
    const comp = complements(pairs, { minTimes: 2, max: 8 })
    const top = [...comp.entries()].sort((a, b) => (sold.get(b[0]) ?? 0) - (sold.get(a[0]) ?? 0)).slice(0, 4000)
    await this.settings.set(tenantId, COMPLEMENTS_KEY, { at: new Date().toISOString(), map: Object.fromEntries(top) })
    await this.settings.set(tenantId, ANALYSIS_KEY, {
      at: new Date().toISOString(),
      by,
      baskets: baskets.size,
      products: products.size,
      tcarProducts: tcar.length,
      storeProducts: storeRows.length,
      pairs: [...pairs.values()].filter((n) => n >= 2).length,
      suggestions: suggestions.length,
      outOfStore,
      created,
      updated,
    })
  }

  // ─────────── Kits ───────────

  async tiers(tenantId: string): Promise<DiscountTier[]> {
    // O settings.get mistura com o padrão como objeto: a lista volta com as posições como chaves.
    const raw = await this.settings.get<Record<string, unknown>>(tenantId, TIERS_KEY, {})
    return cleanTiers(Array.isArray(raw) ? raw : Object.values(raw))
  }

  async saveTiers(user: AuthUser, raw: unknown, ctx: RequestCtx) {
    this.assertCan(user, 'edit')
    const list = cleanTiers(raw)
    await this.settings.set(user.tenantId, TIERS_KEY, list as unknown as object)
    await this.audit.byUser(user, ctx, 'kits.descontos.alterados', 'settings', TIERS_KEY, { faixas: list })
    return list
  }

  private view(k: Prisma.KitGetPayload<object>, tiers: DiscountTier[]) {
    const items = (Array.isArray(k.items) ? k.items : []) as unknown as StoredItem[]
    const own = k.discountPct === null ? null : Number(k.discountPct)
    return {
      ...k,
      discountPct: own,
      kindLabel: KIT_KIND_LABEL[k.kind as KitKind] ?? k.kind,
      items,
      pricing: kitPricing(items, tiers, own),
    }
  }

  async overview(user: AuthUser) {
    this.assertCan(user, 'view')
    const [counts, analysis, tiers] = await Promise.all([
      this.prisma.kit.groupBy({ by: ['status'], where: { tenantId: user.tenantId }, _count: { _all: true } }),
      this.settings.get<Record<string, unknown>>(user.tenantId, ANALYSIS_KEY, {}),
      this.tiers(user.tenantId),
    ])
    return { counts: Object.fromEntries(counts.map((c) => [c.status, c._count._all])), analysis: analysis && 'at' in analysis ? analysis : null, tiers, job: this.analysisState(user) }
  }

  async list(user: AuthUser, f: { status?: string; kind?: string; search?: string; brand?: string; page?: number }) {
    this.assertCan(user, 'view')
    const and: Prisma.KitWhereInput[] = [{ tenantId: user.tenantId }]
    if (f.status) and.push({ status: f.status })
    if (f.kind) and.push({ kind: f.kind })
    if (f.brand) and.push({ machineBrand: f.brand })
    const term = f.search?.trim()
    if (term) and.push({ OR: [{ name: { contains: term, mode: 'insensitive' } }, { machineModel: { contains: term, mode: 'insensitive' } }, { key: { contains: codeKey(term) } }] })
    const page = Math.max(1, f.page ?? 1)
    const where = { AND: and }
    const [total, rows, tiers, brands] = await Promise.all([
      this.prisma.kit.count({ where }),
      this.prisma.kit.findMany({ where, orderBy: [{ score: 'desc' }, { createdAt: 'desc' }], skip: (page - 1) * PAGE, take: PAGE }),
      this.tiers(user.tenantId),
      this.prisma.kit.groupBy({ by: ['machineBrand'], where: { tenantId: user.tenantId, machineBrand: { not: null } }, _count: { _all: true }, orderBy: { machineBrand: 'asc' } }),
    ])
    return { total, page, pageSize: PAGE, items: rows.map((k) => this.view(k, tiers)), brands: brands.map((b) => ({ name: b.machineBrand!, count: b._count._all })) }
  }

  async get(user: AuthUser, id: string) {
    this.assertCan(user, 'view')
    const k = await this.prisma.kit.findFirst({ where: { id, tenantId: user.tenantId } })
    if (!k) throw new NotFoundException('Kit não encontrado.')
    return this.view(k, await this.tiers(user.tenantId))
  }

  /** Peças do kit conferidas com a loja (só produtos da Magazord ativos; foto, preço e estoque atuais). */
  private async cleanItems(tenantId: string, raw: unknown): Promise<StoredItem[]> {
    const list = (Array.isArray(raw) ? raw : []).slice(0, 30) as { code?: unknown; quantity?: unknown }[]
    const codes = list.map((i) => String(i?.code ?? '').trim()).filter(Boolean)
    const catalog = await this.catalogByCodes(tenantId, codes)
    const out: StoredItem[] = []
    for (const i of list) {
      const c = catalog.get(codeKey(String(i?.code ?? '')))
      if (!c || out.some((x) => x.code === c.code)) continue
      const quantity = Math.max(1, Math.min(999, Math.round(Number(i?.quantity) || 1)))
      out.push({ code: c.code, sku: c.code, name: c.name, quantity, price: c.price, stock: c.stock, image: c.image, url: c.url, part: partOf(c.name) })
    }
    return out
  }

  /** Kit montado à mão (tela "Montar kit"): já nasce aprovado para ir para as lojas. */
  async create(user: AuthUser, d: { name: string; items: unknown; discountPct?: number | null; stores?: string[] }, ctx: RequestCtx) {
    this.assertCan(user, 'create')
    const items = await this.cleanItems(user.tenantId, d.items)
    if (items.length < 2) throw new BadRequestException('Escolha pelo menos 2 produtos da loja para o kit.')
    const name = d.name.trim().slice(0, 160)
    if (!name) throw new BadRequestException('Dê um nome ao kit.')
    const key = `${kitKey('MANUAL', items)}:${Date.now().toString(36)}`
    const k = await this.prisma.kit.create({
      data: {
        tenantId: user.tenantId,
        kind: 'MANUAL',
        key,
        name,
        items: items as unknown as Prisma.InputJsonValue,
        discountPct: d.discountPct ?? null,
        stores: cleanStores(d.stores),
        status: 'APROVADO',
        approvedAt: new Date(),
        approvedByName: user.name,
        createdByName: user.name,
      },
    })
    await this.audit.byUser(user, ctx, 'kits.criado', 'kit', k.id, { kit: k.code, nome: name, pecas: items.map((i) => `${i.quantity}x ${i.code}`) })
    return this.view(k, await this.tiers(user.tenantId))
  }

  /** Alterar o kit: nome, peças, desconto, lojas e textos; aprovar ou descartar. */
  async update(
    user: AuthUser,
    id: string,
    d: { name?: string; items?: unknown; discountPct?: number | null; stores?: string[]; title?: string | null; description?: string | null; titleEs?: string | null; descriptionEs?: string | null; status?: 'SUGERIDO' | 'APROVADO' | 'DESCARTADO' },
    ctx: RequestCtx,
  ) {
    this.assertCan(user, 'edit')
    const k = await this.prisma.kit.findFirst({ where: { id, tenantId: user.tenantId } })
    if (!k) throw new NotFoundException('Kit não encontrado.')
    const data: Prisma.KitUpdateInput = {}
    if (d.name !== undefined) data.name = d.name.trim().slice(0, 160) || k.name
    if (d.items !== undefined) {
      const items = await this.cleanItems(user.tenantId, d.items)
      if (items.length < 2) throw new BadRequestException('O kit precisa de pelo menos 2 produtos da loja.')
      data.items = items as unknown as Prisma.InputJsonValue
      // Mudou as peças: a capa antiga não vale mais.
      data.coverFileId = null
    }
    if (d.discountPct !== undefined) data.discountPct = d.discountPct === null ? null : Math.max(0, Math.min(90, d.discountPct))
    if (d.stores !== undefined) data.stores = cleanStores(d.stores)
    for (const f of ['title', 'description', 'titleEs', 'descriptionEs'] as const) if (d[f] !== undefined) data[f] = d[f] === null ? null : String(d[f]).slice(0, f.startsWith('title') ? 160 : 8000) || null
    if (d.status && d.status !== k.status) {
      data.status = d.status
      if (d.status === 'APROVADO') {
        data.approvedAt = new Date()
        data.approvedByName = user.name
      }
    }
    const saved = await this.prisma.kit.update({ where: { id }, data })
    await this.audit.byUser(user, ctx, d.status && d.status !== k.status ? `kits.${d.status.toLowerCase()}` : 'kits.alterado', 'kit', id, { kit: k.code, nome: saved.name, situacao: saved.status })
    return this.view(saved, await this.tiers(user.tenantId))
  }

  /** Aprovar ou descartar vários de uma vez. */
  async bulk(user: AuthUser, ids: string[], status: 'APROVADO' | 'DESCARTADO', stores: string[] | undefined, ctx: RequestCtx) {
    this.assertCan(user, 'edit')
    const r = await this.prisma.kit.updateMany({
      where: { tenantId: user.tenantId, id: { in: ids.slice(0, 500) }, status: { not: status } },
      data: { status, ...(status === 'APROVADO' ? { approvedAt: new Date(), approvedByName: user.name, ...(stores ? { stores: cleanStores(stores) } : {}) } : {}) },
    })
    await this.audit.byUser(user, ctx, `kits.${status.toLowerCase()}`, 'kit', undefined, { kits: r.count })
    return { count: r.count }
  }

  async remove(user: AuthUser, id: string, ctx: RequestCtx) {
    this.assertCan(user, 'delete')
    const k = await this.prisma.kit.findFirst({ where: { id, tenantId: user.tenantId } })
    if (!k) throw new NotFoundException('Kit não encontrado.')
    if (k.mzStatus === 'CADASTRADO' || k.shopifyStatus === 'CADASTRADO') throw new BadRequestException('Kit já cadastrado na loja: descarte em vez de excluir (o produto continua na loja até ser desativado lá).')
    await this.prisma.kit.delete({ where: { id } })
    await this.audit.byUser(user, ctx, 'kits.excluido', 'kit', id, { kit: k.code, nome: k.name })
    return { ok: true }
  }

  // ─────────── Foto de capa (montagem com as peças) ───────────

  /**
   * Monta a capa do kit: as fotos das peças (da Magazord) lado a lado num quadro branco 1200×1200, com o nome do
   * kit embaixo. Fica pública (as lojas buscam pela URL) e vira a foto principal do kit; depois dela vão as fotos de
   * cada peça.
   */
  async buildCover(user: AuthUser, id: string) {
    this.assertCan(user, 'edit')
    return this.makeCover(user.tenantId, id)
  }

  /** Capa do kit (também no cadastro automático, quando o kit ainda não tem capa). */
  async makeCover(tenantId: string, id: string) {
    const k = await this.prisma.kit.findFirst({ where: { id, tenantId } })
    if (!k) throw new NotFoundException('Kit não encontrado.')
    const items = ((Array.isArray(k.items) ? k.items : []) as unknown as StoredItem[]).filter((i) => i.image).slice(0, 9)
    if (items.length < 2) throw new BadRequestException('Menos de 2 peças com foto na Magazord: não dá para montar a capa.')
    const buffer = await coverImage(
      items.map((i) => i.image!),
      k.title || k.name,
    )
    const asset = await this.files.saveBuffer(tenantId, 'kit-capa', buffer, 'image/jpeg', 'jpg')
    await this.prisma.fileAsset.update({ where: { id: asset.id }, data: { isPublic: true } })
    await this.prisma.kit.update({ where: { id }, data: { coverFileId: asset.id } })
    return { coverFileId: asset.id }
  }

  // ─────────── Compre junto e listas ───────────

  /** Complementares de uma peça: o que mais sai junto com ela (da última análise). */
  async complementsOf(user: AuthUser, code: string) {
    this.assertCan(user, 'view')
    const saved = await this.settings.get<{ at: string | null; map: Record<string, { code: string; times: number }[]> }>(user.tenantId, COMPLEMENTS_KEY, { at: null, map: {} })
    const list = saved.map[codeKey(code)] ?? []
    const catalog = await this.catalogByCodes(user.tenantId, [code, ...list.map((l) => l.code)])
    const self = catalog.get(codeKey(code)) ?? null
    return { at: saved.at, product: self, items: list.map((l) => ({ times: l.times, ...(catalog.get(codeKey(l.code)) ?? { code: l.code, name: l.code, price: null, stock: null, image: null, url: null, externalId: '', brand: null }) })) }
  }

  /**
   * Listas para anúncios (CSV): kits aprovados com estoque e preço (para Google Ads e remarketing), e peças com
   * complementares (para "compre junto"). Só leitura: o CRM não mexe nas contas de anúncio.
   */
  async exportList(user: AuthUser, kind: 'kits' | 'compre-junto') {
    this.assertCan(user, 'export')
    const tiers = await this.tiers(user.tenantId)
    if (kind === 'kits') {
      const rows = await this.prisma.kit.findMany({ where: { tenantId: user.tenantId, status: 'APROVADO' }, orderBy: { score: 'desc' }, take: 5000 })
      const out: (string | number | null)[][] = [
        ['Kit', 'Tipo', 'Marca da máquina', 'Modelo', 'Peças (SKU)', 'Preço cheio', 'Desconto %', 'Preço do kit', 'Kits em estoque', 'Lojas', 'Código na Magazord', 'Situação na Magazord', 'Situação na Shopify'],
      ]
      for (const k of rows) {
        const v = this.view(k, tiers)
        out.push([
          k.name,
          v.kindLabel,
          k.machineBrand,
          k.machineModel,
          v.items.map((i) => `${i.quantity}x ${i.code}`).join(', '),
          v.pricing.full,
          v.pricing.pct,
          v.pricing.price,
          v.pricing.stock,
          k.stores.join(', '),
          k.mzCode,
          k.mzStatus,
          k.shopifyStatus,
        ])
      }
      return { fileName: 'kits-aprovados.csv', content: csv(out) }
    }
    const saved = await this.settings.get<{ map: Record<string, { code: string; times: number }[]> }>(user.tenantId, COMPLEMENTS_KEY, { map: {} })
    const entries = Object.entries(saved.map).slice(0, 4000)
    const catalog = await this.catalogByCodes(user.tenantId, [...entries.map(([k]) => k), ...entries.flatMap(([, v]) => v.map((x) => x.code))])
    const out: (string | number | null)[][] = [['SKU', 'Produto', 'Estoque', 'Link', 'Compre junto (SKU: vezes)', 'Compre junto (nomes)']]
    for (const [k, list] of entries) {
      const p = catalog.get(k)
      if (!p) continue
      const with_ = list.map((l) => catalog.get(codeKey(l.code))).filter((x): x is CatalogRow => !!x)
      if (!with_.length) continue
      out.push([
        p.code,
        p.name,
        p.stock,
        p.url,
        list
          .filter((l) => catalog.has(codeKey(l.code)))
          .map((l) => `${catalog.get(codeKey(l.code))!.code}: ${l.times}`)
          .join(', '),
        with_.map((x) => x.name).join(' | '),
      ])
    }
    return { fileName: 'compre-junto.csv', content: csv(out) }
  }
}

export const cleanStores = (v: string[] | undefined) => [...new Set((v ?? []).filter((s) => s === 'MAGAZORD' || s === 'SHOPIFY'))]

/** Baixa a foto (só http/https, até 8 MB): com cabeçalho de navegador, duas tentativas; o motivo da falha volta junto. */
export async function fetchImage(url: string): Promise<{ buf: Buffer | null; why: string | null }> {
  if (!/^https?:\/\//i.test(url)) return { buf: null, why: `endereço inválido (${url.slice(0, 80)})` }
  let why = ''
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(url, {
        signal: AbortSignal.timeout(20_000),
        redirect: 'follow',
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; CRM)', Accept: 'image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8' },
      })
      if (!res.ok) {
        why = `HTTP ${res.status}`
        continue
      }
      const buf = Buffer.from(await res.arrayBuffer())
      if (buf.length > 8 * 1024 * 1024) return { buf: null, why: 'foto acima de 8 MB' }
      return { buf, why: null }
    } catch (e) {
      const c = (e as { cause?: { code?: string } }).cause?.code
      why = c ?? (e as Error).message
    }
  }
  return { buf: null, why: why || 'sem resposta' }
}

/** Quadro branco 1200×1200: as fotos em grade (2 a 9), centralizadas, e o nome do kit numa faixa embaixo. */
export async function coverImage(urls: string[], title: string): Promise<Buffer> {
  const got = await Promise.all(urls.map(fetchImage))
  // Foto que o sharp não abre (formato estranho) também fica de fora.
  const imgs: Buffer[] = []
  const fails: string[] = []
  for (const [i, g] of got.entries()) {
    if (!g.buf) {
      fails.push(g.why ?? 'falhou')
      continue
    }
    const ok = await sharp(g.buf)
      .metadata()
      .then(() => true)
      .catch(() => false)
    if (ok) imgs.push(g.buf)
    else fails.push(`formato não reconhecido (${urls[i]!.split('/').pop()?.slice(0, 40)})`)
  }
  if (imgs.length < 2) throw new BadRequestException(`Não consegui baixar as fotos das peças na Magazord para montar a capa: ${imgs.length} de ${urls.length} fotos (${[...new Set(fails)].join('; ').slice(0, 300)}).`)
  const SIZE = 1200
  const BAND = 150
  const cols = imgs.length <= 2 ? 2 : imgs.length <= 4 ? 2 : 3
  const rows = Math.ceil(imgs.length / cols)
  const cellW = Math.floor((SIZE - 40) / cols)
  const cellH = Math.floor((SIZE - BAND - 40) / rows)
  const parts = await Promise.all(
    imgs.map(async (b, i) => {
      const input = await sharp(b)
        .resize(cellW - 20, cellH - 20, { fit: 'contain', background: '#ffffff' })
        .flatten({ background: '#ffffff' })
        .jpeg()
        .toBuffer()
      return { input, left: 20 + (i % cols) * cellW + 10, top: 20 + Math.floor(i / cols) * cellH + 10 }
    }),
  )
  const esc = (s: string) => s.replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`)
  const label = title.length > 60 ? `${title.slice(0, 58)}…` : title
  const band = Buffer.from(
    `<svg width="${SIZE}" height="${BAND}" xmlns="http://www.w3.org/2000/svg"><rect width="100%" height="100%" fill="#111111"/><text x="50%" y="56%" font-family="DejaVu Sans, Arial, Helvetica, sans-serif" font-size="${label.length > 40 ? 38 : 48}" font-weight="700" fill="#F5B301" text-anchor="middle" dominant-baseline="middle">${esc(label)}</text></svg>`,
  )
  return sharp({ create: { width: SIZE, height: SIZE, channels: 3, background: '#ffffff' } })
    .composite([...parts, { input: band, left: 0, top: SIZE - BAND }])
    .jpeg({ quality: 88 })
    .toBuffer()
}
