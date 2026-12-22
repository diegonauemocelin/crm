import { useQuery } from '@tanstack/react-query'
import { useCallback, useState } from 'react'
import { api } from '@/lib/api'

export interface FreightUnit {
  id: string
  name: string
  city: string | null
  state: string | null
  zip: string | null
  cnpj: string | null
  legalName: string | null
  address: string | null
  isHeadquarters: boolean
  active: boolean
}

export interface VariableDef {
  code: string
  label: string
  source: 'ENTRADA' | 'REGRA'
  unit: string
  help?: string
}

export interface ComponentDef {
  code: string
  name: string
  formula: string
  condition?: string | null
  inTax: boolean
  cteName?: string | null
  order: number
  active: boolean
  description?: string | null
}

export type IcmsMode = 'SOMADO' | 'NAO_INCIDE' | 'INFORMATIVO'
export interface CalcSettings {
  icmsMode: IcmsMode
  icmsRate: number | null
  icmsRateIntra?: number | null
  cubageFactor: number
  useCubage: boolean
  cubageExemptM3?: number | null
  /** Reforma tributária (a partir de 01/01/2027): AUTO soma CBS/IBS por fora; INCLUSO quando a tabela já inclui. */
  reformMode?: 'AUTO' | 'INCLUSO'
}

export interface FreightContext {
  global: boolean
  defaultUnitId: string | null
  units: FreightUnit[]
  carriers: { id: string; name: string }[]
  catalog: {
    inputVariables: VariableDef[]
    ruleVariables: VariableDef[]
    functions: { name: string; help: string }[]
    defaultComponents: ComponentDef[]
    defaultSettings: CalcSettings
    icmsModes: Record<IcmsMode, string>
    modals: { value: string; label: string }[]
    tableKinds: string[]
    tableStatus: string[]
    personTypes: string[]
    usages: string[]
    loadTypes: string[]
    goodsTypes: string[]
    importFields: { field: string; label: string }[]
  }
}

export function useFreightContext() {
  return useQuery({ queryKey: ['fretes', 'contexto'], queryFn: () => api.get<FreightContext>('/fretes/contexto'), staleTime: 60_000 })
}

const UNIT_KEY = 'crm-fretes-filial'
export const ALL_UNITS = '__todas__'

/**
 * Filial ativa do módulo (fica salva no navegador). Quem tem visão global pode escolher "Todas as filiais";
 * quem não tem fica sempre numa das suas filiais.
 */
export function useActiveUnit() {
  const ctx = useFreightContext()
  const [value, setValue] = useState<string>(() => {
    try {
      return localStorage.getItem(UNIT_KEY) ?? ''
    } catch {
      return ''
    }
  })
  const data = ctx.data
  const valid = data ? (value === ALL_UNITS ? data.global : data.units.some((u) => u.id === value)) : true
  const fallback = data ? (data.global ? ALL_UNITS : (data.defaultUnitId ?? data.units[0]?.id ?? '')) : ''
  const current = valid && value ? value : fallback
  const set = useCallback((v: string) => {
    setValue(v)
    try {
      localStorage.setItem(UNIT_KEY, v)
    } catch {
      /* sem armazenamento: vale só nesta aba */
    }
  }, [])
  /** Filial para filtrar listas (undefined = todas). */
  const unitId = current && current !== ALL_UNITS ? current : undefined
  return { value: current, unitId, set, ctx }
}

export const formatCep = (c: string | number | null | undefined) => {
  if (c === null || c === undefined || c === '') return '—'
  const s = String(c).replace(/\D/g, '').padStart(8, '0')
  return `${s.slice(0, 5)}-${s.slice(5)}`
}
export const maskCep = (raw: string) => {
  const d = raw.replace(/\D/g, '').slice(0, 8)
  return d.length > 5 ? `${d.slice(0, 5)}-${d.slice(5)}` : d
}
export const formatCnpj = (c: string | null | undefined) => {
  const d = (c ?? '').replace(/\D/g, '')
  return d.length === 14 ? `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}` : c || '—'
}
export const maskCnpj = (raw: string) => {
  const d = raw.replace(/\D/g, '').slice(0, 14)
  return d
    .replace(/^(\d{2})(\d)/, '$1.$2')
    .replace(/^(\d{2})\.(\d{3})(\d)/, '$1.$2.$3')
    .replace(/\.(\d{3})(\d)/, '.$1/$2')
    .replace(/(\d{4})(\d)/, '$1-$2')
}

