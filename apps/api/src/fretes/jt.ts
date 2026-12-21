// J&T Express Brasil (open.jtjms-br.com): cotação (getComCostAndTime), pedido com a NF-e (addOrder), etiqueta em PDF
// (printOrder), cancelamento (cancelOrder) e rastreio pela chave da NF-e (logistics/trace, command 1). Sem banco e sem
// rede (test/fretes-jt.spec.ts). Campos e assinatura conforme a documentação oficial da J&T Brasil; conferido no
// ambiente de testes deles (demoopenapi) em 21/12/2026.
import { createHash } from 'node:crypto'
import type { OnlineQuote, PackageInput } from './integracoes'
import type { LabelNfe, LabelPerson } from './etiqueta-correios'
import type { TrackingResult } from './rastreio'

export const JT_BASE = { PRODUCAO: 'https://openapi.jtjms-br.com/webopenplatformapi/api', TESTE: 'https://demoopenapi.jtjms-br.com/webopenplatformapi/api' } as const
/** Tipos de envio da J&T Brasil (expressType / productTypeCode). */
export const JT_TYPES: Record<string, string> = { EZ: 'Normal (EZ)', express: 'Expresso', standard: 'Rodoviário (standard)', CRD: 'CRD' }

export interface JtConfig {
  enabled: boolean
  env: 'PRODUCAO' | 'TESTE'
  /** apiAccount e privateKey do Open Platform (privateKey criptografada). */
  apiAccount: string
  privateKeyEnc: string | null
  /** Código do cliente (contrato) e a senha dele, fornecidos pela base da J&T (senha criptografada). */
  customerCode: string
  passwordEnc: string | null
  /** Tipos de envio na cotação e na etiqueta (ex.: EZ). */
  types: string[]
  /** 01 = a J&T coleta; 02 = a empresa leva até a loja/base. */
  serviceType: '01' | '02'
}
export const DEFAULT_JT: JtConfig = { enabled: false, env: 'PRODUCAO', apiAccount: '', privateKeyEnc: null, customerCode: '', passwordEnc: null, types: ['EZ'], serviceType: '01' }

const md5b64 = (s: string) => createHash('md5').update(s, 'utf8').digest('base64')

/** Assinatura do cabeçalho: Base64(MD5(json do bizContent + privateKey)). */
export const jtHeaderDigest = (bizContent: string, privateKey: string) => md5b64(bizContent + privateKey)

/** Assinatura do cliente: Base64(MD5(código do cliente + MD5(senha + "jadada236t2") em maiúsculas + privateKey)). */
export function jtCustomerDigest(customerCode: string, password: string, privateKey: string) {
  const secret = createHash('md5').update(`${password}jadada236t2`, 'utf8').digest('hex').toUpperCase()
  return md5b64(customerCode + secret + privateKey)
}

/** Pedido no formato da J&T: cabeçalhos assinados e o corpo application/x-www-form-urlencoded com o bizContent. */
export function jtRequest(biz: unknown, o: { apiAccount: string; privateKey: string; now?: number }) {
  const bizContent = JSON.stringify(biz)
  return {
    headers: { apiAccount: o.apiAccount, digest: jtHeaderDigest(bizContent, o.privateKey), timestamp: String(o.now ?? Date.now()), 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ bizContent }).toString(),
  }
}

/** Resposta da J&T: code "1" = sucesso; o resto vira a mensagem. */
export function jtResult<T>(body: unknown): { ok: true; data: T } | { ok: false; error: string } {
  const b = (body ?? {}) as { code?: unknown; msg?: unknown; data?: unknown }
  if (String(b.code) === '1') return { ok: true, data: b.data as T }
  const msg = typeof b.msg === 'string' && b.msg.trim() ? b.msg.trim() : 'sem resposta'
  return { ok: false, error: `${msg}${b.code !== undefined ? ` (código ${String(b.code)})` : ''}`.slice(0, 300) }
}

const num = (v: number) => (Math.round(v * 100) / 100).toFixed(2)
const kg = (v: number) => String(Math.min(30, Math.max(0.01, Math.round(v * 100) / 100)))

/** Cotação de um tipo de envio (getComCostAndTime). */
export function jtQuoteBody(c: { customerCode: string; digest: string; serviceType: '01' | '02' }, from: string, to: string, p: PackageInput, type: string) {
  return {
    customerCode: c.customerCode,
    digest: c.digest,
    originZipCode: from,
    destinationZipCode: to,
    productTypeCode: type,
    weight: kg(p.weightKg),
    insuredAmount: num(p.value),
    goodsTypeCode: 'bm000006',
    serviceMethodCode: c.serviceType,
    smMode: 2,
  }
}

