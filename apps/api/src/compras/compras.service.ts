import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { AuditService } from '../audit/audit.service'
import type { RequestCtx } from '../common/decorators'
import { can } from '../common/permissions'
import type { AuthUser } from '../common/types'
import { Prisma } from '../generated/prisma/client'
import { readTable } from '../leads/arquivo'
import { PrismaService } from '../prisma/prisma.service'
import { fold } from '../tcar/tcar'
import { codeKey, type ColumnMap, groupByKeys, guessColumns, ITEM_COLUMNS, parseItems, quoteText, waLink, waPhone } from './compras'

type Action = 'view' | 'create' | 'edit' | 'delete'
const MAX_BYTES = 100 * 1024 * 1024
const MAX_ROWS = 500_000
const PAGE = 50
const n = (v: unknown) => (v === null || v === undefined ? null : Number(v))
const clean = (v: string | null | undefined, max: number) => (v ?? '').replace(/\s+/g, ' ').trim().slice(0, max) || null

/** Produto da Magazord (loja virtual) e da Tcar ligados à peça pelos códigos. */
interface Match {
  store: { id: string; code: string; name: string; image: string | null; url: string | null; active: boolean; price: number | null; stock: number | null } | null
  tcar: { code: string; name: string; photo: string | null } | null
}

/**
 * Compras: fornecedores, tabelas de peças importadas, busca da peça em todos os fornecedores (com a foto e se já está
 * na Magazord) e a cotação pelo WhatsApp Web de quem compra.
 */
