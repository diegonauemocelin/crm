import { dedupeName } from '../automacoes/fluxo'
/**
 * Regras puras da integração com a loja virtual Magazord (testadas em test/magazord.spec.ts):
 * situação dos pedidos, leitura de clientes e carrinhos e mensagem de recuperação.
 * API: https://docs-v2.api.magazord.com.br (Basic Auth com token + senha do usuário WebService).
 */
import { normalizePhone } from '../atendimento/br'

/** Situações do pedido (tabela "Definição dos dados" da Magazord). */
const PAID = new Set([4, 5, 6, 7, 8, 12, 19, 23, 27, 29, 30])
const CANCELED = new Set([2, 14, 24, 26])

export type OrderGroup = 'pago' | 'pendente' | 'cancelado' | 'outro'

export function orderGroup(code: number): OrderGroup {
  if (PAID.has(code)) return 'pago'
  if (CANCELED.has(code)) return 'cancelado'
  if ([1, 3, 13, 15, 18].includes(code)) return 'pendente'
  return 'outro'
}

/** Só endereços da Magazord (evita que o painel seja usado para o servidor chamar outro lugar). */
export function cleanBaseUrl(input: string): string | null {
  let u: URL
  try {
    u = new URL(input.trim().startsWith('http') ? input.trim() : `https://${input.trim()}`)
  } catch {
    return null
  }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return null
  const host = u.hostname.toLowerCase()
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)*\.magazord\.com\.br$/.test(host)) return null
  return `https://${host}`
}

export interface MagazordPessoa {
  id: number | string
  tipo?: number
  nome?: string | null
  nomeFantasia?: string | null
  email?: string | null
  dataCadastro?: string | null
  pessoaContato?: { tipo?: number; contato?: string | null }[] | null
  pessoaEndereco?: { cidadeNome?: string | null; estadoSigla?: string | null }[] | null
}

export interface CustomerData {
  externalId: string
  name: string | null
  email: string | null
  phone: string | null
  company: string | null
  city: string | null
  state: string | null
  registeredAt: Date | null
}

/** Datas da Magazord vêm sem fuso ("2024-07-29" ou "2024-07-29 10:00:00"): são horário de Brasília. */
export function parseMzDate(v: string | null | undefined): Date | null {
  if (!v) return null
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(v)
  if (!m) return null
  if (/[zZ]|[+-]\d{2}:?\d{2}$/.test(v)) {
    const d = new Date(v)
    return Number.isNaN(d.getTime()) ? null : d
  }
  const d = new Date(`${m[1]}-${m[2]}-${m[3]}T${m[4] ?? '00'}:${m[5] ?? '00'}:${m[6] ?? '00'}-03:00`)
  return Number.isNaN(d.getTime()) ? null : d
}

/** Formato que a API espera nos filtros de carrinho ("2024-03-21 22:00:38", horário de Brasília). */
export function mzDateTime(d: Date) {
  return new Date(d.getTime() - 3 * 3_600_000).toISOString().slice(0, 19).replace('T', ' ')
}

/** Cliente da loja -> dados do lead. CPF/CNPJ não é lido nem guardado (não é necessário para o marketing). */
export function customerFrom(p: MagazordPessoa): CustomerData {
  const email = p.email?.trim().toLowerCase() || null
  let phone: string | null = null
  for (const c of p.pessoaContato ?? []) {
    const v = c?.contato?.trim()
    if (!v || v.includes('@')) continue
    const n = normalizePhone(v)
    // Celular (9 dígitos) tem preferência: é o que funciona no WhatsApp.
    if (n && (!phone || (/^\+55\d{2}9/.test(n) && !/^\+55\d{2}9/.test(phone)))) phone = n
  }
  const addr = (p.pessoaEndereco ?? []).find((a) => a?.cidadeNome || a?.estadoSigla) ?? null
  const juridica = p.tipo === 2
  return {
    externalId: String(p.id),
    name: p.nome?.trim() || null,
    email: email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null,
    phone,
    company: juridica ? p.nomeFantasia?.trim() || p.nome?.trim() || null : null,
    city: addr?.cidadeNome?.trim() || null,
    state: addr?.estadoSigla?.trim().toUpperCase().slice(0, 2) || null,
    registeredAt: parseMzDate(p.dataCadastro),
  }
}

