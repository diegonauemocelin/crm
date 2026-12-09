// Emissão da minuta (AWB) na Azul Cargo Express pela API Integração Fácil e os dados da etiqueta de envio. Daqui só o
// que não depende de banco nem de rede: ler a NF-e (emitente e destinatário), montar o pedido da minuta (POST
// /api/EmissaoAWB/Enviar), ler as unidades da Azul (POST /api/Unidades/LocalizarUnidades) e montar a etiqueta
// (test/fretes-azul-etiqueta.spec.ts). Documentação: ediapi.onlineapp.com.br/toolkit.

import { unsafeXml, xmlBlock, xmlTag } from './nfe'

/** Formas de pagamento da minuta: PP na origem, CC no destino (FRAP), PX conta corrente aprovada na Azul. */
export type AzulPayment = 'PP' | 'CC' | 'PX'
/** Código de manuseio: normal, vulnerável, perecível. */
export type AzulHandling = 'NOR' | 'VUN' | 'PER'

/** Parte da emissão na configuração da Azul (fica junto do login da API). */
export interface AzulEmissionConfig {
  payment: AzulPayment
  /** CNPJ da conta corrente aprovada na Azul (obrigatório no PX). Vazio = CNPJ da filial. */
  account: string
  /** Natureza do produto (não pode ser genérica como "PEÇAS"; ex.: PEÇAS AUTOMOTIVAS). */
  nature: string
  handling: AzulHandling
  /** Seguro próprio cadastrado na Azul ("1") ou o seguro da Azul ("0"). */
  ownInsurance: boolean
  policy: string
  insurer: string
  /** Sigla da loja/base da Azul de onde cada filial despacha (unitId → sigla). */
  originBases: Record<string, string>
}

export const DEFAULT_AZUL_EMISSION: AzulEmissionConfig = { payment: 'PX', account: '', nature: 'PEÇAS AUTOMOTIVAS', handling: 'NOR', ownInsurance: false, policy: '', insurer: '', originBases: {} }

/** Participante da minuta (emitente, destinatário ou tomador), como sai do XML da NF-e. */
export interface AzulParty {
  doc: string
  name: string
  ie: string | null
  street: string
  number: string
  complement: string | null
  district: string
  city: string
  ibge: string | null
  uf: string
  zip: string
  phone: string | null
  email: string | null
}

export interface AzulNfe {
  key: string
  number: string | null
  series: string | null
  issuedAt: string | null
  value: number
  /** Peso bruto dos volumes da nota (transp › vol › pesoB), kg; 0 = sem peso. */
  grossWeight?: number
  emit: AzulParty
  dest: AzulParty
}

const digits = (v: string | null | undefined) => String(v ?? '').replace(/\D/g, '')
const clean = (v: string | null | undefined, max = 120) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max)

function party(xml: string, who: 'emit' | 'dest'): AzulParty | null {
  const b = xmlBlock(xml, who)
  if (!b) return null
  const e = xmlBlock(b, who === 'emit' ? 'enderEmit' : 'enderDest') ?? ''
  const doc = digits(xmlTag(b, 'CNPJ') ?? xmlTag(b, 'CPF'))
  return {
    doc,
    name: clean(xmlTag(b, 'xNome'), 160),
    ie: clean(xmlTag(b, 'IE'), 20) || null,
    street: clean(xmlTag(e, 'xLgr'), 160),
    number: clean(xmlTag(e, 'nro'), 20) || 'S/N',
    complement: clean(xmlTag(e, 'xCpl'), 80) || null,
    district: clean(xmlTag(e, 'xBairro'), 80),
    city: clean(xmlTag(e, 'xMun'), 80),
    ibge: digits(xmlTag(e, 'cMun')) || null,
    uf: clean(xmlTag(e, 'UF'), 2).toUpperCase(),
    zip: digits(xmlTag(e, 'CEP')),
    phone: digits(xmlTag(e, 'fone')) || null,
    email: clean(xmlTag(b, 'email'), 120) || null,
  }
}