/** Resposta da cotação: frete (com seguro e risco, quando vier) e o prazo em dias. Frete zero ou sem frete = sem atendimento. */
export function parseJtQuote(body: unknown, type: string): OnlineQuote {
  const base = { source: 'JT' as const, serviceId: type, carrier: 'J&T Express', service: JT_TYPES[type] ?? type }
  const r = jtResult<{ cost?: unknown; riskPremiumWaybillFee?: unknown; aging?: unknown }>(body)
  if (!r.ok) return { ...base, price: null, deadlineDays: null, error: `J&T: ${r.error}` }
  const total = Number(r.data?.riskPremiumWaybillFee)
  const cost = Number(r.data?.cost)
  const price = Number.isFinite(total) && total > 0 ? total : Number.isFinite(cost) && cost > 0 ? cost : null
  const days = Number(r.data?.aging)
  if (price === null) return { ...base, price: null, deadlineDays: null, error: 'A J&T não devolveu frete para este CEP (fora da área atendida ou sem tabela no contrato).' }
  return { ...base, price: Math.round(price * 100) / 100, deadlineDays: Number.isFinite(days) && days > 0 ? Math.round(days) : null, error: null }
}

const cut = (v: string | null | undefined, max: number) => (v ?? '').trim().slice(0, max)

function jtPerson(p: LabelPerson, sender: boolean) {
  const a = p.endereco
  const fone = p.fone.replace(/^55(?=\d{10,11}$)/, '')
  const street = cut(a.logradouro, 100)
  return {
    name: cut(p.nome, 32),
    ...(p.doc.length === 14 ? { company: cut(p.nome, 100) } : {}),
    postCode: a.cep,
    ...(p.email ? { mailBox: cut(p.email, 150) } : {}),
    taxNumber: p.doc.slice(0, 14),
    mobile: fone,
    phone: fone,
    prov: a.uf,
    city: cut(a.cidade, sender ? 100 : 32),
    area: cut(a.bairro, sender ? 100 : 32),
    street,
    streetNumber: cut(a.numero, 32),
    address: cut(`${street}, ${a.numero}${a.complemento ? ` ${a.complemento}` : ''} - ${a.bairro}`, sender ? 300 : 150),
    ...(p.ie ? { ieNumber: cut(p.ie, 100) } : {}),
  }
}

/** O que falta para a J&T aceitar a etiqueta (além do que os Correios também pedem). */
export function jtProblems(n: LabelNfe, recipient: LabelPerson) {
  const out: string[] = []
  if (!n.sender.ie) out.push('A J&T pede a inscrição estadual do remetente (não veio no XML da nota).')
  if (!n.sender.fone) out.push('Telefone do remetente não veio na nota (a J&T pede).')
  if (!recipient.fone) out.push('Telefone do destinatário não veio na nota (a J&T pede telefone ou celular).')
  return out
}

/**
 * Pedido com a NF-e (addOrder): remetente, destinatário (ou o local de entrega escolhido), peso e medidas, os dados da
 * nota (número, série, valor, chave e CNPJ do emitente) e os itens. Conta corrente do contrato (orderType 2, PP_PM).
 */
export function jtOrderBody(
  c: { customerCode: string; digest: string; serviceType: '01' | '02' },
  n: LabelNfe & { series?: string | null; issuedAt?: string | null },
  recipient: LabelPerson,
  o: { orderId: string; type: string; weightKg: number; length: number; width: number; height: number },
) {
  return {
    customerCode: c.customerCode,
    digest: c.digest,
    txlogisticId: o.orderId.slice(0, 50),
    expressType: o.type,
    orderType: '2',
    serviceType: c.serviceType,
    deliveryType: '03',
    payType: 'PP_PM',
    sender: jtPerson(n.sender, true),
    receiver: jtPerson(recipient, false),
    goodsType: 'bm000006',
    weight: kg(o.weightKg),
    length: Math.max(1, Math.round(o.length)),
    width: Math.max(1, Math.round(o.width)),
    height: Math.max(1, Math.round(o.height)),
    totalQuantity: 1,
    remark: cut(`NF ${n.number}`, 200),
    items: (n.items.length ? n.items : [{ conteudo: 'Mercadoria conforme nota fiscal', quantidade: 1, valor: n.value }]).slice(0, 50).map((i) => ({ itemType: 'bm000006', itemName: cut(i.conteudo, 30), number: i.quantidade, itemValue: num(i.valor), priceCurrency: 'BRL', desc: cut(i.conteudo, 100) })),
    invoiceNumber: n.number,
    invoiceSerialNumber: n.series || n.key.slice(22, 25).replace(/^0+(?=\d)/, ''),
    invoiceMoney: num(n.value),
    taxCode: n.sender.doc,
    invoiceAccessKey: n.key,
    ...(n.issuedAt ? { invoiceIssueDate: n.issuedAt } : {}),
    // A etiqueta da J&T imprime o "NFe Nº / Série" destes campos.
    documentNumber: n.number,
    documentSeries: n.series || n.key.slice(22, 25).replace(/^0+(?=\d)/, ''),
    documentKey: n.key,
    invoiceType: 'NFe',
    docType: 0,
  }
}

