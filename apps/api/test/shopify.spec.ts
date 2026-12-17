import { describe, expect, it } from 'vitest'
import { brandName, collectionTitles, cleanShop, contentOf, DEFAULT_SHOPIFY, handleOf, imageList, onlineStorePublication, productSetVars, safeHtml, selected, stockOf, usdPrice } from '../src/shopify/shopify'

const rule = { priceMode: 'REGRA' as const, exchangeRate: 5, markupPct: 20, rounding: 'CENTAVOS' as const }

describe('Shopify: loja e preço', () => {
  it('limpa o endereço da loja', () => {
    expect(cleanShop('https://Usaparts.myshopify.com/admin')).toBe('usaparts.myshopify.com')
    expect(cleanShop('usaparts')).toBe('usaparts.myshopify.com')
    expect(cleanShop('usapartsbrasil.com')).toBeNull()
    expect(cleanShop('')).toBeNull()
  })

  it('converte o preço em dólar pela regra', () => {
    expect(usdPrice(100, rule)).toBe(24)
    expect(usdPrice(99.9, { ...rule, rounding: 'NOVENTA' })).toBe(23.9)
    expect(usdPrice(101, { ...rule, rounding: 'INTEIRO' })).toBe(24)
    expect(usdPrice(100, { ...rule, priceMode: 'NAO_ENVIAR' })).toBeNull()
    expect(usdPrice(100, { ...rule, exchangeRate: 0 })).toBeNull()
    expect(usdPrice(null, rule)).toBeNull()
  })

  it('escolhe os produtos pela marca e pelo estoque', () => {
    const p = { active: true, brand: 'Caterpillar', stock: 0 }
    expect(selected(p, { brands: [], onlyInStock: false })).toBe(true)
    expect(selected(p, { brands: [], onlyInStock: true })).toBe(false)
    expect(selected(p, { brands: ['caterpillar'], onlyInStock: false })).toBe(true)
    expect(selected(p, { brands: ['Komatsu'], onlyInStock: false })).toBe(false)
    expect(selected({ ...p, active: false }, { brands: [], onlyInStock: false })).toBe(false)
  })
})

describe('Shopify: conteúdo do produto', () => {
  it('handle, html seguro, fotos e estoque', () => {
    expect(handleOf('Filtro de Óleo CAT', '1R-0739')).toBe('filtro-de-oleo-cat-1r-0739')
    expect(safeHtml('<p onclick="x()">a</p><script>alert(1)</script><a href="javascript:x">b</a>')).toBe('<p>a</p><a href="#">b</a>')
    expect(imageList([{ url: 'https://a/2.jpg' }, { url: 'https://a/1.jpg', principal: true }, { url: 'http://a/x.jpg' }], 'https://a/2.jpg')).toEqual(['https://a/1.jpg', 'https://a/2.jpg'])
    expect(stockOf(-3)).toBe(0)
    expect(stockOf(null)).toBe(0)
  })

  it('monta o productSet: novo com status, tags e estoque; existente sem mexer no status', () => {
    const c = contentOf({ code: 'AH1', name: 'Reparo JD', brand: 'John Deere', price: '100', priceFrom: '150', weightKg: '1.5' }, { description: '<p>x</p>', images: ['https://a/1.jpg'] }, { ...DEFAULT_SHOPIFY, ...rule })
    expect(c.price).toBe(24)
    expect(c.compareAtPrice).toBe(36)
    const n = productSetVars(c, { productId: null, variantId: null }, { status: 'DRAFT', locationId: 'gid://shopify/Location/1', stock: 4 })
    expect(n.identifier).toEqual({ handle: 'reparo-jd-ah1' })
    expect(n.input.status).toBe('DRAFT')
    expect(n.input.tags).toEqual(['JOHN DEERE'])
    const v = (n.input.variants as Record<string, unknown>[])[0]!
    expect(v.price).toBe('24.00')
    expect(v.inventoryQuantities).toEqual([{ locationId: 'gid://shopify/Location/1', name: 'available', quantity: 4 }])
    const u = productSetVars({ ...c, price: null }, { productId: 'gid://shopify/Product/9', variantId: 'gid://shopify/ProductVariant/8' }, { status: 'ACTIVE', locationId: 'L', stock: 4 })
    expect(u.identifier).toEqual({ id: 'gid://shopify/Product/9' })
    expect(u.input.status).toBeUndefined()
    const withCol = productSetVars({ ...c, collections: ['gid://shopify/Collection/1'] }, { productId: null, variantId: null }, { status: 'DRAFT', locationId: null, stock: 0 })
    expect(withCol.input.collections).toEqual(['gid://shopify/Collection/1'])
    expect(productSetVars({ ...c, collections: ['gid://shopify/Collection/1'] }, { productId: 'gid://shopify/Product/9', variantId: null }, { status: 'ACTIVE', locationId: null, stock: 0 }).input.collections).toBeUndefined()
    expect(u.input.tags).toEqual(['JOHN DEERE'])
    const uv = (u.input.variants as Record<string, unknown>[])[0]!
    expect(uv.id).toBe('gid://shopify/ProductVariant/8')
    expect(uv.price).toBeUndefined()
    expect(uv.inventoryQuantities).toBeUndefined()
  })

  it('acha a publicação da Loja Online', () => {
    expect(onlineStorePublication([{ id: 'a', catalog: { title: 'Point of Sale' } }, { id: 'b', catalog: { title: 'Loja virtual' } }])).toBe('b')
    expect(onlineStorePublication([])).toBeNull()
  })
})

