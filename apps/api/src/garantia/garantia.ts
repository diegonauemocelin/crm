/**
 * Garantia e Devoluções (funções puras): etapas do chamado, validação, avisos ao cliente pelo WhatsApp e o relatório de
 * defeitos por marca, peça e fornecedor.
 */

export const STAGES = ['ANALISE', 'FORNECEDOR', 'SOLUCAO', 'ENCERRADO'] as const
export type Stage = (typeof STAGES)[number]
export const STAGE_LABEL: Record<Stage, string> = { ANALISE: 'Em análise', FORNECEDOR: 'Com o fornecedor', SOLUCAO: 'Troca ou reembolso', ENCERRADO: 'Encerrado' }

export const KINDS = ['GARANTIA', 'DEVOLUCAO'] as const
export type Kind = (typeof KINDS)[number]

export const REASONS = ['DEFEITO', 'PECA_ERRADA', 'AVARIA_TRANSPORTE', 'ARREPENDIMENTO', 'FALTA', 'OUTRO'] as const
export type Reason = (typeof REASONS)[number]
export const REASON_LABEL: Record<Reason, string> = { DEFEITO: 'Defeito', PECA_ERRADA: 'Peça errada', AVARIA_TRANSPORTE: 'Avaria no transporte', ARREPENDIMENTO: 'Arrependimento', FALTA: 'Faltou peça', OUTRO: 'Outro' }

export const OUTCOMES = ['TROCA', 'REEMBOLSO', 'CONSERTO', 'CREDITO', 'NEGADO'] as const
export type Outcome = (typeof OUTCOMES)[number]
export const OUTCOME_LABEL: Record<Outcome, string> = { TROCA: 'Troca da peça', REEMBOLSO: 'Reembolso', CONSERTO: 'Conserto', CREDITO: 'Crédito para a próxima compra', NEGADO: 'Garantia negada' }

/** Avisos padrão ao cliente, por etapa. Variáveis: {nome}, {numero}, {peca}, {solucao}, {empresa}. */
export const DEFAULT_NOTICES: Record<Stage, string> = {
  ANALISE: 'Olá, {nome}! Recebemos seu pedido de {tipo} da peça {peca}. O número do seu chamado é {numero}. Nossa equipe vai analisar e retorna por aqui.',
  FORNECEDOR: 'Olá, {nome}! Atualização do chamado {numero} ({peca}): enviamos o caso para análise do fornecedor. Assim que tivermos a resposta, avisamos por aqui.',
  SOLUCAO: 'Olá, {nome}! Chamado {numero} ({peca}): a análise terminou e a solução é: {solucao}. Nossa equipe vai combinar os próximos passos com você por aqui.',
  ENCERRADO: 'Olá, {nome}! O chamado {numero} ({peca}) foi encerrado. Obrigado pela paciência; qualquer dúvida, é só chamar aqui.',
}

export interface GarantiaConfig {
  /** Aviso ao cliente pelo WhatsApp quando o chamado muda de etapa (cada chamado pode desligar). */
  notify: boolean
  notices: Record<Stage, string>
}

export const GARANTIA_DEFAULTS: GarantiaConfig = { notify: true, notices: DEFAULT_NOTICES }

export function cleanConfig(raw: Partial<GarantiaConfig> | null | undefined, base: GarantiaConfig = GARANTIA_DEFAULTS): GarantiaConfig {
  const notices = { ...base.notices }
  for (const s of STAGES) {
    const v = raw?.notices?.[s]
    if (typeof v === 'string') notices[s] = v.trim().length >= 10 ? v.trim().slice(0, 1000) : DEFAULT_NOTICES[s]
  }
  return { notify: typeof raw?.notify === 'boolean' ? raw.notify : base.notify, notices }
}

export interface ClaimInput {
  kind: Kind
  reason: Reason
  orderCode: string | null
  invoiceNumber: string | null
  sku: string | null
  partName: string
  partBrand: string | null
  supplier: string | null
  machine: string | null
  quantity: number
  defect: string
  zip: string | null
  notes: string | null
  notify: boolean
}

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().replace(/[ \t]+/g, ' ').slice(0, max) : '')
const opt = (v: unknown, max: number) => text(v, max) || null

