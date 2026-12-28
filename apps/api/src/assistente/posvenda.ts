/**
 * Pós-venda do Mercado Livre (funções puras, testadas em test/assistente-posvenda.spec.ts): o que o comprador perguntou
 * (frete/envio ou quando chega) e o texto da resposta automática.
 *
 * Regras da mensageria pós-venda do Mercado Livre (developers, "Mensajería post venta"): o vendedor não inicia a
 * conversa, só responde; até 350 caracteres por mensagem, sem quebra de linha CRLF; no Brasil (MLB) o destinatário é o
 * agente de mensagens do país (to.user_id = 3037675074), que entrega ao comprador.
 */
import { extractCep, type FreightOption, formatCep } from './frete'

export const POSVENDA_MAX = 350
/** Agente de mensagens do Mercado Livre no Brasil (tabela "IDs de los Agentes"). */
export const ML_AGENT_MLB = '3037675074'

export type PostSaleKind = 'rastreio' | 'frete' | 'nf' | 'instalacao' | 'garantia' | null

const TRACK = /\bquando (chega|vai chegar|ser[aá] entregue|entrega|sai|vai sair|enviam|envia)|\brastrei|c[oó]digo de rastre|\bj[aá] (foi )?(enviad|despachad|postad|saiu)|\bprevis[aã]o (de )?(entrega|chegada)|\bprazo de entrega|\bonde est[aá] (o|meu) (pedido|produto|pe[cç]a)|\bn[aã]o chegou|\bainda n[aã]o (recebi|chegou)/i
const FREIGHT = /\bfrete|\bcep\b|\bcombinar (o )?envio|\bvalor (do|de) envio|\bquanto fica (o )?(frete|envio)|\bmanda(m|r)? (por|pela|via)|\bop[cç](õ|o)es de (envio|frete)|\btransportadora/i

const WARRANTY = /\bdefeit|\bn[aã]o (funciona|serviu|serve|encaixa|encaixou|liga)|\bquebrad|\bveio (errad|quebrad|danificad|amassad|faltando|com defeito)|\bpe[cç]a errada|\bavaria|\bdanificad|\bgarantia|\btroca(r)?\b|\bdevolu|\bdevolver|\bvazando|\bvazamento|\bfaltou|\bfaltando/i
const INVOICE = /\bnota fiscal|\bnf-?e?\b|\bdanfe|\bnota da compra|\bxml da nota|\bcupom fiscal/i
const INSTALL = /\bcomo (instal|coloc|mont|troc[ao] a pe[cç]a|aplic)|\binstala[cç][aã]o|\bmanual (de|da)|\btorque|\bmontagem|\bpasso a passo/i

/**
 * Assunto da mensagem. Defeito, peça errada ou troca vêm primeiro (abrem chamado de garantia), depois rastreio (quando
 * chega), nota fiscal, instalação e frete (combinar o envio).
 */
export function classifyPostSale(text: string): PostSaleKind {
  const t = (text ?? '').normalize('NFC')
  if (WARRANTY.test(t)) return 'garantia'
  if (TRACK.test(t)) return 'rastreio'
  if (INVOICE.test(t)) return 'nf'
  if (INSTALL.test(t)) return 'instalacao'
  if (FREIGHT.test(t) || extractCep(t)) return 'frete'
  return null
}