@Injectable()
export class ComprasService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private assertCan(user: AuthUser, action: Action) {
    if (!can(user.permissions, user.role.isSystem, 'compras', action)) throw new ForbiddenException('Você não tem permissão para o sistema de Compras.')
  }

  // ---------- Fornecedores ----------

  async suppliers(user: AuthUser) {
    this.assertCan(user, 'view')
    const rows = await this.prisma.purchaseSupplier.findMany({ where: { tenantId: user.tenantId }, orderBy: { name: 'asc' } })
    const quotes = await this.prisma.purchaseQuote.groupBy({ by: ['supplierId'], where: { tenantId: user.tenantId }, _count: { _all: true }, _max: { createdAt: true } })
    const q = new Map(quotes.map((x) => [x.supplierId, x]))
    return rows.map((s) => ({ ...s, quotes: q.get(s.id)?._count._all ?? 0, lastQuoteAt: q.get(s.id)?._max.createdAt ?? null }))
  }

  private supplierData(d: SupplierInput) {
    const name = clean(d.name, 160)
    if (!name) throw new BadRequestException('Informe o nome do fornecedor.')
    const phone = d.phone?.trim() ? waPhone(d.phone) : null
    if (d.phone?.trim() && !phone) throw new BadRequestException('WhatsApp inválido: informe com DDD (ex.: 49 99999-9999).')
    return {
      name,
      document: (d.document ?? '').replace(/\D/g, '').slice(0, 14) || null,
      contactName: clean(d.contactName, 120),
      phone,
      email: clean(d.email, 160),
      city: clean(d.city, 120),
      notes: clean(d.notes, 1000),
      ...(d.active === undefined ? {} : { active: !!d.active }),
    }
  }

  async createSupplier(user: AuthUser, d: SupplierInput, ctx: RequestCtx) {
    this.assertCan(user, 'create')
    const s = await this.prisma.purchaseSupplier.create({ data: { tenantId: user.tenantId, ...this.supplierData(d) } })
    await this.audit.byUser(user, ctx, 'compras.fornecedor.criar', 'purchase_supplier', s.id, { nome: s.name })
    return s
  }

  async updateSupplier(user: AuthUser, id: string, d: SupplierInput, ctx: RequestCtx) {
    this.assertCan(user, 'edit')
    await this.supplier(user, id)
    const s = await this.prisma.purchaseSupplier.update({ where: { id }, data: this.supplierData(d) })
    await this.audit.byUser(user, ctx, 'compras.fornecedor.editar', 'purchase_supplier', id, { nome: s.name })
    return s
  }

  async removeSupplier(user: AuthUser, id: string, ctx: RequestCtx) {
    this.assertCan(user, 'delete')
    const s = await this.supplier(user, id)
    await this.prisma.purchaseSupplier.delete({ where: { id } })
    await this.audit.byUser(user, ctx, 'compras.fornecedor.excluir', 'purchase_supplier', id, { nome: s.name, pecas: s.itemCount })
    return { ok: true }
  }

  private async supplier(user: AuthUser, id: string) {
    const s = await this.prisma.purchaseSupplier.findFirst({ where: { id, tenantId: user.tenantId } })
    if (!s) throw new NotFoundException('Fornecedor não encontrado.')
    return s
  }

  // ---------- Importação da tabela ----------

  private async rowsOf(file: Express.Multer.File | undefined) {
    if (!file?.buffer?.length) throw new BadRequestException('Envie a tabela do fornecedor (Excel ou CSV).')
    if (file.size > MAX_BYTES) throw new BadRequestException('Tabela grande demais (limite de 100 MB).')
    let rows: string[][]
    try {
      rows = await readTable(file.buffer)
    } catch (e) {
      throw new BadRequestException(`Não consegui ler a tabela: ${(e as Error).message}`)
    }
    if (rows.length > MAX_ROWS + 50) throw new BadRequestException(`A tabela tem mais de ${MAX_ROWS.toLocaleString('pt-BR')} linhas: divida em arquivos menores.`)
    return rows
  }

  /** Prévia: as primeiras linhas e a coluna sugerida para cada campo (quem importa confere e ajusta). */
  async preview(user: AuthUser, file: Express.Multer.File | undefined) {
    this.assertCan(user, 'create')
    const rows = await this.rowsOf(file)
    const { headerRow, map } = guessColumns(rows)
    const width = Math.min(40, Math.max(0, ...rows.slice(0, 60).map((r) => r.length)))
    return {
      headerRow,
      map,
      columns: ITEM_COLUMNS,
      header: (rows[headerRow] ?? []).slice(0, width),
      sample: rows.slice(headerRow + 1, headerRow + 11).map((r) => r.slice(0, width)),
      rows: Math.max(0, rows.length - headerRow - 1),
      width,
    }
  }

  /**
   * Importa a tabela num fornecedor. "Substituir" apaga as peças que não vieram (tabela nova completa); sem isso, só
   * inclui as novas e atualiza as que vieram (pelo código do fornecedor).
   */
  async importTable(user: AuthUser, d: { supplierId: string; headerRow: number; map: string; replace?: boolean | string }, file: Express.Multer.File | undefined, ctx: RequestCtx) {
    this.assertCan(user, 'create')
    const supplier = await this.supplier(user, d.supplierId)
    let map: ColumnMap
    try {
      const raw = JSON.parse(d.map) as Record<string, unknown>
      map = Object.fromEntries(Object.entries(raw).filter(([k, v]) => k in ITEM_COLUMNS && Number.isInteger(v) && (v as number) >= 0 && (v as number) < 200)) as ColumnMap
    } catch {
      throw new BadRequestException('Escolha as colunas da tabela.')
    }
    if (map.code === undefined || map.name === undefined) throw new BadRequestException(`Escolha as colunas "${ITEM_COLUMNS.code}" e "${ITEM_COLUMNS.name}".`)
    const rows = await this.rowsOf(file)
    const headerRow = Math.max(0, Math.min(Number(d.headerRow) || 0, rows.length - 1))
    const { items, skipped, repeated } = parseItems(rows, headerRow, map)
    if (!items.length) throw new BadRequestException('Nenhuma peça na tabela (confira as colunas de código e descrição).')
    const replace = d.replace === true || d.replace === 'true'
    const existing = new Set((await this.prisma.purchaseItem.findMany({ where: { supplierId: supplier.id }, select: { codeKey: true } })).map((x) => x.codeKey))
    const keys = items.map((i) => i.codeKey)
    const keySet = new Set(keys)
    const updated = keys.filter((k) => existing.has(k)).length
    const removed = replace ? [...existing].filter((k) => !keySet.has(k)).length : 0
    const imp = await this.prisma.purchaseImport.create({
      data: { tenantId: user.tenantId, supplierId: supplier.id, fileName: (file?.originalname ?? 'tabela').slice(0, 200), rows: items.length, created: items.length - updated, updated, removed, createdByName: user.name.slice(0, 120) },
    })
    // Atualizar = apagar a versão anterior da peça e gravar a nova (rápido mesmo com dezenas de milhares de linhas).
    await this.prisma.$transaction(
      async (tx) => {
        if (replace) await tx.purchaseItem.deleteMany({ where: { supplierId: supplier.id } })
        else for (let i = 0; i < keys.length; i += 5000) await tx.purchaseItem.deleteMany({ where: { supplierId: supplier.id, codeKey: { in: keys.slice(i, i + 5000) } } })
        for (let i = 0; i < items.length; i += 2000) {
          await tx.purchaseItem.createMany({
            data: items.slice(i, i + 2000).map((it) => ({ tenantId: user.tenantId, supplierId: supplier.id, importId: imp.id, ...it })),
          })
        }
        const count = await tx.purchaseItem.count({ where: { supplierId: supplier.id } })
        await tx.purchaseSupplier.update({ where: { id: supplier.id }, data: { itemCount: count, importedAt: new Date() } })
      },
      // Tabelas grandes (centenas de milhares de peças) levam alguns minutos.
      { timeout: 290_000, maxWait: 20_000 },
    )
    await this.audit.byUser(user, ctx, 'compras.tabela.importar', 'purchase_supplier', supplier.id, { fornecedor: supplier.name, arquivo: imp.fileName, pecas: items.length, novas: imp.created, atualizadas: updated, removidas: removed })
    return { rows: items.length, created: imp.created, updated, removed, skipped, repeated }
  }

  async imports(user: AuthUser) {
    this.assertCan(user, 'view')
    return this.prisma.purchaseImport.findMany({ where: { tenantId: user.tenantId }, orderBy: { createdAt: 'desc' }, take: 50, include: { supplier: { select: { name: true } } } })
  }

  // ---------- Peças (tabelas dos fornecedores) ----------

  /** Lista as peças (aba Produtos), com a ligação com a Magazord. */
  async items(user: AuthUser, q: { supplierId?: string; search?: string; page?: number }) {
    this.assertCan(user, 'view')
    const page = Math.max(1, Number(q.page) || 1)
    const where = this.itemWhere(user.tenantId, q.search, q.supplierId)
    const [total, rows] = await Promise.all([
      this.prisma.purchaseItem.count({ where }),
      this.prisma.purchaseItem.findMany({ where, orderBy: [{ name: 'asc' }], skip: (page - 1) * PAGE, take: PAGE, include: { supplier: { select: { id: true, name: true, phone: true, contactName: true } } } }),
    ])
    const matches = await this.matchMany(user.tenantId, rows.flatMap((r) => r.keys))
    const items = rows.map((r) => {
      const m = this.matchOf(r.keys, matches)
      return { ...this.itemView(r), supplier: r.supplier, magazord: m.store, tcar: m.tcar, photo: r.photoUrl ?? m.store?.image ?? m.tcar?.photo ?? null }
    })
    return { total, page, pageSize: PAGE, items }
  }

  private itemWhere(tenantId: string, search?: string, supplierId?: string): Prisma.PurchaseItemWhereInput {
    const and: Prisma.PurchaseItemWhereInput[] = [{ tenantId }]
    if (supplierId) and.push({ supplierId })
    const term = search?.trim()
    if (term) {
      const key = codeKey(term)
      const tokens = fold(term).split(/\s+/).filter(Boolean).slice(0, 8)
      and.push({ OR: [...(key.length >= 3 ? [{ keys: { has: key } }, { codeKey: { startsWith: key } }] : []), { AND: tokens.map((t) => ({ searchText: { contains: t } })) }] })
    }
    return { AND: and }
  }

  private itemView(r: { id: string; code: string; refs: string[]; keys: string[]; name: string; brand: string | null; unit: string | null; price: unknown; photoUrl: string | null; updatedAt: Date; supplierId: string }) {
    return { id: r.id, supplierId: r.supplierId, code: r.code, refs: r.refs, keys: r.keys, name: r.name, brand: r.brand, unit: r.unit, price: n(r.price), photoUrl: r.photoUrl, updatedAt: r.updatedAt }
  }

  // ---------- Busca para cotar ----------

  /**
   * Busca a peça em todos os fornecedores pelo título, código ou referência. Pelo código, também usa as referências do
   * cadastro da Tcar (o código da Usaparts acha a peça pelo código original no fornecedor). Junta numa linha as peças
   * que são a mesma (mesmo código ou referência), com a foto e o cadastro da Magazord.
   */
  async search(user: AuthUser, term: string) {
    this.assertCan(user, 'view')
    const t = (term ?? '').trim().slice(0, 100)
    if (t.length < 2) return { groups: [], expanded: [] as string[] }
    const key = codeKey(t)
    const expanded = key.length >= 3 ? await this.expandKey(user.tenantId, key) : []
    const tokens = fold(t).split(/\s+/).filter(Boolean).slice(0, 8)
    const rows = await this.prisma.purchaseItem.findMany({
      where: {
        tenantId: user.tenantId,
        supplier: { active: true },
        OR: [...(expanded.length ? [{ keys: { hasSome: expanded } }, ...(key.length >= 4 ? [{ codeKey: { startsWith: key } }] : [])] : []), { AND: tokens.map((x) => ({ searchText: { contains: x } })) }],
      },
      include: { supplier: { select: { id: true, name: true, phone: true, contactName: true, city: true } } },
      take: 400,
      orderBy: { name: 'asc' },
    })
    // Achou pelo título: traz também a mesma peça nos outros fornecedores (mesmo código ou referência, outro nome).
    const found = new Set(rows.map((r) => r.id))
    const shared = [...new Set(rows.flatMap((r) => r.keys))].slice(0, 500)
    if (shared.length && rows.length < 400) {
      const more = await this.prisma.purchaseItem.findMany({
        where: { tenantId: user.tenantId, supplier: { active: true }, keys: { hasSome: shared }, id: { notIn: [...found] } },
        include: { supplier: { select: { id: true, name: true, phone: true, contactName: true, city: true } } },
        take: 400 - rows.length,
      })
      rows.push(...more)
    }
    const matches = await this.matchMany(user.tenantId, rows.flatMap((r) => r.keys))
    const exact = new Set(expanded)
    const groups = groupByKeys(rows).map((g) => {
      const keys = [...new Set(g.flatMap((r) => r.keys))]
      const m = this.matchOf(keys, matches)
      const offers = g
        .map((r) => ({ ...this.itemView(r), supplier: r.supplier }))
        .sort((a, b) => (a.price ?? Infinity) - (b.price ?? Infinity) || a.supplier.name.localeCompare(b.supplier.name, 'pt-BR'))
      const refs = [...new Set(g.flatMap((r) => [r.code, ...r.refs]))].slice(0, 12)
      return {
        key: g[0]!.id,
        name: m.store?.name ?? m.tcar?.name ?? g[0]!.name,
        refs,
        photo: g.find((r) => r.photoUrl)?.photoUrl ?? m.store?.image ?? m.tcar?.photo ?? null,
        magazord: m.store,
        tcar: m.tcar,
        offers,
        exact: keys.some((k) => exact.has(k)),
      }
    })
    groups.sort((a, b) => Number(b.exact) - Number(a.exact) || b.offers.length - a.offers.length)
    return { groups: groups.slice(0, 80), expanded }
  }

  /** O código procurado e as referências da peça na Tcar (pelo código, código de fábrica ou referência). */
  private async expandKey(tenantId: string, key: string) {
    const tcar = await this.prisma.$queryRaw<{ code: string; factoryCode: string | null; refs: string[] }[]>`
      SELECT p.code, p."factoryCode", p.refs FROM tcar_products p
      WHERE p."tenantId" = ${tenantId}::uuid AND (
        upper(regexp_replace(p.code, '[^A-Za-z0-9]', '', 'g')) = ${key}
        OR upper(regexp_replace(coalesce(p."factoryCode", ''), '[^A-Za-z0-9]', '', 'g')) = ${key}
        OR EXISTS (SELECT 1 FROM unnest(p.refs) r WHERE upper(regexp_replace(r, '[^A-Za-z0-9]', '', 'g')) = ${key})
      ) LIMIT 5`
    return [...new Set([key, ...tcar.flatMap((p) => [p.code, p.factoryCode, ...p.refs].map((x) => codeKey(x)))].filter((x) => x.length >= 3))].slice(0, 60)
  }

  /** Produtos da Magazord e da Tcar com algum dos códigos (sem pontuação). */
  private async matchMany(tenantId: string, rawKeys: string[]) {
    const keys = [...new Set(rawKeys.filter((k) => k.length >= 3))].slice(0, 3000)
    const out = new Map<string, Match>()
    if (!keys.length) return out
    const tcar = await this.prisma.$queryRaw<{ code: string; name: string; factoryCode: string | null; refs: string[]; photos: unknown }[]>`
      SELECT p.code, p.name, p."factoryCode", p.refs, p.photos FROM tcar_products p
      WHERE p."tenantId" = ${tenantId}::uuid AND (
        upper(regexp_replace(p.code, '[^A-Za-z0-9]', '', 'g')) = ANY(${keys})
        OR upper(regexp_replace(coalesce(p."factoryCode", ''), '[^A-Za-z0-9]', '', 'g')) = ANY(${keys})
        OR EXISTS (SELECT 1 FROM unnest(p.refs) r WHERE upper(regexp_replace(r, '[^A-Za-z0-9]', '', 'g')) = ANY(${keys}))
      ) LIMIT 2000`
    // A Magazord usa o código (SKU) da Tcar: procura pelos códigos da peça e pelos da Tcar.
    const storeKeys = [...new Set([...keys, ...tcar.map((t) => codeKey(t.code))])]
    const store = await this.prisma.$queryRaw<{ id: string; code: string; name: string; image: string | null; url: string | null; active: boolean; price: unknown; stock: number | null }[]>`
      SELECT s.id, s.code, s.name, s.image, s.url, s.active, s.price, s.stock FROM store_products s
      WHERE s."tenantId" = ${tenantId}::uuid AND upper(regexp_replace(s.code, '[^A-Za-z0-9]', '', 'g')) = ANY(${storeKeys})
      ORDER BY s.active DESC LIMIT 3000`
    const storeBy = new Map<string, Match['store']>()
    for (const s of store) {
      const k = codeKey(s.code)
      if (!storeBy.has(k)) storeBy.set(k, { id: s.id, code: s.code, name: s.name, image: s.image, url: s.url, active: s.active, price: n(s.price), stock: s.stock })
    }
    const photoOf = (v: unknown) => {
      const p = Array.isArray(v) ? (v[0] as { fileId?: string; url?: string } | undefined) : undefined
      return p?.fileId ? `/api/files/${p.fileId}` : (p?.url ?? null)
    }
    for (const t of tcar) {
      const view = { code: t.code, name: t.name, photo: photoOf(t.photos) }
      const st = storeBy.get(codeKey(t.code)) ?? null
      for (const k of [t.code, t.factoryCode, ...t.refs].map((x) => codeKey(x))) {
        if (!keys.includes(k)) continue
        const cur = out.get(k)
        if (!cur || (!cur.store && st)) out.set(k, { store: st ?? cur?.store ?? null, tcar: view })
      }
    }
    for (const k of keys) {
      const st = storeBy.get(k)
      if (st && !out.get(k)?.store) out.set(k, { store: st, tcar: out.get(k)?.tcar ?? null })
    }
    return out
  }

  private matchOf(keys: string[], matches: Map<string, Match>): Match {
    let best: Match = { store: null, tcar: null }
    for (const k of keys) {
      const m = matches.get(k)
      if (!m) continue
      if (m.store && !best.store) best = { store: m.store, tcar: best.tcar ?? m.tcar }
      if (m.tcar && !best.tcar) best = { ...best, tcar: m.tcar }
    }
    return best
  }

  // ---------- Cotação pelo WhatsApp ----------

  /** Monta a mensagem da cotação para um fornecedor, guarda no histórico e devolve o link do WhatsApp Web. */
  async quote(user: AuthUser, d: { supplierId: string; lines: { itemId: string; qty: number }[]; note?: string | null }, ctx: RequestCtx) {
    this.assertCan(user, 'create')
    const supplier = await this.supplier(user, d.supplierId)
    const phone = waPhone(supplier.phone)
    if (!phone) throw new BadRequestException(`Cadastre o WhatsApp do fornecedor ${supplier.name} para enviar a cotação.`)
    const ids = [...new Set((d.lines ?? []).map((l) => l.itemId))]
    if (!ids.length) throw new BadRequestException('Escolha as peças da cotação.')
    const items = await this.prisma.purchaseItem.findMany({ where: { id: { in: ids }, supplierId: supplier.id, tenantId: user.tenantId } })
    if (items.length !== ids.length) throw new BadRequestException('Algumas peças escolhidas não são deste fornecedor.')
    const qty = new Map(d.lines.map((l) => [l.itemId, Math.max(1, Math.min(100_000, Math.round(Number(l.qty) || 1)))]))
    const byId = new Map(items.map((i) => [i.id, i]))
    const lines = ids.map((id) => {
      const it = byId.get(id)!
      return { itemId: id, code: it.code, name: it.name, refs: it.refs, qty: qty.get(id) ?? 1, price: n(it.price) }
    })
    const tenant = await this.prisma.tenant.findUnique({ where: { id: user.tenantId }, select: { name: true } })
    const text = quoteText({ contactName: supplier.contactName, buyerName: user.name, company: tenant?.name ?? 'Usaparts', lines, note: clean(d.note, 500) })
    const q = await this.prisma.purchaseQuote.create({ data: { tenantId: user.tenantId, supplierId: supplier.id, items: lines as unknown as Prisma.InputJsonValue, text, createdById: user.id, createdByName: user.name.slice(0, 120) } })
    await this.audit.byUser(user, ctx, 'compras.cotacao.whatsapp', 'purchase_quote', q.id, { fornecedor: supplier.name, pecas: lines.length })
    return { id: q.id, text, link: waLink(phone, text) }
  }

  async quotes(user: AuthUser, supplierId?: string) {
    this.assertCan(user, 'view')
    const rows = await this.prisma.purchaseQuote.findMany({ where: { tenantId: user.tenantId, ...(supplierId ? { supplierId } : {}) }, orderBy: { createdAt: 'desc' }, take: 100, include: { supplier: { select: { id: true, name: true, phone: true } } } })
    return rows.map((q) => ({ ...q, link: q.supplier.phone ? waLink(q.supplier.phone, q.text) : null }))
  }
}

export interface SupplierInput {
  name?: string
  document?: string | null
  contactName?: string | null
  phone?: string | null
  email?: string | null
  city?: string | null
  notes?: string | null
  active?: boolean
}