/** Lê a NF-e (ou o nfeProc) para a minuta: chave, número, valor, data e os endereços completos do emitente e do destinatário. */
export function azulNfe(raw: string): AzulNfe {
  const xml = raw.replace(/^﻿/, '')
  if (unsafeXml(xml)) throw new Error('XML com DOCTYPE/entidades não é aceito.')
  const inf = xmlBlock(xml, 'infNFe')
  const ide = inf ? xmlBlock(inf, 'ide') : null
  if (!inf || !ide) throw new Error('O arquivo não é o XML de uma NF-e.')
  const key = /<(?:\w+:)?infNFe[^>]*\bId="NFe(\d{44})"/.exec(xml)?.[1] ?? xmlTag(xml, 'chNFe')
  if (!key || !/^\d{44}$/.test(key)) throw new Error('NF-e sem chave de acesso.')
  const emit = party(inf, 'emit')
  const dest = party(inf, 'dest')
  if (!emit || !dest) throw new Error('A NF-e não tem emitente e destinatário completos.')
  const value = Number(xmlTag(xmlBlock(inf, 'ICMSTot') ?? '', 'vNF'))
  const gross = [...(xmlBlock(inf, 'transp') ?? '').matchAll(/<(?:\w+:)?pesoB>([\d.]+)</g)].reduce((t, m) => t + (Number(m[1]) || 0), 0)
  return { key, number: xmlTag(ide, 'nNF'), series: xmlTag(ide, 'serie'), issuedAt: xmlTag(ide, 'dhEmi') ?? xmlTag(ide, 'dEmi'), value: Number.isFinite(value) ? value : 0, grossWeight: Math.round(gross * 1000) / 1000, emit, dest }
}

/**
 * Volumes sem peso (a cotação só tinha o peso total): divide o peso total (da cotação ou da nota) entre as unidades sem
 * peso, descontado o peso dos volumes que já têm. Sem peso para dividir, ficam como vieram.
 */
export function fillVolumeWeights<T extends { quantity: number; weight: number }>(volumes: T[], total: number | null | undefined): T[] {
  const known = volumes.reduce((t, v) => t + (v.weight > 0 ? v.weight * v.quantity : 0), 0)
  const units = volumes.reduce((t, v) => t + (v.weight > 0 ? 0 : v.quantity), 0)
  const rest = (total ?? 0) - known
  if (!units || rest <= 0) return volumes
  const each = Math.max(0.001, Math.round((rest / units) * 1000) / 1000)
  return volumes.map((v) => (v.weight > 0 ? v : { ...v, weight: each }))
}

/** O que falta no endereço para a Azul aceitar (todos obrigatórios na API). */
export function partyProblems(p: AzulParty, label: string): string[] {
  const out: string[] = []
  if (p.doc.length !== 11 && p.doc.length !== 14) out.push(`${label}: CPF/CNPJ`)
  if (!p.name) out.push(`${label}: nome`)
  if (!p.street) out.push(`${label}: logradouro`)
  if (!p.district) out.push(`${label}: bairro`)
  if (!p.city) out.push(`${label}: cidade`)
  if (p.uf.length !== 2) out.push(`${label}: UF`)
  if (p.zip.length !== 8) out.push(`${label}: CEP`)
  return out
}

export interface AzulUnit {
  base: string
  name: string
  city: string
  uf: string
  zip: string
  services: string[]
}

/** Unidades da Azul perto de um CEP (Value: lista com Base, Nome, Cidade, Estado, CEP, Servicos). */
export function parseAzulUnits(body: unknown): AzulUnit[] {
  const b = (body ?? {}) as Record<string, unknown>
  const list = Array.isArray(b.Value) ? (b.Value as Record<string, unknown>[]) : []
  return list
    .map((u) => ({
      base: clean(String(u.Base ?? ''), 10).toUpperCase(),
      name: clean(String(u.Nome ?? ''), 120),
      city: clean(String(u.Cidade ?? ''), 80),
      uf: clean(String(u.Estado ?? ''), 2).toUpperCase(),
      zip: digits(String(u.CEP ?? '')),
      services: String(u.Servicos ?? '')
        .split(',')
        .map((s) => s.trim().toUpperCase())
        .filter(Boolean),
    }))
    .filter((u) => u.base)
}

/** Volume da minuta: medidas em cm e peso em kg por unidade, como na cotação. */
export interface AzulVolume {
  quantity: number
  weight: number
  length: number
  width: number
  height: number
}

