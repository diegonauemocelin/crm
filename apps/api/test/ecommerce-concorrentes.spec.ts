import { describe, expect, it } from 'vitest'
import { isBlockPage, ownCodes, parseProductPage, parseWooProducts, rivalCodes, robotsAllows, robotsRules, robotsSitemaps, siteOrigin, sitemapLocs, urlKey } from '../src/ecommerce-concorrentes/leitura'

describe('preço dos concorrentes do e-commerce: leitura', () => {
  it('endereço do site vira a origem https', () => {
    expect(siteOrigin('escavapecas.com.br/')).toBe('https://escavapecas.com.br')
    expect(siteOrigin('https://www.GAMAPE.com.br/x?y=1')).toBe('https://www.gamape.com.br')
    expect(() => siteOrigin('xx')).toThrow()
  })

  it('robots.txt: só o grupo "*", a regra mais longa vence', () => {
    const txt = 'User-agent: Googlebot\nDisallow: /\n\nUser-agent: *\nDisallow: /busca\nDisallow: /*?*q=*\nAllow: /\nSitemap: https://x.com.br/sitemap.xml'
    const r = robotsRules(txt)
    expect(robotsAllows(r, '/produto/filtro-123')).toBe(true)
    expect(robotsAllows(r, '/busca?x=1')).toBe(false)
    expect(robotsAllows(r, '/lista?q=filtro')).toBe(false)
    expect(robotsSitemaps(txt)).toEqual(['https://x.com.br/sitemap.xml'])
    expect(robotsAllows(robotsRules('User-agent: *\nDisallow: /'), '/p')).toBe(false)
  })

  it('sitemap: índice e lista de páginas', () => {
    expect(sitemapLocs('<sitemapindex><sitemap><loc>https://a/s1.xml</loc></sitemap></sitemapindex>')).toEqual({ sitemaps: ['https://a/s1.xml'], urls: [] })
    expect(sitemapLocs('<urlset><url><loc>https://a/p?x=1&amp;y=2</loc></url></urlset>').urls).toEqual(['https://a/p?x=1&y=2'])
  })

  it('preço da página: JSON-LD e microdados', () => {
    const ld = '<script type="application/ld+json">{"@type":"Product","name":"Dente Traseiro 862740","sku":"89209209","offers":{"@type":"Offer","price":"446.20","availability":"https://schema.org/InStock"}}</script>'
    expect(parseProductPage(ld)).toEqual({ name: 'Dente Traseiro 862740', sku: '89209209', price: 446.2, inStock: true })
    const micro = '<meta itemprop="sku" content="615160-dellarosa"><meta itemprop="price" content="379.99"/><title>Biela</title>'
    expect(parseProductPage(micro)).toMatchObject({ sku: '615160-dellarosa', price: 379.99, name: 'Biela' })
    expect(parseProductPage('<html>sem preço</html>')).toBeNull()
  })

  it('vitrine do WooCommerce: preço em centavos', () => {
    const r = parseWooProducts([{ permalink: 'https://e.com.br/produto/x/', name: '66N4-30350 &#8211; PINO', sku: '66N4-30350', prices: { price: '3116', currency_minor_unit: 2 }, is_in_stock: true }])
    expect(r[0]).toEqual({ url: 'https://e.com.br/produto/x/', name: '66N4-30350 – PINO', sku: '66N4-30350', price: 31.16, inStock: true })
  })

  it('códigos: do concorrente, da loja e do endereço', () => {
    expect(rivalCodes('Dente Traseiro Retro 580H 862740', '89209209')).toEqual(expect.arrayContaining(['862740', '89209209']))
    // Modelo de máquina não é código de peça: EC140, J450, 210LC7 e PC200 ficam de fora.
    expect(rivalCodes('11ARXE – DENTE VOLVO EC140', '11ARXE')).toEqual([])
    expect(rivalCodes('1073469 – Trava do Dente Cat J450', 'ES000006658')).toEqual(['1073469', 'ES000006658'])
    expect(rivalCodes('TK550CH – DENTE JOHN DEERE', null)).toEqual(['TK550CH'])
    expect(ownCodes({ externalId: '937', code: '937', name: 'UNHA CAT J450 RC CATERPILLAR 988B / 980G' })).toEqual([])
    expect(ownCodes({ externalId: '021839', code: 'X', name: '2277448 - FILTRO AR PRIMARIO' })).toEqual(expect.arrayContaining(['021839', '2277448']))
    expect(urlKey('https://www.gamape.com.br/dente-traseiro-retro-580h-862740-azul')).toContain('862740')
  })

  it('página de bloqueio do Cloudflare', () => {
    expect(isBlockPage(403, '')).toBe(true)
    expect(isBlockPage(200, '<title>Attention Required! | Cloudflare</title>')).toBe(true)
    expect(isBlockPage(200, '<html>loja</html>')).toBe(false)
  })
})

