/** Regras dos atendimentos de Pré/Pós-Vendas. Funções puras (testadas em test/atendimento.spec.ts). */

import { addBusinessMs, type BusinessHours } from '../whatsapp/envio'

/** Prazo em horas contado no horário comercial (sem almoço, noite e dias fechados); sem horário, o tempo corrido. */
export function deadline(from: Date, hours: number, h?: BusinessHours | null) {
  return h ? addBusinessMs(h, from, hours * 3_600_000) : new Date(from.getTime() + hours * 3_600_000)
}

export type SaleStatus = 'SIM' | 'NAO' | 'NEGOCIACAO'
export type ReturnStatus = 'SIM' | 'NAO' | 'PENDENTE'

export interface RecordState {
  forwarded: boolean
  returnStatus: ReturnStatus | null
  saleStatus: SaleStatus
  lostReasonId: string | null
  invoiceNumber: string | null
  saleValue: number | null
}

/**
 * Regras da especificação: motivo obrigatório na venda perdida; NF obrigatória na venda realizada. O valor da venda vem
 * da NF-e importada (XML) pelo número da nota; enquanto o XML não chega, pode ficar em branco ou ser digitado.
 */
export function validateRecord(r: RecordState): string | null {
  if (r.saleStatus === 'NAO' && !r.lostReasonId) return 'Informe o motivo da venda perdida.'
  if (r.saleStatus === 'SIM') {
    if (!r.invoiceNumber?.trim()) return 'Informe o número da nota fiscal da venda.'
    if (r.saleValue !== null && r.saleValue !== undefined && !(r.saleValue > 0)) return 'Valor da venda inválido.'
  }
  if (r.returnStatus && !r.forwarded) return 'Só é possível informar o retorno do vendedor se o lead foi repassado.'
  return null
}

/**
 * Ajustes automáticos coerentes com a situação:
 * - ao repassar, o retorno fica "Pendente" e a data do repasse é registrada (base do alerta);
 * - ao marcar retorno "Sim", registra quando o vendedor retornou (tempo médio de retorno);
 * - fora da venda perdida não há motivo; fora da venda realizada não há NF/valor.
 */
export function applyAutomaticFields<T extends RecordState & { forwardedAt?: Date | null; returnedAt?: Date | null }>(
  next: T,
  prev: (RecordState & { forwardedAt?: Date | null; returnedAt?: Date | null }) | null,
  now = new Date(),
): T {
  const out = { ...next }
  if (out.forwarded && !prev?.forwarded) {
    out.forwardedAt ??= now
    out.returnStatus ??= 'PENDENTE'
  }
  if (!out.forwarded) {
    out.forwardedAt = null
    out.returnStatus = null
    out.returnedAt = null
  }
  if (out.returnStatus === 'SIM' && prev?.returnStatus !== 'SIM') out.returnedAt ??= now
  if (out.returnStatus !== 'SIM') out.returnedAt = null
  if (out.saleStatus !== 'NAO') out.lostReasonId = null
  if (out.saleStatus !== 'SIM') {
    out.invoiceNumber = null
    out.saleValue = null
  }
  return out
}

/** Atendimento repassado, ainda sem retorno do vendedor, há mais tempo que o limite configurado (em horário comercial). */
export function isOverdue(r: { forwarded: boolean; returnStatus: ReturnStatus | null; forwardedAt: Date | null }, alertHours: number, now = new Date(), h?: BusinessHours | null) {
  return r.forwarded && r.returnStatus === 'PENDENTE' && !!r.forwardedAt && now.getTime() > deadline(r.forwardedAt, alertHours, h).getTime()
}

// ---------- Em negociação: prazo para chamar o cliente ----------

/** Pré-venda repassada ao vendedor e ainda sem resultado: o cliente precisa ser chamado dentro do prazo. */
export function inNegotiation(r: { kind?: 'PRE_VENDAS' | 'POS_VENDAS'; forwarded: boolean; saleStatus: SaleStatus }) {
  return (r.kind ?? 'PRE_VENDAS') === 'PRE_VENDAS' && r.forwarded && r.saleStatus === 'NEGOCIACAO'
}