export interface CartItem {
  code: string
  name: string
  qty: number
  image: string | null
  url: string | null
}

/** Nome legível a partir do endereço da página do produto ("filtro-de-combustivel-re539465"). */
export function nameFromUrl(url: string | null | undefined, code: string) {
  if (!url) return code
  try {
    const slug = new URL(url).pathname.split('/').filter(Boolean).pop() ?? ''
    const text = decodeURIComponent(slug).replace(/[-_]+/g, ' ').trim()
    const clean = dedupeName(text) ?? ''
    return clean ? clean.charAt(0).toUpperCase() + clean.slice(1) : code
  } catch {
    return code
  }
}

export function cartItems(itens: { codigo_produto?: string | null; quantidade?: number | null; midia_url?: string | null; url_pagina?: string | null }[] | null | undefined): CartItem[] {
  const safe = (u: string | null | undefined) => (u && /^https:\/\//.test(u) ? u.slice(0, 500) : null)
  return (itens ?? []).slice(0, 50).map((i) => {
    const code = String(i?.codigo_produto ?? '').slice(0, 60)
    return { code, name: nameFromUrl(i?.url_pagina, code).slice(0, 160), qty: Math.max(1, Number(i?.quantidade) || 1), image: safe(i?.midia_url), url: safe(i?.url_pagina) }
  })
}

/** Mensagem de WhatsApp para recuperar o carrinho. Variáveis: {nome}, {produtos}, {link}, {cupom} e {empresa}. */
export function cartMessage(template: string, v: { name: string | null; items: CartItem[]; link: string | null; coupon: string; company?: string }) {
  const first = v.name?.trim().split(/\s+/)[0] ?? ''
  const products = v.items.length ? (v.items.length > 2 ? `${v.items.slice(0, 2).map((i) => i.name).join(', ')} e mais ${v.items.length - 2}` : v.items.map((i) => i.name).join(' e ')) : 'os produtos'
  return template
    .replaceAll('{nome}', first)
    .replaceAll('{produtos}', products)
    .replaceAll('{link}', v.link ?? '')
    .replaceAll('{cupom}', v.coupon)
    .replaceAll('{empresa}', v.company ?? '')
    .replace(/[ \t]+\n/g, '\n')
    .trim()
}

export const DEFAULT_CART_MESSAGE =
  'Olá, {nome}! Aqui é da {empresa}. Vi que você deixou {produtos} no carrinho. Posso te ajudar a finalizar? Use o cupom {cupom} para ganhar um desconto: {link}'

// ---------- Catálogo de produtos (para os e-mails) ----------

/** Item de GET /v2/site/frontend/produto/{loja}. */
export interface MzSiteProduct {
  produto_id?: number | string | null
  derivacao_id?: number | string | null
  codigo?: string | null
  nome?: string | null
  titulo?: string | null
  derivacao_nome?: string | null
  marca?: string | null
  valor?: number | string | null
  valor_de?: number | string | null
  qtde_estoque?: number | string | null
  link?: string | null
  ativo?: boolean | null
  midias?: { path?: string | null; arquivo_nome?: string | null; ordem?: number | null }[] | null
}

export interface ProductData {
  externalId: string
  code: string
  name: string
  brand: string | null
  price: number | null
  priceFrom: number | null
  stock: number | null
  image: string | null
  url: string | null
  active: boolean
}

/** Endereço https (site da loja ou servidor das imagens), sem usuário/senha; sem barra no fim. */
export function cleanHttpsBase(input: string | null | undefined): string | null {
  const v = (input ?? '').trim()
  if (!v) return null
  try {
    const u = new URL(/^https?:\/\//i.test(v) ? v : `https://${v}`)
    if (u.protocol !== 'https:' || u.username || u.password) return null
    return `${u.origin}${u.pathname.replace(/\/+$/, '')}`
  } catch {
    return null
  }
}

/** Link absoluto: já completo, "//host/..." ou relativo ao endereço base. */
export function absoluteUrl(value: string | null | undefined, base: string | null): string | null {
  const v = (value ?? '').trim()
  if (!v) return null
  try {
    if (/^https:\/\//i.test(v)) return new URL(v).toString().slice(0, 500)
    if (v.startsWith('//')) return new URL(`https:${v}`).toString().slice(0, 500)
    if (/^[a-z]+:/i.test(v) || !base) return null
    return new URL(v.replace(/^\/+/, ''), `${base}/`).toString().slice(0, 500)
  } catch {
    return null
  }
}

const money = (v: unknown) => {
  if (v === null || v === undefined || v === '') return null
  const n = typeof v === 'number' ? v : Number(String(v).replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'))
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null
}

export function productFrom(p: MzSiteProduct, o: { siteUrl: string | null; imageBase: string | null }): ProductData | null {
  const externalId = String(p.derivacao_id ?? p.produto_id ?? p.codigo ?? '').trim()
  const base = String(p.nome ?? p.titulo ?? '').trim()
  if (!externalId || !base) return null
  const variant = String(p.derivacao_nome ?? '').trim()
  const name = variant && !base.toLowerCase().includes(variant.toLowerCase()) && !/^(único|unico|padrão|padrao)$/i.test(variant) ? `${base} - ${variant}` : base
  const media = [...(p.midias ?? [])].filter((m) => m?.path || m?.arquivo_nome).sort((a, b) => (a.ordem ?? 0) - (b.ordem ?? 0))[0]
  let image: string | null = null
  if (media) {
    const path = String(media.path ?? '').trim()
    const file = String(media.arquivo_nome ?? '').trim()
    const full = file && !path.endsWith(file) ? `${path.replace(/\/?$/, '/')}${file}` : path || file
    image = absoluteUrl(full, o.imageBase)
  }
  const price = money(p.valor)
  const from = money(p.valor_de)
  const stock = Number(p.qtde_estoque)
  return {
    externalId: externalId.slice(0, 60),
    code: String(p.codigo ?? '').trim().slice(0, 60),
    name: name.slice(0, 200),
    brand: p.marca?.trim().slice(0, 80) || null,
    price,
    priceFrom: from && price && from > price ? from : null,
    stock: Number.isFinite(stock) ? Math.trunc(stock) : null,
    image,
    url: absoluteUrl(p.link, o.siteUrl),
    active: p.ativo !== false,
  }
}

// ---------- Catálogo de produtos: 1 vez por dia, de madrugada ----------

/** Tentativas por dia quando a cópia do catálogo falha (com 1 hora entre elas); depois disso, aviso por e-mail. */
export const PRODUCTS_MAX_ATTEMPTS = 3
export const PRODUCTS_RETRY_MS = 3_600_000

/** Dia (AAAA-MM-DD) e hora no horário de Brasília. */
export function spDay(d: Date) {
  return new Date(d.getTime() - 3 * 3_600_000).toISOString().slice(0, 10)
}
export function spHour(d: Date) {
  return new Date(d.getTime() - 3 * 3_600_000).getUTCHours()
}

export interface ProductsSchedule {
  productsSyncedAt?: string | null
  productsAttemptAt?: string | null
  productsAttemptDay?: string | null
  productsAttempts?: number
}

/**
 * Hora de copiar o catálogo? Uma vez por dia a partir da hora escolhida (de madrugada, longe do movimento da loja).
 * Nunca copiado: copia já. Falhou: tenta de novo depois de 1 hora, até 3 vezes no dia.
 */
export function productsDue(now: Date, st: ProductsSchedule, hour: number) {
  if (!st.productsSyncedAt) return !st.productsAttemptAt || now.getTime() - Date.parse(st.productsAttemptAt) >= PRODUCTS_RETRY_MS
  const today = spDay(now)
  if (spDay(new Date(st.productsSyncedAt)) === today) return false
  if (spHour(now) < hour) return false
  if (st.productsAttemptDay === today) {
    if ((st.productsAttempts ?? 0) >= PRODUCTS_MAX_ATTEMPTS) return false
    if (st.productsAttemptAt && now.getTime() - Date.parse(st.productsAttemptAt) < PRODUCTS_RETRY_MS) return false
  }
  return true
}

/**
 * Proteção: se a Magazord devolver uma lista vazia ou bem menor que o catálogo atual (falha do lado dela),
 * não desativa os produtos que "sumiram". O botão "Atualizar agora" aceita uma queda grande (não a lista vazia).
 */
export function shrinkError(count: number, activeBefore: number, manual: boolean) {
  if (count === 0) return activeBefore > 0 ? 'A Magazord não devolveu nenhum produto. O catálogo atual foi mantido.' : null
  if (!manual && activeBefore >= 50 && count < activeBefore * 0.5) {
    return `A Magazord devolveu só ${count} produtos (eram ${activeBefore} ativos). Para não tirar produtos do catálogo por engano, nenhum foi desativado. Se a loja realmente diminuiu, use “Atualizar agora” no Catálogo.`
  }
  return null
}

const ORIGINS: Record<number, string> = { 1: 'Site', 2: 'Marketplace', 3: 'Manual', 4: 'PDV (loja física)' }

/**
 * Canal de venda do pedido: nome do marketplace (ex.: Mercado Livre) quando veio de um; senão a origem
 * (1 site, 2 marketplace, 3 manual, 4 PDV). A lista de pedidos só traz o nome da loja do marketplace.
 */
export function orderChannel(o: { origem?: unknown; marketplaceNome?: unknown; lojaDoMarketplaceNome?: unknown } | null | undefined): string | null {
  if (!o) return null
  const name = [o.marketplaceNome, o.lojaDoMarketplaceNome].find((v) => typeof v === 'string' && v.trim()) as string | undefined
  const origin = Number(o.origem)
  if (name && origin !== 1 && origin !== 4) return name.trim().slice(0, 60)
  return ORIGINS[origin] ?? (name ? name.trim().slice(0, 60) : null)
}

const UF_SET = new Set(['AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO'])
const UF_KEY = /^(uf|estadosigla|siglaestado|siglauf|estadouf|estado)$/i
const CITY_KEY = /^(cidade|cidadenome|nomecidade|municipio|municipionome)$/i

/**
 * Estado e cidade de entrega do pedido (detalhe ou item da lista da Magazord). Procura nos objetos do pedido um campo
 * de UF válido (estadoSigla, uf, siglaEstado...), dando preferência ao endereço de entrega; pedido de marketplace
 * costuma vir sem cliente cadastrado, e é daqui que o mapa de vendas tira o estado.
 */
export function orderAddress(detail: unknown): { state: string; city: string | null } | null {
  const found: { state: string; city: string | null; score: number }[] = []
  const walk = (v: unknown, path: string, depth: number) => {
    if (!v || typeof v !== 'object' || depth > 5) return
    if (Array.isArray(v)) {
      for (const x of v.slice(0, 20)) walk(x, path, depth + 1)
      return
    }
    const o = v as Record<string, unknown>
    let state: string | null = null
    let city: string | null = null
    for (const [k, x] of Object.entries(o)) {
      if (typeof x === 'string' && UF_KEY.test(k) && UF_SET.has(x.trim().toUpperCase())) state = x.trim().toUpperCase()
      else if (typeof x === 'string' && CITY_KEY.test(k) && x.trim()) city = x.trim().replace(/\s+/g, ' ').slice(0, 120)
      else if (x && typeof x === 'object' && !CITY_KEY.test(k)) walk(x, `${path}.${k}`, depth + 1)
    }
    // Cidade como objeto ({ nome, uf } ou { nome, estado: { sigla } }).
    const c = o.cidade && typeof o.cidade === 'object' ? (o.cidade as Record<string, unknown>) : null
    if (c) {
      if (!city && typeof c.nome === 'string' && c.nome.trim()) city = c.nome.trim().slice(0, 120)
      const e = c.estado && typeof c.estado === 'object' ? (c.estado as Record<string, unknown>) : null
      const sig = typeof c.uf === 'string' ? c.uf : typeof e?.sigla === 'string' ? e.sigla : null
      if (!state && sig && UF_SET.has(sig.trim().toUpperCase())) state = sig.trim().toUpperCase()
    }
    if (state) found.push({ state, city, score: (/entrega|destin/i.test(path) ? 2 : /endereco/i.test(path) ? 1 : 0) + (city ? 0.5 : 0) })
  }
  walk(detail, '', 0)
  found.sort((a, b) => b.score - a.score)
  return found[0] ? { state: found[0].state, city: found[0].city } : null
}

export interface OrderLine {
  sku: string | null
  name: string
  brand: string | null
  quantity: number
  total: number
}

/** Itens do detalhe do pedido (arrayPedidoRastreio[].pedidoItem[]); item de kit conta pelo kit. */
export function orderLines(detail: unknown): OrderLine[] {
  const d = detail as { arrayPedidoRastreio?: unknown } | null
  const out: OrderLine[] = []
  for (const r of Array.isArray(d?.arrayPedidoRastreio) ? d.arrayPedidoRastreio : []) {
    const items = (r as { pedidoItem?: unknown } | null)?.pedidoItem
    for (const raw of Array.isArray(items) ? items : []) {
      const i = raw as Record<string, unknown>
      if (!i || typeof i !== 'object' || i.pedidoItemKitId) continue
      const quantity = Math.round(Number(i.quantidade) || 0)
      if (quantity <= 0) continue
      const name = [i.produtoNome, i.descricao, i.produtoTitulo].find((v) => typeof v === 'string' && v.trim()) as string | undefined
      const total = Number(i.valorItem)
      out.push({
        sku: typeof i.produtoDerivacaoCodigo === 'string' && i.produtoDerivacaoCodigo.trim() ? i.produtoDerivacaoCodigo.trim().slice(0, 60) : null,
        name: (name ?? 'Produto sem nome').trim().slice(0, 200),
        brand: typeof i.marcaNome === 'string' && i.marcaNome.trim() ? i.marcaNome.trim().slice(0, 80) : null,
        quantity,
        total: Math.round((Number.isFinite(total) && total > 0 ? total : (Number(i.valorUnitario) || 0) * quantity) * 100) / 100,
      })
    }
  }
  return out
}

// ---------- SEO do e-commerce ----------

export interface MzProductDetail {
  codigoProduto?: string
  nomeProduto?: string
  derivacaoCodigo?: string
  ativo?: boolean
  marca?: { id?: number; nome?: string } | null
  categorias?: { id?: number; nome?: string; principal?: boolean }[]
  atributos?: { nome?: string; valor?: string }[]
  ean?: { codigo?: string; principal?: boolean }[]
  produtoLoja?: { loja?: number; titulo?: string | null; tituloComplemento?: string | null; descricao?: string | null; descricaoResumida?: string | null }[]
  imagens?: { url?: string; principal?: boolean }[]
  /** Peso (kg) e medidas (cm) do produto; dimensoesVolumes quando vai em mais de um volume. */
  dimensoes?: MzDims[] | null
  volumes?: number | null
  dimensoesVolumes?: MzDims[] | null
}
export interface MzDims {
  peso?: number | string | null
  altura?: number | string | null
  largura?: number | string | null
  comprimento?: number | string | null
}

// ---------- Peso e medidas (frete calculado pelo CRM) ----------

export interface ProductMeasures {
  weightKg: number | null
  heightCm: number | null
  widthCm: number | null
  lengthCm: number | null
}

/** Limites de bom senso (iguais aos do motor de frete). */
const MAX_KG = 30_000
const MAX_CM = 1_500

/**
 * Número da Magazord em pt-BR ou JSON, com unidade opcional: "1,000" = 1 kg (a Magazord pede o peso com 3 casas
 * depois da vírgula), "0,100" = 100 g, "500 g", "1.5", "12,5 cm", "1,2 m", "35 mm".
 */
export function parseMeasure(v: unknown, kind: 'peso' | 'medida'): number | null {
  if (v === null || v === undefined || v === '' || typeof v === 'boolean') return null
  let n: number
  let unit = ''
  if (typeof v === 'number') n = v
  else {
    const m = String(v).trim().toLowerCase().match(/^(-?[\d.,]+)\s*([a-z]*)\.?$/)
    if (!m) return null
    unit = m[2]!
    let num = m[1]!
    // "1.234,5" (milhar com ponto) e "1,5" (vírgula decimal); só ponto vale como decimal ("1.5").
    if (num.includes(',')) num = num.replace(/\./g, '').replace(',', '.')
    else if ((num.match(/\./g) ?? []).length > 1) num = num.replace(/\./g, '')
    n = Number(num)
  }
  if (!Number.isFinite(n) || n <= 0) return null
  if (kind === 'peso') {
    const factor = !unit || unit === 'kg' || unit === 'kgs' || unit === 'quilos' ? 1 : unit === 'g' || unit === 'gr' || unit === 'grs' || unit === 'gramas' ? 0.001 : unit === 't' || unit === 'ton' ? 1000 : null
    if (factor === null) return null
    const kg = Math.round(n * factor * 1000) / 1000
    return kg > 0 && kg <= MAX_KG ? kg : null
  }
  const factor = !unit || unit === 'cm' ? 1 : unit === 'mm' ? 0.1 : unit === 'm' || unit === 'mt' || unit === 'mts' ? 100 : null
  if (factor === null) return null
  const cm = Math.round(n * factor * 10) / 10
  return cm > 0 && cm <= MAX_CM ? cm : null
}

/**
 * Peso e medidas do detalhe da derivação (GET /v3/produtos/derivacao/{codigo}/detail): "dimensoes" (peso em kg,
 * medidas em cm); sem peso ali, a soma dos pesos de "dimensoesVolumes" e as medidas do maior volume.
 */
export function measuresFrom(d: Pick<MzProductDetail, 'dimensoes' | 'dimensoesVolumes'> | Record<string, unknown> | null | undefined): ProductMeasures {
  const empty: ProductMeasures = { weightKg: null, heightCm: null, widthCm: null, lengthCm: null }
  if (!d || typeof d !== 'object') return empty
  const list = (v: unknown) => (Array.isArray(v) ? v : v && typeof v === 'object' ? [v] : []) as MzDims[]
  const of = (x: MzDims | undefined): ProductMeasures => ({ weightKg: parseMeasure(x?.peso, 'peso'), heightCm: parseMeasure(x?.altura, 'medida'), widthCm: parseMeasure(x?.largura, 'medida'), lengthCm: parseMeasure(x?.comprimento, 'medida') })
  const raw = d as Record<string, unknown>
  // Também aceita o produto da v2 (peso, altura, largura e comprimento soltos).
  const main = list(raw.dimensoes).map(of).find((x) => x.weightKg !== null || x.heightCm !== null) ?? of(raw as MzDims)
  const vols = list(raw.dimensoesVolumes).map(of)
  const sum = vols.reduce((s, v) => s + (v.weightKg ?? 0), 0)
  const big = [...vols].sort((a, b) => (b.heightCm ?? 0) * (b.widthCm ?? 0) * (b.lengthCm ?? 0) - (a.heightCm ?? 0) * (a.widthCm ?? 0) * (a.lengthCm ?? 0))[0]
  const dims = main.heightCm && main.widthCm && main.lengthCm ? main : big && big.heightCm && big.widthCm && big.lengthCm ? big : main
  return {
    weightKg: main.weightKg ?? (sum > 0 ? Math.round(sum * 1000) / 1000 : null),
    heightCm: dims.heightCm,
    widthCm: dims.widthCm,
    lengthCm: dims.lengthCm,
  }
}

/** As três medidas presentes (dá para cubar). */
export const hasDims = (m: Pick<ProductMeasures, 'heightCm' | 'widthCm' | 'lengthCm'>) => !!(m.heightCm && m.widthCm && m.lengthCm)

export interface MzPage {
  id: number
  title?: string | null
  titleSeo?: string | null
  metaDescription?: string | null
  metaKeywords?: string | null
  url_pagina?: string | null
}

const txt = (v: unknown, n = 10_000) => (typeof v === 'string' ? v.trim().slice(0, n) : '')

/** Categoria principal do produto na Magazord (a marcada como principal, senão a primeira); "" sem categoria. */
export function mainCategory(d: Pick<MzProductDetail, 'categorias'>): string {
  const cats = [...(d.categorias ?? [])].sort((a, b) => Number(!!b.principal) - Number(!!a.principal))
  return txt(cats.find((c) => txt(c.nome))?.nome, 120)
}

/** Detalhe do produto + página de SEO da Magazord nos campos do CRM. */
export function seoFromMagazord(d: MzProductDetail, page: MzPage | null, storeId: number) {
  const pl = (d.produtoLoja ?? []).find((l) => l.loja === storeId) ?? d.produtoLoja?.[0] ?? {}
  const cats = [...(d.categorias ?? [])].sort((a, b) => Number(!!b.principal) - Number(!!a.principal))
  const ean = (d.ean ?? []).find((e) => e.principal)?.codigo ?? d.ean?.[0]?.codigo ?? null
  return {
    productCode: String(d.codigoProduto),
    name: txt(d.nomeProduto, 300),
    brand: txt(d.marca?.nome, 120) || null,
    categories: cats.map((c) => txt(c.nome, 120)).filter(Boolean).slice(0, 6),
    attributes: (d.atributos ?? []).map((a) => ({ name: txt(a.nome, 80), value: txt(a.valor, 300) })).filter((a) => a.name && a.value).slice(0, 40),
    ean,
    image: txt((d.imagens ?? []).find((i) => i.principal)?.url ?? d.imagens?.[0]?.url, 1000) || null,
    pageId: page?.id ?? null,
    fields: {
      pageTitle: txt(page?.title, 300),
      seoTitle: txt(page?.titleSeo, 300),
      metaDescription: txt(page?.metaDescription, 1000),
      url: txt(page?.url_pagina, 300).replace(/^https?:\/\/[^/]+/, '').replace(/^\/+/, ''),
      title: txt(pl.titulo, 300),
      description: txt(pl.descricao, 20_000),
      summary: txt(pl.descricaoResumida, 2000),
      searchKeywords: '',
    },
  }
}

/** O que vai para a Magazord: o PATCH da página (aba SEO) e o PATCH do produto (Descrição Geral), só com o que mudou. */
export function seoToMagazord(f: Partial<Record<string, string>>, storeId: number) {
  const page: Record<string, unknown> = {}
  if (f.pageTitle !== undefined) page.title = f.pageTitle
  if (f.seoTitle !== undefined) page.titleSeo = f.seoTitle
  if (f.metaDescription !== undefined) page.metaDescription = f.metaDescription
  if (f.url !== undefined) page.url = f.url
  const loja: Record<string, unknown> = { loja: storeId }
  if (f.title !== undefined) loja.titulo = f.title
  if (f.description !== undefined) loja.descricao = f.description
  if (f.summary !== undefined) loja.descricaoResumida = f.summary
  const product: Record<string, unknown> = {}
  if (Object.keys(loja).length > 1) product.produtoLoja = [loja]
  if (f.searchKeywords !== undefined) product.palavraChave = f.searchKeywords
  return { page: Object.keys(page).length ? { loja: storeId, ...page } : null, product: Object.keys(product).length ? product : null }
}

// ---------- Carrinho abandonado no e-mail (automação) ----------

const brl = (v: number) => `R$ ${v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

/** Itens do carrinho para o bloco do e-mail: nome, foto, preço e link do catálogo da loja quando o produto está nele. */
export function cartEmailItems(items: CartItem[], catalog: Map<string, { name: string; image: string | null; url: string | null; price: number | null; priceFrom: number | null }>) {
  return items.slice(0, 12).map((i) => {
    const p = catalog.get(i.code)
    const name = p?.name || i.name
    return {
      name: i.qty > 1 ? `${name} (${i.qty} un.)` : name,
      image: p?.image ?? i.image ?? undefined,
      url: p?.url ?? i.url ?? undefined,
      price: p?.price ? brl(p.price) : undefined,
      oldPrice: p?.priceFrom && p.price && p.priceFrom > p.price ? brl(p.priceFrom) : undefined,
    }
  })
}

/**
 * Número do pedido no Mercado Livre dentro do detalhe do pedido da Magazord (na tela: Marketplace › Identificador,
 * ex.: 2000020289543920). Procura em todo o pedido um valor de 16 dígitos começando com 2000 (o formato dos pedidos
 * e packs do Mercado Livre), preferindo campos com "marketplace" ou "identificador" no nome. O CRM confere o número
 * na API do Mercado Livre antes de usar.
 */
export function mlOrderIdOf(d: unknown): string | null {
  const found: { id: string; preferred: boolean }[] = []
  const walk = (v: unknown, key: string, depth: number) => {
    if (depth > 6 || found.length > 50) return
    if (typeof v === 'string' || typeof v === 'number') {
      const t = String(v).trim()
      if (/^2000\d{12}$/.test(t)) found.push({ id: t, preferred: /marketplace|identificador|externo|ml/i.test(key) })
      return
    }
    if (Array.isArray(v)) v.forEach((x) => walk(x, key, depth + 1))
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v as Record<string, unknown>)) walk(x, `${key}.${k}`, depth + 1)
  }
  walk(d, '', 0)
  return (found.find((f) => f.preferred) ?? found[0])?.id ?? null
}