describe('Shopify: marca, coleções e cadastro com IA', () => {
  it('marca com a grafia certa e coleções da marca e da linha', () => {
    expect(brandName('JHON DEERE')).toBe('John Deere')
    expect(brandName('CATERPILLAR')).toBe('Caterpillar')
    expect(brandName('KOMATSU')).toBe('Komatsu')
    expect(brandName('JCB')).toBe('JCB')
    expect(collectionTitles('CATERPILLAR', 'Elétrico')).toEqual(['Caterpillar', 'Elétrico', 'Elétrico - Caterpillar'])
    expect(collectionTitles(null, 'Elétrico')).toEqual([])
  })

  it('usa o cadastro da IA: título, linha, tags, SEO, categoria e coleções', () => {
    const ai = { title: 'Alavanca de Reversão Caterpillar 416E – 2612207', descriptionHtml: '<p>Alavanca</p>', line: 'Elétrico', oem: '2612207', models: ['416E'], seoTitle: 'Alavanca 416E', seoDescription: 'Alavanca de reversão', tags: ['alavanca', '416E'] }
    const c = contentOf({ code: '034161', name: 'ALAVANCA REVERSAO', brand: 'CATERPILLAR', price: 100, priceFrom: null, weightKg: 2.3 }, { description: null, images: [] }, { ...DEFAULT_SHOPIFY, categoryId: 'gid://shopify/TaxonomyCategory/x' }, { ai, line: 'Elétrico', collections: ['c1', 'c2'] })
    expect(c.title).toBe(ai.title)
    expect(c.vendor).toBe('Caterpillar')
    expect(c.productType).toBe('Elétrico')
    expect(c.tags).toEqual(['CATERPILLAR', 'CATERPILLAR > Elétrico', '2612207', '416E', 'alavanca'])
    const v = productSetVars(c, { productId: null, variantId: null }, { status: 'DRAFT', locationId: null, stock: 0 })
    expect(v.input.category).toBe('gid://shopify/TaxonomyCategory/x')
    expect(v.input.collections).toEqual(['c1', 'c2'])
    expect(v.input.seo).toEqual({ title: 'Alavanca 416E', description: 'Alavanca de reversão' })
  })
})

describe('Shopify: câmbio pela PTAX do Banco Central', () => {
  it('monta o endereço do período e pega o último fechamento de venda', async () => {
    const { ptaxUrl, lastPtax } = await import('../src/shopify/shopify')
    const u = ptaxUrl(new Date('2026-12-14T18:00:00Z'))
    expect(u).toContain("@dataInicial='12-04-2026'")
    expect(u).toContain("@dataFinalCotacao='12-14-2026'")
    const body = { value: [{ cotacaoCompra: 5.74, cotacaoVenda: 5.7407, dataHoraCotacao: '2026-12-11 13:09:20.232493' }, { cotacaoCompra: 5.768, cotacaoVenda: 5.7686, dataHoraCotacao: '2026-12-14 13:02:24.838967' }] }
    expect(lastPtax(body)).toEqual({ rate: 5.7686, at: '2026-12-14T13:02' })
    expect(lastPtax({ value: [] })).toBeNull()
    expect(lastPtax(null)).toBeNull()
  })
})

describe('Shopify: publicação no site', () => {
  it('Loja Online e catálogos dos mercados', async () => {
    const { sitePublications } = await import('../src/shopify/shopify')
    const nodes = [
      { id: 'P1', catalog: { __typename: 'AppCatalog', title: 'Online Store' } },
      { id: 'P2', catalog: { __typename: 'AppCatalog', title: 'Point of Sale' } },
      { id: 'P3', catalog: { __typename: 'MarketCatalog', title: 'Argentina' } },
    ]
    expect(sitePublications(nodes)).toEqual(['P1', 'P3'])
    expect(sitePublications([])).toEqual([])
  })
})
