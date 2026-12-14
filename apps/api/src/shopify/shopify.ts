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
}

export const DEFAULT_SHOPIFY: ShopifySettings = {
  enabled: false,
  shop: '',
  clientId: '',
  clientSecretEnc: null,
  tokenEnc: null,
  priceMode: 'NAO_ENVIAR',
  exchangeRate: 0,
  markupPct: 0,
  rounding: 'CENTAVOS',
  brands: [],
  onlyInStock: false,
  newStatus: 'DRAFT',
  vendor: '',
  everyMin: 60,
  locationId: '',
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
}

export function contentOf(
  p: { code: string; name: string; brand: string | null; price: unknown; priceFrom: unknown; weightKg: unknown },
  detail: { description: string | null; images: string[] },
  s: ShopifySettings,
): ProductContent {
  const price = usdPrice(num(p.price), s)
  const from = usdPrice(num(p.priceFrom), s)
  const weight = num(p.weightKg)
  return {
    title: p.name.trim().slice(0, 255),
    handle: handleOf(p.name, p.code),
    descriptionHtml: safeHtml(detail.description),
    vendor: (s.vendor.trim() || p.brand?.trim() || 'Usaparts').slice(0, 255),
    productType: '',
    tags: ['magazord', ...(p.brand ? [p.brand.trim()] : [])].slice(0, 10),
    sku: p.code,
    price,
    compareAtPrice: price !== null && from !== null && from > price ? from : null,
    weightKg: weight && weight > 0 ? weight : null,
    images: detail.images,
  }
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