/** Valida o chamado. Lança Error com a mensagem para o usuário. */
export function cleanClaim(raw: Record<string, unknown>): ClaimInput {
  const kind = KINDS.includes(raw.kind as Kind) ? (raw.kind as Kind) : 'GARANTIA'
  const reason = REASONS.includes(raw.reason as Reason) ? (raw.reason as Reason) : kind === 'GARANTIA' ? 'DEFEITO' : 'OUTRO'
  const partName = text(raw.partName, 160)
  const defect = typeof raw.defect === 'string' ? raw.defect.trim().slice(0, 3000) : ''
  if (!partName) throw new Error('Informe a peça.')
  if (defect.length < 5) throw new Error(kind === 'GARANTIA' ? 'Descreva o defeito (o que o cliente relatou).' : 'Descreva o motivo da devolução.')
  const q = Math.round(Number(raw.quantity ?? 1))
  if (!Number.isFinite(q) || q < 1 || q > 10_000) throw new Error('Quantidade inválida.')
  const zip = typeof raw.zip === 'string' ? raw.zip.replace(/\D/g, '') : ''
  if (zip && zip.length !== 8) throw new Error('CEP inválido (8 números).')
  const brand = opt(raw.partBrand, 60)
  return {
    kind,
    reason,
    orderCode: opt(raw.orderCode, 60),
    invoiceNumber: opt(raw.invoiceNumber, 60),
    sku: opt(raw.sku, 60)?.toUpperCase() ?? null,
    partName,
    partBrand: brand,
    supplier: opt(raw.supplier, 120),
    machine: opt(raw.machine, 160),
    quantity: q,
    defect,
    zip: zip || null,
    notes: typeof raw.notes === 'string' ? raw.notes.trim().slice(0, 3000) || null : null,
    notify: raw.notify !== false,
  }
}

/** Mudança de etapa: no "Troca ou reembolso" e no "Encerrado" a solução é obrigatória. */
export function checkStage(to: string, outcome: string | null | undefined): { stage: Stage; outcome: Outcome | null } {
  if (!STAGES.includes(to as Stage)) throw new Error('Etapa inválida.')
  const o = outcome && OUTCOMES.includes(outcome as Outcome) ? (outcome as Outcome) : null
  if ((to === 'SOLUCAO' || to === 'ENCERRADO') && !o) throw new Error('Escolha a solução (troca, reembolso, conserto, crédito ou garantia negada).')
  return { stage: to as Stage, outcome: o }
}

export function claimCode(n: number) {
  return `#${n}`
}

/** Aviso da etapa para o cliente (texto simples, cordial, sem prometer o que não foi decidido). */
export function renderNotice(template: string, v: { nome: string | null; numero: number; peca: string; outcome: Outcome | null; kind: Kind; empresa: string }) {
  const first = (v.nome ?? '').trim().split(/\s+/)[0] ?? ''
  return template
    .replace(/\{nome\}/g, first || 'tudo bem')
    .replace(/\{numero\}/g, claimCode(v.numero))
    .replace(/\{peca\}/g, v.peca)
    .replace(/\{tipo\}/g, v.kind === 'GARANTIA' ? 'garantia' : 'devolução')
    .replace(/\{solucao\}/g, v.outcome ? OUTCOME_LABEL[v.outcome].toLowerCase() : 'em definição')
    .replace(/\{empresa\}/g, v.empresa.trim() || 'nossa equipe')
    .replace(/Olá, tudo bem!/, 'Olá, tudo bem?')
    .trim()
}

export interface ReportRow {
  key: string
  total: number
  procedentes: number
  negados: number
  abertos: number
}

/** Agrupa os chamados (por marca, peça ou fornecedor): total, quantos deram razão ao cliente, negados e em aberto. */
export function groupClaims(rows: { stage: string; outcome: string | null; quantity: number; [k: string]: unknown }[], by: (r: Record<string, unknown>) => string | null): ReportRow[] {
  const map = new Map<string, ReportRow>()
  for (const r of rows) {
    const key = (by(r) ?? '').trim() || '(não informado)'
    const row = map.get(key.toUpperCase()) ?? { key, total: 0, procedentes: 0, negados: 0, abertos: 0 }
    row.total += 1
    if (r.stage !== 'ENCERRADO' && r.stage !== 'SOLUCAO') row.abertos += 1
    else if (r.outcome === 'NEGADO') row.negados += 1
    else if (r.outcome) row.procedentes += 1
    map.set(key.toUpperCase(), row)
  }
  return [...map.values()].sort((a, b) => b.total - a.total || a.key.localeCompare(b.key))
}
