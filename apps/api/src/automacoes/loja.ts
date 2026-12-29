/**
 * Automações da loja (Magazord): regras puras de contato, cupom, "sem compra" e "pedido entregue", e os modelos
 * prontos. Testadas em test/automacoes-loja.spec.ts.
 */
import { normalizePhone } from '../atendimento/br'
import type { Step, Trigger } from './fluxo'

/**
 * E-mails de repasse dos marketplaces: não são o e-mail do cliente (o marketplace esconde o endereço real), então
 * a automação não manda e-mail para eles.
 *
 * Origem da lista (dez/2026): no banco de desenvolvimento e no código não apareceu nenhum desses endereços (os pedidos
 * do Mercado Livre de lá vêm sem cliente ligado). Entraram só os padrões públicos e conhecidos:
 * - Amazon: mensagens comprador–vendedor saem de `...@marketplace.amazon.com.br` (e `.com`), endereço de repasse.
 * - Mercado Livre / Mercado Libre: e-mail anonimizado `...@mail.mercadolivre.com` / `...@mail.mercadolibre.com`
 *   (padrão das integrações antigas da API de pedidos; hoje a API do ML em geral não devolve o e-mail).
 * Além dos domínios, e-mail com asterisco ("jo****@gmail.com") é tratado como mascarado (Shopee, Magalu e outros
 * mostram assim). Se aparecer outro domínio de repasse nos pedidos reais, inclua aqui.
 */
export const MASKED_EMAIL_DOMAINS = ['marketplace.amazon.com.br', 'marketplace.amazon.com', 'mail.mercadolivre.com', 'mail.mercadolibre.com', 'mail.mercadolivre.com.br', 'mail.mercadolibre.com.ar'] as const

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** E-mail de repasse ou mascarado do marketplace (não é o endereço real do cliente). */
export function isMaskedEmail(email: string | null | undefined): boolean {
  const e = (email ?? '').trim().toLowerCase()
  if (!e) return false
  if (e.includes('*')) return true
  const domain = e.split('@')[1] ?? ''
  return MASKED_EMAIL_DOMAINS.some((d) => domain === d || domain.endsWith(`.${d}`))
}

/**
 * Celular para WhatsApp: brasileiro com DDD existente e 9 dígitos (+55 DD 9XXXX-XXXX). Telefone fixo não recebe
 * WhatsApp. Número de outro país (+DDI, já validado no cadastro) continua valendo, como nas outras automações.
 */
export function isWhatsappPhone(phone: string | null | undefined): boolean {
  const p = (phone ?? '').trim()
  if (!/^\+\d{8,15}$/.test(p)) return false
  if (!p.startsWith('+55')) return true
  // Celular (9 + 8 dígitos) ou fixo (2 a 5 + 7 dígitos): empresa usa WhatsApp Business em número fixo.
  return /^\+55\d{2}(9\d{8}|[2-5]\d{7})$/.test(p) && normalizePhone(p) === p
}

export interface ContactLead {
  phone: string | null
  email: string | null
  emailOptIn: boolean
  emailBouncedAt: Date | null
  emailInvalidAt: Date | null
  /** Pediu para não receber mais WhatsApp (respondeu SAIR na reativação). */
  whatsappOptOut?: boolean
}

/** Por que o cliente não recebe WhatsApp (null = pode receber). */
export function whatsappProblem(l: ContactLead): string | null {
  if (!l.phone) return 'sem telefone no cadastro'
  if (!isWhatsappPhone(l.phone)) return 'o telefone do cadastro não é válido para WhatsApp'
  if (l.whatsappOptOut) return 'pediu para não receber WhatsApp'
  return null
}

/** Por que o cliente não recebe e-mail (null = pode receber). */
export function emailProblem(l: ContactLead): string | null {
  if (!l.email) return 'sem e-mail no cadastro'
  if (!EMAIL.test(l.email.trim())) return 'e-mail do cadastro inválido'
  if (isMaskedEmail(l.email)) return 'e-mail mascarado do marketplace (não é o do cliente)'
  if (!l.emailOptIn) return 'sem consentimento para e-mail ou descadastrado'
  if (l.emailBouncedAt) return 'e-mail já foi devolvido antes'
  if (l.emailInvalidAt) return 'e-mail marcado como incorreto'
  return null
}

/** Por onde o cliente recebe: os dois canais quando tem os dois, só um quando só tem um, nenhum sem contato. */
export function contactChannels(l: ContactLead) {
  const why = { whatsapp: whatsappProblem(l), email: emailProblem(l) }
  return { whatsapp: !why.whatsapp, email: !why.email, why }
}

/** Mensagens do histórico quando o passo é pulado por falta de contato (não é erro). */
export const NO_WHATSAPP = 'Sem WhatsApp válido'
export const NO_EMAIL = 'Sem e-mail válido'

/** Situação 8 da Magazord. */
export const ORDER_DELIVERED = 8

/**
 * O pedido acabou de ficar Entregue? Só na mudança (antes outra situação, agora 8): pedido que já chega entregue na
 * primeira leitura (carga do histórico) não dispara, para não mandar mensagem de pedidos antigos.
 */