/** Número digitado no formato brasileiro ("1.234,5" ou "1234.5") → número. Vazio = null. */
export function parseBr(raw: string): number | null {
  const s = raw.trim().replace(/\s|r\$|%/gi, '')
  if (!s) return null
  const n = Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s)
  return Number.isFinite(n) ? n : NaN
}
export const fmtNum = (v: number | null | undefined, digits = 3) => (v === null || v === undefined ? '' : v.toLocaleString('pt-BR', { maximumFractionDigits: digits }))

export const KIND_LABEL: Record<string, string> = { COMPRA_VENDA: 'Compra/Venda', COMPRA: 'Compra', VENDA: 'Venda' }
export const STATUS_LABEL: Record<string, string> = { ATIVA: 'Ativa', INATIVA: 'Inativa', RASCUNHO: 'Rascunho' }
export const PERSON_LABEL: Record<string, string> = { AMBOS: 'Física e jurídica', PF: 'Física', PJ: 'Jurídica' }
export const USAGE_LABEL: Record<string, string> = { COTACAO_CONCILIACAO: 'Conciliação e cotação', COTACAO: 'Somente cotação', CONCILIACAO: 'Somente conciliação' }
export const LOAD_LABEL: Record<string, string> = { FRACIONADA: 'Fracionada', LOTACAO: 'Lotação', DEDICADA: 'Dedicada' }
export const VERSION_STATUS: Record<string, { label: string; className: string }> = {
  RASCUNHO: { label: 'Rascunho', className: 'border-amber-500/50 text-amber-700 dark:text-amber-300' },
  PUBLICADA: { label: 'Publicada', className: 'border-[#006300]/40 text-[#006300] dark:text-[#0ca30c]' },
  SUBSTITUIDA: { label: 'Substituída', className: 'text-muted-foreground' },
  DESCARTADA: { label: 'Descartada', className: 'text-muted-foreground line-through' },
}
export const VALIDITY: Record<string, { label: string; className: string }> = {
  VIGENTE: { label: 'Vigente', className: 'border-[#006300]/40 text-[#006300] dark:text-[#0ca30c]' },
  VENCIDA: { label: 'Vencida', className: 'border-destructive/50 text-destructive' },
  FUTURA: { label: 'Futura', className: 'border-sky-500/40 text-sky-700 dark:text-sky-300' },
}

export type ResultStatus = 'OK' | 'SEM_COBERTURA' | 'RESTRITO' | 'FORA_FAIXA' | 'NAO_APLICAVEL' | 'VENCIDA' | 'SEM_VERSAO' | 'ERRO' | 'SEM_TABELA'
export const RESULT_STATUS: Record<ResultStatus, { label: string; className: string }> = {
  OK: { label: 'Calculado', className: 'border-[#006300]/40 text-[#006300] dark:text-[#0ca30c]' },
  SEM_COBERTURA: { label: 'Sem cobertura', className: 'text-muted-foreground' },
  RESTRITO: { label: 'Restrição', className: 'border-amber-500/50 text-amber-700 dark:text-amber-300' },
  FORA_FAIXA: { label: 'Fora da faixa', className: 'border-amber-500/50 text-amber-700 dark:text-amber-300' },
  NAO_APLICAVEL: { label: 'Não se aplica', className: 'text-muted-foreground' },
  VENCIDA: { label: 'Tabela vencida', className: 'border-destructive/50 text-destructive' },
  SEM_VERSAO: { label: 'Sem versão publicada', className: 'text-muted-foreground' },
  ERRO: { label: 'Erro no cálculo', className: 'border-destructive/50 text-destructive' },
  SEM_TABELA: { label: 'Sem tabela', className: 'text-muted-foreground' },
}

export interface QuoteComponent {
  code: string
  name: string
  cteName: string | null
  value: number
  inTax: boolean
  formula: string
  skipped: boolean
  missing: string[]
}

