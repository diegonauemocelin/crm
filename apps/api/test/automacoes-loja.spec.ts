import { describe, expect, it } from 'vitest'
import { cleanSteps, cleanTrigger, eventMatches, fillWhatsapp } from '../src/automacoes/fluxo'
import { cleanCoupon, cleanDiscount, contactChannels, couponProblem, deliveredTransition, discountText, emailProblem, isMaskedEmail, isWhatsappPhone, semCompraDue, storePresets, whatsappProblem } from '../src/automacoes/loja'
import { cleanBlocks } from '../src/email/blocos'

const D = (s: string) => new Date(s)
const base = { phone: null, email: null, emailOptIn: true, emailBouncedAt: null, emailInvalidAt: null }

describe('automações da loja: contato válido', () => {
  it('e-mail mascarado do marketplace', () => {
    expect(isMaskedEmail('abc123xyz@marketplace.amazon.com.br')).toBe(true)
    expect(isMaskedEmail('ABC@Marketplace.Amazon.com')).toBe(true)
    expect(isMaskedEmail('comprador.123@mail.mercadolivre.com')).toBe(true)
    expect(isMaskedEmail('x@mail.mercadolibre.com')).toBe(true)
    expect(isMaskedEmail('jo****@gmail.com')).toBe(true)
    expect(isMaskedEmail('joao@gmail.com')).toBe(false)
    expect(isMaskedEmail('compras@mercadolivre.com.br')).toBe(false)
    expect(isMaskedEmail('vendas@amazon.com.br')).toBe(false)
    expect(isMaskedEmail(null)).toBe(false)
  })

  it('celular para WhatsApp', () => {
    expect(isWhatsappPhone('+5549988632548')).toBe(true)
    expect(isWhatsappPhone('+554936640888')).toBe(true) // fixo (WhatsApp Business)
    expect(isWhatsappPhone('+554916640888')).toBe(false) // fixo começando com 1 não existe
    expect(isWhatsappPhone('+5500988632548')).toBe(false) // DDD inexistente
    expect(isWhatsappPhone('+55499886325')).toBe(false)
    expect(isWhatsappPhone('49988632548')).toBe(false) // sem +55 (fora do padrão do cadastro)
    expect(isWhatsappPhone('+5493755301066')).toBe(true) // outro país
    expect(isWhatsappPhone(null)).toBe(false)
  })

  it('canais: os dois, só um ou nenhum', () => {
    expect(contactChannels({ ...base, phone: '+5549988632548', email: 'ana@exemplo.com' })).toMatchObject({ whatsapp: true, email: true })
    expect(contactChannels({ ...base, phone: '+5549988632548', email: 'x@marketplace.amazon.com.br' })).toMatchObject({ whatsapp: true, email: false })
    expect(contactChannels({ ...base, phone: null, email: 'ana@exemplo.com' })).toMatchObject({ whatsapp: false, email: true })
    expect(contactChannels({ ...base, phone: '+55499886325', email: null })).toMatchObject({ whatsapp: false, email: false })
    expect(whatsappProblem({ ...base, phone: '+5549988632548', whatsappOptOut: true })).toMatch(/não receber/)
    expect(emailProblem({ ...base, email: 'ana@exemplo.com', emailOptIn: false })).toMatch(/consentimento/)
    expect(emailProblem({ ...base, email: 'ana@exemplo.com', emailBouncedAt: new Date() })).toMatch(/devolvido/)
    expect(emailProblem({ ...base, email: 'sem-arroba' })).toMatch(/inválido/)
    expect(emailProblem({ ...base, email: 'x@mail.mercadolivre.com' })).toMatch(/mascarado/)
  })
})

