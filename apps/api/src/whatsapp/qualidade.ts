// Qualidade do atendimento no WhatsApp (monitoramento das conversas dos vendedores): regras grátis sobre o que o
// vendedor escreve e, se escolhido, a IA (Claude Haiku, o mais barato) para confirmar ou analisar a conversa. Sem banco
// e sem rede (test/whatsapp-qualidade.spec.ts).

export type QualityLevel = 'VERMELHO' | 'AMARELO'
export type QualityCode = 'SEM_ESTOQUE' | 'RESPOSTA_SECA' | 'IA'
export type QualityMode = 'REGRAS' | 'REGRAS_IA' | 'IA_DIARIA'

export const QUALITY_CODE_LABEL: Record<QualityCode, string> = {
  SEM_ESTOQUE: 'Sem estoque, sem oferecer alternativa',
  RESPOSTA_SECA: 'Resposta seca, sem tentar vender',
  IA: 'Apontado pela IA',
}

export interface QualityConfig {
  enabled: boolean
  /** REGRAS: só as regras (grátis). REGRAS_IA: a IA confirma ou descarta o que as regras marcaram. IA_DIARIA: além disso, a IA lê uma vez por dia as conversas do dia. */
  mode: QualityMode
  /** Números monitorados (vazio = todos, menos os de grupo). */
  numberIds: string[]
  /** Hora (Brasília) da análise diária da IA. */
  dailyHour: number
  /** Máximo de conversas por dia na IA (teto de custo). */
  dailyMax: number
  /** Transcrever os áudios (do vendedor e do cliente) para a análise ler o que foi falado. */
  audio: boolean
}

export const DEFAULT_QUALITY: QualityConfig = { enabled: true, mode: 'REGRAS', numberIds: [], dailyHour: 19, dailyMax: 300, audio: true }

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim()

/** "Não tenho", "sem estoque", "em falta", "não trabalhamos", "esgotado"... */
const STOCK_OUT = /\b(nao (tenho|temos|tem mais|tem no estoque|tem disponivel|trabalhamos|trabalho|vendemos|vendo|mexemos|consigo|conseguimos)|sem (estoque|saldo|disponibilidade)|em falta|esgotad[oa]s?|zerad[oa] no estoque|acabou (o estoque|a peca))\b/
/** Ofereceu alternativa: similar, encomenda, previsão de chegada, outra marca, verificar... */
const ALTERNATIVE = /\b(similar|equivalente|alternativ|paralel|outra marca|outra opcao|outro modelo|substitu|encomend|import|chega|chegando|previsao|prazo|semana que vem|proxima semana|amanha|dias? uteis|posso (ver|verificar|conseguir|buscar|pedir|encomendar|te passar|oferecer)|consigo (ver|verificar|conseguir|pedir)|vou (ver|verificar|consultar|buscar|pedir)|deixa eu ver|verifico|consulto|fornecedor|fabrica|sob encomenda|reserv)\b/
/** Resposta curta que só nega ("não", "não tem", "não temos"). */
const DRY = /^(nao tem|nao temos|nao tenho|nao trabalhamos|nao vendemos|sem estoque|em falta|esgotado|acabou)[.!]*$/

/**
 * Regras sobre a mensagem do vendedor. `next` é o que o mesmo vendedor escreveu logo depois (até ~10 min): se ali ele
 * ofereceu alternativa, não é problema.
 */
export function checkSellerMessage(text: string | null | undefined, next: string[] = []): { code: QualityCode; level: QualityLevel; reason: string } | null {
  const t = norm(text ?? '')
  if (!t || t.length > 600) return null
  const after = norm(next.join(' '))
  if (DRY.test(t) && !ALTERNATIVE.test(after)) return { code: 'RESPOSTA_SECA', level: 'VERMELHO', reason: QUALITY_CODE_LABEL.RESPOSTA_SECA }
  if (STOCK_OUT.test(t) && !ALTERNATIVE.test(t) && !ALTERNATIVE.test(after)) return { code: 'SEM_ESTOQUE', level: 'VERMELHO', reason: QUALITY_CODE_LABEL.SEM_ESTOQUE }
  return null
}

/** Tira telefone, e-mail, CPF/CNPJ e chave de nota antes de mandar o texto para a IA (LGPD). */
export function scrub(text: string): string {
  return text
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[e-mail]')
    .replace(/\b\d{44}\b/g, '[chave]')
    .replace(/\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g, '[cpf]')
    .replace(/\b\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}\b/g, '[cnpj]')
    .replace(/(\+?55\s?)?\(?\d{2}\)?\s?9?\d{4}[-\s]?\d{4}\b/g, '[telefone]')
}

