import { randomUUID } from 'node:crypto'
import { Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common'
import { GEMINI_MODELS, SECRET_KEY } from '../assistente/constantes'
import { decrypt } from '../common/crypto'
import { MagazordService } from '../integracoes/magazord.service'
import { geminiGrounded } from '../mercado/ia'
import { aiWrite } from '../prospeccao/ia'
import { PrismaService } from '../prisma/prisma.service'
import { SettingsService } from '../settings/settings.service'
import {
  API_VERSION,
  collectionTitles,
  CREATE_COLLECTION,
  type Enrichment,
  FIND_COLLECTION,
  handleOf,
  SEARCH_CATEGORIES,
  contentOf,
  DEFAULT_SHOPIFY,
  DELETE_PRODUCT,
  LIST_PRODUCTS,
  FIND_SKU,
  hashOf,
  lastPtax,
  ptaxUrl,
  imageList,
  onlineStorePublication,
  PRODUCT_SET,
  productSetVars,
  PUBLISH,
  selected,
  SET_QUANTITIES,
  SETUP,
  sitePublications,
  type ShopifySettings,
  stockOf,
  userErrorsText,
  usdPrice,
  safeHtml,
  uniqueTags,
} from './shopify'
import { aiPrompt, keepOnlyKnown, lineIn, parseAi, type SourceProduct, sourceHash } from './shopify-ia'

export interface ShopifyState {
  running: boolean
  lastRunAt: string | null
  lastOkAt: string | null
  lastError: string | null
  /** Última rodada: produtos criados, atualizados, estoques enviados e com erro. */
  created: number
  updated: number
  stocks: number
  errors: number
  publicationId: string | null
  /** Limpeza da loja (apagar todos os produtos do Shopify para recadastrar pela Magazord). */
  purging: boolean
  purged: number
  purgeError: string | null
  /** Produtos novos esperando o cadastro da IA. */
  waiting: number
  aiWarning: string | null
  /** Cadastros feitos e falhos pelo Gemini na última rodada. */
  aiDone: number
  aiFailed: number
  /** Produtos publicados na Loja Online na última rodada. */
  published: number
}

const DEFAULT_STATE: ShopifyState = { running: false, lastRunAt: null, lastOkAt: null, lastError: null, created: 0, updated: 0, stocks: 0, errors: 0, publicationId: null, purging: false, purged: 0, purgeError: null, waiting: 0, aiWarning: null, aiDone: 0, aiFailed: 0, published: 0 }

/** Roda a cada 5 min; cada empresa só sincroniza quando passou o intervalo dela (everyMin). */
const TICK_MS = 5 * 60_000
/** Descrição e fotos relidas da Magazord a cada 7 dias (e na primeira vez), no máximo tantas por rodada. */
const DETAIL_DAYS = 7
const DETAILS_PER_RUN = 300
/** Produtos criados ou atualizados por rodada (o resto fica para a próxima). */
const PRODUCTS_PER_RUN = 300
/** Cadastros feitos pelo Gemini por rodada (o plano gratuito tem limite por minuto e por dia). */
const AI_PER_RUN = 60
/** Produtos publicados na Loja Online por rodada. */
const PUBLISH_PER_RUN = 400
/** Claude mais barato (decisão: IA paga sempre no Haiku). */
const CLAUDE_MODEL = 'claude-haiku-5-5'
/** Intervalo entre cadastros pelo Gemini (o plano gratuito limita as chamadas por minuto). */
const AI_PAUSE_MS = 6_000

export class ShopifyError extends Error {}

@Injectable()
export class ShopifyService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger('Shopify')
  private timer: NodeJS.Timeout | null = null
  private readonly running = new Set<string>()
  /** Token do client credentials (vale 24 h), só em memória. */
  private readonly tokens = new Map<string, { token: string; until: number }>()

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly magazord: MagazordService,
  ) {}

  async onApplicationBootstrap() {
    for (const row of await this.prisma.tenantSetting.findMany({ where: { key: 'shopify_state' } })) {
      const v = row.value as Partial<ShopifyState>
      if (v.running || v.purging) await this.saveState(row.tenantId, { running: false, purging: false })
    }
    this.timer = setInterval(() => void this.tick(), TICK_MS)
    this.timer.unref()
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer)
  }

  async config(tenantId: string): Promise<ShopifySettings> {
    return { ...DEFAULT_SHOPIFY, ...(await this.settings.get(tenantId, 'shopify', DEFAULT_SHOPIFY)) }
  }

  async save(tenantId: string, s: ShopifySettings) {
    this.tokens.delete(tenantId)
    await this.settings.set(tenantId, 'shopify', s)
  }

  async state(tenantId: string): Promise<ShopifyState> {
    return { ...DEFAULT_STATE, ...(await this.settings.get(tenantId, 'shopify_state', DEFAULT_STATE)) }
  }

  private async saveState(tenantId: string, patch: Partial<ShopifyState>) {
    await this.settings.set(tenantId, 'shopify_state', { ...(await this.state(tenantId)), ...patch })
  }

  // ---------- API ----------

  /** Token antigo (app criado no admin, não vence) ou client credentials do app do Dev Dashboard (vale 24 h). */
  private async token(tenantId: string, s: ShopifySettings) {
    if (s.tokenEnc) return decrypt(s.tokenEnc)
    const cached = this.tokens.get(tenantId)
    if (cached && cached.until > Date.now()) return cached.token
    if (!s.shop || !s.clientId || !s.clientSecretEnc) throw new ShopifyError('Informe a loja, o Client ID e o Client secret do app do Shopify.')
    let res: Response
    try {
      res = await fetch(`https://${s.shop}/admin/oauth/access_token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        body: new URLSearchParams({ grant_type: 'client_credentials', client_id: s.clientId, client_secret: decrypt(s.clientSecretEnc) }).toString(),
        signal: AbortSignal.timeout(20_000),
        redirect: 'error',
      })
    } catch {
      throw new ShopifyError('O Shopify não respondeu ao pedir o acesso. Confira o endereço da loja (algo.myshopify.com).')
    }
    const data = (await res.json().catch(() => null)) as { access_token?: string; expires_in?: number; error?: string; error_description?: string } | null
    if (!res.ok || !data?.access_token) {
      const code = data?.error ?? String(res.status)
      const hint =
        code === 'shop_not_permitted'
          ? 'o app precisa ser da mesma organização da loja no Dev Dashboard.'
          : code === 'app_not_installed'
            ? 'instale o app na loja (Dev Dashboard › app › Instalar).'
            : code === 'application_cannot_be_found' || res.status === 401
              ? 'Client ID ou Client secret errados.'
              : (data?.error_description ?? 'confira os dados do app.')
      throw new ShopifyError(`O Shopify recusou o acesso (${code}): ${hint}`)
    }
    const ttl = Math.max(60, (data.expires_in ?? 86_400) - 300) * 1000
    this.tokens.set(tenantId, { token: data.access_token, until: Date.now() + ttl })
    return data.access_token
  }

  private async gql<T>(tenantId: string, s: ShopifySettings, query: string, variables: Record<string, unknown> = {}, attempt = 0): Promise<T> {
    const token = await this.token(tenantId, s)
    let res: Response
    try {
      res = await fetch(`https://${s.shop}/admin/api/${API_VERSION}/graphql.json`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': token },
        body: JSON.stringify({ query, variables }),
        signal: AbortSignal.timeout(120_000),
        redirect: 'error',
      })
    } catch {
      // Falha de rede ou demora (ex.: produto com muitas fotos): tenta de novo antes de desistir da rodada.
      if (attempt < 2) {
        await wait(5_000 * (attempt + 1))
        return this.gql(tenantId, s, query, variables, attempt + 1)
      }
      throw new ShopifyError('O Shopify não respondeu (3 tentativas). A próxima rodada continua de onde parou.')
    }
    if (res.status === 401) this.tokens.delete(tenantId)
    const body = (await res.json().catch(() => null)) as {
      data?: T
      errors?: { message?: string; extensions?: { code?: string } }[] | string
      extensions?: { cost?: { throttleStatus?: { currentlyAvailable?: number; restoreRate?: number } } }
    } | null
    const throttled = res.status === 429 || (Array.isArray(body?.errors) && body.errors.some((e) => e.extensions?.code === 'THROTTLED'))
    if (throttled && attempt < 5) {
      await wait(2_000 * (attempt + 1))
      return this.gql(tenantId, s, query, variables, attempt + 1)
    }
    if (!res.ok || body?.errors) {
      const msg = typeof body?.errors === 'string' ? body.errors : Array.isArray(body?.errors) ? body.errors.map((e) => e.message).join('; ') : `HTTP ${res.status}`
      if (res.status === 401 || res.status === 403) throw new ShopifyError(`O Shopify negou a chamada (${res.status}). Confira se o app tem as permissões write_products, write_inventory, read_locations e write_publications. ${msg}`.slice(0, 400))
      throw new ShopifyError(`Shopify: ${msg}`.slice(0, 400))
    }
    // Perto do limite de pontos: espera o balde encher um pouco.
    const t = body?.extensions?.cost?.throttleStatus
    if (t && (t.currentlyAvailable ?? 1000) < 300) await wait(Math.ceil((300 - (t.currentlyAvailable ?? 0)) / Math.max(1, t.restoreRate ?? 50)) * 1000)
    return body!.data as T
  }

  /** Botão "Testar conexão": nome da loja, moeda, locais de estoque e a publicação da Loja Online. */
  async test(tenantId: string) {
    const s = await this.config(tenantId)
    const d = await this.gql<{ shop: { name: string; currencyCode: string }; locations: { nodes: { id: string; name: string }[] }; publications: { nodes: { id: string; catalog?: { title?: string | null } | null }[] } }>(tenantId, s, SETUP)
    const publicationId = onlineStorePublication(d.publications.nodes)
    await this.saveState(tenantId, { publicationId })
    return { shop: d.shop.name, currency: d.shop.currencyCode, locations: d.locations.nodes, onlineStore: !!publicationId }
  }

  // ---------- Sincronização ----------

  /** Último fechamento PTAX (venda) do Banco Central; guardado 1 hora. */
  private ptaxCache: { at: number; value: { rate: number; at: string } } | null = null
  async ptax(force = false) {
    if (!force && this.ptaxCache && Date.now() - this.ptaxCache.at < 3_600_000) return this.ptaxCache.value
    let res: Response
    try {
      res = await fetch(ptaxUrl(new Date()), { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(20_000) })
    } catch {
      throw new ShopifyError('O site do Banco Central não respondeu. Tente de novo em alguns minutos.')
    }
    const value = lastPtax(await res.json().catch(() => null))
    if (!res.ok || !value) throw new ShopifyError('O Banco Central não devolveu a cotação PTAX.')
    this.ptaxCache = { at: Date.now(), value }
    return value
  }

  /** Câmbio automático: PTAX mais nova que a salva → atualiza (os preços são refeitos na rodada). */
  private async refreshRate(tenantId: string, s: ShopifySettings): Promise<ShopifySettings> {
    if (s.rateSource !== 'PTAX') return s
    try {
      const p = await this.ptax()
      if (s.exchangeRate === p.rate && s.exchangeRateAt === p.at) return s
      const next = { ...s, exchangeRate: p.rate, exchangeRateAt: p.at }
      await this.settings.set(tenantId, 'shopify', next)
      this.logger.log(`Shopify: câmbio atualizado pela PTAX de ${p.at}: R$ ${p.rate}`)
      return next
    } catch (err) {
      this.logger.warn(`Shopify: PTAX não lida (segue com o câmbio salvo): ${(err as Error).message}`)
      return s
    }
  }

  async tick() {
    for (const row of await this.prisma.tenantSetting.findMany({ where: { key: 'shopify' } })) {
      const s = { ...DEFAULT_SHOPIFY, ...(row.value as Partial<ShopifySettings>) }
      if (!s.enabled) continue
      const st = await this.state(row.tenantId)
      if (st.lastRunAt && Date.now() - Date.parse(st.lastRunAt) < s.everyMin * 60_000) continue
      await this.sync(row.tenantId).catch(() => undefined)
    }
  }

  /** Uma rodada: relê a Magazord, cria e atualiza os produtos que mudaram e envia o estoque. */
  async sync(tenantId: string) {
    if (this.running.has(tenantId)) return { started: false }
    const s = await this.config(tenantId)
    if (!s.enabled) return { started: false }
    this.running.add(tenantId)
    await this.saveState(tenantId, { running: true, lastRunAt: new Date().toISOString() })
    try {
      const totals = await this.run(tenantId, s)
      await this.saveState(tenantId, { running: false, lastOkAt: new Date().toISOString(), lastError: null, ...totals })
      return { started: true }
    } catch (err) {
      const msg = (err as Error).message.slice(0, 500)
      this.logger.warn(`Shopify: sincronização falhou: ${msg}`)
      await this.saveState(tenantId, { running: false, lastError: msg })
      throw err
    } finally {
      this.running.delete(tenantId)
    }
  }

  private async run(tenantId: string, given: ShopifySettings) {
    const s = await this.refreshRate(tenantId, given)
    await this.magazord.quickProducts(tenantId).catch((e: unknown) => this.logger.warn(`Shopify: cópia rápida da Magazord falhou (segue com a última cópia): ${(e as Error).message}`))
    const setup = await this.gql<{ locations: { nodes: { id: string }[] }; publications: { nodes: { id: string; catalog?: { __typename?: string; title?: string | null } | null }[] } }>(tenantId, s, SETUP)
    const locationId = s.locationId || setup.locations.nodes[0]?.id || null
    if (!locationId) throw new ShopifyError('A loja Shopify não tem nenhum local de estoque ativo.')
    const publicationId = onlineStorePublication(setup.publications.nodes)
    const sitePubs = sitePublications(setup.publications.nodes)
    await this.saveState(tenantId, { publicationId })
    let published = 0

    const products = await this.prisma.storeProduct.findMany({ where: { tenantId }, include: { shopify: true }, orderBy: { name: 'asc' } })
    let created = 0
    let updated = 0
    let details = 0
    let aiCalls = 0
    let waiting = 0
    let aiOk = 0
    /** Claude (pago) aguenta bem mais por rodada que o Gemini gratuito. */
    const aiLimit = s.aiProvider === 'claude' ? 300 : AI_PER_RUN
    let aiFail = 0
    let lastAiError: string | null = null
    /** Chave do Gemini (undefined = ainda não lida; null = não tem ou foi recusada). */
    let aiKey: string | null | undefined
    let errors = 0
    const stockQueue: { inventoryItemId: string; quantity: number; linkId: string }[] = []

    for (const p of products) {
      const link = p.shopify
      const wanted = selected(p, s)
      // Fora da loja internacional (inativo, outra marca, sem estoque): o que já foi criado fica com estoque zero.
      if (!wanted) {
        if (link?.inventoryItemId && link.stockSent !== 0) stockQueue.push({ inventoryItemId: link.inventoryItemId, quantity: 0, linkId: link.id })
        continue
      }
      if (created + updated >= PRODUCTS_PER_RUN) continue
      try {
        let row = link ?? (await this.prisma.shopifyProduct.create({ data: { tenantId, storeProductId: p.id } }))
        // Descrição e fotos completas: na primeira vez e a cada 7 dias, aos poucos.
        const stale = !row.detailAt || Date.now() - row.detailAt.getTime() > DETAIL_DAYS * 86_400_000
        if (stale && details < DETAILS_PER_RUN) {
          details++
          const d = await this.magazord.productDetail(tenantId, p.code).catch(() => null)
          row = await this.prisma.shopifyProduct.update({
            where: { id: row.id },
            data: { detailAt: new Date(), ...(d ? { description: d.description, images: imageList(d.images, null), categories: d.categories, attributes: d.attributes } : {}) },
          })
        }
        // Produto novo só vai com a descrição e as fotos lidas (senão espera a próxima rodada).
        if (!row.shopifyProductId && !row.detailAt) continue
        // Cadastro com o Gemini: na primeira vez e quando o cadastro da Magazord (ou o idioma) muda, aos poucos.
        const source: SourceProduct = { code: p.code, name: p.name, brand: p.brand, categories: (row.categories as string[] | null) ?? [], attributes: (row.attributes as { name: string; value: string }[] | null) ?? [], description: row.description }
        const srcHash = sourceHash(source, s.language)
        if (s.aiEnabled && row.detailAt && row.aiHash !== srcHash && aiCalls < aiLimit) {
          aiCalls++
          const key = aiKey === undefined ? (aiKey = await this.aiKeyOf(tenantId, s.aiProvider)) : aiKey
          if (key) {
            try {
              const text = s.aiProvider === 'claude' ? await aiWrite('claude', key, CLAUDE_MODEL, [], aiPrompt(source, s.language)) : (await geminiGrounded(key, GEMINI_MODELS, aiPrompt(source, s.language), [], { search: false, timeoutMs: 90_000, maxTries: 3 })).text
              const parsed = parseAi(text)
              if (!parsed) throw new Error('a IA não devolveu o cadastro no formato esperado')
              row = await this.prisma.shopifyProduct.update({ where: { id: row.id }, data: { ai: keepOnlyKnown(parsed, source) as object, aiHash: srcHash, aiAt: new Date(), aiError: null } })
              aiOk++
            } catch (err) {
              const msg = (err as Error).message.slice(0, 300)
              aiFail++
              lastAiError = msg
              // Chave recusada: para de chamar nesta rodada.
              if (/recusou a chave|authentication|invalid x-api-key|401|credit balance/i.test(msg)) aiKey = null
              // Cota do plano gratuito acabou: para nesta rodada (continua na próxima ou no dia seguinte).
              if (/cota|quota|resource[_ ]exhausted|rate limit|429/i.test(msg)) aiCalls = aiLimit
              // Sem aiHash: tenta de novo na próxima rodada.
              row = await this.prisma.shopifyProduct.update({ where: { id: row.id }, data: { aiHash: null, aiAt: new Date(), aiError: msg } })
            }
            // Ritmo do plano gratuito do Gemini (poucas chamadas por minuto).
            if (aiCalls < aiLimit) await wait(s.aiProvider === 'claude' ? 500 : AI_PAUSE_MS)
          }
        }
        // Produto novo com a IA ligada espera o cadastro da IA: a loja é em espanhol (ou inglês) e o cadastro da Magazord
        // é em português. Só a loja em português aceita o cadastro da Magazord como está.
        const ai = s.aiEnabled ? ((row.ai as Enrichment['ai']) ?? null) : null
        if (!row.shopifyProductId && s.aiEnabled && !ai && (s.language !== 'pt' || (aiKey !== null && !row.aiAt))) {
          waiting++
          continue
        }
        const line = lineIn(ai?.line ?? source.categories[0] ?? null, s.language)
        // Coleções só para produto novo: nas atualizações não mexe (nem recria coleção apagada no Shopify).
        const collections = s.collections && !row.shopifyProductId ? await this.collectionIds(tenantId, s, collectionTitles(p.brand, line), publicationId) : null
        const images = imageList(((row.images as string[] | null) ?? []).map((url) => ({ url })), p.image)
        const content = contentOf(p, { description: row.description, images }, s, { ai, line, collections })
        const hash = hashOf(content)
        const stock = stockOf(p.stock)
        let ids = { productId: row.shopifyProductId, variantId: row.variantId, inventoryItemId: row.inventoryItemId }
        // Ainda sem vínculo: procura pelo SKU (produto cadastrado à mão no Shopify), para não duplicar.
        if (!ids.productId) {
          const found = await this.gql<{ productVariants: { nodes: { id: string; sku: string | null; product: { id: string }; inventoryItem: { id: string } | null }[] } }>(tenantId, s, FIND_SKU, { q: `sku:${JSON.stringify(p.code)}` })
          const hit = found.productVariants.nodes.find((v) => (v.sku ?? '').trim().toLowerCase() === p.code.trim().toLowerCase())
          if (hit) ids = { productId: hit.product.id, variantId: hit.id, inventoryItemId: hit.inventoryItem?.id ?? null }
        }
        if (!ids.productId || hash !== row.contentHash) {
          const isNew = !ids.productId
          const vars = productSetVars(content, ids, { status: s.newStatus, locationId, stock })
          const r = await this.gql<{ productSet: { product: { id: string; variants: { nodes: { id: string; sku: string | null; inventoryItem: { id: string } | null }[] } } | null; userErrors: { field?: string[]; message?: string }[] } }>(tenantId, s, PRODUCT_SET, vars)
          if (r.productSet.userErrors.length || !r.productSet.product) throw new ShopifyError(userErrorsText(r.productSet.userErrors) || 'O Shopify não devolveu o produto.')
          const v = r.productSet.product.variants.nodes[0]
          ids = { productId: r.productSet.product.id, variantId: v?.id ?? ids.variantId, inventoryItemId: v?.inventoryItem?.id ?? ids.inventoryItemId }
          if (isNew) created++
          else updated++
          row = await this.prisma.shopifyProduct.update({
            where: { id: row.id },
            data: {
              shopifyProductId: ids.productId,
              variantId: ids.variantId,
              inventoryItemId: ids.inventoryItemId,
              contentHash: hash,
              priceSent: content.price,
              // Produto criado agora já foi com o estoque.
              ...(isNew ? { stockSent: stock } : {}),
              syncedAt: new Date(),
              error: null,
              errorAt: null,
            },
          })
        }
        // Na Loja Online e nos catálogos dos mercados (uma vez por produto): sem isso o produto ativo não aparece no site.
        if (row.shopifyProductId && !row.publishedAt && sitePubs.length && published < PUBLISH_PER_RUN) {
          const pub = await this.gql<{ publishablePublish: { userErrors: { field?: string[]; message?: string }[] } }>(tenantId, s, PUBLISH, { id: row.shopifyProductId, input: sitePubs.map((publicationId) => ({ publicationId })) })
          if (pub.publishablePublish.userErrors.length) throw new ShopifyError(`Não publicado na Loja Online: ${userErrorsText(pub.publishablePublish.userErrors)}`)
          row = await this.prisma.shopifyProduct.update({ where: { id: row.id }, data: { publishedAt: new Date() } })
          published++
        }
        if (row.inventoryItemId && row.stockSent !== stock) stockQueue.push({ inventoryItemId: row.inventoryItemId, quantity: stock, linkId: row.id })
      } catch (err) {
        errors++
        const msg = (err as Error).message.slice(0, 500)
        if (link) await this.prisma.shopifyProduct.update({ where: { id: link.id }, data: { error: msg, errorAt: new Date() } })
        else await this.prisma.shopifyProduct.updateMany({ where: { storeProductId: p.id }, data: { error: msg, errorAt: new Date() } })
        // Erro de acesso ou do Shopify fora do ar: para a rodada (os outros dariam o mesmo erro).
        if (/negou a chamada|recusou o acesso|não respondeu/.test(msg)) throw err
      }
    }

    // Estoque: até 100 por chamada; a Magazord é a dona do número.
    let stocks = 0
    for (let i = 0; i < stockQueue.length; i += 100) {
      const part = stockQueue.slice(i, i + 100)
      const r = await this.gql<{ inventorySetQuantities: { userErrors: { field?: string[]; message?: string }[] } }>(tenantId, s, SET_QUANTITIES, {
        input: { name: 'available', reason: 'correction', referenceDocumentUri: 'crm://magazord/estoque', quantities: part.map((q) => ({ inventoryItemId: q.inventoryItemId, locationId, quantity: q.quantity, changeFromQuantity: null })) },
        key: randomUUID(),
      })
      if (r.inventorySetQuantities.userErrors.length) {
        errors += part.length
        const msg = `Estoque não enviado: ${userErrorsText(r.inventorySetQuantities.userErrors)}`
        await this.prisma.shopifyProduct.updateMany({ where: { id: { in: part.map((q) => q.linkId) } }, data: { error: msg, errorAt: new Date() } })
        continue
      }
      for (const q of part) await this.prisma.shopifyProduct.update({ where: { id: q.linkId }, data: { stockSent: q.quantity } })
      stocks += part.length
    }
    // Produtos esperando o cadastro da IA sem chave do Gemini: avisa na tela.
    const aiWarning =
      waiting && aiKey === null
        ? `${waiting} produtos esperando o cadastro em espanhol: cadastre a chave do ${s.aiProvider === 'claude' ? 'Claude (Anthropic)' : 'Gemini'} em Marketplaces › Assistente ML › Configurações.`
        : aiFail && !aiOk && lastAiError
          ? `A IA (${s.aiProvider === 'claude' ? 'Claude' : 'Gemini'}) não fez nenhum cadastro nesta rodada (${aiFail} tentativas). Último erro: ${lastAiError}`
          : null
    return { created, updated, stocks, errors, waiting, aiWarning, aiDone: aiOk, aiFailed: aiFail, published }
  }

  /** Chave da IA escolhida, cadastrada no Assistente ML (Gemini também pode ser a do e-mail marketing). */
  private async aiKeyOf(tenantId: string, provider: 'gemini' | 'claude'): Promise<string | null> {
    const read = (enc: string | null | undefined) => {
      try {
        return enc ? decrypt(enc) : null
      } catch {
        return null
      }
    }
    if (provider === 'claude') return read((await this.settings.get<{ enc?: string }>(tenantId, SECRET_KEY('claude'), {})).enc)
    return read((await this.settings.get<{ enc?: string }>(tenantId, SECRET_KEY('gemini'), {})).enc) ?? read((await this.settings.get<{ apiKeyEnc?: string | null }>(tenantId, 'email_ia', {})).apiKeyEnc)
  }

  /**
   * Kit (Kits e Combos) como produto da loja internacional: título e descrição em espanhol, preço em dólar pela regra
   * da loja (a partir do preço do kit em reais), estoque = kits que dá para montar, fotos (capa + peças). Cria ou atualiza
   * pelo SKU do kit e publica na Loja Online. Devolve o id do produto no Shopify.
   */
  async upsertKit(tenantId: string, k: { productId: string | null; sku: string; title: string; descriptionHtml: string; priceBrl: number | null; stock: number; images: string[]; tags: string[] }) {
    const s = await this.refreshRate(tenantId, await this.config(tenantId))
    if (!s.enabled) throw new ShopifyError('Ligue a loja internacional em Configurações › Shopify.')
    const setup = await this.gql<{ locations: { nodes: { id: string }[] }; publications: { nodes: { id: string; catalog?: { __typename?: string; title?: string | null } | null }[] } }>(tenantId, s, SETUP)
    const locationId = s.locationId || setup.locations.nodes[0]?.id || null
    const content = {
      title: k.title.slice(0, 255),
      handle: handleOf(k.title, k.sku),
      descriptionHtml: safeHtml(k.descriptionHtml),
      vendor: (s.vendor.trim() || 'Usaparts').slice(0, 255),
      productType: 'Kit',
      tags: uniqueTags(['KIT', ...k.tags]),
      sku: k.sku,
      price: usdPrice(k.priceBrl, s),
      compareAtPrice: null,
      weightKg: null,
      images: k.images.slice(0, 20),
      seoTitle: k.title.slice(0, 70),
      seoDescription: '',
      categoryId: s.categoryId || null,
      collections: null,
    }
    let ids = { productId: k.productId, variantId: null as string | null, inventoryItemId: null as string | null }
    if (!ids.productId) {
      const found = await this.gql<{ productVariants: { nodes: { id: string; sku: string | null; product: { id: string }; inventoryItem: { id: string } | null }[] } }>(tenantId, s, FIND_SKU, { q: `sku:${JSON.stringify(k.sku)}` })
      const hit = found.productVariants.nodes.find((v) => (v.sku ?? '').trim().toLowerCase() === k.sku.trim().toLowerCase())
      if (hit) ids = { productId: hit.product.id, variantId: hit.id, inventoryItemId: hit.inventoryItem?.id ?? null }
    }
    const isNew = !ids.productId
    const r = await this.gql<{ productSet: { product: { id: string; variants: { nodes: { id: string; inventoryItem: { id: string } | null }[] } } | null; userErrors: { field?: string[]; message?: string }[] } }>(tenantId, s, PRODUCT_SET, productSetVars(content, ids, { status: s.newStatus, locationId, stock: k.stock }))
    if (r.productSet.userErrors.length || !r.productSet.product) throw new ShopifyError(userErrorsText(r.productSet.userErrors) || 'O Shopify não devolveu o produto.')
    const productId = r.productSet.product.id
    const inventoryItemId = r.productSet.product.variants.nodes[0]?.inventoryItem?.id ?? ids.inventoryItemId
    // Produto que já existia: o estoque vai à parte (o productSet só manda o estoque no produto novo).
    if (!isNew && inventoryItemId && locationId) {
      await this.gql(tenantId, s, SET_QUANTITIES, { input: { name: 'available', reason: 'correction', referenceDocumentUri: 'crm://kits/estoque', quantities: [{ inventoryItemId, locationId, quantity: k.stock, changeFromQuantity: null }] }, key: randomUUID() })
    }
    const sitePubs = sitePublications(setup.publications.nodes)
    if (isNew && sitePubs.length) await this.gql(tenantId, s, PUBLISH, { id: productId, input: sitePubs.map((publicationId) => ({ publicationId })) })
    return { productId, priceUsd: content.price }
  }

  /** Chave da IA para os textos dos kits (Claude pago ou Gemini gratuito). */
  aiKey(tenantId: string, provider: 'gemini' | 'claude') {
    return this.aiKeyOf(tenantId, provider)
  }

  /** Ids das coleções pelo título: procura pelo endereço (handle) e cria (publicada na Loja Online) se não existir. */
  private readonly collectionCache = new Map<string, string>()
  private async collectionIds(tenantId: string, s: ShopifySettings, titles: string[], publicationId: string | null) {
    const ids: string[] = []
    for (const title of titles) {
      const handle = handleOf(title, '').replace(/-+$/, '')
      const cacheKey = `${tenantId}:${handle}`
      let id = this.collectionCache.get(cacheKey)
      if (!id) {
        const found = await this.gql<{ collectionByIdentifier: { id: string } | null }>(tenantId, s, FIND_COLLECTION, { handle })
        id = found.collectionByIdentifier?.id
        if (!id) {
          const r = await this.gql<{ collectionCreate: { collection: { id: string } | null; userErrors: { field?: string[]; message?: string }[] } }>(tenantId, s, CREATE_COLLECTION, { collection: { title, handle } })
          if (!r.collectionCreate.collection) throw new ShopifyError(`Coleção "${title}" não criada: ${userErrorsText(r.collectionCreate.userErrors)}`)
          id = r.collectionCreate.collection.id
          if (publicationId) await this.gql(tenantId, s, PUBLISH, { id, input: [{ publicationId }] }).catch(() => undefined)
        }
        this.collectionCache.set(cacheKey, id)
      }
      ids.push(id)
    }
    return ids
  }

  /** Busca na taxonomia do Shopify (para escolher a categoria dos produtos). */
  async searchCategories(tenantId: string, q: string) {
    const s = await this.config(tenantId)
    const r = await this.gql<{ taxonomy: { categories: { nodes: { id: string; fullName: string; isLeaf: boolean }[] } } }>(tenantId, s, SEARCH_CATEGORIES, { q })
    return r.taxonomy.categories.nodes
  }

  /**
   * Apaga TODOS os produtos da loja Shopify (não tem volta) e zera os vínculos, para a próxima rodada recadastrar tudo
   * pela Magazord. Roda em segundo plano, com a sincronização desligada até terminar.
   */
  async purge(tenantId: string) {
    const s = await this.config(tenantId)
    if (!s.shop) throw new ShopifyError('Configure a loja antes.')
    if (this.running.has(tenantId)) throw new ShopifyError('Uma sincronização está rodando. Espere terminar.')
    this.running.add(tenantId)
    await this.saveState(tenantId, { purging: true, purged: 0, purgeError: null })
    void (async () => {
      let purged = 0
      try {
        for (let round = 0; round < 2000; round++) {
          const page = await this.gql<{ products: { nodes: { id: string }[]; pageInfo: { hasNextPage: boolean } } }>(tenantId, s, LIST_PRODUCTS, { after: null })
          if (!page.products.nodes.length) break
          for (const n of page.products.nodes) {
            const r = await this.gql<{ productDelete: { deletedProductId: string | null; userErrors: { field?: string[]; message?: string }[] } }>(tenantId, s, DELETE_PRODUCT, { id: n.id })
            if (r.productDelete.userErrors.length) throw new ShopifyError(`Produto não apagado: ${userErrorsText(r.productDelete.userErrors)}`)
            purged++
          }
          await this.saveState(tenantId, { purged })
        }
        await this.prisma.shopifyProduct.deleteMany({ where: { tenantId } })
        await this.saveState(tenantId, { purging: false, purged, lastRunAt: null })
        this.logger.log(`Shopify: ${purged} produtos apagados; a próxima rodada recadastra pela Magazord.`)
      } catch (err) {
        await this.saveState(tenantId, { purging: false, purged, purgeError: (err as Error).message.slice(0, 400) })
      } finally {
        this.running.delete(tenantId)
      }
    })()
  }

  /** Preços em dólar pela regra salva, dos produtos que vão para a loja (os 300 primeiros por nome). */
  async pricePreview(tenantId: string) {
    const s = await this.config(tenantId)
    const rows = await this.prisma.storeProduct.findMany({
      where: { tenantId, active: true },
      orderBy: { name: 'asc' },
      select: { code: true, name: true, brand: true, stock: true, active: true, price: true, priceFrom: true, shopify: { select: { priceSent: true } } },
    })
    const list = rows.filter((p) => selected(p, s))
    return {
      total: list.length,
      exchangeRate: s.exchangeRate,
      exchangeRateAt: s.exchangeRateAt,
      items: list.slice(0, 300).map((p) => ({
        code: p.code,
        name: p.name,
        brl: p.price === null ? null : Number(p.price),
        usd: usdPrice(p.price === null ? null : Number(p.price), s),
        sent: p.shopify?.priceSent === null || p.shopify?.priceSent === undefined ? null : Number(p.shopify.priceSent),
      })),
    }
  }

  /** Resumo para a tela: quantos produtos estão na loja, pendentes e com erro (os erros mais recentes). */
  async overview(tenantId: string) {
    const s = await this.config(tenantId)
    const [linked, withError, all, errorsList] = await Promise.all([
      this.prisma.shopifyProduct.count({ where: { tenantId, shopifyProductId: { not: null } } }),
      this.prisma.shopifyProduct.count({ where: { tenantId, error: { not: null } } }),
      this.prisma.storeProduct.findMany({ where: { tenantId, active: true }, select: { active: true, brand: true, stock: true } }),
      this.prisma.shopifyProduct.findMany({
        where: { tenantId, error: { not: null } },
        orderBy: { errorAt: 'desc' },
        take: 50,
        select: { error: true, errorAt: true, product: { select: { code: true, name: true } } },
      }),
    ])
    const wanted = all.filter((p) => selected(p, s)).length
    return { wanted, linked, withError, errors: errorsList.map((e) => ({ code: e.product.code, name: e.product.name, error: e.error, at: e.errorAt })) }
  }
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
