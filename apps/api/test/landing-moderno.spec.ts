import { describe, expect, it } from 'vitest'
import { cleanBlocks, cleanTheme } from '../src/landing/blocos'
import { TEMPLATES } from '../src/landing/modelos'
import { renderLanding } from '../src/landing/render'

describe('Landing: estilo moderno e modelo aprovado', () => {
  const t = TEMPLATES.find((x) => x.key === 'usaparts-moderno')!
  const c = cleanBlocks(JSON.parse(JSON.stringify(t.blocks).replaceAll('{APP}', 'https://crm.exemplo.com.br'))) as { blocks: never }
  const html = renderLanding({
    page: { id: '00000000-0000-0000-0000-000000000000', name: 'Teste', slug: 'teste', theme: cleanTheme(t.theme), blocks: c.blocks, seo: { title: 't', description: '', image: '', noindex: true } },
    variant: 'A',
    brand: { name: 'Empresa', logoUrl: null, companyInfo: '', privacyUrl: null },
    forms: {},
    whatsapps: {},
    tracking: { ga4: null, pixel: null, ads: null, crmScript: null, cookieText: '' },
    url: 'https://lp.exemplo.com.br/teste',
  })

  it('modelo com os blocos novos válidos e o tema moderno', () => {
    expect('blocks' in c).toBe(true)
    expect(cleanTheme(t.theme).style).toBe('moderno')
    expect(cleanTheme({}).style).toBe('padrao')
  })

  it('topo em caixa com destaque, linhas com fotos, cartaz e lojas com mapa e como chegar', () => {
    expect(html).toContain('class="hbox"')
    expect(html).toContain('<span class="hl">não parar.</span>')
    expect(html).toContain('class="bx foto x1"')
    expect(html).toContain('class="cartaz"')
    expect(html).toContain('https://maps.google.com/maps?q=-26.7752695,-53.2031727&amp;z=16&amp;t=k&amp;output=embed')
    expect(html).toContain('destination=-26.7752695,-53.2031727')
    expect(html).toContain('https://crm.exemplo.com.br/modelos-lp/usaparts/material-rodante.webp')
    // Sem coordenadas (Centro Logístico a preencher): aparece na lista, sem pino.
    expect(html).toMatch(/data-name="São Paulo\/SP"/)
    expect(html).not.toContain('<script>')
  })
})
