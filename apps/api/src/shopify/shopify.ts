// Loja internacional no Shopify alimentada pela Magazord, com o CRM no meio: os produtos copiados da Magazord
// (store_products) vão para o Shopify com título, descrição, fotos, SKU, peso, preço em dólar (regra configurável) e
// estoque. Funções puras (testadas em test/shopify.spec.ts); a conversa com a API fica em shopify.service.ts.

import { createHash } from 'node:crypto'

export type PriceMode = 'NAO_ENVIAR' | 'REGRA'
export type Rounding = 'CENTAVOS' | 'NOVENTA' | 'INTEIRO'

export interface ShopifySettings {
  enabled: boolean
  /** Endereço da loja no Shopify: algo.myshopify.com. */
  shop: string
  /** App do Dev Dashboard (client credentials) ou token de app antigo (shpat_). */
  clientId: string
  clientSecretEnc: string | null
  tokenEnc: string | null
  /** Preço: não mexer (fica o do Shopify) ou converter o preço da Magazord em dólar. */
  priceMode: PriceMode
  /** Reais por dólar (câmbio usado na conversão). */
  exchangeRate: number
  /** De onde vem o câmbio: PTAX de venda do Banco Central (todo dia útil, sozinho) ou o número digitado. */
  rateSource: 'PTAX' | 'MANUAL'
  /** Quando o câmbio foi informado (todos os preços são refeitos a partir dele). */
  exchangeRateAt: string | null
  /** Margem sobre o preço convertido, em %. Pode ser negativa (desconto). */
  markupPct: number
  rounding: Rounding
  /** Só estas marcas (vazio = todas). */
  brands: string[]
  /** Só produtos com estoque na Magazord. */
  onlyInStock: boolean
  /** Produto novo entra como rascunho (para revisar) ou já publicado. */
  newStatus: 'DRAFT' | 'ACTIVE'
  /** Fornecedor (vendor) no Shopify; vazio = a marca do produto. */
  vendor: string
  /** De quantos em quantos minutos o estoque e o preço são relidos da Magazord e enviados. */
  everyMin: number
  /** Local de estoque no Shopify (vazio = o primeiro ativo). */
  locationId: string
  /** Cadastro organizado pelo Gemini (título, descrição, linha, código original, SEO, tags). */
  aiEnabled: boolean
  /** Quem faz o cadastro: Gemini (gratuito, mais lento) ou Claude Haiku (pago, o mais barato do Claude). */
  aiProvider: 'gemini' | 'claude'
  /** Idioma dos textos que a IA escreve. */
  language: 'pt' | 'es' | 'en'
  /** Categoria da taxonomia do Shopify (ex.: Peças e acessórios para maquinaria pesada). */
  categoryId: string
  categoryName: string
  /** Coleções por marca (ex.: Caterpillar) e linha da marca (ex.: Elétrico - Caterpillar), criadas sozinhas. */
  collections: boolean
}

export const DEFAULT_SHOPIFY: ShopifySettings = {
  enabled: false,
  shop: '',
  clientId: '',
  clientSecretEnc: null,
  tokenEnc: null,
  priceMode: 'REGRA',
  exchangeRate: 0,
  rateSource: 'PTAX',
  exchangeRateAt: null,
  markupPct: 0,
  rounding: 'CENTAVOS',
  brands: [],
  onlyInStock: false,
  newStatus: 'DRAFT',
  vendor: '',
  everyMin: 60,
  locationId: '',
  aiEnabled: true,
  aiProvider: 'gemini',
  language: 'es',
  categoryId: '',
  categoryName: '',
  collections: true,
}