/** Medidas aceitas: a soma altura + largura + comprimento não pode ser menor que 45 cm. */
export function azulDims(v: AzulVolume) {
  let { height: h, width: w, length: l } = v
  h = Math.max(1, Math.round(h))
  w = Math.max(1, Math.round(w))
  l = Math.max(1, Math.round(l))
  if (h + w + l < 45) l = 45 - h - w
  return { h, w, l }
}

const iso = (d: string | null) => {
  if (!d) return null
  const t = new Date(d)
  if (Number.isNaN(t.getTime())) return null
  // "2021-05-07 13:21:38.000", no horário de Brasília (como no exemplo da documentação).
  const p = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).format(t)
  return `${p}.000`
}

function participant(kind: 'Emitente' | 'Destinatário' | 'Tomador', p: AzulParty) {
  return {
    Tipo: kind,
    CnpjCpf: p.doc,
    Contato: { Email: p.email ?? '', Nome: p.name, Telefone: p.phone ?? '' },
    Endereco: { Bairro: p.district, Cep: p.zip, Logradouro: p.street, Numero: p.number, Complemento: p.complement, Cidade: p.city, MunicipioCodigoIbge: p.ibge ?? '' },
    Estado: p.uf,
    IENumero: p.ie ?? '',
    Nome: p.name,
  }
}

export interface AzulAwbInput {
  token: string
  nfe: AzulNfe
  /** Quem paga o frete (tomador): a filial (com a conta corrente no PX). */
  payer: AzulParty
  service: string
  originBase: string
  destBase: string
  volumes: AzulVolume[]
  pickup: boolean
  orderNumber?: string | null
  note?: string | null
  cfg: AzulEmissionConfig
}

/** Pedido da minuta (POST /api/EmissaoAWB/Enviar): NF-e, embalagens, participantes, serviço, bases e forma de pagamento. */
export function azulAwbBody(d: AzulAwbInput) {
  const account = digits(d.cfg.account) || d.payer.doc
  return {
    Token: d.token,
    FormaPagamento: d.cfg.payment,
    ...(d.cfg.payment === 'PX' ? { ContaCorrente: account } : {}),
    TipoEntrega: 'Domicilio',
    ListaDocumentos: [{ TipoDocumento: 'NFe', DataEmissao: iso(d.nfe.issuedAt), ValorTotal: Math.round(d.nfe.value * 100) / 100, ChaveAcesso: d.nfe.key, PinSuframa: null }],
    ListaEmbalagens: d.volumes
      .filter((v) => v.quantity > 0)
      .map((v, i) => {
        const { h, w, l } = azulDims(v)
        return { Altura: h, Largura: w, Comprimento: l, ItemNumero: i + 1, PesoRealUnitario: Math.round(v.weight * 1000) / 1000, Quantidade: Math.trunc(v.quantity) }
      }),
    ListaParticipantes: [participant('Destinatário', d.nfe.dest), participant('Emitente', d.nfe.emit), participant('Tomador', d.payer)],
    ProdutoNatureza: d.cfg.nature,
    SeguroProprio: d.cfg.ownInsurance ? '1' : '0',
    ...(d.cfg.ownInsurance && d.cfg.policy ? { SeguroApolice: d.cfg.policy } : {}),
    ...(d.cfg.ownInsurance && d.cfg.insurer ? { SeguroSeguradora: d.cfg.insurer } : {}),
    SiglaServico: d.service,
    UnidadeOrigemSigla: d.originBase,
    UnidadeDestinoSigla: d.destBase,
    Observacao: clean(d.note, 200),
    TaxaColeta: d.pickup,
    CodigoManuseio: d.cfg.handling,
    NumeroPedido: clean(d.orderNumber, 40),
  }
}

/** Número da minuta devolvido pela emissão (Value). */
export function parseAzulAwb(body: unknown): string | null {
  const b = (body ?? {}) as Record<string, unknown>
  if (b.HasErrors === true) return null
  const v = b.Value
  const s = typeof v === 'string' || typeof v === 'number' ? String(v).trim() : ''
  return /^[0-9A-Za-z-]{3,30}$/.test(s) ? s : null
}

/** Pedido guardado para conferência (e para mandar à Azul na homologação), sem o token. */
export function withoutToken<T extends { Token?: string }>(b: T): Omit<T, 'Token'> {
  const { Token: _t, ...rest } = b
  return rest
}