const brl = (v: number) => `R$ ${v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const clip = (s: string) => s.replace(/\r?\n/g, ' ').replace(/\s{2,}/g, ' ').trim().slice(0, POSVENDA_MAX)

/** Até 3 opções numa mensagem curta (o Mercado Livre aceita 350 caracteres). */
export function freightMessage(cep: string, options: FreightOption[]) {
  const parts = options.slice(0, 3).map((o, i) => `${i + 1}) ${o.name}: ${o.price === 0 ? 'grátis' : brl(o.price)}${o.days !== null ? `, até ${o.days} ${o.days === 1 ? 'dia útil' : 'dias úteis'}` : ''}`)
  return clip(`Olá! Opções de frete para o CEP ${formatCep(cep)}: ${parts.join(' · ')}. Qual prefere? Assim que confirmar, enviamos o pedido.`)
}

export const askCepMessage = () => clip('Olá! Obrigado pela compra. Para calcularmos o frete, por favor nos informe o CEP de entrega que enviamos as opções com valores e prazos.')

export interface TrackingInfo {
  carrier: string | null
  code: string | null
  shippedAt: Date | null
  expected: Date | null
  delivered: Date | null
  status: string | null
}

const dmy = (d: Date) => d.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit' })

/** Resposta com o rastreio; null quando o envio ainda não tem o que informar (uma pessoa responde). */
export function trackingMessage(t: TrackingInfo): string | null {
  if (t.delivered) return clip(`Olá! Pelo nosso sistema, o pedido foi entregue em ${dmy(t.delivered)}${t.carrier ? ` pela ${t.carrier}` : ''}. Se não recebeu, nos avise aqui que verificamos.`)
  if (!t.code && !t.shippedAt) return null
  const parts = [`Olá! Seu pedido foi enviado${t.shippedAt ? ` em ${dmy(t.shippedAt)}` : ''}${t.carrier ? ` pela ${t.carrier}` : ''}.`]
  if (t.code) parts.push(`Código de rastreio: ${t.code}.`)
  if (t.expected) parts.push(`Previsão de entrega: ${dmy(t.expected)}.`)
  parts.push('Qualquer dúvida, estamos à disposição.')
  return clip(parts.join(' '))
}

/** Motivo do chamado de garantia pelo texto do comprador (Garantia e devoluções). */
export function warrantyReason(text: string): { kind: 'GARANTIA' | 'DEVOLUCAO'; reason: 'DEFEITO' | 'PECA_ERRADA' | 'AVARIA_TRANSPORTE' | 'ARREPENDIMENTO' | 'FALTA' } {
  const t = (text ?? '').toLowerCase()
  if (/errad|n[aã]o (serviu|serve|encaixa|encaixou)/.test(t)) return { kind: 'DEVOLUCAO', reason: 'PECA_ERRADA' }
  if (/avaria|amassad|danificad|quebrad.*(transporte|entrega|caixa)|veio quebrad/.test(t)) return { kind: 'GARANTIA', reason: 'AVARIA_TRANSPORTE' }
  if (/faltou|faltando/.test(t)) return { kind: 'GARANTIA', reason: 'FALTA' }
  if (/desist|arrepend|n[aã]o quero mais|cancelar/.test(t)) return { kind: 'DEVOLUCAO', reason: 'ARREPENDIMENTO' }
  return { kind: 'GARANTIA', reason: 'DEFEITO' }
}

/** Textos fixos do pós-venda, editáveis em Assistente ML › Configurações (vazio = o padrão). */
export const POSVENDA_TEXTS = {
  nf: 'Olá! A nota fiscal desta compra fica disponível no Mercado Livre, em Minhas compras, no detalhe do pedido. Se ela não aparecer, nos avise por aqui que verificamos.',
  instalacao: 'Olá! Para orientar a instalação, nos informe a marca, o modelo e a série da máquina. Nossa equipe técnica responde por aqui.',
  garantia: 'Olá! Sentimos muito pelo ocorrido. Abrimos o chamado {chamado} para analisar o seu caso. Se puder, envie por aqui fotos da peça e da etiqueta da embalagem. Nossa equipe retorna por esta conversa.',
}

/** Texto do pós-venda com o número do chamado (no limite do Mercado Livre). */
export function postSaleText(template: string, vars: { chamado?: string } = {}) {
  return clip(template.replace(/\{chamado\}/g, vars.chamado ?? ''))
}

/** Resposta de instalação a partir da base de conhecimento: o artigo achado, cortado no limite. */
export function installMessage(answer: string | null, fallback: string) {
  return clip(answer ? `Olá! ${answer}` : fallback)
}