/**
 * Prazo para chamar o cliente depois de uma alteração:
 * - fora da negociação (vendeu, perdeu ou não está repassada): sem prazo;
 * - data escolhida na ficha: vale ela;
 * - acabou de entrar em negociação: agora + prazo configurado;
 * - continua em negociação: mantém o prazo que já tinha.
 */
export function nextCallDue(
  next: { kind?: 'PRE_VENDAS' | 'POS_VENDAS'; forwarded: boolean; saleStatus: SaleStatus },
  prev: { kind?: 'PRE_VENDAS' | 'POS_VENDAS'; forwarded: boolean; saleStatus: SaleStatus; callDueAt: Date | null } | null,
  callHours: number,
  chosen?: Date | null,
  now = new Date(),
  h?: BusinessHours | null,
): Date | null {
  if (!inNegotiation(next)) return null
  if (chosen) return chosen
  const fresh = deadline(now, callHours, h)
  if (!prev || !inNegotiation(prev)) return fresh
  return prev.callDueAt ?? fresh
}

/** Em negociação e o prazo para chamar o cliente já passou. */
export function isCallOverdue(r: { kind?: 'PRE_VENDAS' | 'POS_VENDAS'; forwarded: boolean; saleStatus: SaleStatus; callDueAt: Date | null }, now = new Date()) {
  return inNegotiation(r) && !!r.callDueAt && r.callDueAt.getTime() < now.getTime()
}

// ---------- Mensagem automática no dia seguinte ----------

export interface NextDayMessage {
  enabled: boolean
  /** Horário de São Paulo (HH:MM) a partir do qual a mensagem sai. */
  time: string
  text: string
  /** Número que envia para quem não chamou por WhatsApp (vazio: o primeiro dos escolhidos que estiver conectado). */
  numberId: string | null
  /** Números de WhatsApp cujos atendimentos recebem a mensagem (ex.: só o de Pré-vendas); sai pelo mesmo número. */
  numberIds: string[]
  /** Também para quem não chamou por WhatsApp (veio de formulário): sai pelo numberId. */
  withoutChat: boolean
  /** Só pré-venda marcada "Repassou ao vendedor"; o dia seguinte conta a partir do repasse. */
  onlyForwarded: boolean
  /** Situações da venda que recebem a mensagem. */
  saleStatuses: SaleStatusKey[]
  /** Espera entre um envio e o próximo pelo mesmo número, sorteada entre o mínimo e o máximo (minutos). */
  gapMin: number
  gapMax: number
}

export type SaleStatusKey = 'NEGOCIACAO' | 'SIM' | 'NAO'
export const SALE_STATUS_KEYS: SaleStatusKey[] = ['NEGOCIACAO', 'SIM', 'NAO']

export const DEFAULT_NEXT_DAY_TEXT =
  'Olá, {nome}! Tudo bem? Ontem você entrou em contato com a gente. Conseguimos te ajudar com o que precisava? Se ficou alguma dúvida, é só responder esta mensagem.'

export const DEFAULT_NEXT_DAY: NextDayMessage = { enabled: false, time: '09:00', text: DEFAULT_NEXT_DAY_TEXT, numberId: null, numberIds: [], withoutChat: false, onlyForwarded: true, saleStatuses: SALE_STATUS_KEYS, gapMin: 3, gapMax: 20 }