export function deliveredTransition(before: number | null | undefined, now: number): boolean {
  return before !== null && before !== undefined && before !== ORDER_DELIVERED && now === ORDER_DELIVERED
}

/**
 * Gatilho "Sem compra há X dias": a última compra do cliente passou do prazo, cruzou o prazo depois que o fluxo foi
 * ligado (ligar não dispara para a base antiga inteira) e o fluxo ainda não rodou para esta última compra (só volta
 * a disparar depois de uma compra nova).
 */
export function semCompraDue(p: { lastPurchase: Date | null; now: Date; days: number; activatedAt: Date | null; lastRunAt: Date | null }): boolean {
  if (!p.lastPurchase || !p.activatedAt) return false
  const day = 86_400_000
  const due = p.lastPurchase.getTime() + p.days * day
  if (due > p.now.getTime()) return false
  if (due < p.activatedAt.getTime()) return false
  return !p.lastRunAt || p.lastRunAt.getTime() < p.lastPurchase.getTime()
}

/** {desconto} no texto: o número com %, ex.: "10%". */
export const discountText = (d: number | null | undefined) => (d ? `${d}%` : '')

/** Cupom: maiúsculas, sem espaço (como na Magazord). Vazio = null. */
export function cleanCoupon(v: unknown): string | null {
  const c = typeof v === 'string' ? v.trim().toUpperCase().replace(/\s+/g, '').slice(0, 40) : ''
  return c || null
}

export function cleanDiscount(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null
  const n = Math.round(Number(v))
  return Number.isFinite(n) && n >= 1 && n <= 90 ? n : null
}

export interface CouponUse {
  /** Onde aparece, para a mensagem: 'o passo "Enviar WhatsApp"', 'o e-mail "X"'. */
  label: string
  text: string
  /** Cupom próprio do modelo de e-mail (vale para {cupom} quando a automação não tem). */
  ownCoupon?: string | null
}

/**
 * Pode ligar? Um texto com {cupom} precisa do cupom preenchido (o CRM não cria cupons: é o código criado à mão na
 * Magazord) e com {desconto}, do desconto. Devolve a mensagem do problema ou null.
 */
export function couponProblem(uses: CouponUse[], coupon: string | null | undefined, discount: number | null | undefined): string | null {
  for (const u of uses) {
    if (/\{cupom\}/i.test(u.text) && !coupon?.trim() && !u.ownCoupon?.trim()) return `${u.label} usa {cupom}: preencha o Cupom (código criado na Magazord) antes de ligar o fluxo.`
    if (/\{desconto\}/i.test(u.text) && !discount) return `${u.label} usa {desconto}: preencha o Desconto (%) antes de ligar o fluxo.`
  }
  return null
}

// ---------- Modelos da loja ----------

export interface StoreEmail {
  key: string
  name: string
  subject: string
  preheader: string
  /** Blocos do editor de e-mail (título, texto, carrinho, botão). */
  blocks: Record<string, unknown>[]
}

export interface StorePreset {
  key: string
  name: string
  description: string
  trigger: Trigger
  /** Passos; o e-mail usa `templateId: '<email:key>'`, trocado pelo id do modelo de e-mail criado. */
  steps: Step[]
  reentry: 'nunca' | 'apos_terminar'
  exitOnPurchase: boolean
  exitOnReply: boolean
  emails: StoreEmail[]
}

const p = (t: string) => `<p>${t}</p>`
const title = (t: string) => ({ type: 'titulo', html: p(t), align: 'left' })
const text = (...ps: string[]) => ({ type: 'texto', html: ps.map(p).join(''), align: 'left' })

/**
 * Os 4 fluxos da loja (nascem desligados): pós-compra, pedido entregue, carrinho abandonado e 30 dias sem compra.
 * Cada um manda WhatsApp e e-mail; quem não tem um dos contatos válidos recebe só pelo outro. Cupom e desconto só
 * pelas variáveis {cupom} e {desconto} (preenchidas no fluxo antes de ligar).
 */