/** Número do envio (billCode) e o código de triagem da resposta do addOrder. */
export function jtOrderResult(body: unknown): { ok: true; billCode: string; sortingCode: string | null } | { ok: false; error: string } {
  const r = jtResult<{ sortingCode?: unknown; orderList?: { billCode?: unknown }[] }>(body)
  if (!r.ok) return r
  const bill = r.data?.orderList?.[0]?.billCode
  if (typeof bill !== 'string' || !bill.trim()) return { ok: false, error: 'A J&T não devolveu o número do envio.' }
  return { ok: true, billCode: bill.trim(), sortingCode: typeof r.data?.sortingCode === 'string' ? r.data.sortingCode : null }
}

/** Número do envio da J&T (ex.: U88030070945065, UT0000352320970). */
export const isJtCode = (v: string | null | undefined) => /^U[A-Z]?\d{12,14}$/.test(String(v ?? '').trim().toUpperCase())

/** Transportadora é a J&T pelo nome do cadastro (J&T, JT Express, J & T). */
export const isJtCarrier = (name: string | null | undefined) => /\bj\s*&\s*t\b|\bjt\s*express\b|\bj&t\b/i.test(String(name ?? ''))

/** "2024-04-09 07:30:33" (hora de Brasília) → ISO com o fuso. */
function spTime(v: unknown) {
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2})?)/.exec(String(v ?? '').trim())
  return m ? `${m[1]}T${m[2]!.length === 5 ? `${m[2]}:00` : m[2]}-03:00` : null
}

const SCAN_DELIVERED = new Set(['100', '10'])

/** Rastreio (logistics/trace) no formato do CRM: eventos do mais novo para o mais antigo; entregue = assinatura (scanCode 100). */
export function parseJtTracking(body: unknown): TrackingResult {
  const r = jtResult<{ billCode?: unknown; details?: unknown[] }[]>(body)
  if (!r.ok) return { found: false, message: `J&T: ${r.error}`, carrier: 'J&T Express', events: [], deliveredAt: null }
  const o = (Array.isArray(r.data) ? r.data : [])[0]
  if (!o) return { found: false, message: 'A J&T não encontrou envio para esta nota.', carrier: 'J&T Express', events: [], deliveredAt: null }
  const s = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null)
  const evs = (Array.isArray(o.details) ? o.details : []) as Record<string, unknown>[]
  const events = evs
    .map((e) => {
      const delivered = SCAN_DELIVERED.has(String(e.scanCode ?? '')) || String(e.scanType ?? '') === '10'
      const city = s(e.scanNetworkCity)
      const uf = s(e.scanNetworkProvince)
      return {
        at: spTime(e.scanTime),
        city: city ? `${city}${uf ? `/${uf}` : ''}` : null,
        unit: s(e.scanNetworkName),
        occurrence: s(e.desc) ?? s(e.scanType) ?? 'Evento da J&T',
        description: s(e.problemType),
        kind: delivered ? 'ENTREGUE' : s(e.scanCode),
        receiver: delivered ? s(e.signer) : null,
      }
    })
    .sort((a, b) => (b.at ?? '').localeCompare(a.at ?? ''))
  if (!events.length) return { found: false, message: `J&T: envio ${s(o.billCode) ?? ''} ainda sem eventos (aguardando a coleta).`.replace('  ', ' '), carrier: 'J&T Express', events: [], deliveredAt: null }
  const delivered = events.find((e) => e.kind === 'ENTREGUE')
  return { found: true, message: '', carrier: 'J&T Express', events, deliveredAt: delivered?.at ?? null }
}