/** "Usaparts.myshopify.com", "https://usaparts.myshopify.com/admin" → "usaparts.myshopify.com"; outro domínio → null. */
export function cleanShop(input: string | null | undefined): string | null {
  const v = (input ?? '').trim().toLowerCase().replace(/^https?:\/\//, '').split(/[/?#]/)[0]!
  if (!v) return null
  const name = v.endsWith('.myshopify.com') ? v.slice(0, -'.myshopify.com'.length) : /^[a-z0-9][a-z0-9-]*$/.test(v) ? v : null
  return name && /^[a-z0-9][a-z0-9-]{0,60}$/.test(name) ? `${name}.myshopify.com` : null
}

/** Preço em dólar pela regra (R$ ÷ câmbio × (1 + margem)), arredondado; sem regra válida, null. */
export function usdPrice(brl: number | null | undefined, s: Pick<ShopifySettings, 'priceMode' | 'exchangeRate' | 'markupPct' | 'rounding'>): number | null {
  if (s.priceMode !== 'REGRA' || !brl || brl <= 0 || !(s.exchangeRate > 0)) return null
  const raw = (brl / s.exchangeRate) * (1 + (s.markupPct || 0) / 100)
  if (raw <= 0) return null
  if (s.rounding === 'INTEIRO') return Math.max(1, Math.round(raw))
  if (s.rounding === 'NOVENTA') return Math.max(0.9, Math.ceil(raw) - 0.1)
  return Math.round(raw * 100) / 100
}

/** Entra na loja internacional? Ativo na Magazord, marca escolhida (se houver filtro) e estoque (se exigido). */
export function selected(p: { active: boolean; brand: string | null; stock: number | null }, s: Pick<ShopifySettings, 'brands' | 'onlyInStock'>) {
  if (!p.active) return false
  if (s.onlyInStock && !(p.stock && p.stock > 0)) return false
  if (s.brands.length) {
    const b = norm(p.brand ?? '')
    if (!s.brands.some((x) => norm(x) === b)) return false
  }
  return true
}

const norm = (t: string) =>
  t
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .trim()
    .toLowerCase()

/** Endereço (handle) do produto no Shopify: nome + código, sem acento. */
export function handleOf(name: string, code: string) {
  const slug = (s: string) =>
    norm(s)
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
  return `${slug(name).slice(0, 80)}-${slug(code)}`.replace(/^-+/, '').slice(0, 120)
}

/** Descrição da Magazord vira HTML seguro: tira script, style, iframe, eventos (on...) e javascript:. */
export function safeHtml(html: string | null | undefined): string {
  if (!html) return ''
  return html
    .replace(/<(script|style|iframe|object|embed)[\s\S]*?<\/\1>/gi, '')
    .replace(/<(script|style|iframe|object|embed)[^>]*\/?>/gi, '')
    .replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(href|src)\s*=\s*(["'])\s*javascript:[^"']*\2/gi, '$1="#"')
    .trim()
    .slice(0, 60_000)
}

/** Fotos: só endereços https, sem repetir, a principal primeiro, no máximo 10. */
export function imageList(list: { url?: string | null; principal?: boolean | null }[] | null | undefined, fallback: string | null): string[] {
  const all = [...(list ?? [])].sort((a, b) => Number(!!b.principal) - Number(!!a.principal)).map((i) => i.url ?? '')
  if (fallback) all.push(fallback)
  const out: string[] = []
  for (const u of all) {
    if (!/^https:\/\/[^\s"'<>]+$/i.test(u) || out.includes(u)) continue
    out.push(u)
    if (out.length >= 10) break
  }
  return out
}

export interface ProductContent {
  title: string
  handle: string
  descriptionHtml: string
  vendor: string
  productType: string
  tags: string[]
  sku: string
  /** Preço em dólar (null = não mexe no preço do Shopify). */
  price: number | null
  compareAtPrice: number | null
  weightKg: number | null
  images: string[]
  seoTitle: string
  seoDescription: string
  categoryId: string | null
  /** Coleções (ids do Shopify); null = não mexe. */
  collections: string[] | null
}

export interface Enrichment {
  /** Do Gemini (null = sem IA: vai o cadastro da Magazord). */
  ai: { title: string; descriptionHtml: string; line: string; oem: string | null; models: string[]; seoTitle: string; seoDescription: string; tags: string[] } | null
  /** Linha: da IA ou da primeira categoria da Magazord. */
  line: string | null
  collections: string[] | null
}

export function contentOf(
  p: { code: string; name: string; brand: string | null; price: unknown; priceFrom: unknown; weightKg: unknown },
  detail: { description: string | null; images: string[] },
  s: ShopifySettings,
  e: Enrichment = { ai: null, line: null, collections: null },
): ProductContent {
  const price = usdPrice(num(p.price), s)
  const from = usdPrice(num(p.priceFrom), s)
  const weight = num(p.weightKg)
  const brand = brandName(p.brand)
  const title = (e.ai?.title || p.name).trim().slice(0, 255)
  const tags = [
    ...(brand ? [brand.toUpperCase()] : []),
    ...(brand && e.line ? [`${brand.toUpperCase()} > ${e.line}`] : []),
    ...(e.ai?.oem ? [e.ai.oem] : []),
    ...(e.ai?.models ?? []),
    ...(e.ai?.tags ?? []),
  ]
  return {
    title,
    handle: handleOf(p.name, p.code),
    descriptionHtml: safeHtml(e.ai?.descriptionHtml || detail.description),
    vendor: (s.vendor.trim() || brand || 'Usaparts').slice(0, 255),
    productType: (e.line ?? '').slice(0, 255),
    tags: uniqueTags(tags),
    sku: p.code,
    price,
    compareAtPrice: price !== null && from !== null && from > price ? from : null,
    weightKg: weight && weight > 0 ? weight : null,
    images: detail.images,
    seoTitle: (e.ai?.seoTitle || title).slice(0, 70),
    seoDescription: e.ai?.seoDescription ?? '',
    categoryId: s.categoryId || null,
    collections: e.collections,
  }
}

/** Marca com a grafia certa (o cadastro às vezes vem em CAIXA ALTA ou com erro de digitação). */
export function brandName(b: string | null | undefined): string | null {
  const v = (b ?? '').trim()
  if (!v) return null
  const fixed: Record<string, string> = { 'jhon deere': 'John Deere', 'john deere': 'John Deere', caterpilar: 'Caterpillar', catepillar: 'Caterpillar', caterpillar: 'Caterpillar', jcb: 'JCB', xcmg: 'XCMG', 'case new holland': 'Case New Holland', cnh: 'CNH' }
  const k = norm(v)
  if (fixed[k]) return fixed[k]
  return v === v.toUpperCase() && v.length > 4 ? v.toLowerCase().replace(/(^|[\s\-/])(\p{L})/gu, (_, sp: string, c: string) => sp + c.toUpperCase()) : v
}

/** Tags sem repetir (sem diferenciar maiúsculas), até 40 caracteres cada, no máximo 20. */
export function uniqueTags(list: string[]) {
  const seen = new Set<string>()
  const out: string[] = []
  for (const t of list.map((x) => x.replace(/,/g, ' ').trim().slice(0, 40)).filter(Boolean)) {
    const k = t.toLowerCase()
    if (seen.has(k)) continue
    seen.add(k)
    out.push(t)
    if (out.length >= 20) break
  }
  return out
}

/** Coleções do produto: a marca, a linha (todas as marcas) e a linha da marca (ex.: "Eléctrico - Caterpillar"). */
export function collectionTitles(brand: string | null, line: string | null) {
  const b = brandName(brand)
  if (!b) return []
  return line ? [b, line, `${line} - ${b}`] : [b]
}

const num = (v: unknown) => {
  if (v === null || v === undefined || v === '') return null
  const n = Number(typeof v === 'object' ? String(v) : v)
  return Number.isFinite(n) ? n : null
}

/** Resumo do conteúdo (sem o estoque, que vai separado): igual ao último enviado → não reenvia. */
export function hashOf(c: ProductContent) {
  return createHash('sha256').update(JSON.stringify(c)).digest('hex').slice(0, 32)
}

/** Estoque que vai para o Shopify: inteiro, nunca negativo. */
export const stockOf = (v: number | null | undefined) => Math.max(0, Math.trunc(v ?? 0))

/** Versão da Admin API (estável em 12/2026; sai uma por trimestre, com suporte de 12 meses). */
export const API_VERSION = '2026-10'

export const PRODUCT_SET = `mutation ($identifier: ProductSetIdentifiers, $input: ProductSetInput!) {
  productSet(synchronous: true, identifier: $identifier, input: $input) {
    product { id handle variants(first: 5) { nodes { id sku inventoryItem { id } } } }
    userErrors { field message code }
  }
}`

export const SET_QUANTITIES = `mutation ($input: InventorySetQuantitiesInput!, $key: String!) {
  inventorySetQuantities(input: $input) @idempotent(key: $key) {
    userErrors { code field message }
  }
}`

export const PUBLISH = `mutation ($id: ID!, $input: [PublicationInput!]!) {
  publishablePublish(id: $id, input: $input) { userErrors { field message } }
}`

export const FIND_SKU = `query ($q: String!) {
  productVariants(first: 10, query: $q) { nodes { id sku product { id } inventoryItem { id } } }
}`

export const SETUP = `query {
  shop { name currencyCode }
  locations(first: 50) { nodes { id name } }
  publications(first: 30) { nodes { id catalog { __typename title } } }
}`

export interface Ids {
  productId: string | null
  variantId: string | null
}

/**
 * Variáveis do productSet. Produto novo: status escolhido, coleções, tags e estoque inicial. Produto que já existe: não
 * mexe no status (quem despublicou à mão continua despublicado) nem nas coleções (as ajustadas no Shopify ficam).
 * Sem regra de preço, o preço não vai (fica o do Shopify).
 */
export function productSetVars(c: ProductContent, ids: Ids, o: { status: 'DRAFT' | 'ACTIVE'; locationId: string | null; stock: number }) {
  const isNew = !ids.productId
  const variant: Record<string, unknown> = {
    optionValues: [{ optionName: 'Title', name: 'Default Title' }],
    sku: c.sku,
    inventoryItem: { sku: c.sku, tracked: true, ...(c.weightKg ? { measurement: { weight: { value: c.weightKg, unit: 'KILOGRAMS' } } } : {}) },
  }
  if (ids.variantId) variant.id = ids.variantId
  if (c.price !== null) {
    variant.price = c.price.toFixed(2)
    variant.compareAtPrice = c.compareAtPrice !== null ? c.compareAtPrice.toFixed(2) : null
  }
  if (isNew && o.locationId) variant.inventoryQuantities = [{ locationId: o.locationId, name: 'available', quantity: o.stock }]
  const input: Record<string, unknown> = {
    title: c.title,
    descriptionHtml: c.descriptionHtml,
    vendor: c.vendor,
    productOptions: [{ name: 'Title', values: [{ name: 'Default Title' }] }],
    variants: [variant],
  }
  if (c.productType) input.productType = c.productType
  input.seo = { title: c.seoTitle, description: c.seoDescription }
  if (c.categoryId) input.category = c.categoryId
  // Coleções só no produto novo: depois quem organiza é a loja (mandar de novo substituiria as coleções ajustadas no Shopify).
  if (isNew && c.collections) input.collections = c.collections
  input.tags = c.tags
  if (c.images.length) input.files = c.images.map((u) => ({ originalSource: u, contentType: 'IMAGE', alt: c.title.slice(0, 120) }))
  if (isNew) Object.assign(input, { handle: c.handle, status: o.status })
  return { identifier: isNew ? { handle: c.handle } : { id: ids.productId }, input }
}

/** Erros do Shopify (userErrors) em uma frase. */
export function userErrorsText(errs: { field?: string[] | null; message?: string }[] | null | undefined) {
  return (errs ?? [])
    .map((e) => `${e.field?.length ? `${e.field.join('.')}: ` : ''}${e.message ?? ''}`)
    .filter(Boolean)
    .join('; ')
    .slice(0, 400)
}

/** Publicação da Loja Online (o título pode vir em português). */
export function onlineStorePublication(nodes: { id: string; catalog?: { title?: string | null } | null }[] | null | undefined) {
  return (nodes ?? []).find((n) => /online store|loja (virtual|on-?line)|tienda (en )?l[ií]nea/i.test(n.catalog?.title ?? ''))?.id ?? null
}

/**
 * Onde o produto precisa estar para aparecer no site: a Loja Online e os catálogos dos mercados (cada país/mercado
 * do Shopify Markets pode ter um catálogo próprio).
 */
export function sitePublications(nodes: { id: string; catalog?: { __typename?: string; title?: string | null } | null }[] | null | undefined): string[] {
  const list = nodes ?? []
  const online = onlineStorePublication(list)
  const markets = list.filter((n) => n.catalog?.__typename === 'MarketCatalog').map((n) => n.id)
  return [...new Set([...(online ? [online] : []), ...markets])]
}

export const LIST_PRODUCTS = `query ($after: String) {
  products(first: 100, after: $after) { nodes { id } pageInfo { hasNextPage endCursor } }
}`

export const DELETE_PRODUCT = `mutation ($id: ID!) {
  productDelete(input: { id: $id }) { deletedProductId userErrors { field message } }
}`

export const FIND_COLLECTION = `query ($handle: String!) {
  collectionByIdentifier(identifier: { handle: $handle }) { id }
}`

export const CREATE_COLLECTION = `mutation ($collection: CollectionCreateInput!) {
  collectionCreate(collection: $collection) { collection { id } userErrors { field message } }
}`

export const SEARCH_CATEGORIES = `query ($q: String!) {
  taxonomy { categories(first: 15, search: $q) { nodes { id fullName isLeaf } } }
}`

/** API pública do Banco Central (Olinda): fechamento PTAX do dólar num período (datas MM-DD-AAAA). */
export function ptaxUrl(now: Date) {
  const fmt = (d: Date) => `'${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}-${d.getUTCFullYear()}'`
  const from = new Date(now.getTime() - 10 * 86_400_000)
  return `https://olinda.bcb.gov.br/olinda/servico/PTAX/versao/v1/odata/CotacaoDolarPeriodo(dataInicial=@dataInicial,dataFinalCotacao=@dataFinalCotacao)?@dataInicial=${fmt(from)}&@dataFinalCotacao=${fmt(now)}&$format=json`
}

/** Último fechamento PTAX (venda) da resposta do BC: { rate, at (AAAA-MM-DDTHH:mm, horário de Brasília) }. */
export function lastPtax(body: unknown): { rate: number; at: string } | null {
  const list = (body as { value?: { cotacaoVenda?: unknown; dataHoraCotacao?: unknown }[] } | null)?.value
  if (!Array.isArray(list)) return null
  const ok = list
    .map((v) => ({ rate: Number(v.cotacaoVenda), at: typeof v.dataHoraCotacao === 'string' ? v.dataHoraCotacao.slice(0, 16).replace(' ', 'T') : '' }))
    .filter((v) => v.rate > 1 && v.rate < 50 && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v.at))
    .sort((a, b) => a.at.localeCompare(b.at))
  return ok.at(-1) ?? null
}