/** Configuração salva (ou incompleta) com valores válidos. */
export function cleanNextDay(raw: Partial<NextDayMessage> | null | undefined): NextDayMessage {
  const r = raw ?? {}
  const time = typeof r.time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(r.time) ? r.time : DEFAULT_NEXT_DAY.time
  const text = typeof r.text === 'string' && r.text.trim() ? r.text.trim().slice(0, 1000) : DEFAULT_NEXT_DAY_TEXT
  const statuses = Array.isArray(r.saleStatuses) ? SALE_STATUS_KEYS.filter((k) => r.saleStatuses!.includes(k)) : SALE_STATUS_KEYS
  const numberId = typeof r.numberId === 'string' ? r.numberId : null
  const ids = Array.isArray(r.numberIds) ? [...new Set(r.numberIds.filter((x): x is string => typeof x === 'string'))].slice(0, 50) : null
  return {
    enabled: r.enabled === true,
    time,
    text,
    numberId,
    // Salva antes desta escolha: só o número que estava selecionado (nunca todos os números conectados).
    numberIds: ids ?? (numberId ? [numberId] : []),
    withoutChat: r.withoutChat === true,
    // Configuração salva antes desta regra: só repassadas (é o que faz sentido para a mensagem de pós-venda).
    onlyForwarded: r.onlyForwarded !== false,
    saleStatuses: statuses.length ? statuses : SALE_STATUS_KEYS,
    ...cleanGap(r.gapMin, r.gapMax),
  }
}

/** Intervalo entre envios: de 1 a 120 minutos, mínimo nunca maior que o máximo (padrão 3 a 20). */
function cleanGap(min: unknown, max: unknown) {
  const int = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(120, Math.max(1, Math.round(v))) : d)
  const a = int(min, DEFAULT_NEXT_DAY.gapMin)
  const b = int(max, DEFAULT_NEXT_DAY.gapMax)
  return { gapMin: Math.min(a, b), gapMax: Math.max(a, b) }
}

/** Espera sorteada até o próximo envio (ms), para o WhatsApp não ver um padrão de robô e bloquear o número. */
export function nextGapMs(cfg: Pick<NextDayMessage, 'gapMin' | 'gapMax'>, random = Math.random) {
  return Math.round((cfg.gapMin + random() * (cfg.gapMax - cfg.gapMin)) * 60_000)
}

/**
 * Conversa finalizada ou arquivada não recebe a mensagem do dia seguinte: arquivada agora, ou finalizada depois que
 * o cliente chamou (atendimento encerrado).
 */
export function conversationClosed(conv: { status: string; closedAt: Date | null } | null, leadAt: Date) {
  if (!conv) return false
  return conv.status === 'ARQUIVADA' || (!!conv.closedAt && conv.closedAt >= leadAt)
}

/**
 * Janela da mensagem do dia seguinte, no horário de São Paulo (UTC-3): a partir do horário configurado de hoje,
 * vale para quem abriu pré-venda ontem. Antes do horário, nada sai (null).
 */
export function nextDayWindow(time: string, now = new Date()): { from: Date; to: Date; day: string } | null {
  const local = new Date(now.getTime() - 3 * 3_600_000).toISOString()
  if (local.slice(11, 16) < time) return null
  const today = local.slice(0, 10)
  const to = new Date(`${today}T00:00:00-03:00`)
  const from = new Date(to.getTime() - 86_400_000)
  return { from, to, day: new Date(from.getTime() - 3 * 3_600_000).toISOString().slice(0, 10) }
}

// ---------- Mensagem depois do repasse ao vendedor ----------

export interface ForwardMessage {
  enabled: boolean
  /** Quanto tempo depois do repasse (minutos de horário comercial, quando ele está ligado). */
  delayMinutes: number
  /** Texto com {nome} (primeiro nome do cliente) e {vendedor} (primeiro nome do vendedor). */
  text: string
  /** Números de WhatsApp cujos atendimentos recebem a mensagem; sai pelo mesmo número. */
  numberIds: string[]
  /** Também para quem não chamou por WhatsApp (veio de formulário): sai pelo numberId. */
  withoutChat: boolean
  numberId: string | null
  gapMin: number
  gapMax: number
  /** Quando foi ligada: só repasses a partir daqui (ligar não dispara para os repasses antigos). */
  since: string | null
}

