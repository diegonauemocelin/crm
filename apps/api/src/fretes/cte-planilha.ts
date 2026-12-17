// Planilha dos CT-es (Logística e Fretes › CT-e e Conciliação › Exportar Excel), com os filtros da tela. Função pura, testada em
// test/cte-planilha.spec.ts.

export const CTE_SHEET_HEADER = [
  'TRANSPORTADORA',
  'NRO. CT-e',
  'CHAVE DE ACESSO CT-e',
  'EMISSÃO',
  'NRO. NF(S)',
  'VALOR NF(S)',
  'FRETE NA NF',
  'NOME CLIENTE/FORNECEDOR',
  'CPF/CNPJ CLIENTE/FORNECEDOR',
  'DESTINO/ORIGEM',
  'SITUAÇÃO CT-e (SEFAZ)',
  'OPERAÇÃO',
  'FRETE',
  'VOLUMES',
  'PESO',
  'VALOR CARGA',
  '% FRETE x NF',
  'VALOR CT-e',
  'VALOR TABELA',
  'VALOR COTAÇÃO',
  'VALOR DIFERENÇA',
  'SITUAÇÃO',
  'DECISÃO',
  'VALOR APROVADO',
  'JUSTIFICATIVA',
]

const REC: Record<string, string> = {
  PENDENTE: 'Pendente',
  CONCILIADO: 'Conciliado',
  DIVERGENTE: 'Divergente',
  SEM_REFERENCIA: 'Sem referência',
  COMPRA: 'Compra (não concilia)',
  FORA: 'Fora da conciliação',
  CANCELADO: 'CT-e cancelado',
}
const DECISION: Record<string, string> = { APROVADO: 'Aprovado o cobrado', APROVADO_COTADO: 'Aprovado o cotado (diferença contestada)', CONTESTADO: 'Contestado' }
const CONTEST: Record<string, string> = { ABERTA: 'Contestação aberta', ACEITA: 'Contestação aceita', RECUSADA: 'Contestação recusada' }
const SHIPPER = ['REMETENTE', 'EXPEDIDOR']

export interface CteSheetRow {
  key: string
  number: string | null
  issuedAt: Date | null
  carrierName: string | null
  emitName: string | null
  nfeKeys: string[]
  /** Soma do valor das NF-es do CT-e (notas lidas no CRM); null = sem as notas. */
  nfeValue?: number | null
  /** Frete destacado nas NF-es. */
  nfeFreight?: number | null
  companyRoles: string[]
  fiscalStatus: string
  protocol: string | null
  protocolStatus: string | null
  recipientName: string | null
  recipientDoc: string | null
  senderName: string | null
  senderDoc: string | null
  cityIni: string | null
  ufIni: string | null
  cityFim: string | null
  ufFim: string | null
  volumes: number | null
  weight: number | null
  cargoValue: number | null
  total: number
  expectedTotal: number | null
  recSource: string | null
  difference: number | null
  recStatus: string
  decision: string | null
  contestStatus: string | null
  approvedValue: number | null
  decisionNote: string | null
}

/** Data e hora no horário de Brasília (dd/mm/aaaa hh:mm). */
export function brDateTime(d: Date | null) {
  if (!d) return ''
  const b = new Date(d.getTime() - 3 * 3_600_000).toISOString()
  return `${b.slice(8, 10)}/${b.slice(5, 7)}/${b.slice(0, 4)} ${b.slice(11, 16)}`
}

/** Número da NF-e dentro da chave (posições 26 a 34). */
export const nfNumberOf = (key: string) => (/^\d{44}$/.test(key) ? String(Number(key.slice(25, 34))) : '')

/**
 * Situação do CT-e na SEFAZ: cancelado (evento de cancelamento recebido da SEFAZ ou importado), autorizado (protocolo
 * 100 no XML) ou sem protocolo de autorização no XML.
 */
export function fiscalLabel(c: Pick<CteSheetRow, 'fiscalStatus' | 'protocol' | 'protocolStatus'>) {
  if (c.fiscalStatus === 'CANCELADO') return 'Cancelado'
  if (c.protocolStatus === '100' || (c.protocol && !c.protocolStatus)) return 'Autorizado'
  return c.protocolStatus ? `Sem autorização (situação ${c.protocolStatus})` : 'Sem protocolo de autorização'
}

const place = (city: string | null, uf: string | null) => [city, uf].filter(Boolean).join('/')

export function cteSheetRow(c: CteSheetRow): (string | number | null)[] {
  const venda = c.companyRoles.some((r) => SHIPPER.includes(r))
  const cif = c.companyRoles.includes('TOMADOR')
  const pct = c.cargoValue ? Math.round((c.total / c.cargoValue) * 10_000) / 100 : null
  return [
    c.carrierName ?? c.emitName ?? '',
    c.number ?? '',
    c.key,
    brDateTime(c.issuedAt),
    c.nfeKeys.map(nfNumberOf).filter(Boolean).join(', '),
    c.nfeValue ?? null,
    c.nfeFreight ?? null,
    (venda ? c.recipientName : c.senderName) ?? '',
    (venda ? c.recipientDoc : c.senderDoc) ?? '',
    venda ? place(c.cityFim, c.ufFim) : place(c.cityIni, c.ufIni),
    fiscalLabel(c),
    venda ? 'VENDA' : 'COMPRA',
    cif ? 'CIF' : 'FOB',
    c.volumes,
    c.weight,
    c.cargoValue,
    pct,
    c.total,
    c.recSource !== 'COTACAO' ? c.expectedTotal : null,
    c.recSource === 'COTACAO' ? c.expectedTotal : null,
    c.difference,
    REC[c.recStatus] ?? c.recStatus,
    c.contestStatus ? (CONTEST[c.contestStatus] ?? c.contestStatus) : c.decision ? (DECISION[c.decision] ?? c.decision) : '',
    c.approvedValue,
    c.decisionNote ?? '',
  ]
}
