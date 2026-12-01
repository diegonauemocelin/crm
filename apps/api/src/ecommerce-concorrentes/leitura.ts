// Preço dos concorrentes do e-commerce: leitura das lojas virtuais de outros sites. Só o que o site publica para ser
// lido: a vitrine aberta do WooCommerce (Store API), o mapa do site (sitemap) e o preço marcado nas páginas de produto
// (o mesmo que o Google lê). Respeita o robots.txt e não contorna bloqueio (Cloudflare etc.). Funções puras, testadas em
// test/ecommerce-concorrentes.spec.ts.
import { codeKey, extractCodes } from '../assistente/texto'

export type SitePlatform = 'WOOCOMMERCE' | 'SITEMAP' | 'BLOQUEADO'

/** Endereço digitado → origem do site (https://dominio). Lança Error com mensagem em português. */
export function siteOrigin(raw: string) {
  let t = raw.trim()
  if (!t) throw new Error('Informe o endereço do site do concorrente.')
  if (!/^[a-z]+:\/\//i.test(t)) t = `https://${t}`
  let u: URL
  try {
    u = new URL(t)
  } catch {
    throw new Error('Endereço inválido. Use, por exemplo, https://loja-concorrente.com.br')
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('Use um endereço http:// ou https://.')
  if (!u.hostname.includes('.') || u.username || u.password) throw new Error('Endereço inválido.')
  return `https://${u.hostname.toLowerCase()}`
}

/** Plataforma pelo HTML da página inicial (só informativo na tela). */
export function platformName(html: string) {
  const h = html.toLowerCase()
  const known: [RegExp, string][] = [
    [/woocommerce/, 'WooCommerce'],
    [/magazord/, 'Magazord'],
    [/tiendanube|nuvemshop/, 'Nuvemshop'],
    [/vtex/, 'VTEX'],
    [/cdn\.shopify|shopify\.com/, 'Shopify'],
    [/simplo7/, 'Simplo7'],
    [/tray\b|traycdn|tcdn\.com\.br/, 'Tray'],
    [/lojaintegrada/, 'Loja Integrada'],
    [/magento/, 'Magento'],
  ]
  return known.find(([re]) => re.test(h))?.[1] ?? null
}

/** Página de bloqueio do Cloudflare (ou parecida): o site não quer leitura automática. */
export const isBlockPage = (status: number, html: string) => status === 403 || status === 429 || /attention required!? \| cloudflare|you have been blocked|cf-chl-|just a moment\.\.\./i.test(html.slice(0, 20_000))

interface RobotsRule {
  allow: boolean
  path: string
}

/** Regras do robots.txt para o nosso robô (o grupo "User-agent: *"). */
export function robotsRules(txt: string): RobotsRule[] {
  const rules: RobotsRule[] = []
  let agents: string[] = []
  let inRules = false
  for (const line of txt.split(/\r?\n/)) {
    const l = line.replace(/#.*$/, '').trim()
    const m = /^([a-z-]+)\s*:\s*(.*)$/i.exec(l)
    if (!m) continue
    const key = m[1]!.toLowerCase()
    const val = m[2]!.trim()
    if (key === 'user-agent') {
      if (inRules) {
        agents = []
        inRules = false
      }
      agents.push(val.toLowerCase())
    } else if (key === 'allow' || key === 'disallow') {
      inRules = true
      if (agents.includes('*') && (val || key === 'allow')) rules.push({ allow: key === 'allow', path: val || '/' })
    }
  }
  return rules
}

/** O robots.txt permite ler este caminho? A regra mais longa vence; empate fica com Allow. */
export function robotsAllows(rules: RobotsRule[], path: string) {
  let best: RobotsRule | null = null
  for (const r of rules) {
    const re = new RegExp(`^${r.path.replace(/[.+?^{}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\\\$$/, '$')}`)
    if (!re.test(path)) continue
    if (!best || r.path.length > best.path.length || (r.path.length === best.path.length && r.allow)) best = r
  }
  return !best || best.allow
}

/** Endereços dos sitemaps citados no robots.txt. */
export const robotsSitemaps = (txt: string) => [...txt.matchAll(/^\s*sitemap\s*:\s*(\S+)/gim)].map((m) => m[1]!)

/** Sitemap (índice ou lista): os sitemaps filhos e as páginas. */
export function sitemapLocs(xml: string) {
  const locs = [...xml.matchAll(/<loc>\s*(?:<!\[CDATA\[)?\s*([^<\]\s]+)\s*(?:\]\]>)?\s*<\/loc>/gi)].map((m) => m[1]!.replace(/&amp;/g, '&'))
  const isIndex = /<sitemapindex/i.test(xml)
  return { sitemaps: isIndex ? locs : [], urls: isIndex ? [] : locs }
}

/** Sitemap de produtos (pelo nome): os de categoria, blog e páginas institucionais ficam de fora. */
export const productSitemap = (url: string) => !/(categor|blog|institucional|landing|marca|brand|page[s-]?|post|tag|news|noticia)/i.test(url)

const num = (v: unknown) => {
  if (typeof v === 'number') return Number.isFinite(v) && v > 0 ? Math.round(v * 100) / 100 : null
  const s = String(v ?? '').trim()
  if (!s) return null
  // "1.234,56" (BR) ou "1234.56"
  const n = /,\d{1,2}$/.test(s) ? Number(s.replace(/\./g, '').replace(',', '.')) : Number(s.replace(/,/g, ''))
  return Number.isFinite(n) && n > 0 && n < 10_000_000 ? Math.round(n * 100) / 100 : null
}
const html2text = (s: string) =>
  s
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCharCode(Number(d)))
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#039;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim()

export interface PageProduct {
  name: string | null
  sku: string | null
  price: number | null
  inStock: boolean | null
}

/** Produto marcado na página (JSON-LD do schema.org, microdados itemprop ou as metas og/product). */
export function parseProductPage(html: string): PageProduct | null {
  const out: PageProduct = { name: null, sku: null, price: null, inStock: null }
  const stock = (a: unknown) => (typeof a === 'string' ? (/instock|in_stock|preorder|limitedavailability/i.test(a) ? true : /outofstock|soldout|discontinued/i.test(a) ? false : null) : null)
  for (const m of html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    let data: unknown
    try {
      data = JSON.parse(m[1]!.trim())
    } catch {
      continue
    }
    const list: unknown[] = Array.isArray(data) ? data : (data as { '@graph'?: unknown[] })?.['@graph'] ?? [data]
    for (const x of list) {
      const p = x as Record<string, unknown>
      const type = p?.['@type']
      if (!(type === 'Product' || (Array.isArray(type) && type.includes('Product')))) continue
      const offers = (Array.isArray(p.offers) ? p.offers[0] : p.offers) as Record<string, unknown> | undefined
      out.name = out.name ?? (typeof p.name === 'string' ? html2text(p.name) : null)
      out.sku = out.sku ?? (p.sku || p.mpn ? String(p.sku || p.mpn).trim() : null)
      out.price = out.price ?? num(offers?.price ?? offers?.lowPrice ?? (offers?.priceSpecification as Record<string, unknown> | undefined)?.price)
      out.inStock = out.inStock ?? stock(offers?.availability)
    }
  }
  const meta = (re: RegExp) => html2text(re.exec(html)?.[1] ?? '') || null
  out.price = out.price ?? num(meta(/itemprop=["']price["'][^>]*content=["']([^"']+)/i)) ?? num(meta(/content=["']([^"']+)["'][^>]*itemprop=["']price["']/i)) ?? num(meta(/property=["'](?:product|og):price:amount["'][^>]*content=["']([^"']+)/i))
  out.sku = out.sku ?? meta(/itemprop=["']sku["'][^>]*content=["']([^"']+)/i)
  out.name = out.name ?? meta(/property=["']og:title["'][^>]*content=["']([^"']+)/i) ?? meta(/<title>([^<]+)<\/title>/i)
  if (out.inStock === null) out.inStock = stock(meta(/itemprop=["']availability["'][^>]*(?:content|href)=["']([^"']+)/i))
  return out.price !== null ? out : null
}

export interface WooProduct {
  url: string
  name: string
  sku: string | null
  price: number | null
  inStock: boolean | null
}

/** Produtos da vitrine aberta do WooCommerce (/wp-json/wc/store/v1/products). */
export function parseWooProducts(json: unknown): WooProduct[] {
  if (!Array.isArray(json)) return []
  return json
    .map((p: Record<string, unknown>) => {
      const prices = (p.prices ?? {}) as Record<string, unknown>
      const minor = Number(prices.currency_minor_unit ?? 2)
      const raw = Number(prices.price)
      return {
        url: String(p.permalink ?? ''),
        name: html2text(String(p.name ?? '')),
        sku: p.sku ? String(p.sku).trim() : null,
        price: Number.isFinite(raw) && raw > 0 ? Math.round((raw / 10 ** minor) * 100) / 100 : null,
        inStock: typeof p.is_in_stock === 'boolean' ? p.is_in_stock : null,
      }
    })
    .filter((p) => /^https?:\/\//.test(p.url) && p.name)
}

/** Códigos de referência de um anúncio do concorrente: o SKU (quando parece código) e os códigos do nome. */
export function rivalCodes(name: string | null, sku: string | null) {
  const out = new Set<string>()
  const lead = leadCode(name)
  if (lead) out.add(lead)
  if (sku && strongCode(codeKey(sku))) out.add(codeKey(sku))
  for (const c of extractCodes(name)) {
    const k = codeKey(c)
    if (strongCode(k)) out.add(k)
  }
  return [...out].slice(0, 20)
}

/**
 * Código de peça "forte": 5 dígitos ou mais (ex.: 11N8-70110, 02/801164, 2277448). Modelo de máquina (EC140, J450,
 * 210LC7, PC200, 4HK1) tem poucos dígitos e não serve para comparar: casava peças diferentes da mesma máquina.
 */
export const strongCode = (k: string) => k.length >= 5 && (k.match(/\d/g)?.length ?? 0) >= 5

/** Código no começo do nome ("TK550CH – Dente John Deere", "2277448 - FILTRO"): é a referência da peça. */
export function leadCode(name: string | null | undefined) {
  const m = /^\s*([A-Za-z0-9][A-Za-z0-9./-]{3,30})\s+[-–—]\s+\S/.exec(name ?? '')
  const k = m ? codeKey(m[1]) : ''
  return k.length >= 4 && /\d/.test(k) && (k.match(/\d/g)?.length ?? 0) >= 3 ? k : null
}

/** Códigos de um produto da loja: o código no começo do nome e os códigos fortes do nome, do SKU e do código. */
export function ownCodes(p: { externalId: string; code: string; name: string }) {
  const out = new Set<string>()
  const lead = leadCode(p.name)
  if (lead) out.add(lead)
  for (const c of [p.externalId, p.code, ...extractCodes(p.name)]) {
    const k = codeKey(c)
    if (strongCode(k)) out.add(k)
  }
  return [...out]
}

/** Endereço do produto (só o caminho, em letras e números) para achar os códigos dos seus produtos sem abrir a página. */
export const urlKey = (url: string) => {
  try {
    return codeKey(decodeURIComponent(new URL(url).pathname))
  } catch {
    return codeKey(url)
  }
}

/** Kit / jogo / conjunto (vários itens num anúncio). */
export const isKit = (name: string | null | undefined, sku?: string | null) =>
  /\b(kit|jogo|conjunto|par de|combo)\b/i.test(name ?? '') || /\d\s*x\s*\w+\s*\+\s*\d\s*x/i.test(sku ?? '')

/**
 * Entre os produtos da loja com o mesmo código, o que corresponde ao do concorrente: kit com kit e avulso com avulso,
 * depois o que tem mais códigos em comum e, empatando, o que tem menos códigos (o avulso, não o kit que junta peças).
 */
export function bestOwnMatch<T extends { name: string }>(rival: { name: string | null; sku?: string | null; codes: string[] }, candidates: { p: T; codes: string[] }[]): T | null {
  candidates = candidates.filter((c) => sameKind(rival.name, c.p.name))
  if (!candidates.length) return null
  const rivalKit = isKit(rival.name, rival.sku)
  const rc = new Set(rival.codes)
  const score = (c: { p: T; codes: string[] }) => (isKit(c.p.name) === rivalKit ? 1000 : 0) + c.codes.filter((k) => rc.has(k)).length * 10 - c.codes.length
  return [...candidates].sort((a, b) => score(b) - score(a))[0]!.p
}

const KIT_WORDS = new Set(['KIT', 'JOGO', 'CONJUNTO', 'PAR', 'COMBO', 'DE', 'DO', 'DA', 'C', 'COM'])
const words = (name: string) =>
  name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .split(/[^A-Z0-9]+/)
    .filter((w) => w.length >= 3 && /^[A-Z]+$/.test(w))
/** Tipo da peça: a primeira palavra do nome (sem "kit", "jogo"...), pelas 4 primeiras letras (FILTRO/FILTROS). */
const kindOf = (name: string) => words(name).find((w) => !KIT_WORDS.has(w))?.slice(0, 4) ?? null

/**
 * O produto da loja é do mesmo tipo do anúncio do concorrente? O tipo de um aparece entre as palavras do outro (BOMBA x
 * BOMBA, FILTRO x KIT FILTRO). Evita comparar peças diferentes que só dividem um código (anel x pivô, bomba x rolamento).
 */
export function sameKind(a: string | null | undefined, b: string | null | undefined) {
  if (!a || !b) return true
  const ka = kindOf(a)
  const kb = kindOf(b)
  if (!ka || !kb) return true
  const wa = words(a).map((w) => w.slice(0, 4))
  const wb = words(b).map((w) => w.slice(0, 4))
  return wb.includes(ka) || wa.includes(kb)
}