export const DEFAULT_FORWARD_TEXT =
  'Olá, {nome}! Seu atendimento foi encaminhado para o vendedor {vendedor}, que vai dar continuidade ao seu pedido. Se precisar de algo, é só responder esta mensagem.'

/** Na hora em que o Pré-Vendas marca "Repassou ao vendedor" (decisão de 28/10/2026); dá para pôr um tempo. */
export const DEFAULT_FORWARD_MESSAGE: ForwardMessage = { enabled: false, delayMinutes: 0, text: DEFAULT_FORWARD_TEXT, numberIds: [], withoutChat: false, numberId: null, gapMin: 3, gapMax: 20, since: null }

export const DEFAULT_CONTACT_CHECK_TEXT = 'Olá, {nome}! O vendedor {vendedor} já entrou em contato com você? Se ainda não, é só responder esta mensagem que a gente agiliza.'

/** Pergunta ao cliente, 30 minutos depois do repasse, se o vendedor já entrou em contato. */
export const DEFAULT_CONTACT_CHECK: ForwardMessage = { ...DEFAULT_FORWARD_MESSAGE, delayMinutes: 30, text: DEFAULT_CONTACT_CHECK_TEXT }

export function cleanForwardMessage(raw: Partial<ForwardMessage> | null | undefined, fallback: ForwardMessage = DEFAULT_FORWARD_MESSAGE): ForwardMessage {
  const r = raw ?? {}
  const delay = Math.round(Number(r.delayMinutes))
  const numberId = typeof r.numberId === 'string' ? r.numberId : null
  return {
    enabled: r.enabled === true,
    delayMinutes: r.delayMinutes !== undefined && r.delayMinutes !== null && Number.isFinite(delay) && delay >= 0 && delay <= 7 * 24 * 60 ? delay : fallback.delayMinutes,
    text: typeof r.text === 'string' && r.text.trim() ? r.text.trim().slice(0, 1000) : fallback.text,
    numberIds: Array.isArray(r.numberIds) ? [...new Set(r.numberIds.filter((x): x is string => typeof x === 'string'))].slice(0, 50) : [],
    withoutChat: r.withoutChat === true,
    numberId,
    ...cleanGap(r.gapMin, r.gapMax),
    since: typeof r.since === 'string' && !Number.isNaN(Date.parse(r.since)) ? r.since : null,
  }
}

export const cleanContactCheck = (raw: Partial<ForwardMessage> | null | undefined) => cleanForwardMessage(raw, DEFAULT_CONTACT_CHECK)

// ---------- Chamar o cliente de novo depois que a pré-venda fechou ----------

export interface ReactivationStep {
  enabled: boolean
  /** Dias corridos depois do resultado (venda ou perda). */
  days: number
  /** Texto com {nome}, {vendedor} e {marca} (marcas da máquina da pré-venda). */
  text: string
  /** Texto próprio por tipo de cliente (id do tipo → texto), ex.: consumidor final e revenda. Sem texto: usa o padrão. */
  byType?: Record<string, string>
}

/** Texto da mensagem para o tipo de cliente da pré-venda (o do tipo, se tiver; senão o padrão). */
export function stepTextFor(step: ReactivationStep, customerTypeId: string | null | undefined): string {
  return (customerTypeId && step.byType?.[customerTypeId]?.trim()) || step.text
}

function cleanByType(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(raw as Record<string, unknown>).slice(0, 30)) {
    if (/^[0-9a-f-]{36}$/i.test(k) && typeof v === 'string' && v.trim()) out[k] = v.trim().slice(0, 1000)
  }
  return out
}

export interface Reactivation {
  enabled: boolean
  /** Número fixo por onde todas saem. */
  numberId: string | null
  gapMin: number
  gapMax: number
  /** Quando foi ligada: só as mensagens que vencem daqui em diante (ligar não dispara para a base inteira). */
  since: string | null
  /** Até 3 mensagens para quem não comprou e até 3 para quem comprou (recompra). */
  lost: ReactivationStep[]
  sold: ReactivationStep[]
}