export function storePresets(company: string): StorePreset[] {
  const wa = (id: string, t: string): Step => ({ id, type: 'enviar_whatsapp', numberId: null, openRecord: false, text: t })
  const mail = (id: string, key: string): Step => ({ id, type: 'enviar_email', templateId: `<email:${key}>` })
  return [
    {
      key: 'pos-compra',
      name: 'Loja: pós-compra (obrigado pelo pedido)',
      description: 'Pedido pago na loja ou nos marketplaces (cliente com contato no cadastro): agradece por WhatsApp e e-mail.',
      trigger: { type: 'compra', source: 'loja' },
      reentry: 'apos_terminar',
      exitOnPurchase: false,
      exitOnReply: false,
      steps: [
        { id: 'esperar-1', type: 'esperar', amount: 30, unit: 'minutos' },
        wa('whatsapp-1', `Olá, {nome}! Aqui é da ${company}. Recebemos o seu pedido, obrigado pela confiança! Se tiver qualquer dúvida sobre o pedido ou a peça, é só responder esta mensagem.`),
        mail('email-1', 'pos-compra'),
      ],
      emails: [
        {
          key: 'pos-compra',
          name: 'Loja: obrigado pelo pedido',
          subject: 'Obrigado pelo seu pedido, {primeiro_nome}!',
          preheader: 'Recebemos o seu pedido.',
          blocks: [title('Obrigado pelo seu pedido!'), text('Olá, {primeiro_nome}!', `Recebemos o seu pedido na ${company} e já estamos cuidando dele.`, 'Se tiver qualquer dúvida sobre o pedido ou sobre a aplicação da peça, é só responder este e-mail.')],
        },
      ],
    },
    {
      key: 'entregue',
      name: 'Loja: pedido entregue (avaliação + cupom da próxima compra)',
      description: 'Pedido que passou para 8 - Entregue na Magazord: um dia depois pergunta se deu tudo certo e oferece o cupom da próxima compra.',
      trigger: { type: 'pedido_entregue' },
      reentry: 'apos_terminar',
      exitOnPurchase: false,
      exitOnReply: false,
      steps: [
        { id: 'esperar-1', type: 'esperar', amount: 1, unit: 'dias' },
        wa('whatsapp-1', `Olá, {nome}! Aqui é da ${company}. O seu pedido foi entregue: deu tudo certo com a peça? A sua opinião nos ajuda muito, é só responder esta mensagem. Na próxima compra, use o cupom {cupom} para ter {desconto} de desconto.`),
        mail('email-1', 'entregue'),
      ],
      emails: [
        {
          key: 'entregue',
          name: 'Loja: pedido entregue',
          subject: '{primeiro_nome}, deu tudo certo com o seu pedido?',
          preheader: 'Conte para nós como foi.',
          blocks: [title('Seu pedido foi entregue'), text('Olá, {primeiro_nome}!', 'O seu pedido foi entregue. Deu tudo certo com a peça? A sua opinião nos ajuda muito: é só responder este e-mail.', 'Na próxima compra, use o cupom <strong>{cupom}</strong> para ter {desconto} de desconto.')],
        },
      ],
    },
    {
      key: 'carrinho',
      name: 'Loja: carrinho abandonado (WhatsApp + e-mail)',
      description: 'Carrinho parado sem compra na Magazord: uma hora depois lembra por WhatsApp e e-mail (com os produtos e o link do carrinho). Sai do fluxo se comprar.',
      trigger: { type: 'carrinho_abandonado' },
      reentry: 'apos_terminar',
      exitOnPurchase: true,
      exitOnReply: true,
      steps: [
        { id: 'esperar-1', type: 'esperar', amount: 1, unit: 'horas' },
        wa('whatsapp-1', `Olá, {nome}! Aqui é da ${company}. Vimos que {produto} ficou no seu carrinho. Se ficou alguma dúvida sobre a peça ou a aplicação, é só responder esta mensagem. Para finalizar, use o cupom {cupom} e tenha {desconto} de desconto.`),
        mail('email-1', 'carrinho'),
      ],
      emails: [
        {
          key: 'carrinho',
          name: 'Loja: carrinho abandonado',
          subject: '{primeiro_nome}, seus produtos ainda estão no carrinho',
          preheader: 'Finalize a compra com o seu cupom.',
          blocks: [
            title('Seus produtos ainda estão no carrinho'),
            text('Olá, {primeiro_nome}!', 'Separamos os produtos que ficaram no seu carrinho. Se ficou alguma dúvida sobre a peça ou a aplicação, é só responder este e-mail.', 'Para finalizar, use o cupom <strong>{cupom}</strong> e tenha {desconto} de desconto.'),
            { type: 'carrinho', columns: 2, showPrices: true },
            { type: 'botao', text: 'Voltar ao carrinho', url: '{link_carrinho}', align: 'center' },
          ],
        },
      ],
    },
    {
      key: 'sem-compra',
      name: 'Loja: sem compra há 30 dias (volta com cupom)',
      description: 'Cliente que comprou e está há 30 dias sem comprar (loja ou marketplaces): convida a voltar com o cupom. Volta a valer só depois de uma compra nova.',
      trigger: { type: 'sem_compra', days: 30 },
      reentry: 'apos_terminar',
      exitOnPurchase: true,
      exitOnReply: true,
      steps: [
        wa('whatsapp-1', `Olá, {nome}! Aqui é da ${company}. Faz um tempo que você não compra com a gente. Se precisar de peças ou filtros para a sua máquina, estamos à disposição: na próxima compra, use o cupom {cupom} e tenha {desconto} de desconto.`),
        mail('email-1', 'sem-compra'),
      ],
      emails: [
        {
          key: 'sem-compra',
          name: 'Loja: volte a comprar (cupom)',
          subject: '{primeiro_nome}, um cupom para a sua próxima compra',
          preheader: 'Estamos à disposição para ajudar.',
          blocks: [title('Sentimos a sua falta'), text('Olá, {primeiro_nome}!', `Faz um tempo que você não compra na ${company}. Se precisar de peças ou filtros para a sua máquina, estamos à disposição: é só responder este e-mail.`, 'Na próxima compra, use o cupom <strong>{cupom}</strong> e tenha {desconto} de desconto.')],
        },
      ],
    },
  ]
}