export interface QuoteResult {
  /** Coleta (a transportadora busca) ou despacho (a empresa leva até ela). */
  pickupMode?: 'COLETA' | 'DESPACHO'
  /** Despacho pago a um prestador, já somado ao total. */
  dropOff?: { cost: number; provider: string | null } | null
  /** Lista de cidades atendidas: destino só com retirada (onde retirar) e a observação da transportadora para a cidade. */
  cityInfo?: { pickupOnly: boolean; base: string | null; contact: string | null; note: string | null } | null
  /** Campanha de frete que vale para esta opção: quanto cobrar do cliente. */
  campaign?: { id: string; name: string; mode?: string; label: string; customerPrice: number; discount: number } | null
  /** Cotação online (API do Melhor Envio ou dos Correios): não tem tabela no CRM e não vira opção escolhida. */
  online?: 'MELHOR_ENVIO' | 'CORREIOS' | 'BRASPRESS' | 'JADLOG' | 'RODONAVES' | 'AZUL' | 'DHL' | 'SSW' | 'ALFA' | 'JT'
  /** Coletas da transportadora no dia da cotação (até que horas tirar pedido e a hora da coleta). */
  pickups?: { cutoff: string; pickup: string; note: string | null }[]
  tableId: string | null
  tableName: string | null
  /** Modal da tabela (RODOVIARIO, AEREO, AQUAVIARIO, FERROVIARIO, MULTIMODAL, CORREIOS). */
  modal?: string
  quoteName: string
  carrierId: string
  carrierName: string
  versionId: string | null
  versionNumber: number | null
  status: ResultStatus
  reason: string | null
  total: number | null
  subtotal: number | null
  icms: { mode: IcmsMode; rate: number | null; base: number; value: number } | null
  components: QuoteComponent[]
  weights: { real: number; cubed: number; taxed: number } | null
  deadlineDays: number | null
  /** Prazo real das últimas entregas rastreadas (mediana em dias úteis) para a cidade ou o estado. */
  learned?: { days: number; count: number; scope: 'CIDADE' | 'UF' } | null
  /** O prazo veio das entregas (a tabela não tem prazo). */
  deadlineLearned?: boolean
  deliveryDate: string | null
  validUntil: string | null
  rule: { id: string | null; by: string; label: string } | null
  warnings: string[]
  expiredUsed: boolean
}

export interface Quote {
  id: string
  code: number
  unitId: string
  unitName: string | null
  reference: string | null
  erpDocType?: 'ORCAMENTO' | 'PRE_NOTA' | null
  /** Cotação de venda (padrão) ou de compra. */
  operation?: 'VENDA' | 'COMPRA' | 'TRANSFERENCIA'
  erpDocNumber?: string | null
  /** Itens e pesos importados da Tcar (orçamento ou pré-nota). */
  erpData?: { statusLabel?: string | null; total?: number | null; weight?: number; missingWeight?: string[]; items?: { code: string; description: string | null; quantity: number; total: number | null; unitWeight: number | null }[] } | null
  customerName: string | null
  customerDoc: string | null
  personType: 'PF' | 'PJ'
  originZip: string
  destZip: string
  destCity: string | null
  destUf: string | null
  cargoValue: number
  realWeight: number
  cubicMeters: number
  volumes: { quantity: number; weight: number; length: number; width: number; height: number; label?: string }[]
  quoteDate: string
  results: QuoteResult[]
  bestTotal: number | null
  status: 'CALCULADA' | 'SELECIONADA' | 'CANCELADA'
  selectedTableId: string | null
  selectedTotal: number | null
  selectedAt: string | null
  selectedByName: string | null
  selectionNote: string | null
  expiredAllowedReason: string | null
  notes: string | null
  createdByName: string
  /** Vendedor da venda (vendedor do CRM). */
  sellerId?: string | null
  sellerName?: string | null
  createdAt: string
  /** Filial que cotou (só no detalhe): cabeçalho da cotação impressa. */
  unit?: { name: string; legalName: string | null; cnpj: string | null; address: string | null; city: string | null; state: string | null; zip: string | null } | null
}