export const REACTIVATION_STEPS = 3

export const DEFAULT_REACTIVATION: Reactivation = {
  enabled: false,
  numberId: null,
  gapMin: 2,
  gapMax: 10,
  since: null,
  lost: [
    { enabled: true, days: 30, text: 'Olá, {nome}! Tudo bem? Aqui é da Usaparts. Conversamos há um tempo sobre peças para a sua máquina {marca}. Está precisando de alguma coisa? Filtros, material de desgaste, peças de manutenção... é só responder esta mensagem que a gente ajuda.' },
    { enabled: true, days: 90, text: 'Olá, {nome}! Como está a sua máquina {marca}? Aqui é da Usaparts. Se estiver chegando a hora da manutenção, temos filtros, material de desgaste e peças de reposição. Quer que a gente faça um orçamento?' },
    { enabled: true, days: 180, text: 'Olá, {nome}! Passando para saber se está precisando de alguma peça para a sua máquina {marca}: filtros, dentes, lâminas, material de desgaste... É só responder que a Usaparts ajuda.' },
  ],
  sold: [
    { enabled: true, days: 60, text: 'Olá, {nome}! Tudo certo com as peças que você comprou com a gente? Aqui é da Usaparts. Se precisar de mais alguma coisa para a sua máquina {marca}, como filtros ou material de desgaste, é só responder esta mensagem.' },
    { enabled: true, days: 120, text: 'Olá, {nome}! Já está chegando a hora da manutenção da sua máquina {marca}? Temos filtros, material de desgaste e peças de reposição. Quer um orçamento?' },
    { enabled: true, days: 180, text: 'Olá, {nome}! Como está a sua máquina {marca}? Se estiver precisando de peças, filtros ou material de desgaste, a Usaparts está à disposição. É só responder.' },
  ],
}

function cleanSteps(raw: unknown, fallback: ReactivationStep[]): ReactivationStep[] {
  const list = Array.isArray(raw) ? (raw as Partial<ReactivationStep>[]) : []
  const steps = fallback.map((f, i) => {
    const r = list[i] ?? {}
    const days = Math.round(Number(r.days))
    return {
      enabled: list[i] ? r.enabled === true : f.enabled,
      days: Number.isFinite(days) && days >= 1 && days <= 1095 ? days : f.days,
      text: typeof r.text === 'string' && r.text.trim() ? r.text.trim().slice(0, 1000) : f.text,
      byType: cleanByType(r.byType),
    }
  })
  // Em ordem de dias: a 2ª nunca antes da 1ª.
  return steps.sort((a, b) => a.days - b.days)
}

export function cleanReactivation(raw: Partial<Reactivation> | null | undefined): Reactivation {
  const r = raw ?? {}
  return {
    enabled: r.enabled === true,
    numberId: typeof r.numberId === 'string' ? r.numberId : null,
    ...cleanGap(r.gapMin ?? DEFAULT_REACTIVATION.gapMin, r.gapMax ?? DEFAULT_REACTIVATION.gapMax),
    since: typeof r.since === 'string' && !Number.isNaN(Date.parse(r.since)) ? r.since : null,
    lost: cleanSteps(r.lost, DEFAULT_REACTIVATION.lost),
    sold: cleanSteps(r.sold, DEFAULT_REACTIVATION.sold),
  }
}

/** Texto da mensagem: {marca} vira as marcas da máquina (ou some, sem deixar espaço sobrando). */
export function reactivationText(text: string, v: { nome?: string | null; vendedor?: string | null; marcas: string[] }) {
  const marca = v.marcas.length > 1 ? `${v.marcas.slice(0, -1).join(', ')} e ${v.marcas.at(-1)}` : (v.marcas[0] ?? '')
  return text.replace(/\{marca\}/gi, marca).replace(/[ \t]{2,}/g, ' ')
}