/** O que a mensagem diz: o texto ou, no áudio, a transcrição (marcada como áudio). Áudio sem transcrição: null. */
export function spokenText(m: { type: string; text: string | null; transcript: string | null }): string | null {
  if (m.type === 'audio') return m.transcript?.trim() ? `[áudio] ${m.transcript.trim()}` : null
  return m.text?.trim() ? m.text : null
}

/** Erro de limite do Gemini (por minuto/dia): tenta de novo na próxima rodada em vez de desistir do áudio. */
export const isRateLimit = (msg: string) => /\b429\b|quota|rate.?limit|resource.?exhausted|too many/i.test(msg)

export interface TranscriptLine {
  fromMe: boolean
  text: string
}

/** Conversa para a IA: as últimas mensagens de texto, "Cliente:" e "Vendedor:", sem dados pessoais, até ~6.000 caracteres. */
export function transcript(lines: TranscriptLine[]): string {
  const out: string[] = []
  let size = 0
  for (const l of [...lines].reverse()) {
    const s = `${l.fromMe ? 'Vendedor' : 'Cliente'}: ${scrub(l.text).replace(/\s+/g, ' ').slice(0, 500)}`
    if (size + s.length > 6000) break
    out.unshift(s)
    size += s.length
  }
  return out.join('\n')
}

export const QUALITY_AI_MODEL = 'claude-haiku-5-5'
/** Preço do Haiku 5.5 (US$ por milhão de tokens: entrada, saída), para mostrar o gasto. */
export const QUALITY_AI_PRICE: [number, number] = [0.1, 0.5]

export const QUALITY_AI_SYSTEM = `Você avalia conversas de WhatsApp entre vendedores e clientes de uma distribuidora de peças para máquinas pesadas (linha amarela). O objetivo é achar vendas perdidas por atendimento ruim. Marque problema quando o vendedor: diz que não tem a peça sem oferecer alternativa (similar, encomenda, previsão de chegada, outra marca); responde seco ou desinteressado; não manda preço ou orçamento quando o cliente pede; deixa o cliente sem resposta a uma pergunta clara; encerra sem tentar vender. Não é problema: o vendedor informa que vai verificar e volta; oferece alternativa; o cliente desistiu sozinho; conversa só de logística, cobrança ou pós-venda bem atendida. Linhas que começam com "[áudio]" são transcrições automáticas de áudios (podem ter erros de transcrição: não julgue a escrita). Responda em português, curto e objetivo. "trecho" é a frase do vendedor que mostra o problema (ou vazio).`

export const QUALITY_AI_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['problema', 'nivel', 'motivo', 'trecho'],
  properties: {
    problema: { type: 'boolean' },
    nivel: { type: 'string', enum: ['critico', 'atencao', 'ok'] },
    motivo: { type: 'string' },
    trecho: { type: 'string' },
  },
} as const

export interface QualityAiResult {
  problema: boolean
  nivel: 'critico' | 'atencao' | 'ok'
  motivo: string
  trecho: string
}

export function parseAi(raw: unknown): QualityAiResult | null {
  const r = (raw ?? {}) as Record<string, unknown>
  if (typeof r.problema !== 'boolean') return null
  const nivel = r.nivel === 'critico' || r.nivel === 'atencao' || r.nivel === 'ok' ? r.nivel : r.problema ? 'atencao' : 'ok'
  return { problema: r.problema && nivel !== 'ok', nivel, motivo: String(r.motivo ?? '').slice(0, 300), trecho: String(r.trecho ?? '').slice(0, 300) }
}

export function cleanQualityConfig(raw: Partial<QualityConfig>, cur: QualityConfig): QualityConfig {
  const mode: QualityMode = raw.mode === 'REGRAS_IA' || raw.mode === 'IA_DIARIA' || raw.mode === 'REGRAS' ? raw.mode : cur.mode
  const ids = Array.isArray(raw.numberIds) ? raw.numberIds.filter((x) => /^[0-9a-f-]{36}$/i.test(String(x))).slice(0, 100) : cur.numberIds
  const hour = Number.isInteger(raw.dailyHour) && raw.dailyHour! >= 0 && raw.dailyHour! <= 23 ? raw.dailyHour! : cur.dailyHour
  const max = Number.isInteger(raw.dailyMax) && raw.dailyMax! >= 10 && raw.dailyMax! <= 5000 ? raw.dailyMax! : cur.dailyMax
  const audio = typeof raw.audio === 'boolean' ? raw.audio : cur.audio !== false
  return { enabled: typeof raw.enabled === 'boolean' ? raw.enabled : cur.enabled, mode, numberIds: ids, dailyHour: hour, dailyMax: max, audio }
}
