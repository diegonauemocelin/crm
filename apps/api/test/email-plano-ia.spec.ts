import { describe, expect, it } from 'vitest'
import { campaignsText, emailPlanBlocks, emailPlanPrompt, emailRedoPrompt, parseEmailPlan, productsText } from '../src/email/plano-ia'

const products = [
  { sku: '4008', name: 'Kit filtro de ar 416E', price: 140.19, stock: 3, views: 40, carts: 2 },
  { sku: '023482', name: 'Filtro de ar secundário 2277449', price: 70, stock: 0, views: 90, carts: 5 },
  { sku: '1001', name: 'Dente de caçamba', price: 50, stock: 10, views: 5, carts: 0 },
]
const input = { from: '2026-12-01', to: '2026-12-31', perWeek: 1, themes: '', times: ['09:00'], campaigns: [{ subject: 'Filtros JCB', date: '2026-11-10', sent: 500, opens: 150, clicks: 30 }, { subject: 'Novidades', date: '2026-11-20', sent: 400, opens: 80, clicks: 2 }], products }

describe('plano de e-mail com IA', () => {
  it('dados para a IA: campanhas com taxas e produtos em estoque com interesse', () => {
    expect(campaignsText(input.campaigns)).toMatch(/2026-11-10 ★: "Filtros JCB" · 30% · 6%/)
    const t = productsText(products)
    expect(t).toMatch(/SKU 4008 · Kit filtro de ar 416E · R\$ 140,19 · 40 visualizações · 2 carrinhos/)
    expect(t).not.toMatch(/023482/)
    expect(t.indexOf('4008')).toBeLessThan(t.indexOf('1001'))
    expect(emailPlanPrompt(input)).toMatch(/não invente desconto/)
  })

  it('lê o plano: só o período e SKUs conhecidos', () => {
    const raw = JSON.stringify({ emails: [
      { date: '2026-12-03', time: '09:00', goal: 'recuperar', subject: 'Seu filtro da 416E', preheader: 'Ainda em estoque', headline: 'Filtro para a 416E', body: 'Frase 1.\nFrase 2.', cta: 'Ver o kit', skus: ['4008', 'XYZ'], audience: 'quem viu filtros', reason: '40 visualizações' },
      { date: '2027-01-03', time: '09:00', subject: 'Fora', skus: [] },
    ] })
    const items = parseEmailPlan(raw, input, new Set(['4008', '1001']))
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({ goal: 'RECUPERAR', skus: ['4008'], cta: 'Ver o kit' })
    const blocks = emailPlanBlocks(items[0]!, [{ name: 'Kit', image: 'https://x/i.jpg', price: 140.19, priceFrom: 160, url: 'https://loja/kit' }], 'https://loja')
    expect(blocks.map((b) => b.type)).toEqual(['titulo', 'texto', 'produtos', 'botao'])
    expect(blocks[1]).toMatchObject({ html: '<p>Frase 1.</p><p>Frase 2.</p>' })
    expect(blocks[3]).toMatchObject({ url: 'https://loja/kit', text: 'Ver o kit' })
    expect(emailRedoPrompt(items[0]!, 'mais curto', input)).toMatch(/O que mudar \(siga à risca\): mais curto/)
  })
})
