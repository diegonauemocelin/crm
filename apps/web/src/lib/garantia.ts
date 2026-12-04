// Garantia e devoluções: chamados, etapas, avisos e relatório.

export type Stage = 'ANALISE' | 'FORNECEDOR' | 'SOLUCAO' | 'ENCERRADO'
export type Kind = 'GARANTIA' | 'DEVOLUCAO'
export type Reason = 'DEFEITO' | 'PECA_ERRADA' | 'AVARIA_TRANSPORTE' | 'ARREPENDIMENTO' | 'FALTA' | 'OUTRO'
export type Outcome = 'TROCA' | 'REEMBOLSO' | 'CONSERTO' | 'CREDITO' | 'NEGADO'

export const STAGES: Stage[] = ['ANALISE', 'FORNECEDOR', 'SOLUCAO', 'ENCERRADO']
export const STAGE_LABEL: Record<Stage, string> = { ANALISE: 'Em análise', FORNECEDOR: 'Com o fornecedor', SOLUCAO: 'Troca ou reembolso', ENCERRADO: 'Encerrado' }
export const STAGE_CLASS: Record<Stage, string> = {
  ANALISE: 'bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-200',
  FORNECEDOR: 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200',
  SOLUCAO: 'bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-200',
  ENCERRADO: 'bg-muted text-muted-foreground',
}
export const KIND_LABEL: Record<Kind, string> = { GARANTIA: 'Garantia', DEVOLUCAO: 'Devolução' }
export const REASONS: Reason[] = ['DEFEITO', 'PECA_ERRADA', 'AVARIA_TRANSPORTE', 'ARREPENDIMENTO', 'FALTA', 'OUTRO']
export const REASON_LABEL: Record<Reason, string> = { DEFEITO: 'Defeito', PECA_ERRADA: 'Peça errada', AVARIA_TRANSPORTE: 'Avaria no transporte', ARREPENDIMENTO: 'Arrependimento', FALTA: 'Faltou peça', OUTRO: 'Outro' }
export const OUTCOMES: Outcome[] = ['TROCA', 'REEMBOLSO', 'CONSERTO', 'CREDITO', 'NEGADO']
export const OUTCOME_LABEL: Record<Outcome, string> = { TROCA: 'Troca da peça', REEMBOLSO: 'Reembolso', CONSERTO: 'Conserto', CREDITO: 'Crédito para a próxima compra', NEGADO: 'Garantia negada' }

export interface ClaimRow {
  id: string
  number: number
  kind: Kind
  stage: Stage
  outcome: Outcome | null
  customerName: string | null
  phone: string | null
  partName: string
  sku: string | null
  partBrand: string | null
  supplier: string | null
  orderCode: string | null
  invoiceNumber: string | null
  reason: Reason
  createdAt: string
  updatedAt: string
  closedAt: string | null
  createdByName: string | null
}

export interface Claim extends ClaimRow {
  leadId: string | null
  conversationId: string | null
  zip: string | null
  machine: string | null
  quantity: number
  defect: string
  fileIds: string[]
  notes: string | null
  freightValue: string | null
  refundValue: string | null
  notify: boolean
  events: { id: string; stage: Stage | null; text: string; notice: string | null; userName: string | null; createdAt: string }[]
  quotes: { id: string; code: number; bestTotal: string | null; selectedTotal: string | null; status: string; createdAt: string }[]
}

export interface ClaimPage {
  items: ClaimRow[]
  total: number
  page: number
  pageSize: number
  byStage: Record<Stage, number>
}

export interface ConversationPrefill {
  conversationId: string
  customerName: string | null
  phone: string | null
  leadId: string | null
  machines: string[]
  orders: { code: string; at: string }[]
  photos: { messageId: string; fromMe: boolean; sentAt: string; caption: string | null }[]
  open: { id: string; number: number; partName: string; stage: Stage }[]
}

export interface ReportGroup {
  key: string
  total: number
  procedentes: number
  negados: number
  abertos: number
}

export interface ClaimReport {
  total: number
  open: number
  garantias: number
  devolucoes: number
  avgDaysToClose: number | null
  refunds: number
  freight: number
  byBrand: ReportGroup[]
  byPart: ReportGroup[]
  bySupplier: ReportGroup[]
  byReason: ReportGroup[]
  byOutcome: ReportGroup[]
}

export interface GarantiaConfig {
  notify: boolean
  notices: Record<Stage, string>
}

export const photoSrc = (claimId: string, fileId: string) => `/api/garantia/${claimId}/fotos/${fileId}`
export const claimRef = (n: number) => `Garantia #${n}`