export const QUOTE_STATUS: Record<Quote['status'], { label: string; className: string }> = {
  CALCULADA: { label: 'Calculada', className: 'border-sky-500/40 text-sky-700 dark:text-sky-300' },
  SELECIONADA: { label: 'Transportadora escolhida', className: 'border-[#006300]/40 text-[#006300] dark:text-[#0ca30c]' },
  CANCELADA: { label: 'Cancelada', className: 'text-muted-foreground' },
}

export const SHIPMENT_STATUS: Record<string, { label: string; className: string }> = {
  AGUARDANDO_COTACAO: { label: 'Aguardando cotação', className: 'border-amber-500/50 text-amber-700 dark:text-amber-300' },
  COTADO: { label: 'Cotado', className: 'border-sky-500/40 text-sky-700 dark:text-sky-300' },
  AGUARDANDO_APROVACAO: { label: 'Aguardando aprovação', className: 'border-amber-500/50 text-amber-700 dark:text-amber-300' },
  APROVADO: { label: 'Aprovado', className: 'border-sky-500/40 text-sky-700 dark:text-sky-300' },
  AGUARDANDO_COLETA: { label: 'Aguardando coleta', className: 'border-sky-500/40 text-sky-700 dark:text-sky-300' },
  DESPACHADO: { label: 'Despachado', className: 'border-violet-500/40 text-violet-700 dark:text-violet-300' },
  EM_TRANSITO: { label: 'Em trânsito', className: 'border-violet-500/40 text-violet-700 dark:text-violet-300' },
  ENTREGUE: { label: 'Entregue', className: 'border-[#006300]/40 text-[#006300] dark:text-[#0ca30c]' },
  COM_OCORRENCIA: { label: 'Com ocorrência', className: 'border-destructive/50 text-destructive' },
  AGUARDANDO_CTE: { label: 'Aguardando CT-e', className: 'border-amber-500/50 text-amber-700 dark:text-amber-300' },
  AGUARDANDO_CONCILIACAO: { label: 'Aguardando conciliação', className: 'border-amber-500/50 text-amber-700 dark:text-amber-300' },
  CONCILIADO: { label: 'Conciliado', className: 'border-[#006300]/40 text-[#006300] dark:text-[#0ca30c]' },
  CANCELADO: { label: 'Cancelado', className: 'text-muted-foreground line-through' },
}

export const REC_STATUS: Record<string, { label: string; className: string }> = {
  PENDENTE: { label: 'Pendente', className: 'text-muted-foreground' },
  CONCILIADO: { label: 'Conciliado', className: 'border-[#006300]/40 text-[#006300] dark:text-[#0ca30c]' },
  DIVERGENTE: { label: 'Divergente', className: 'border-destructive/50 text-destructive' },
  SEM_REFERENCIA: { label: 'Sem referência', className: 'border-amber-500/50 text-amber-700 dark:text-amber-300' },
  COMPRA: { label: 'Compra (não concilia)', className: 'text-muted-foreground' },
  FORA: { label: 'Fora da conciliação', className: 'text-muted-foreground' },
  CANCELADO: { label: 'CT-e cancelado', className: 'text-muted-foreground line-through' },
}

export const REC_TYPE: Record<string, string> = {
  DIVERGENCIA_VALOR: 'Divergência de valor',
  DIVERGENCIA_PESO: 'Divergência de peso',
  TAXA_NAO_PREVISTA: 'Taxa não prevista',
  TAXA_DUPLICADA: 'Taxa duplicada',
  COBRADO_A_MENOR: 'Cobrado abaixo do cotado',
}

export const DECISION: Record<string, string> = {
  APROVADO: 'Aprovado o cobrado',
  APROVADO_COTADO: 'Aprovado o cotado (diferença contestada)',
  CONTESTADO: 'Contestado',
}
export const CONTEST: Record<string, string> = { ABERTA: 'Contestação aberta', ACEITA: 'Contestação aceita', RECUSADA: 'Contestação recusada', ENCERRADA: 'Encerrado sem contar nos painéis' }

export const INVOICE_STATUS: Record<string, { label: string; className: string }> = {
  ABERTA: { label: 'Aberta', className: 'border-amber-500/50 text-amber-700 dark:text-amber-300' },
  APROVADA: { label: 'Aprovada para pagar', className: 'border-sky-500/40 text-sky-700 dark:text-sky-300' },
  PAGA: { label: 'Paga', className: 'border-[#006300]/40 text-[#006300] dark:text-[#0ca30c]' },
  CANCELADA: { label: 'Cancelada', className: 'text-muted-foreground line-through' },
}

