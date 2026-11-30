import { BadRequestException, Injectable, Logger, NotFoundException, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common'
import type { AuthUser } from '../common/types'
import type { Prisma } from '../generated/prisma/client'
import { MlError } from '../marketplaces/mercadolivre'
import { MercadoLivreService } from '../marketplaces/mercadolivre.service'
import { PrismaService } from '../prisma/prisma.service'
import { AssistMlService, mapLimit } from './assist-ml.service'
import { compareByCode, competitorCodes, erpCrossCodes, itemIdOf, ownCodes } from './concorrentes'
import { codeKey } from './texto'

/** Uma loja por vez; cada loja é relida uma vez por dia (o Mercado Livre limita as chamadas). */
const TICK_MS = 30 * 60_000
const DAY_MS = 86_400_000
const MAX_COMPETITORS = 20
/** Links colados de uma vez na aba de anúncios do concorrente. */
const MAX_PASTE = 200

interface MlItem {
  id: string
  title?: string
  permalink?: string
  price?: number
  status?: string
  shipping?: { free_shipping?: boolean }
  attributes?: { id?: string; name?: string; value_name?: string | null }[]
}

/**
 * Concorrentes do Mercado Livre: lojas informadas pelo link, com os anúncios relidos todo dia pela conexão oficial do
 * Mercado Livre, e a comparação de preço com os anúncios da Usaparts pelo código de referência.
 */
@Injectable()
export class ConcorrentesService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(ConcorrentesService.name)
  private timer: NodeJS.Timeout | null = null
  private running = false
  private readonly syncing = new Set<string>()

  constructor(
    private readonly prisma: PrismaService,
    private readonly ml: AssistMlService,
    private readonly mlConn: MercadoLivreService,
  ) {}

  onApplicationBootstrap() {
    this.timer = setInterval(() => void this.tick(), TICK_MS)
    this.timer.unref()
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer)
  }

  /** Lojas, a comparação (só os produtos com o mesmo código) e os números do topo. */
  async view(tenantId: string) {
    const competitors = await this.prisma.mlCompetitor.findMany({
      where: { tenantId },
      orderBy: { createdAt: 'asc' },
    })
    const own = await this.prisma.assistItem.findMany({
      where: { tenantId, status: 'active' },
      select: {
        id: true,
        title: true,
        price: true,
        permalink: true,
        sellerSku: true,
        partNumber: true,
        attributes: true,
      },
    })
    const rivals = await this.prisma.mlCompetitorItem.findMany({
      where: { tenantId, status: 'active' },
      select: {
        competitorId: true,
        itemId: true,
        title: true,
        price: true,
        previousPrice: true,
        priceChangedAt: true,
        permalink: true,
        freeShipping: true,
        codes: true,
        linkedOwnId: true,
      },
    })
    // Códigos equivalentes do ERP (referências da Tcar) pelo SKU do anúncio.
    const erp = await this.prisma.tcarProduct.findMany({ where: { tenantId }, select: { code: true, factoryCode: true, refs: true } }).catch(() => [])
    const erpBy = new Map(erp.map((p) => [p.code.trim().toUpperCase(), p]))
    const ownById = new Map(own.map((o) => [o.id, o]))
    const codesOf = (i: (typeof own)[number]) => [...new Set([...ownCodes(i), ...erpCrossCodes(i.sellerSku ? erpBy.get(i.sellerSku.trim().toUpperCase()) : null)])]
    const num = (v: unknown) => (v == null ? null : Number(v))
    const rows = compareByCode(
      own
        .map((i) => ({
          id: i.id,
          title: i.title,
          price: num(i.price),
          permalink: i.permalink,
          codes: codesOf(i),
        }))
        .filter((i) => i.codes.length),
      rivals.map(({ linkedOwnId, ...r }) => ({
        ...r,
        // Ligado à mão a um anúncio da loja: entra com os códigos desse anúncio.
        codes: linkedOwnId && ownById.get(linkedOwnId) ? [...new Set([...r.codes, ...codesOf(ownById.get(linkedOwnId)!)])] : r.codes,
        price: num(r.price),
        previousPrice: num(r.previousPrice),
      })),
    )
    return {
      competitors: competitors.map((c) => ({
        ...c,
        syncing: this.syncing.has(c.id),
      })),
      ownItems: own.length,
      rows: rows.slice(0, 1000),
      totals: {
        matched: rows.length,
        cheaper: rows.filter((r) => r.cheaper).length,
        dropped: rows.filter((r) => r.offers.some((o) => o.dropped)).length,
      },
    }
  }

  /** Nova loja pelo link (página da loja, perfil ou um anúncio dela). Lê os anúncios em segundo plano. */
  async add(user: AuthUser, input: string) {
    if (!(await this.mlConn.config(user.tenantId)).refreshTokenEnc) throw new BadRequestException('Conecte o Mercado Livre em Configurações › Marketplaces antes de comparar com concorrentes.')
    if (
      (await this.prisma.mlCompetitor.count({
        where: { tenantId: user.tenantId },
      })) >= MAX_COMPETITORS
    )
      throw new BadRequestException(`Limite de ${MAX_COMPETITORS} lojas: tire uma da lista antes de incluir outra.`)
    let store
    try {
      store = await this.ml.resolveStore(user.tenantId, input)
    } catch (e) {
      throw new BadRequestException((e as Error).message)
    }
    if (store.is_connected_account) throw new BadRequestException('Este link é da própria loja da empresa.')
    const data = {
      input: store.input ?? input,
      nickname: store.nickname ?? null,
      officialStoreId: store.official_store_id ?? null,
      permalink: store.permalink ?? null,
      activeItems: store.active_items ?? null,
    }
    const c = await this.prisma.mlCompetitor.upsert({
      where: {
        tenantId_sellerId: {
          tenantId: user.tenantId,
          sellerId: store.seller_id!,
        },
      },
      create: {
        tenantId: user.tenantId,
        sellerId: store.seller_id!,
        createdByName: user.name,
        ...data,
      },
      update: data,
    })
    void this.sync(c.id)
    return { competitor: c }
  }

  /**
   * Liga à mão um anúncio do concorrente a um anúncio da loja (a mesma peça com outro código, que a comparação por
   * código não acha). A loja do concorrente entra na lista, se ainda não estiver.
   */
  async link(user: AuthUser, rivalInput: string, ownInput: string) {
    const rivalId = itemIdOf(rivalInput)
    const ownId = itemIdOf(ownInput)
    if (!rivalId) throw new BadRequestException(/\/up\/ML[A-Z]U\d/i.test(rivalInput) ? 'Esse link é da página do produto (MLBU), sem o número do anúncio. Abra o anúncio do concorrente nessa página (clique no vendedor ou no preço) e copie o link que tem o número MLB.' : 'Cole o link do anúncio do concorrente (com o número MLB).')
    if (!ownId) throw new BadRequestException('Cole o link ou o número MLB do seu anúncio.')
    const own = await this.prisma.assistItem.findFirst({ where: { tenantId: user.tenantId, id: ownId }, select: { id: true } })
    if (!own) throw new BadRequestException('Esse anúncio não é da sua loja (ou ainda não foi lido do Mercado Livre).')
    const read = await this.readRival(user.tenantId, rivalId)
    const it = read.item
    if (!it?.seller_id) throw new BadRequestException(`O Mercado Livre não liberou a leitura do anúncio ${rivalId}${read.why ? ` (${read.why})` : ''}. Confira o link.`)
    let comp = await this.prisma.mlCompetitor.findUnique({ where: { tenantId_sellerId: { tenantId: user.tenantId, sellerId: String(it.seller_id) } } })
    if (!comp) comp = (await this.add(user, rivalId)).competitor
    const now = new Date()
    const data = { title: it.title ?? null, permalink: it.permalink ?? null, price: it.price ?? null, status: it.status ?? 'active', freeShipping: !!it.shipping?.free_shipping, codes: competitorCodes(it.attributes, it.title), syncedAt: now, linkedOwnId: own.id }
    await this.prisma.mlCompetitorItem.upsert({ where: { competitorId_itemId: { competitorId: comp.id, itemId: it.id } }, create: { tenantId: user.tenantId, competitorId: comp.id, itemId: it.id, ...data }, update: data })
    return { ok: true, competitor: comp.nickname ?? comp.sellerId, title: it.title ?? null }
  }

  /**
   * Anúncios do concorrente colados pelo link (vários de uma vez, um por linha): lê cada um no Mercado Livre, inclui a
   * loja se ainda não estiver e marca como acompanhado (relido todo dia, com histórico de preço).
   */
  async addItems(user: AuthUser, text: string) {
    const ids = [...new Set(text.split(/[\s,;]+/).map((t) => t.trim()).filter(Boolean).map(itemIdOf).filter((x): x is string => !!x))].slice(0, MAX_PASTE)
    if (!ids.length) throw new BadRequestException('Nenhum link de anúncio com o número MLB. Cole os links dos anúncios do concorrente, um por linha.')
    const own = new Set((await this.prisma.assistItem.findMany({ where: { tenantId: user.tenantId, id: { in: ids } }, select: { id: true } })).map((x) => x.id))
    const failed: { id: string; reason: string }[] = ids.filter((id) => own.has(id)).map((id) => ({ id, reason: 'é um anúncio da sua loja' }))
    const now = new Date()
    let added = 0
    const stores = new Set<string>()
    const todo = ids.filter((id) => !own.has(id))
    for (let i = 0; i < todo.length; i += 20) {
      const batch = todo.slice(i, i + 20)
      const res = await this.ml.get<{ code: number; body?: MlItem & { seller_id?: number } }[]>(user.tenantId, '/items', { ids: batch.join(','), attributes: 'id,title,permalink,price,status,shipping,attributes,seller_id' }).catch(() => null)
      if (!res) {
        failed.push(...batch.map((id) => ({ id, reason: 'o Mercado Livre não respondeu' })))
        continue
      }
      for (const id of batch) {
        const r = res.find((x) => x.body?.id === id) ?? res[batch.indexOf(id)]
        let it = r?.code === 200 ? r.body : undefined
        let why: string | null = r ? `código ${r.code}` : null
        // A leitura em lote recusou: tenta o anúncio sozinho (o Mercado Livre às vezes libera um e não o lote).
        if (!it?.seller_id) {
          const one = await this.readRival(user.tenantId, id, true)
          it = one.item
          why = one.why ?? why
        }
        if (!it?.seller_id) {
          failed.push({ id, reason: `o Mercado Livre não libera a leitura${why ? ` (${why})` : ''}` })
          continue
        }
        let comp = await this.prisma.mlCompetitor.findUnique({ where: { tenantId_sellerId: { tenantId: user.tenantId, sellerId: String(it.seller_id) } } })
        if (!comp) {
          try {
            comp = (await this.add(user, it.id)).competitor
          } catch (e) {
            failed.push({ id, reason: (e as Error).message })
            continue
          }
        }
        stores.add(comp.nickname ?? comp.sellerId)
        const data = { title: it.title ?? null, permalink: it.permalink ?? null, price: it.price ?? null, status: it.status ?? 'active', freeShipping: !!it.shipping?.free_shipping, codes: competitorCodes(it.attributes, it.title), syncedAt: now, followed: true }
        await this.prisma.mlCompetitorItem.upsert({ where: { competitorId_itemId: { competitorId: comp.id, itemId: it.id } }, create: { tenantId: user.tenantId, competitorId: comp.id, itemId: it.id, ...data }, update: data })
        added++
      }
    }
    return { added, failed, stores: [...stores] }
  }

  /**
   * Lê um anúncio de outra loja: primeiro pela leitura em lote (/items?ids=), depois sozinho (/items/MLB...). Devolve o
   * motivo da recusa (código do Mercado Livre) para aparecer na tela e no log.
   */
  private async readRival(tenantId: string, id: string, singleOnly = false): Promise<{ item?: MlItem & { seller_id?: number }; why: string | null }> {
    let why: string | null = null
    if (!singleOnly) {
      const res = await this.ml.get<{ code: number; body?: MlItem & { seller_id?: number } }[]>(tenantId, '/items', { ids: id, attributes: 'id,title,permalink,price,status,shipping,attributes,seller_id' }).catch((e: unknown) => {
        why = (e as Error).message.slice(0, 120)
        return null
      })
      if (res?.[0]?.code === 200 && res[0].body?.seller_id) return { item: res[0].body, why: null }
      if (res?.[0]) why = `código ${res[0].code}`
    }
    try {
      const it = await this.ml.get<MlItem & { seller_id?: number }>(tenantId, `/items/${encodeURIComponent(id)}`, {})
      if (it?.seller_id) return { item: it, why: null }
    } catch (e) {
      const st = e instanceof MlError && e.status ? `código ${e.status}` : (e as Error).message.slice(0, 120)
      why = why ? `${why}; sozinho: ${st}` : st
    }
    // Última tentativa: a leitura pública do anúncio (sem a conta), que o Mercado Livre às vezes libera.
    try {
      const res = await fetch(`https://api.mercadolibre.com/items/${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(10_000) })
      if (res.ok) {
        const it = (await res.json()) as MlItem & { seller_id?: number }
        if (it?.seller_id) return { item: it, why: null }
      }
      why = `${why ? `${why}; ` : ''}pública: código ${res.status}`
    } catch (e) {
      why = `${why ? `${why}; ` : ''}pública: ${(e as Error).message.slice(0, 80)}`
    }
    this.logger.warn(`Concorrente: leitura do anúncio ${id} recusada (${why ?? 'sem resposta'})`)
    return { why }
  }

  /** Anúncios dos concorrentes já lidos, com busca por código de referência, nome ou MLB e filtro por loja. */
  async listItems(tenantId: string, q: { busca?: string; loja?: string; acompanhados?: boolean; pagina?: number }) {
    const busca = (q.busca ?? '').trim().slice(0, 80)
    const key = codeKey(busca)
    const where: Prisma.MlCompetitorItemWhereInput = {
      tenantId,
      ...(q.loja ? { competitorId: q.loja } : {}),
      ...(q.acompanhados ? { followed: true } : {}),
      ...(busca
        ? { OR: [{ title: { contains: busca, mode: 'insensitive' } }, { itemId: { contains: busca.toUpperCase().replace(/[^A-Z0-9]/g, '') } }, ...(key.length >= 3 ? [{ codes: { has: key } }] : [])] }
        : {}),
    }
    const page = Math.max(1, Math.min(500, q.pagina ?? 1))
    const [total, rows] = await Promise.all([
      this.prisma.mlCompetitorItem.count({ where }),
      this.prisma.mlCompetitorItem.findMany({
        where,
        orderBy: [{ followed: 'desc' }, { title: 'asc' }],
        skip: (page - 1) * 100,
        take: 100,
        select: { id: true, itemId: true, title: true, permalink: true, price: true, previousPrice: true, priceChangedAt: true, freeShipping: true, status: true, codes: true, followed: true, linkedOwnId: true, syncedAt: true, competitor: { select: { id: true, nickname: true, sellerId: true } } },
      }),
    ])
    return {
      total,
      page,
      items: rows.map((r) => ({ ...r, price: r.price === null ? null : Number(r.price), previousPrice: r.previousPrice === null ? null : Number(r.previousPrice), store: r.competitor.nickname ?? r.competitor.sellerId, competitorId: r.competitor.id, competitor: undefined })),
    }
  }

  /** Liga ou desliga o acompanhamento de um anúncio do concorrente. */
  async follow(tenantId: string, id: string, on: boolean) {
    const r = await this.prisma.mlCompetitorItem.updateMany({ where: { id, tenantId }, data: { followed: on } })
    if (!r.count) throw new NotFoundException()
    return { ok: true, followed: on }
  }

  /** Desfaz a ligação feita à mão. */
  async unlink(tenantId: string, itemId: string) {
    await this.prisma.mlCompetitorItem.updateMany({ where: { tenantId, itemId }, data: { linkedOwnId: null } })
    return { ok: true }
  }

  async remove(tenantId: string, id: string) {
    const r = await this.prisma.mlCompetitor.deleteMany({
      where: { id, tenantId },
    })
    if (!r.count) throw new NotFoundException()
    return { ok: true }
  }

  async refresh(tenantId: string, id: string) {
    const c = await this.prisma.mlCompetitor.findFirst({
      where: { id, tenantId },
    })
    if (!c) throw new NotFoundException()
    void this.sync(c.id)
    return { started: true }
  }

  /** A cada 30 minutos: relê a loja mais antiga que passou de um dia sem leitura (uma por vez). */
  async tick() {
    if (this.running) return
    this.running = true
    try {
      const due = await this.prisma.mlCompetitor.findMany({
        where: {
          OR: [{ lastSyncAt: null }, { lastSyncAt: { lt: new Date(Date.now() - DAY_MS) } }],
        },
        orderBy: { lastSyncAt: { sort: 'asc', nulls: 'first' } },
        take: 3,
        select: { id: true },
      })
      for (const d of due) await this.sync(d.id)
    } catch (err) {
      this.logger.warn(`Concorrentes: ${(err as Error).message}`)
    } finally {
      this.running = false
    }
  }

  /**
   * Anúncios da loja concorrente pelos produtos do catálogo do Mercado Livre que a nossa loja também vende: para cada
   * produto, os anúncios dele (de todos os vendedores), ficando os da loja concorrente. Preço vem da própria lista do
   * produto, e os códigos são os do nosso anúncio do mesmo produto (é o mesmo produto do catálogo).
   */
  private async itemsByCatalog(tenantId: string, sellerId: string): Promise<{ id: string; title: string | null; permalink: string | null; price: number | null; freeShipping: boolean; codes: string[] }[]> {
    const own = await this.prisma.assistItem.findMany({ where: { tenantId, status: 'active' }, select: { id: true, title: true, sellerSku: true, partNumber: true, attributes: true } })
    const ownById = new Map(own.map((o) => [o.id, o]))
    const batches: string[][] = []
    for (let i = 0; i < own.length; i += 20) batches.push(own.slice(i, i + 20).map((o) => o.id))
    const products = new Map<string, string>()
    await mapLimit(batches, 3, async (batch) => {
      const res = await this.ml.get<{ code: number; body?: { id?: string; catalog_product_id?: string | null } }[]>(tenantId, '/items', { ids: batch.join(','), attributes: 'id,catalog_product_id' }).catch(() => [])
      for (const r of res ?? []) if (r.code === 200 && r.body?.catalog_product_id && r.body.id) products.set(r.body.catalog_product_id, r.body.id)
    })
    const found = new Map<string, { id: string; title: string | null; permalink: string | null; price: number | null; freeShipping: boolean; codes: string[] }>()
    let failed = 0
    await mapLimit([...products], 3, async ([pid, ownId]) => {
      const page = await this.ml.get<{ results?: { item_id?: string; seller_id?: number; price?: number; shipping?: { free_shipping?: boolean } }[] }>(tenantId, `/products/${pid}/items`, { limit: 100 }).catch(() => {
        failed++
        return null
      })
      const mine = ownById.get(ownId)
      for (const r of page?.results ?? []) {
        if (!r.item_id || String(r.seller_id ?? '') !== sellerId) continue
        found.set(r.item_id, {
          id: r.item_id,
          title: mine?.title ?? null,
          permalink: `https://produto.mercadolivre.com.br/${r.item_id.replace(/^([A-Z]{3})(\d+)$/, '$1-$2')}`,
          price: typeof r.price === 'number' ? r.price : null,
          freeShipping: !!r.shipping?.free_shipping,
          codes: mine ? ownCodes(mine) : [],
        })
      }
    })
    this.logger.log(`Concorrente ${sellerId}: ${found.size} anúncio(s) em ${products.size} produto(s) do catálogo da sua loja (${failed} consulta(s) recusada(s)).`)
    this.catalogStats = { products: products.size, failed }
    return [...found.values()]
  }

  private catalogStats = { products: 0, failed: 0 }

  /** Lê os anúncios ativos da loja (até 1.000, o limite da busca do Mercado Livre) e guarda preço e códigos. */
  async sync(id: string) {
    if (this.syncing.has(id)) return
    this.syncing.add(id)
    const c = await this.prisma.mlCompetitor.findUnique({ where: { id } })
    try {
      if (!c) return
      const now = new Date()
      // Dia de Brasília (UTC−3) para o histórico de preço.
      const day = new Date(`${new Date(now.getTime() - 3 * 3_600_000).toISOString().slice(0, 10)}T00:00:00Z`)
      let read = 0
      let withCode = 0
      const seen = new Set<string>()
      const store = async (it: { id: string; title: string | null; permalink: string | null; price: number | null; status: string | null; freeShipping: boolean; codes: string[] }) => {
        read++
        if (it.codes.length) withCode++
        seen.add(it.id)
        const old = await this.prisma.mlCompetitorItem.findUnique({ where: { competitorId_itemId: { competitorId: c.id, itemId: it.id } }, select: { price: true } })
        const changed = old?.price != null && it.price != null && Number(old.price) !== it.price
        const data = { title: it.title, permalink: it.permalink, price: it.price, status: it.status, freeShipping: it.freeShipping, codes: it.codes, syncedAt: now, ...(changed ? { previousPrice: old.price, priceChangedAt: now } : {}) }
        await this.prisma.mlCompetitorItem.upsert({ where: { competitorId_itemId: { competitorId: c.id, itemId: it.id } }, create: { tenantId: c.tenantId, competitorId: c.id, itemId: it.id, ...data }, update: data })
        // Histórico de preço por dia (Marketplaces › Planejamento); falha aqui não atrapalha a leitura da loja.
        if (it.price != null)
          await this.prisma.mlCompetitorPriceDay
            .upsert({ where: { competitorId_itemId_date: { competitorId: c.id, itemId: it.id, date: day } }, create: { tenantId: c.tenantId, competitorId: c.id, itemId: it.id, date: day, price: it.price }, update: { price: it.price } })
            .catch((e: unknown) => this.logger.warn(`Histórico de preço ${it.id}: ${(e as Error).message}`))
      }
      // 1) Busca dos anúncios do vendedor e leitura de cada um. O Mercado Livre pode fechar a busca (403) ou a leitura
      //    de anúncios de outras lojas: aí vale o caminho 2.
      let refused: string | null = null
      const ids = await this.ml
        .listStoreItemIds(c.tenantId, { seller_id: c.sellerId, site_id: 'MLB', official_store_id: c.officialStoreId })
        .catch((err: unknown) => {
          if (!(err instanceof MlError) || err.status !== 403) throw err
          refused = 'busca'
          return [] as string[]
        })
      const batches: string[][] = []
      for (let i = 0; i < ids.length; i += 20) batches.push(ids.slice(i, i + 20))
      const codesSeen = new Set<number>()
      await mapLimit(batches, 2, async (batch) => {
        const res = await this.ml.get<{ code: number; body?: MlItem }[]>(c.tenantId, '/items', { ids: batch.join(','), attributes: 'id,title,permalink,price,status,shipping,attributes' })
        for (const r of res ?? []) {
          if (r.code !== 200 || !r.body) {
            codesSeen.add(r.code)
            continue
          }
          const it = r.body
          await store({ id: it.id, title: it.title ?? null, permalink: it.permalink ?? null, price: it.price ?? null, status: it.status ?? null, freeShipping: !!it.shipping?.free_shipping, codes: competitorCodes(it.attributes, it.title) })
        }
      })
      if (ids.length && !read) refused = `leitura (código ${[...codesSeen].join(', ') || '?'})`
      // 2) Produtos do catálogo que a nossa loja também vende.
      let viaCatalog = false
      if (!read) {
        viaCatalog = true
        for (const it of await this.itemsByCatalog(c.tenantId, c.sellerId)) await store({ ...it, status: 'active' })
      }
      // Anúncio que saiu da busca (pausado ou encerrado): deixa de entrar na comparação.
      // Anúncios ligados à mão que a leitura não trouxe: relê um a um (preço e situação).
      const linked = await this.prisma.mlCompetitorItem.findMany({ where: { competitorId: c.id, OR: [{ linkedOwnId: { not: null } }, { followed: true }], itemId: { notIn: [...seen] } }, select: { itemId: true } })
      for (let i = 0; i < linked.length; i += 20) {
        const res = await this.ml.get<{ code: number; body?: MlItem }[]>(c.tenantId, '/items', { ids: linked.slice(i, i + 20).map((x) => x.itemId).join(','), attributes: 'id,title,permalink,price,status,shipping,attributes' }).catch(() => [])
        for (const r of res ?? []) if (r.code === 200 && r.body) await store({ id: r.body.id, title: r.body.title ?? null, permalink: r.body.permalink ?? null, price: r.body.price ?? null, status: r.body.status ?? null, freeShipping: !!r.body.shipping?.free_shipping, codes: competitorCodes(r.body.attributes, r.body.title) })
      }
      // Só marca como pausado/encerrado quando a busca da loja funcionou: com a busca recusada, "não visto" não quer
      // dizer que o anúncio saiu (a tela mostrava anúncios ativos como encerrados).
      if (!refused && ids.length)
        await this.prisma.mlCompetitorItem.updateMany({
          where: { competitorId: c.id, itemId: { notIn: [...seen] }, linkedOwnId: null, followed: false },
          data: { status: 'inactive' },
        })
      await this.prisma.mlCompetitor.update({
        where: { id: c.id },
        data: {
          itemsRead: read,
          itemsWithCode: withCode,
          lastSyncAt: now,
          lastError: read
            ? null
            : viaCatalog
              ? `O Mercado Livre não libera ${refused ? `a ${refused}` : 'a lista'} de anúncios de outras lojas. Pelos produtos do catálogo que a sua loja vende (${this.catalogStats.products}${this.catalogStats.failed ? `, ${this.catalogStats.failed} consulta(s) recusada(s)` : ''}), nenhum anúncio desta loja foi encontrado.`
              : 'O Mercado Livre não listou anúncios ativos desta loja.',
        },
      })
    } catch (err) {
      const msg = (err as Error).message.slice(0, 300)
      this.logger.warn(`Concorrente ${c?.nickname ?? id}: ${msg}`)
      if (c)
        await this.prisma.mlCompetitor
          .update({
            where: { id: c.id },
            data: { lastError: msg, lastSyncAt: new Date() },
          })
          .catch(() => undefined)
    } finally {
      this.syncing.delete(id)
    }
  }
}