/** Dados da etiqueta (uma por volume). */
export interface AzulLabel {
  awb: string
  service: string
  originBase: string
  destBase: string
  volume: number
  volumes: number
  realWeight: number
  measures: string
  handling: string
  nfeNumber: string | null
  nfeKey: string
  orderNumber: string | null
  issuedAt: string
  deliveryBy: string | null
  dest: { name: string; street: string; district: string; city: string; uf: string; zip: string; phone: string | null }
  sender: { name: string; address: string }
  homologation: boolean
}

/** Uma etiqueta por volume, com o peso e as medidas da embalagem daquele volume. */
export function azulLabels(d: {
  awb: string
  service: string
  originBase: string
  destBase: string
  volumes: AzulVolume[]
  handling: string
  nfe: AzulNfe
  orderNumber: string | null
  issuedAt: string
  deliveryBy: string | null
  homologation: boolean
}): AzulLabel[] {
  const each = d.volumes.filter((v) => v.quantity > 0).flatMap((v) => Array.from({ length: Math.trunc(v.quantity) }, () => v))
  const total = each.length
  const e = d.nfe.emit
  return each.map((v, i) => {
    const { h, w, l } = azulDims(v)
    return {
      awb: d.awb,
      service: d.service,
      originBase: d.originBase,
      destBase: d.destBase,
      volume: i + 1,
      volumes: total,
      realWeight: Math.round(v.weight * 1000) / 1000,
      measures: `${l}x${w}x${h} cm`,
      handling: d.handling,
      nfeNumber: d.nfe.number,
      nfeKey: d.nfe.key,
      orderNumber: d.orderNumber,
      issuedAt: d.issuedAt,
      deliveryBy: d.deliveryBy,
      dest: { name: d.nfe.dest.name, street: [d.nfe.dest.street, d.nfe.dest.number, d.nfe.dest.complement].filter(Boolean).join(', '), district: d.nfe.dest.district, city: d.nfe.dest.city, uf: d.nfe.dest.uf, zip: d.nfe.dest.zip, phone: d.nfe.dest.phone },
      sender: { name: e.name, address: `${[e.street, e.number].filter(Boolean).join(', ')} · ${e.district} · ${e.city}/${e.uf} · CEP ${e.zip.replace(/^(\d{5})(\d{3})$/, '$1-$2')}` },
      homologation: d.homologation,
    }
  })
}

/** Data em dias úteis a partir de hoje (previsão na etiqueta pelo prazo do serviço). */
export function addBusinessDays(from: Date, days: number): string {
  const d = new Date(from)
  let left = Math.max(0, Math.trunc(days))
  while (left > 0) {
    d.setDate(d.getDate() + 1)
    const wd = d.getDay()
    if (wd !== 0 && wd !== 6) left--
  }
  return d.toISOString().slice(0, 10)
}

/** Limpa a parte da emissão vinda da tela. */
export function cleanAzulEmission(raw: Partial<AzulEmissionConfig>, cur: AzulEmissionConfig): AzulEmissionConfig {
  const payment: AzulPayment = raw.payment === 'PP' || raw.payment === 'CC' || raw.payment === 'PX' ? raw.payment : cur.payment
  const handling: AzulHandling = raw.handling === 'NOR' || raw.handling === 'VUN' || raw.handling === 'PER' ? raw.handling : cur.handling
  const bases: Record<string, string> = {}
  for (const [k, v] of Object.entries(raw.originBases ?? cur.originBases ?? {})) {
    const b = clean(String(v ?? ''), 10).toUpperCase()
    if (/^[0-9a-f-]{36}$/i.test(k) && /^[A-Z0-9]{2,10}$/.test(b)) bases[k] = b
  }
  return {
    payment,
    account: raw.account !== undefined ? digits(raw.account).slice(0, 14) : cur.account,
    nature: raw.nature !== undefined ? clean(raw.nature, 60).toUpperCase() || DEFAULT_AZUL_EMISSION.nature : cur.nature,
    handling,
    ownInsurance: typeof raw.ownInsurance === 'boolean' ? raw.ownInsurance : cur.ownInsurance,
    policy: raw.policy !== undefined ? clean(raw.policy, 40) : cur.policy,
    insurer: raw.insurer !== undefined ? clean(raw.insurer, 60) : cur.insurer,
    originBases: bases,
  }
}