/** Chave de 44 dígitos agrupada de 4 em 4 (como no DACTE/DANFE). */
export const formatKey = (k: string | null | undefined) => (k ? k.replace(/(\d{4})(?=\d)/g, '$1 ') : '—')

/** Frete na nota (vFrete) × soma dos CT-es do pedido. Cor só no CIF: verde quando a nota cobre o CT-e, vermelho quando é menor. */
export interface FreightCheck {
  kind: 'MAIOR' | 'MENOR' | 'IGUAL' | 'SEM_CTE' | 'NAO_CIF' | 'SEM_NOTA'
  nfe: number | null
  cte: number | null
  diff: number | null
  label: string | null
}
export const FREIGHT_GOOD = 'text-[#006300] dark:text-[#0ca30c]'
export const FREIGHT_BAD = 'text-destructive'
export const freightCheckClass = (k: FreightCheck['kind'] | undefined) => (k === 'MAIOR' ? FREIGHT_GOOD : k === 'MENOR' ? FREIGHT_BAD : '')
/** Dica curta quando a nota não é CIF (FOB, sem frete...). */
export const freightModeHint = (label: string | null) => (!label ? null : /FOB/.test(label) ? 'FOB' : /sem frete/i.test(label) ? 'sem frete' : /modalidade/.test(label) ? 'sem modalidade' : 'não CIF')

/** Confronto NF-e × CT-e (XML da nota importado × CT-e). */
export interface NfeCheck {
  code: 'NOTAS' | 'VALOR' | 'FRETE' | 'PESO' | 'VOLUMES' | 'DESTINO' | 'TRANSPORTADORA' | 'TOMADOR'
  name: string
  status: 'OK' | 'DIVERGENTE' | 'SEM_DADO'
  label: string | null
  nfe: string | number | null
  cte: string | number | null
}
export interface NfeConfront {
  status: 'OK' | 'DIVERGENTE' | 'SEM_NOTA' | 'SEM_CHAVE'
  notes: { key: string; number: string | null; found: boolean }[]
  checks: NfeCheck[]
  divergences: string[]
}
export const NFE_CHECK_STATUS: Record<NfeConfront['status'], { label: string; className: string }> = {
  OK: { label: 'NF-e confere', className: 'border-[#006300]/40 text-[#006300] dark:text-[#0ca30c]' },
  DIVERGENTE: { label: 'Diverge da NF-e', className: 'border-amber-500/50 text-amber-700 dark:text-amber-400' },
  SEM_NOTA: { label: 'NF-e não importada', className: 'text-muted-foreground' },
  SEM_CHAVE: { label: 'CT-e sem NF-e', className: 'text-muted-foreground' },
}

/** Modal da opção de frete: o da tabela; nas cotações online e nas antigas, pelo nome do serviço. */
export function modalOf(r: { modal?: string; online?: string; quoteName: string; carrierName: string; tableName: string | null }): 'AEREO' | 'AQUAVIARIO' | 'FERROVIARIO' | 'RODOVIARIO' {
  if (r.modal === 'AEREO' || r.modal === 'AQUAVIARIO' || r.modal === 'FERROVIARIO') return r.modal
  if (r.modal && r.modal !== 'CORREIOS' && r.modal !== 'MULTIMODAL') return 'RODOVIARIO'
  const t = `${r.quoteName} ${r.carrierName} ${r.tableName ?? ''}`.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  if (/\b(aereo|aerea|air|aviao)\b/.test(t) || r.online === 'DHL' || r.online === 'AZUL') return 'AEREO'
  if (/\b(maritimo|navio|aquaviario|cabotagem|fluvial)\b/.test(t)) return 'AQUAVIARIO'
  if (/\bferrovi/.test(t)) return 'FERROVIARIO'
  return 'RODOVIARIO'
}

export const MODAL_LABEL = { AEREO: 'Aéreo', AQUAVIARIO: 'Marítimo/fluvial', FERROVIARIO: 'Ferroviário', RODOVIARIO: 'Rodoviário' } as const