describe('concorrente x loja: kit com kit, avulso com avulso', () => {
  it('filtro avulso 2277449 não compara com o kit primário + secundário', async () => {
    const { bestOwnMatch, isKit } = await import('../src/ecommerce-concorrentes/leitura')
    const kit = { name: 'KIT FILTRO AR CATERPILLAR 416E 2277448/2277449' }
    const avulso = { name: 'FILTRO AR SECUNDARIO CATERPILLAR 2277449' }
    const cands = [{ p: kit, codes: ['2277448', '2277449'] }, { p: avulso, codes: ['2277449'] }]
    expect(isKit(kit.name)).toBe(true)
    expect(bestOwnMatch({ name: 'FILTRO DE AR CATERPILLAR 2277449 FS1024 SECUNDÁRIO', codes: ['2277449'] }, cands)).toBe(avulso)
    expect(bestOwnMatch({ name: 'KIT FILTRO DE AR 2277448 2277449', codes: ['2277448', '2277449'] }, cands)).toBe(kit)
    expect(bestOwnMatch({ name: 'FILTRO 2277449', codes: ['2277449'] }, [{ p: kit, codes: ['2277448', '2277449'] }])).toBe(kit)
    expect(bestOwnMatch({ name: 'X', codes: [] }, [])).toBeNull()
  })
})

describe('kit pelo nome ou pelo SKU', () => {
  it('(Conjunto) e SKU 1x…+1x…', async () => {
    const { isKit } = await import('../src/ecommerce-concorrentes/leitura')
    expect(isKit('FILTRO AR - JCB 3CX 32/925682 32/925683 (Conjunto)')).toBe(true)
    expect(isKit('FILTRO AR JCB', '1x32925682+1x32925683')).toBe(true)
    expect(isKit('FILTRO AR JCB 32/925682', '32925682')).toBe(false)
  })
})

describe('mesmo tipo de peça', () => {
  it('não compara anel com pivô nem bomba com rolamento', async () => {
    const { sameKind, bestOwnMatch } = await import('../src/ecommerce-concorrentes/leitura')
    expect(sameKind('ANEL ORING VITON BOMBA HIDRAULICA - NEW HOLLAND LB90', 'PIVO EIXO DIANT SUPERIOR 9968023 NEW HOLLAND')).toBe(false)
    expect(sameKind('BOMBA COMBUSTIVEL - CATERPILLAR 416E', 'ROLAMENTO CONE MUNHAO EIXO DIANT CAT 416E')).toBe(false)
    expect(sameKind('BOMBA HIDR. DIREÇÃO - MICHIGAN 75III', 'PASTILHA FREIO W20 / 55C / 75III')).toBe(false)
    expect(sameKind('FILTRO DE AR CATERPILLAR 2277449', 'KIT FILTRO AR CATERPILLAR 416E')).toBe(true)
    expect(sameKind('Filtros de óleo 2277449', 'FILTRO OLEO')).toBe(true)
    expect(sameKind('ORING 9968298', 'ANEL ORING VITON')).toBe(true)
    expect(bestOwnMatch({ name: 'BOMBA COMBUSTIVEL 416E', codes: ['2289129'] }, [{ p: { name: 'ROLAMENTO CONE 416E' }, codes: ['2289129'] }])).toBeNull()
  })
})
