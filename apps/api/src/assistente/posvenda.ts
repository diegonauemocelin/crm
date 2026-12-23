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

export type PostSaleKind = 'rastreio' | 'frete' | null

const TRACK = /\bquando (chega|vai chegar|ser[aá] entregue|entrega|sai|vai sair|enviam|envia)|\brastrei|c[oó]digo de rastre|\bj[aá] (foi )?(enviad|despachad|postad|saiu)|\bprevis[aã]o (de )?(entrega|chegada)|\bprazo de entrega|\bonde est[aá] (o|meu) (pedido|produto|pe[cç]a)|\bn[aã]o chegou|\bainda n[aã]o (recebi|chegou)/i
const FREIGHT = /\bfrete|\bcep\b|\bcombinar (o )?envio|\bvalor (do|de) envio|\bquanto fica (o )?(frete|envio)|\bmanda(m|r)? (por|pela|via)|\bop[cç](õ|o)es de (envio|frete)|\btransportadora/i

/** Assunto da mensagem: rastreio (quando chega) vem antes de frete (combinar o envio). */
export function classifyPostSale(text: string): PostSaleKind {
  const t = (text ?? '').normalize('NFC')
  if (TRACK.test(t)) return 'rastreio'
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