// ---------- Pré-venda perdida sem pós-venda ----------

/** Motivo de perda que, por padrão, não gera pós-venda: produto que a empresa não tem ("Não temos o produto", "Sem estoque"). */
export function skipsPostSale(reason: string) {
  const n = reason.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  return /(sem|nao (tem|temos|possui|possuimos|trabalha|trabalhamos)|falta|em falta|fora de linha).*(produto|peca|estoque)|(produto|peca).*(indisponivel|em falta|nao encontrad|fora de linha)|sem estoque/.test(n)
}

// ---------- Resumo do dia para cada vendedor ----------

export interface SellerDigest {
  enabled: boolean
  /** Horário de São Paulo (HH:MM) a partir do qual o resumo do dia sai. */
  time: string
  /** Abertura da mensagem; a lista de clientes vem logo abaixo. */
  text: string
  /** Número da empresa que envia (vazio: o primeiro conectado). */
  numberId: string | null
  /** Um cliente por mensagem (como se faz copiando e colando, cada telefone fica clicável) ou tudo numa lista só. */
  split: boolean
  /** Todos os vendedores (com telefone) ou só os escolhidos em sellerIds. */
  allSellers: boolean
  sellerIds: string[]
}

export const DEFAULT_DIGEST_TEXT = 'Olá, {vendedor}! Resumo de hoje ({data}): {quantidade} cliente(s) da pré-venda repassado(s) para você. Não deixe de chamar todos:'

export const DEFAULT_DIGEST: SellerDigest = { enabled: false, time: '18:00', text: DEFAULT_DIGEST_TEXT, numberId: null, split: true, allSellers: true, sellerIds: [] }

export function cleanDigest(raw: Partial<SellerDigest> | null | undefined): SellerDigest {
  const r = raw ?? {}
  const time = typeof r.time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(r.time) ? r.time : DEFAULT_DIGEST.time
  const text = typeof r.text === 'string' && r.text.trim() ? r.text.trim().slice(0, 1000) : DEFAULT_DIGEST_TEXT
  return { enabled: r.enabled === true, time, text, numberId: typeof r.numberId === 'string' ? r.numberId : null,
    split: r.split !== false,
    allSellers: r.allSellers !== false,
    sellerIds: Array.isArray(r.sellerIds) ? [...new Set(r.sellerIds.filter((x): x is string => typeof x === 'string'))].slice(0, 500) : [],
  }
}

/** O vendedor recebe o resumo? Ligado, e todos ou entre os escolhidos. */
export function digestFor(c: SellerDigest, sellerId: string) {
  return c.enabled && (c.allSellers || c.sellerIds.includes(sellerId))
}

/** Dia de hoje em São Paulo (início e fim) e se já passou do horário do envio. */
export function todayWindow(time: string, now = new Date()) {
  const local = new Date(now.getTime() - 3 * 3_600_000).toISOString()
  const day = local.slice(0, 10)
  const from = new Date(`${day}T00:00:00-03:00`)
  return { day, from, to: new Date(from.getTime() + 86_400_000), due: local.slice(11, 16) >= time }
}

/** Telefone para ler: +5549999991111 -> (49) 99999-1111; fora do Brasil fica como está. */
export function readablePhone(phone: string | null) {
  if (!phone) return 'sem telefone'
  const br = /^\+55(\d{2})(\d{4,5})(\d{4})$/.exec(phone)
  return br ? `(${br[1]}) ${br[2]}-${br[3]}` : phone
}

/** Situação da pré-venda no resumo: Vendeu, Não vendeu (motivo) ou Aguardando retorno do vendedor. */
export function saleSituation(saleStatus: string | null | undefined, lostReason?: string | null) {
  if (saleStatus === 'SIM') return 'Vendeu'
  if (saleStatus === 'NAO') return lostReason?.trim() ? `Não vendeu (${lostReason.trim()})` : 'Não vendeu'
  return 'Aguardando retorno do vendedor'
}