describe('automações da loja: gatilhos', () => {
  it('pedido entregue só na mudança para 8', () => {
    expect(deliveredTransition(7, 8)).toBe(true)
    expect(deliveredTransition(4, 8)).toBe(true)
    expect(deliveredTransition(8, 8)).toBe(false)
    expect(deliveredTransition(undefined, 8)).toBe(false) // primeira leitura (histórico)
    expect(deliveredTransition(null, 8)).toBe(false)
    expect(deliveredTransition(7, 6)).toBe(false)
    expect(eventMatches({ type: 'pedido_entregue' }, { type: 'pedido_entregue', title: 'Pedido 1 entregue', data: { pedido: '1' } })).toBe(true)
    expect(eventMatches({ type: 'pedido_entregue' }, { type: 'venda', title: '', data: null })).toBe(false)
  })

  it('sem compra há X dias: prazo, só depois de ligar e uma vez por última compra', () => {
    const activatedAt = D('2026-12-01T00:00:00Z')
    const now = D('2026-12-29T12:00:00Z')
    const due = (lastPurchase: string, lastRunAt: string | null = null) => semCompraDue({ lastPurchase: D(lastPurchase), now, days: 30, activatedAt, lastRunAt: lastRunAt ? D(lastRunAt) : null })
    expect(due('2026-11-20T00:00:00Z')).toBe(true) // venceu em 20/12, depois de ligar
    expect(due('2026-12-10T00:00:00Z')).toBe(false) // ainda não fez 30 dias
    expect(due('2026-10-01T00:00:00Z')).toBe(false) // venceu antes de ligar (base antiga)
    expect(due('2026-11-20T00:00:00Z', '2026-12-20T01:00:00Z')).toBe(false) // já rodou para esta compra
    expect(due('2026-11-20T00:00:00Z', '2026-11-01T00:00:00Z')).toBe(true) // rodou para a compra anterior
    expect(semCompraDue({ lastPurchase: null, now, days: 30, activatedAt, lastRunAt: null })).toBe(false)
    expect(cleanTrigger({ type: 'sem_compra' })).toEqual({ trigger: { type: 'sem_compra', days: 30 } })
    expect(cleanTrigger({ type: 'sem_compra', days: 90 })).toEqual({ trigger: { type: 'sem_compra', days: 90 } })
    expect(cleanTrigger({ type: 'sem_compra', days: 0 })).toMatchObject({ error: expect.stringMatching(/dias/) })
  })

  it('comprou: qualquer compra ou só pedido da loja', () => {
    expect(cleanTrigger({ type: 'compra', source: 'loja' })).toEqual({ trigger: { type: 'compra', source: 'loja' } })
    const loja = { type: 'compra' as const, source: 'loja' as const }
    expect(eventMatches(loja, { type: 'venda', title: '', data: { pedido: '123' } })).toBe(true)
    expect(eventMatches(loja, { type: 'venda', title: '', data: { recordId: 'x' } })).toBe(false) // venda do atendimento
    expect(eventMatches(loja, { type: 'compra_site', title: '', data: null })).toBe(false)
  })
})

describe('automações da loja: cupom', () => {
  it('{cupom} e {desconto} precisam estar preenchidos para ligar', () => {
    const wa = { label: 'O passo "Enviar WhatsApp"', text: 'Use o cupom {cupom} e tenha {desconto} de desconto.' }
    expect(couponProblem([wa], null, null)).toMatch(/Cupom/)
    expect(couponProblem([wa], 'VOLTE10', null)).toMatch(/Desconto/)
    expect(couponProblem([wa], 'VOLTE10', 10)).toBeNull()
    expect(couponProblem([{ label: 'O e-mail "X"', text: 'cupom {cupom}', ownCoupon: 'DOEMAIL' }], null, null)).toBeNull()
    expect(couponProblem([{ label: 'x', text: 'Obrigado pelo pedido, {nome}!' }], null, null)).toBeNull()
  })

  it('limpa cupom e desconto e preenche o WhatsApp', () => {
    expect(cleanCoupon(' volte 10 ')).toBe('VOLTE10')
    expect(cleanCoupon('  ')).toBeNull()
    expect(cleanDiscount('15')).toBe(15)
    expect(cleanDiscount(0)).toBeNull()
    expect(cleanDiscount(95)).toBeNull()
    expect(cleanDiscount('')).toBeNull()
    expect(discountText(10)).toBe('10%')
    expect(fillWhatsapp('Oi {nome}, cupom {cupom} com {desconto} de desconto.', { name: 'Ana Souza', product: null, coupon: 'VOLTE10', discount: '10%' })).toBe('Oi Ana, cupom VOLTE10 com 10% de desconto.')
  })

  it('modelos da loja: 4 fluxos válidos, WhatsApp e e-mail, cupom só por variável', () => {
    const presets = storePresets('Loja X')
    expect(presets.map((p) => p.trigger.type)).toEqual(['compra', 'pedido_entregue', 'carrinho_abandonado', 'sem_compra'])
    for (const p of presets) {
      expect(cleanTrigger(p.trigger)).toEqual({ trigger: p.trigger })
      const steps = JSON.parse(JSON.stringify(p.steps).replace(/<email:[a-z-]+>/g, '11111111-1111-4111-8111-111111111111'))
      expect(cleanSteps(steps)).toEqual({ steps })
      expect(p.steps.some((s) => s.type === 'enviar_whatsapp')).toBe(true)
      expect(p.steps.some((s) => s.type === 'enviar_email')).toBe(true)
      for (const e of p.emails) expect(cleanBlocks(e.blocks)).not.toHaveProperty('error')
      const all = JSON.stringify(p)
      expect(all).not.toMatch(/R\$|\d+ ?%|prazo|frete grátis/i)
    }
    expect(presets[0]!.steps.some((s) => s.type === 'enviar_whatsapp' && /\{cupom\}/.test(s.text))).toBe(false)
  })
})