/**
 * Mensagens do resumo: a abertura (com {vendedor}, {data} e {quantidade}) e os clientes, telefone primeiro (no
 * WhatsApp do vendedor o telefone fica clicável para "Conversar") e a situação ao lado do nome.
 * Separado: uma mensagem por cliente; senão, uma lista.
 */
export function digestMessages(intro: string, seller: string, day: string, items: { name: string; phone: string | null; situation?: string | null }[], split: boolean) {
  const [y, m, d] = day.split('-')
  const head = intro
    .replace(/\{vendedor\}/gi, seller.trim().split(/\s+/)[0] ?? '')
    .replace(/\{data\}/gi, `${d}/${m}/${y}`)
    .replace(/\{quantidade\}/gi, String(items.length))
  const who = (r: (typeof items)[number]) => (r.situation ? `${r.name} — ${r.situation}` : r.name)
  const lines = items.map((r) => `${readablePhone(r.phone)}\n${who(r)}`)
  return split ? [head, ...lines] : [[head, '', ...items.map((r, i) => `${i + 1}. ${readablePhone(r.phone)} — ${who(r)}`)].join('\n')]
}

export const FIELD_LABELS: Record<string, string> = {
  kind: 'Tipo de atendimento',
  leadAt: 'Data do lead',
  name: 'Nome',
  customerCode: 'Código do cliente',
  phone: 'Telefone',
  email: 'E-mail',
  sellerId: 'Vendedor',
  unitId: 'Unidade',
  originId: 'Origem',
  customerTypeId: 'Tipo de cliente',
  country: 'País',
  state: 'Estado',
  city: 'Cidade',
  brandIds: 'Marca da máquina',
  partTypeIds: 'Tipo de peça',
  forwarded: 'Repassou ao vendedor',
  returnStatus: 'Vendedor retornou',
  saleStatus: 'Venda realizada',
  lostReasonId: 'Motivo da perda',
  invoiceNumber: 'Nota fiscal',
  saleValue: 'Valor da venda',
  notes: 'Observações',
  callDueAt: 'Chamar o cliente até',
  followStatus: 'Situação do pós-venda',
  followNote: 'Observação do pós-venda',
}

// ---------- Pós-venda automático ----------

export type FollowStatus = 'PENDENTE' | 'CONTATADO' | 'ANALISANDO' | 'RESOLVIDO' | 'VOLTOU_AO_VENDEDOR'

export const FOLLOW_LABEL: Record<FollowStatus, string> = {
  PENDENTE: 'Aguardando contato',
  CONTATADO: 'Cliente contatado',
  ANALISANDO: 'Analisando',
  RESOLVIDO: 'Resolvido',
  VOLTOU_AO_VENDEDOR: 'Voltou ao vendedor',
}

/** A pré-venda gera o pós-venda quando passa a ter resultado (venda realizada ou não). Só uma vez. */
export function shouldCreatePostSale(kind: 'PRE_VENDAS' | 'POS_VENDAS', prevSale: SaleStatus | null, nextSale: SaleStatus) {
  const closed = (s: SaleStatus | null) => s === 'SIM' || s === 'NAO'
  return kind === 'PRE_VENDAS' && closed(nextSale) && !closed(prevSale)
}

/** Toda mudança de situação do pós-venda exige uma observação (o que foi feito ou combinado). */
export function validateFollow(prev: FollowStatus | null, next: FollowStatus | null, note: string | null | undefined): string | null {
  if (next === prev) return null
  if (next === 'PENDENTE' && prev) return 'O pós-venda não pode voltar para "Aguardando contato".'
  if (next && next !== 'PENDENTE' && !note?.trim()) return 'Escreva uma observação sobre o contato com o cliente.'
  return null
}

/** Pós-venda ainda sem nenhum contato registrado depois do prazo (padrão: 24 horas). */
export function isFollowOverdue(r: { followStatus: FollowStatus | null; dueAt: Date | null }, now = new Date()) {
  return r.followStatus === 'PENDENTE' && !!r.dueAt && r.dueAt.getTime() < now.getTime()
}

function comparable(v: unknown): string {
  if (v === null || v === undefined || v === '') return ''
  if (v instanceof Date) return v.toISOString()
  if (Array.isArray(v)) return [...v].sort().join(',')
  if (typeof v === 'object' && 'toString' in (v as object)) return String(v)
  return String(v)
}

/** Lista só os campos que mudaram, com valor anterior e novo (base do histórico de cada registro). */
/** Campos da ficha que podem vir preenchidos pelo formulário, botão de WhatsApp, chat ou automação. */
export const AUTO_FIELDS = ['leadAt', 'name', 'customerCode', 'phone', 'email', 'state', 'city', 'sellerId', 'unitId', 'originId', 'customerTypeId', 'brandIds', 'partTypeIds', 'notes'] as const

/** Quais desses campos vieram com valor no atendimento criado automaticamente. */
export function autoFieldsOf(data: Record<string, unknown>): string[] {
  return AUTO_FIELDS.filter((k) => {
    const v = data[k]
    return Array.isArray(v) ? v.length > 0 : v !== null && v !== undefined && String(v).trim() !== ''
  })
}

/** Campo alterado por uma pessoa deixa de ser "veio preenchido" e passa a ser informado manualmente. */
export function keepAutoFields(auto: string[], changes: Record<string, unknown>): string[] {
  return auto.filter((k) => !(k in changes))
}

/** Motivos para descartar um cadastro que não serve como lead (formulário preenchido errado). */
export const DISCARD_REASONS = ['Telefone não funciona e sem e-mail', 'Dados falsos ou de teste', 'Cadastro duplicado', 'Outro'] as const

/** Motivo do descarte: um da lista (Outro pede o texto). */
export function cleanDiscardReason(reason: unknown, note: unknown): string | null {
  const r = typeof reason === 'string' ? reason.trim() : ''
  const n = typeof note === 'string' ? note.trim().slice(0, 200) : ''
  if (!(DISCARD_REASONS as readonly string[]).includes(r)) return null
  if (r === 'Outro') return n || null
  return n ? `${r} (${n})` : r
}

export function diffRecord(before: Record<string, unknown>, after: Record<string, unknown>) {
  const changes: Record<string, { de: unknown; para: unknown }> = {}
  for (const field of Object.keys(FIELD_LABELS)) {
    if (!(field in after)) continue
    if (comparable(before[field]) !== comparable(after[field])) changes[field] = { de: before[field] ?? null, para: after[field] ?? null }
  }
  return changes
}

export type NextDayRoute = { send: string } | { skip: string } | { wait: true }

/**
 * Por qual número sai a mensagem do dia seguinte: o atendimento tem de ser de um dos números escolhidos e sai por ele;
 * de outro número (ex.: e-commerce) não manda. Sem conversa (formulário), só se a opção estiver ligada.
 * Número escolhido desconectado: espera reconectar.
 */
export function nextDayRoute(conv: { numberId: string } | null, cfg: Pick<NextDayMessage, 'numberIds' | 'numberId' | 'withoutChat'>, connected: string[]): NextDayRoute {
  if (conv) {
    if (!cfg.numberIds.includes(conv.numberId)) return { skip: 'atendimento por um número de WhatsApp que não está nas regras' }
    return connected.includes(conv.numberId) ? { send: conv.numberId } : { wait: true }
  }
  if (!cfg.withoutChat) return { skip: 'cliente não chamou por WhatsApp' }
  const pick = cfg.numberId && connected.includes(cfg.numberId) ? cfg.numberId : cfg.numberIds.find((id) => connected.includes(id))
  return pick ? { send: pick } : { wait: true }
}
