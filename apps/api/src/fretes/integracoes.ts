// Cotação online nas APIs do Melhor Envio e dos Correios (contrato). Aqui só o que não depende de banco: montar o
// pedido e ler a resposta (test/fretes-integracoes.spec.ts). As chamadas de rede ficam no serviço.


export const INTEGRATIONS_KEY = 'fretes.integracoes'

/** Serviço dos Correios contratado (código do produto no contrato, ex.: 03298 PAC, 03220 SEDEX). */
export interface CorreiosProduct {
  code: string
  name: string
}

export interface IntegrationsConfig {
  melhorEnvio: {
    enabled: boolean
    /** Token gerado no painel do Melhor Envio (criptografado). */
    tokenEnc: string | null
    /** E-mail de contato que o Melhor Envio pede no User-Agent. */
    email: string
    sandbox: boolean
    /** Serviços (transportadora + modalidade) que aparecem na cotação; vazio = todos. */
    services: number[]
  }
  correios: {
    enabled: boolean
    /** Usuário do Meu Correios (CPF/CNPJ ou login) e o código de acesso à API gerado no portal (criptografado). */
    user: string
    accessCodeEnc: string | null
    /** Número do cartão de postagem do contrato. */
    postCard: string
    products: CorreiosProduct[]
  }
  jadlog?: JadlogConfig
  rodonaves?: RodonavesConfig
  azul?: AzulConfig
  dhl?: DhlConfig
  ssw?: SswConfig
  /** Outras transportadoras que usam o SSW (ex.: Fabris), cada uma com o seu domínio, login e senha. */
  sswMore?: SswConfig[]
  alfa?: AlfaConfig
  /** J&T Express (Open Platform Brasil): cotação, etiqueta com a NF-e e rastreio pela chave. */
  jt?: import('./jt').JtConfig
  braspress: {
    enabled: boolean
    /** Usuário e senha da API, fornecidos pela Braspress (senha criptografada). */
    user: string
    passwordEnc: string | null
    /** R = rodoviário, A = aéreo. */
    modal: 'R' | 'A'
    /** Login da API por filial (a Braspress dá um usuário por CNPJ); filial sem login próprio usa o de cima. */
    units?: BraspressUnitLogin[]
  }
}

export interface BraspressUnitLogin {
  unitId: string
  user: string
  /** Senha da API (criptografada). */
  passwordEnc: string | null
}

/**
 * Alfa Transportes: chave de acesso ("idr") pedida ao comercial da matriz da Alfa. Uma geral e, se a Alfa der, uma por
 * filial (CNPJ); filial sem chave própria usa a geral. Vale para a cotação e o rastreamento.
 */
export interface AlfaConfig {
  enabled: boolean
  /** Chave geral (criptografada). */
  keyEnc: string | null
  units?: { unitId: string; keyEnc: string | null }[]
}

export const DEFAULT_ALFA: AlfaConfig = { enabled: false, keyEnc: null, units: [] }

/** Chave da Alfa para a filial: a da própria filial ou a geral. */
export function alfaKeyFor(c: AlfaConfig | undefined, unitId: string | null | undefined): { keyEnc: string | null; unit: boolean } {
  const u = unitId ? (c?.units ?? []).find((x) => x.unitId === unitId && x.keyEnc) : undefined
  return u ? { keyEnc: u.keyEnc, unit: true } : { keyEnc: c?.keyEnc ?? null, unit: false }
}

export const ALFA_QUOTE_URL = 'https://api.alfatransportes.com.br/cotacao/v1.2/'
export const ALFA_TRACKING_URL = 'https://api.alfatransportes.com.br/rastreamento/v1.3/'

/** Pedido de cotação da Alfa (API de Cotação v1.2): CEPs, CNPJs, valor, peso (kg), m³ e volumes; resposta em JSON. */
export function alfaBody(d: { key: string; from: string; to: string; senderDoc: string | null; recipientDoc: string | null }, p: PackageInput) {
  const doc = (d.recipientDoc ?? '').replace(/\D/g, '')
  const m3 = p.cubicM3 && p.cubicM3 > 0 ? p.cubicM3 : (p.heightCm * p.widthCm * p.lengthCm) / 1_000_000
  return {
    idr: d.key,
    cliTip: doc.length === 11 ? 2 : 1,
    ...(doc.length === 11 || doc.length === 14 ? { cliCnpj: doc } : {}),
    cliCep: d.to,
    merVlr: Math.round(p.value * 100) / 100,
    merPeso: Math.round(p.weightKg * 1000) / 1000,
    merM3: Math.max(0.0001, Math.round(m3 * 10000) / 10000),
    merVol: Math.max(1, p.count ?? 1),
    cepRem: d.from,
    ...(d.senderDoc ? { cnpjRem: d.senderDoc } : {}),
    modoJson: 1,
    tipoPagador: 1,
  }
}

/**
 * Resposta da cotação da Alfa: status 1 = cotação feita (valorTotal e "3 DIAS UTEIS"). Status 14 (praça atendida por
 * terceiro) com valor vale como cotação, com aviso de redespacho; os outros são erro (15 = praça não atendida).
 */
export function parseAlfaQuote(body: unknown): { price: number | null; deadlineDays: number | null; error: string | null; warning?: string | null } {
  const b = (body ?? {}) as Record<string, unknown>
  const st = (b.status ?? {}) as Record<string, unknown>
  const code = Number(st.numero)
  const said = typeof st.descricao === 'string' ? st.descricao.trim() : ''
  const cot = (b.cotacao ?? {}) as Record<string, unknown>
  const em = (cot.emissao ?? cot) as Record<string, unknown>
  const vals = (em.valoresCotacao ?? cot.valoresCotacao ?? {}) as Record<string, unknown>
  const price = money(vals.valorTotal)
  const daysText = String(em.diasEntrega ?? cot.diasEntrega ?? '')
  const days = /(\d+)/.exec(daysText)?.[1]
  const deadlineDays = days ? Number(days) : null
  if ((code === 1 || code === 14) && price !== null && price > 0) return { price, deadlineDays, error: null, warning: code === 14 ? `Praça de destino atendida por terceiro (redespacho)${said ? `: ${said}` : ''}. Confirme o valor e o prazo com a Alfa.` : null }
  return { price: null, deadlineDays: null, error: (said || (Number.isFinite(code) && code ? `Código ${code} da Alfa.` : 'Resposta da Alfa sem a cotação.')).slice(0, 200) }
}

/** Login da Braspress para a filial: o da própria filial (com senha) ou o geral. */
export function braspressLoginFor(c: IntegrationsConfig['braspress'], unitId: string | null | undefined): { user: string; passwordEnc: string | null; unit: boolean } {
  const u = unitId ? (c.units ?? []).find((x) => x.unitId === unitId && x.user && x.passwordEnc) : undefined
  return u ? { user: u.user, passwordEnc: u.passwordEnc, unit: true } : { user: c.user, passwordEnc: c.passwordEnc, unit: false }
}

export const DEFAULT_INTEGRATIONS: IntegrationsConfig = {
  melhorEnvio: { enabled: false, tokenEnc: null, email: '', sandbox: false, services: [] },
  correios: {
    enabled: false,
    user: '',
    accessCodeEnc: null,
    postCard: '',
    products: [
      { code: '03298', name: 'PAC' },
      { code: '03220', name: 'SEDEX' },
    ],
  },
  braspress: { enabled: false, user: '', passwordEnc: null, modal: 'R' },
  jadlog: { enabled: false, tokenEnc: null, cnpj: '', account: '', contract: '', modalities: [], delivery: 'D', cubageFactor: 0 },
  rodonaves: { enabled: false, user: '', passwordEnc: null, cnpj: '', contactName: '', contactPhone: '' },
  azul: { enabled: false, email: '', passwordEnc: null, sandbox: false, pickup: false, services: [], cubageFactor: 0 },
  dhl: { enabled: false, apiKey: '', apiSecretEnc: null, accountNumber: '', sandbox: false, scope: 'AMBOS' },
  ssw: { enabled: false, name: 'TW Transportes', domain: 'TWT', login: '', passwordEnc: null, cnpj: '', goods: 1 },
}

/** Modalidade negociada com a Jadlog (código numérico do contrato e um nome para a cotação). */
export interface JadlogModality {
  code: number
  name: string
}

/** Jadlog: simulador de frete da API do embarcador (documento de integração Jadlog v2.3, ago/2025). */
export interface JadlogConfig {
  enabled: boolean
  /** Token fornecido pela Jadlog (criptografado); vai no cabeçalho Authorization. */
  tokenEnc: string | null
  /** CNPJ do tomador do serviço (vincula a tabela especial). Vazio = CNPJ da filial de origem. */
  cnpj: string
  /** Conta corrente Jadlog (6 dígitos), só para correntistas. */
  account: string
  /** Número do contrato (até 3), só quando a Jadlog fornece. */
  contract: string
  /** Modalidades negociadas (a tabela de códigos é passada pela Jadlog). */
  modalities: JadlogModality[]
  /** D = entrega no domicílio; R = retira na unidade. */
  delivery: 'D' | 'R'
  /** Fator de cubagem em kg/m³ informado pela Jadlog; 0 = usa só o peso real. */
  cubageFactor: number
}

export const DEFAULT_JADLOG: JadlogConfig = { enabled: false, tokenEnc: null, cnpj: '', account: '', contract: '', modalities: [], delivery: 'D', cubageFactor: 0 }

export const JADLOG_QUOTE_URL = 'https://www.jadlog.com.br/embarcador/api/frete/valor'

/** Cabeçalho Authorization da Jadlog: "Bearer <token>" (aceita o token colado com ou sem o "Bearer", e sem espaços sobrando). */
export function jadlogAuth(token: string) {
  const t = token.trim().replace(/^bearer\s+/i, '').replace(/\s+/g, '')
  return `Bearer ${t}`
}

/** Peso para a Jadlog: o maior entre o real e o cubado (a API pede sempre o maior). */
export function jadlogWeight(p: PackageInput, cubageFactor: number) {
  const cubed = cubageFactor > 0 ? ((p.heightCm * p.widthCm * p.lengthCm) / 1_000_000) * cubageFactor : 0
  return Math.round(Math.max(p.weightKg, cubed) * 1000) / 1000
}

/** Corpo do simulador (POST /embarcador/api/frete/valor): um item por modalidade (a API aceita até 3). */
export function jadlogBody(c: Pick<JadlogConfig, 'account' | 'contract' | 'delivery' | 'cubageFactor'>, d: { from: string; to: string; cnpj: string }, p: PackageInput, modalities: number[]) {
  return {
    frete: modalities.slice(0, 3).map((m) => ({
      cepori: d.from.replace(/\D/g, ''),
      cepdes: d.to.replace(/\D/g, ''),
      frap: 'N',
      peso: jadlogWeight(p, c.cubageFactor),
      cnpj: d.cnpj.replace(/\D/g, ''),
      conta: c.account ? c.account : null,
      contrato: c.contract ? c.contract : null,
      modalidade: m,
      tpentrega: c.delivery,
      tpseguro: 'N',
      vldeclarado: Math.round(p.value * 100) / 100,
      vlcoleta: 0,
    })),
  }
}

/** Resposta do simulador: vltotal e prazo por item; erro no item ou geral ("erro" ou "error"). */
export function parseJadlog(body: unknown, modalities: JadlogModality[]): OnlineQuote[] {
  const b = (body ?? {}) as Record<string, unknown>
  const errOf = (e: unknown) => {
    const o = (e ?? null) as Record<string, unknown> | null
    if (!o || typeof o !== 'object') return null
    const t = [o.descricao, o.detalhe].filter((x) => typeof x === 'string' && x.trim()).join(' · ')
    return t ? t.slice(0, 200) : null
  }
  const general = errOf(b.erro) ?? errOf(b.error)
  const list = Array.isArray(b.frete) ? (b.frete as Record<string, unknown>[]) : []
  const nameOf = (code: number) => modalities.find((m) => m.code === code)?.name ?? `Modalidade ${code}`
  if (!list.length) return modalities.slice(0, 3).map((m) => ({ source: 'JADLOG' as const, serviceId: String(m.code), carrier: 'Jadlog', service: m.name, price: null, deadlineDays: null, error: general ?? 'Sem preço para este envio.' }))
  return list.map((f, i) => {
    const code = Number(f.modalidade ?? modalities[i]?.code)
    const price = money(f.vltotal)
    const days = Number(f.prazo)
    const err = errOf(f.erro) ?? (price === null ? general ?? 'Sem preço para este envio.' : null)
    return { source: 'JADLOG' as const, serviceId: String(code), carrier: 'Jadlog', service: nameOf(code), price: err ? null : price, deadlineDays: err || !Number.isFinite(days) ? null : days, error: err }
  })
}

export const BRASPRESS_URL = 'https://api.braspress.com/v1/cotacao/calcular/json'

/** Pedido de cotação da Braspress: CNPJ de quem envia e de quem recebe, CEPs, valor, peso e medidas (em metros). */
export function braspressBody(d: { senderDoc: string; recipientDoc: string; from: string; to: string; modal: 'R' | 'A' }, p: PackageInput) {
  return {
    cnpjRemetente: d.senderDoc,
    cnpjDestinatario: d.recipientDoc,
    modal: d.modal,
    tipoFrete: '1',
    cepOrigem: d.from,
    cepDestino: d.to,
    vlrMercadoria: Math.round(p.value * 100) / 100,
    peso: Math.round(p.weightKg * 1000) / 1000,
    volumes: 1,
    cubagem: [{ altura: p.heightCm / 100, largura: p.widthCm / 100, comprimento: p.lengthCm / 100, volumes: 1 }],
  }
}

/** Resposta da Braspress: totalFrete e prazo (dias). */
export function parseBraspress(body: unknown): { price: number | null; deadlineDays: number | null; error: string | null } {
  const b = (body ?? {}) as Record<string, unknown>
  const price = money(b.totalFrete)
  const days = Number(b.prazo)
  const err = typeof b.message === 'string' ? b.message : Array.isArray(b.errorList) ? b.errorList.map(String).join(' ') : null
  return { price, deadlineDays: Number.isFinite(days) ? days : null, error: price === null ? (err?.slice(0, 200) || 'Sem preço para este envio.') : null }
}

export const ME_BASE = { prod: 'https://melhorenvio.com.br', sandbox: 'https://sandbox.melhorenvio.com.br' } as const
export const CORREIOS_BASE = 'https://api.correios.com.br'

/** Medidas do envio para as APIs: caixa única (maiores medidas, cm) e peso real (kg). */
export interface PackageInput {
  weightKg: number
  heightCm: number
  widthCm: number
  lengthCm: number
  value: number
  /** Cubagem total (m³) e quantidade de volumes, quando a cotação tem (usados pelo SSW). */
  cubicM3?: number
  count?: number
}

/** Volume único a partir das medidas da cotação (sem medidas, caixa mínima aceita pelos Correios: 2 x 11 x 16 cm). */
export function packageOf(m: { realWeight: number; volumes?: { height?: number | null; width?: number | null; length?: number | null; quantity?: number }[] }, value: number): PackageInput {
  const vols = (m.volumes ?? []).filter((v) => (v.height ?? 0) > 0 && (v.width ?? 0) > 0 && (v.length ?? 0) > 0)
  const max = (k: 'height' | 'width' | 'length', min: number) => Math.max(min, ...vols.map((v) => Number(v[k]) || 0))
  // Vários volumes iguais empilhados: soma a altura.
  const height = vols.length ? Math.max(2, vols.reduce((s, v) => s + (Number(v.height) || 0) * Math.max(1, v.quantity ?? 1), 0)) : 2
  return { weightKg: Math.max(0.01, m.realWeight), heightCm: Math.round(height), widthCm: Math.round(max('width', 11)), lengthCm: Math.round(max('length', 16)), value: Math.max(0, value) }
}

export interface OnlineQuote {
  source: 'MELHOR_ENVIO' | 'CORREIOS' | 'BRASPRESS' | 'JADLOG' | 'RODONAVES' | 'AZUL' | 'DHL' | 'SSW' | 'ALFA' | 'JT'
  serviceId: string
  carrier: string
  service: string
  price: number | null
  deadlineDays: number | null
  error: string | null
  /** Aviso da transportadora que não impede a cotação (ex.: "Entrega em área de risco" no SSW). */
  warning?: string | null
}

/** Pedido de cotação do Melhor Envio (POST /api/v2/me/shipment/calculate). */
export function melhorEnvioBody(from: string, to: string, p: PackageInput, services: number[]) {
  return {
    from: { postal_code: from },
    to: { postal_code: to },
    package: { height: p.heightCm, width: p.widthCm, length: p.lengthCm, weight: Math.round(p.weightKg * 1000) / 1000 },
    options: { insurance_value: Math.round(p.value * 100) / 100, receipt: false, own_hand: false },
    ...(services.length ? { services: services.join(',') } : {}),
  }
}

const money = (v: unknown) => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v.includes(',') ? v.replace(/\./g, '').replace(',', '.') : v) : NaN
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null
}

/** Resposta do Melhor Envio: cada serviço com preço e prazo, ou o erro (ex.: "Serviço indisponível para o trecho"). */
export function parseMelhorEnvio(body: unknown): OnlineQuote[] {
  const list = Array.isArray(body) ? (body as Record<string, unknown>[]) : []
  return list.map((s) => {
    const company = (s.company as Record<string, unknown> | undefined) ?? {}
    const price = money(s.custom_price ?? s.price)
    const days = Number(s.custom_delivery_time ?? s.delivery_time)
    const err = typeof s.error === 'string' && s.error.trim() ? s.error.trim().slice(0, 200) : null
    return {
      source: 'MELHOR_ENVIO' as const,
      serviceId: String(s.id ?? ''),
      carrier: String(company.name ?? 'Transportadora').slice(0, 80),
      service: String(s.name ?? '').slice(0, 80),
      price: err ? null : price,
      deadlineDays: err || !Number.isFinite(days) ? null : days,
      error: err ?? (price === null ? 'Sem preço para este envio.' : null),
    }
  })
}

/** Lista de serviços do Melhor Envio (GET /api/v2/me/shipment/services) para escolher o que aparece. */
export function parseMelhorEnvioServices(body: unknown) {
  const list = Array.isArray(body) ? (body as Record<string, unknown>[]) : []
  return list
    .map((s) => ({ id: Number(s.id), name: String(s.name ?? ''), company: String((s.company as Record<string, unknown> | undefined)?.name ?? '') }))
    .filter((s) => Number.isFinite(s.id) && s.id > 0)
}

/** Preço dos Correios (GET /preco/v1/nacional/{produto}): pcFinal ("45,90"). */
export function parseCorreiosPrice(body: unknown): number | null {
  const b = (body ?? {}) as Record<string, unknown>
  return money(b.pcFinal ?? b.pcBase)
}

/** Prazo dos Correios (GET /prazo/v1/nacional/{produto}): prazoEntrega em dias úteis. */
export function parseCorreiosDeadline(body: unknown): number | null {
  const n = Number(((body ?? {}) as Record<string, unknown>).prazoEntrega)
  return Number.isFinite(n) && n >= 0 ? n : null
}

/** Mensagem de erro dos Correios (msgs: [...] ou txErro). */
export function correiosError(body: unknown): string | null {
  const b = (body ?? {}) as Record<string, unknown>
  const msgs = Array.isArray(b.msgs) ? b.msgs.filter((x) => typeof x === 'string') : []
  const t = msgs.join(' ') || (typeof b.txErro === 'string' ? b.txErro : '') || (typeof b.message === 'string' ? b.message : '')
  return t.trim() ? t.trim().slice(0, 200) : null
}

/**
 * Serviço adicional "Valor Declarado" do produto (obrigatório quando vai o valor da mercadoria): 019 na linha SEDEX
 * (expressa) e 064 na linha PAC (standard).
 */
export function correiosDeclaredService(product: CorreiosProduct): string {
  return /sedex|expres|premium/i.test(product.name) || ['03220', '04014', '03204', '04162'].includes(product.code) ? '019' : '064'
}

/** Query de preço dos Correios: peso em gramas, medidas em cm, objeto tipo 2 (pacote); com valor, o Valor Declarado do produto. */
export function correiosPriceQuery(from: string, to: string, p: PackageInput, declaredService?: string | null) {
  return new URLSearchParams({
    cepOrigem: from,
    cepDestino: to,
    psObjeto: String(Math.max(1, Math.round(p.weightKg * 1000))),
    tpObjeto: '2',
    comprimento: String(p.lengthCm),
    largura: String(p.widthCm),
    altura: String(p.heightCm),
    ...(p.value > 0 && declaredService ? { vlDeclarado: p.value.toFixed(2), servicosAdicionais: declaredService } : {}),
  })
}

// ─────────── Rodonaves (RTE) ───────────
// Documentação oficial: dev.rodonaves.com.br. Cada API tem base e token próprios (mesmo usuário e senha da API, pedidos
// na filial de vínculo da Rodonaves). Cotação: POST /api/v1/gera-cotacao; cidade pelo CEP: GET /api/cities/byzipcode.

/** Rodonaves: usuário e senha da API (não o login do portal), CNPJ cadastrado na Rodonaves e o contato da cotação. */
export interface RodonavesConfig {
  enabled: boolean
  user: string
  /** Senha da API (criptografada). */
  passwordEnc: string | null
  /** CustomerTaxIdRegistration: CNPJ do cliente cadastrado na Rodonaves. Vazio = CNPJ da filial de origem. */
  cnpj: string
  contactName: string
  contactPhone: string
}

export const DEFAULT_RODONAVES: RodonavesConfig = { enabled: false, user: '', passwordEnc: null, cnpj: '', contactName: '', contactPhone: '' }

export const RODONAVES_DNE_BASE = 'https://dne-api.rte.com.br'
export const RODONAVES_QUOTE_BASE = 'https://quotation-apigateway.rte.com.br'

/** Corpo do POST {base}/token (application/x-www-form-urlencoded). */
export function rodonavesTokenForm(user: string, password: string) {
  return new URLSearchParams({ grant_type: 'password', username: user, password, auth_type: 'DEV' })
}

/** Resposta do token: access_token e a validade (expires_in em segundos; sem ela, 8 horas). */
export function parseRodonavesToken(body: unknown): { token: string; expiresInSec: number } | null {
  const b = (body ?? {}) as Record<string, unknown>
  const token = typeof b.access_token === 'string' ? b.access_token.trim() : ''
  if (!token) return null
  const exp = Number(b.expires_in)
  return { token, expiresInSec: Number.isFinite(exp) && exp > 0 ? exp : 8 * 3600 }
}

/** Cidade da Rodonaves pelo CEP: { Id, Description, IbgeCityCode }. */
export function parseRodonavesCity(body: unknown): number | null {
  const b = (body ?? {}) as Record<string, unknown>
  const id = Number(b.Id ?? b.id)
  return Number.isInteger(id) && id > 0 ? id : null
}

/** Pedido de cotação (POST /api/v1/gera-cotacao): peso em kg, medidas em cm. */
export function rodonavesBody(
  d: { from: string; to: string; originCityId: number; destCityId: number; cnpj: string; recipientDoc: string; contactName: string; contactPhone: string },
  p: PackageInput,
) {
  const weight = Math.round(p.weightKg * 1000) / 1000
  return {
    OriginZipCode: d.from.replace(/\D/g, ''),
    OriginCityId: d.originCityId,
    DestinationZipCode: d.to.replace(/\D/g, ''),
    DestinationCityId: d.destCityId,
    TotalWeight: weight,
    EletronicInvoiceValue: Math.round(p.value * 100) / 100,
    CustomerTaxIdRegistration: d.cnpj.replace(/\D/g, ''),
    ReceiverCpfcnp: d.recipientDoc.replace(/\D/g, ''),
    ContactName: d.contactName,
    ContactPhoneNumber: d.contactPhone.replace(/\D/g, ''),
    TotalPackages: 1,
    Packs: [{ AmountPackages: 1, Weight: weight, Length: p.lengthCm, Height: p.heightCm, Width: p.widthCm }],
  }
}

/**
 * Simulação de cotação (POST /api/v1/simula-cotacao): só CEPs, cidades, peso, valor da NF e volumes. Não pede o
 * destinatário nem os endereços de coleta e entrega (a gera-cotacao pede, e recusa destinatário fora da base deles).
 */
export function rodonavesSimBody(d: { from: string; to: string; originCityId: number; destCityId: number; cnpj: string }, p: PackageInput) {
  const weight = Math.round(p.weightKg * 1000) / 1000
  return {
    OriginZipCode: d.from.replace(/\D/g, ''),
    OriginCityId: d.originCityId,
    DestinationZipCode: d.to.replace(/\D/g, ''),
    DestinationCityId: d.destCityId,
    TotalWeight: weight,
    EletronicInvoiceValue: Math.round(p.value * 100) / 100,
    CustomerTaxIdRegistration: d.cnpj.replace(/\D/g, ''),
    TotalPackages: 1,
    Packs: [{ AmountPackages: 1, Weight: weight, Length: p.lengthCm, Height: p.heightCm, Width: p.widthCm }],
  }
}

/**
 * Valor em texto, no formato brasileiro ou americano ("1.234,56", "1,234.56", "1234.56", "R$ 45,90"): o último separador
 * é o decimal; só pontos (mais de um) são milhar.
 */
export function decimalText(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? Math.round(v * 100) / 100 : null
  if (typeof v !== 'string') return null
  let t = v.replace(/[^\d.,-]/g, '')
  if (!/\d/.test(t)) return null
  const comma = t.lastIndexOf(',')
  const dot = t.lastIndexOf('.')
  if (comma >= 0 && dot >= 0) t = comma > dot ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, '')
  else if (comma >= 0) t = t.replace(/,/g, (_, i: number) => (i === comma ? '.' : ''))
  else if ((t.match(/\./g) ?? []).length > 1) t = t.replace(/\./g, '')
  const n = Number(t)
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null
}

/** Mensagem de erro das APIs da Rodonaves (formatos variados: Message, message, error_description, errors). */
export function rodonavesError(body: unknown): string | null {
  if (typeof body === 'string') return body.trim() ? body.trim().slice(0, 200) : null
  const b = (body ?? {}) as Record<string, unknown>
  const pick = [b.Message, b.message, b.error_description, b.Error, b.error, b.title].find((x) => typeof x === 'string' && x.trim()) as string | undefined
  const errs = b.errors ?? b.Errors
  const list = Array.isArray(errs) ? errs.map((e) => (typeof e === 'string' ? e : String((e as Record<string, unknown>)?.Message ?? (e as Record<string, unknown>)?.message ?? ''))) : errs && typeof errs === 'object' ? Object.values(errs as Record<string, unknown>).flat().map(String) : []
  const t = [pick, ...list].filter((x) => x && x.trim()).join(' · ')
  return t ? t.slice(0, 200) : null
}

/** Campo pelo nome sem diferenciar maiúsculas (a documentação mostra FreightValue; a API pode responder freightValue). */
function field(o: Record<string, unknown>, ...names: string[]): unknown {
  const want = names.map((n) => n.toLowerCase())
  for (const [k, v] of Object.entries(o)) if (want.includes(k.toLowerCase())) return v
  return undefined
}

/** Resposta da cotação, às vezes dentro de Data/Result ou numa lista: o objeto que tem o valor do frete. */
export function rodonavesQuoteObject(body: unknown): Record<string, unknown> {
  let b: unknown = body
  for (let i = 0; i < 3; i++) {
    if (Array.isArray(b)) b = b[0]
    else if (b && typeof b === 'object' && field(b as Record<string, unknown>, 'FreightValue') === undefined && !(['number', 'string'].includes(typeof field(b as Record<string, unknown>, 'Value')))) {
      const inner = field(b as Record<string, unknown>, 'Data', 'Result', 'Quotation', 'Value')
      if (inner && typeof inner === 'object') b = inner
      else break
    } else break
  }
  return (b && typeof b === 'object' && !Array.isArray(b) ? b : {}) as Record<string, unknown>
}

/**
 * Resposta da cotação. gera-cotacao: FreightValue (texto) e ProtocolId, sem prazo. simula-cotacao: Value (preço),
 * DeliveryTime (prazo em dias), ProtocolNumber e Message.
 */
export function parseRodonaves(body: unknown): { price: number | null; protocol: string | null; deadlineDays: number | null; error: string | null } {
  const b = rodonavesQuoteObject(body)
  const raw = field(b, 'FreightValue')
  const v = field(b, 'Value')
  const price = decimalText(raw !== undefined && raw !== null ? raw : v !== null && typeof v !== 'object' ? v : undefined)
  const pid = field(b, 'ProtocolId', 'ProtocolNumber')
  const protocol = pid !== undefined && pid !== null && pid !== '' ? String(pid) : null
  const dt = field(b, 'DeliveryTime')
  const days = typeof dt === 'number' ? dt : typeof dt === 'string' ? Number(/\d+/.exec(dt)?.[0]) : NaN
  const deadlineDays = Number.isFinite(days) && days > 0 && days < 120 ? Math.round(days) : null
  return { price, protocol, deadlineDays, error: price === null || price <= 0 ? rodonavesHint(rodonavesError(b) ?? rodonavesError(body) ?? 'Sem preço para este envio.') : null }
}

/** Mensagens da Rodonaves com o que fazer: a cotação só sai para destinatário cadastrado na base deles. */
export function rodonavesHint(msg: string): string {
  if (/destinat[aá]rio n[aã]o encontrado/i.test(msg)) return 'A Rodonaves não tem este destinatário (CPF/CNPJ) cadastrado e só cota para clientes da base dela. Peça o cadastro à unidade de vínculo da Rodonaves ou confira o CPF/CNPJ.'
  return msg
}

// ─────────── Azul Cargo Express (Integração Fácil) ───────────

// Documentação oficial: ediapi.onlineapp.com.br/toolkit (OpenAPI "Integração Fácil Azul Logistica" v1). Autenticação:
// POST /api/Autenticacao/AutenticarUsuario { Email, Senha } → Value = token (vale 8 horas). Cotação: POST
// /api/Cotacao/Enviar → Value = lista de serviços (NomeServico, Total, Prazo, Taxas). Todo retorno vem como
// { ErrorText, HasErrors, Value }.

/** Azul Cargo Express: e-mail e senha da API (recebidos no cadastro do Integração Fácil), ambiente e opções da cotação. */
export interface AzulConfig {
  enabled: boolean
  email: string
  /** Senha da API (criptografada). */
  passwordEnc: string | null
  /** Ambiente de homologação (testes). */
  sandbox: boolean
  /** Coleta na filial pela Azul (TaxaColeta/Coleta); sem coleta = a carga é levada até a loja da Azul. */
  pickup: boolean
  /** Serviços que entram na cotação (EXPRESSO, STANDARD, ECOMM...); vazio = todos os que a API devolver. */
  services: string[]
  /** Fator de cubagem em kg/m³ informado pela Azul (PesoCubado); 0 = manda o peso real e as medidas. */
  cubageFactor: number
  /** Taxa de deslocamento (DS) que a Azul cobra por CT-e na entrega fora da base; 0 = não cobra. */
  displacementFee?: number
}

export const DEFAULT_AZUL: AzulConfig = { enabled: false, email: '', passwordEnc: null, sandbox: false, pickup: false, services: [], cubageFactor: 0, displacementFee: 0 }

export const AZUL_BASE = { prod: 'https://ediapi.onlineapp.com.br/toolkit', sandbox: 'https://hmg.onlineapp.com.br/EDIv2_API_INTEGRACAO_Toolkit' } as const
/** Serviços da Azul (nomes atuais da documentação). */
export const AZUL_SERVICES = ['EXPRESSO', 'STANDARD', 'ECOMM', 'PREMIUM', 'EXPRESSO_CORP', 'STANDARD_CORP', 'ECOMM_CORP', 'PREMIUM_CORP'] as const

/** Mensagem de erro do retorno padrão da Azul ({ ErrorText, HasErrors, Value }). */
export function azulError(body: unknown): string | null {
  if (typeof body === 'string') return body.trim() ? body.trim().slice(0, 200) : null
  const b = (body ?? {}) as Record<string, unknown>
  const t = [b.ErrorText, b.errorText, b.Message, b.message].find((x) => typeof x === 'string' && x.trim()) as string | undefined
  return t ? t.trim().slice(0, 200) : null
}

/** Token da autenticação: Value (texto) quando HasErrors é false. */
export function parseAzulToken(body: unknown): string | null {
  const b = (body ?? {}) as Record<string, unknown>
  if (b.HasErrors === true) return null
  return typeof b.Value === 'string' && b.Value.trim() ? b.Value.trim() : null
}

/**
 * Pedido de cotação (POST /api/Cotacao/Enviar): peso em kg e medidas em cm (a soma altura + largura + comprimento não
 * pode ser menor que 45 cm). Entrega no domicílio; coleta conforme a configuração.
 */
export function azulBody(d: { token: string; from: string; to: string; service?: string }, p: PackageInput, c: Pick<AzulConfig, 'pickup' | 'cubageFactor'>) {
  const weight = Math.round(p.weightKg * 1000) / 1000
  let { heightCm: h, widthCm: w, lengthCm: l } = p
  if (h + w + l < 45) l = 45 - h - w
  const m3 = p.cubicM3 && p.cubicM3 > 0 ? p.cubicM3 : (h * w * l) / 1_000_000
  const cubed = c.cubageFactor > 0 ? Math.round(m3 * c.cubageFactor * 1000) / 1000 : weight
  return {
    Token: d.token,
    BaseOrigem: '',
    CEPOrigem: d.from.replace(/\D/g, ''),
    BaseDestino: '',
    CEPDestino: d.to.replace(/\D/g, ''),
    PesoCubado: cubed,
    PesoReal: weight,
    Volume: 1,
    ValorTotal: Math.round(p.value * 100) / 100,
    Pedido: '',
    // Vazio = todos os serviços padrão; os corporativos (ECOMM_CORP...) só vêm pedidos pelo nome.
    SiglaServico: d.service ?? '',
    TaxaColeta: c.pickup,
    TipoEntrega: 'DOMICILIO',
    Coleta: c.pickup,
    Itens: [{ Volume: 1, Peso: weight, Altura: h, Comprimento: l, Largura: w }],
  }
}

/** Resposta da cotação: um serviço por item (Total e Prazo; o Premium não tem prazo). Filtra pelos serviços escolhidos. */
export function parseAzulQuote(body: unknown, services: string[] = []): OnlineQuote[] {
  const b = (body ?? {}) as Record<string, unknown>
  const list = Array.isArray(b.Value) ? (b.Value as Record<string, unknown>[]) : []
  const key = (x: string) => x.toUpperCase().replace(/[^A-Z0-9]/g, '')
  const want = services.map(key)
  return list
    .filter((s) => !want.length || want.includes(key(String(s.NomeServico ?? ''))))
    .map((s) => {
      const name = String(s.NomeServico ?? '').trim().slice(0, 60) || 'Azul'
      const price = money(s.Total)
      const days = Number(s.Prazo)
      return {
        source: 'AZUL' as const,
        serviceId: name,
        carrier: 'Azul Cargo',
        service: name,
        price: price !== null && price > 0 ? price : null,
        deadlineDays: Number.isFinite(days) && days > 0 ? Math.round(days) : null,
        error: price !== null && price > 0 ? null : 'Sem preço para este serviço.',
      }
    })
}

// ─────────── DHL Express (MyDHL API) ───────────

export type DhlScope = 'NACIONAL' | 'INTERNACIONAL' | 'AMBOS'

/** DHL Express: API Key e API Secret do MyDHL API (Basic), número da conta e onde cotar (nacional, internacional ou ambos). */
export interface DhlConfig {
  enabled: boolean
  apiKey: string
  /** API Secret (criptografado). */
  apiSecretEnc: string | null
  accountNumber: string
  /** Ambiente de teste da DHL. */
  sandbox: boolean
  scope: DhlScope
}

export const DEFAULT_DHL: DhlConfig = { enabled: false, apiKey: '', apiSecretEnc: null, accountNumber: '', sandbox: false, scope: 'AMBOS' }

export const DHL_BASE = { prod: 'https://express.api.dhl.com/mydhlapi', test: 'https://express.api.dhl.com/mydhlapi/test' } as const

export const dhlDomestic = (s: DhlScope) => s === 'NACIONAL' || s === 'AMBOS'
export const dhlInternational = (s: DhlScope) => s === 'INTERNACIONAL' || s === 'AMBOS'

/** Próximo dia útil (segunda a sexta) depois de hoje no horário de Brasília, em AAAA-MM-DD. */
export function nextBusinessDay(now: Date = new Date()): string {
  const local = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
  const d = new Date(`${local}T12:00:00Z`)
  do d.setUTCDate(d.getUTCDate() + 1)
  while (d.getUTCDay() === 0 || d.getUTCDay() === 6)
  return d.toISOString().slice(0, 10)
}

export interface DhlPlace {
  country: string
  postalCode: string
  city: string
}

/** Query do GET {base}/rates: peso em kg e medidas em cm (metric); isCustomsDeclarable = mercadoria com despacho aduaneiro. */
export function dhlRatesQuery(d: { account: string; origin: DhlPlace; dest: DhlPlace; customs: boolean; date: string }, p: PackageInput) {
  const zip = (pl: DhlPlace) => (pl.country.toUpperCase() === 'BR' ? pl.postalCode.replace(/\D/g, '') : pl.postalCode.trim())
  return new URLSearchParams({
    accountNumber: d.account,
    originCountryCode: d.origin.country.toUpperCase(),
    originPostalCode: zip(d.origin),
    originCityName: d.origin.city.trim(),
    destinationCountryCode: d.dest.country.toUpperCase(),
    destinationPostalCode: zip(d.dest),
    destinationCityName: d.dest.city.trim(),
    weight: String(Math.max(0.001, Math.round(p.weightKg * 1000) / 1000)),
    length: String(Math.max(1, Math.round(p.lengthCm))),
    width: String(Math.max(1, Math.round(p.widthCm))),
    height: String(Math.max(1, Math.round(p.heightCm))),
    plannedShippingDate: d.date,
    isCustomsDeclarable: d.customs ? 'true' : 'false',
    unitOfMeasurement: 'metric',
  })
}

/** Mensagem de erro da DHL: { status, title, detail, additionalDetails[] }. */
export function dhlError(body: unknown): string | null {
  const b = (body ?? {}) as Record<string, unknown>
  const extra = Array.isArray(b.additionalDetails) ? b.additionalDetails.map((x) => (typeof x === 'string' ? x : String((x as Record<string, unknown>)?.message ?? ''))) : []
  const t = [b.detail, b.title, b.message]
    .find((x) => typeof x === 'string' && x.trim()) as string | undefined
  const all = [t, ...extra].filter((x) => x && x.trim()).join(' · ')
  return all ? all.slice(0, 200) : null
}

/** Resposta do GET /rates: um item por produto; preço na moeda de cobrança (BILLC) quando houver. */
export function parseDhlRates(body: unknown): OnlineQuote[] {
  const b = (body ?? {}) as Record<string, unknown>
  const products = Array.isArray(b.products) ? (b.products as Record<string, unknown>[]) : []
  if (!products.length) return [{ source: 'DHL', serviceId: '', carrier: 'DHL Express', service: '', price: null, deadlineDays: null, error: dhlError(body) ?? 'A DHL não ofereceu serviço para este envio.' }]
  return products.map((s) => {
    const prices = Array.isArray(s.totalPrice) ? (s.totalPrice as Record<string, unknown>[]) : []
    const withPrice = prices.filter((x) => decimalText(x.price) !== null)
    const chosen = withPrice.find((x) => String(x.currencyType ?? '').toUpperCase() === 'BILLC') ?? withPrice[0]
    const price = chosen ? decimalText(chosen.price) : null
    const currency = chosen && typeof chosen.priceCurrency === 'string' ? chosen.priceCurrency.toUpperCase() : 'BRL'
    const name = String(s.productName ?? s.productCode ?? 'Serviço').trim().slice(0, 70)
    const cap = (s.deliveryCapabilities ?? {}) as Record<string, unknown>
    const days = Number(cap.totalTransitDays)
    const ok = price !== null && price > 0
    return {
      source: 'DHL' as const,
      serviceId: String(s.productCode ?? s.localProductCode ?? ''),
      carrier: 'DHL Express',
      service: currency !== 'BRL' ? `${name} (${currency})` : name,
      price: ok ? price : null,
      deadlineDays: ok && Number.isFinite(days) && days >= 0 ? days : null,
      error: ok ? null : 'Sem preço para este envio.',
    }
  })
}

/**
 * SSW (sistema usado por várias transportadoras, ex.: TW Transportes): cotação pelo web service SOAP
 * sswCotacao.cotar com domínio, login, senha e CNPJ do pagador fornecidos pela transportadora.
 */
export interface SswConfig {
  enabled: boolean
  /** Nome da transportadora na cotação (ex.: TW Transportes). */
  name: string
  /** Domínio da transportadora no SSW (ex.: TWT). */
  domain: string
  login: string
  passwordEnc: string | null
  /** CNPJ do pagador com a tabela negociada; vazio = CNPJ da filial de origem. */
  cnpj: string
  /** Código da mercadoria na transportadora (1 = diversos). */
  goods: number
}

export const DEFAULT_SSW: SswConfig = { enabled: false, name: 'TW Transportes', domain: 'TWT', login: '', passwordEnc: null, cnpj: '', goods: 1 }
/** Máximo de transportadoras SSW além da principal. */
export const SSW_MORE_MAX = 9

/** Todas as transportadoras SSW configuradas (a principal e as outras), na ordem da tela. */
export const sswList = (c: Partial<IntegrationsConfig> | null | undefined): SswConfig[] => [...(c?.ssw ? [{ ...DEFAULT_SSW, ...c.ssw }] : []), ...(c?.sswMore ?? []).map((x) => ({ ...DEFAULT_SSW, ...x }))]

export const SSW_QUOTE_URL = 'https://ssw.inf.br/ws/sswCotacao/index.php'
export const SSW_QUOTE_ACTION = 'urn:sswinfbr.sswCotacao#cotacao'

const xmlText = (v: string | number) =>
  String(v)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')

/** Envelope SOAP do cotar(): peso com até 3 casas, volume em m³ com até 4. */
export function sswQuoteEnvelope(c: { domain: string; login: string; password: string; cnpj: string; goods: number }, d: { from: string; to: string; recipientDoc: string | null }, p: PackageInput) {
  const m3 = p.cubicM3 && p.cubicM3 > 0 ? p.cubicM3 : (p.heightCm * p.widthCm * p.lengthCm) / 1_000_000
  const fields: [string, string | number][] = [
    ['dominio', c.domain],
    ['login', c.login],
    ['senha', c.password],
    ['cnpjPagador', c.cnpj],
    ['cepOrigem', d.from.replace(/\D/g, '')],
    ['cepDestino', d.to.replace(/\D/g, '')],
    ['valorNF', (Math.round(p.value * 100) / 100).toFixed(2)],
    ['quantidade', Math.max(1, Math.trunc(p.count ?? 1))],
    ['peso', Math.max(0.001, p.weightKg).toFixed(3)],
    ['volume', Math.max(0.0001, m3).toFixed(4)],
    ['mercadoria', c.goods],
    ['cnpjDestinatario', d.recipientDoc && d.recipientDoc.replace(/\D/g, '').length === 14 ? d.recipientDoc.replace(/\D/g, '') : ''],
    ['coletar', ''],
    ['entDificil', ''],
    ['destContribuinte', ''],
  ]
  const body = fields.map(([k, v]) => `<${k}>${xmlText(v)}</${k}>`).join('')
  return `<?xml version="1.0" encoding="UTF-8"?><soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:urn="urn:sswinfbr.sswCotacao"><soapenv:Body><urn:cotar>${body}</urn:cotar></soapenv:Body></soapenv:Envelope>`
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', Aacute: 'Á', aacute: 'á', Agrave: 'À', agrave: 'à', Acirc: 'Â', acirc: 'â', Atilde: 'Ã', atilde: 'ã', Eacute: 'É', eacute: 'é', Ecirc: 'Ê', ecirc: 'ê', Iacute: 'Í', iacute: 'í', Oacute: 'Ó', oacute: 'ó', Ocirc: 'Ô', ocirc: 'ô', Otilde: 'Õ', otilde: 'õ', Uacute: 'Ú', uacute: 'ú', Uuml: 'Ü', uuml: 'ü', Ccedil: 'Ç', ccedil: 'ç' }
const decodeXml = (s: string) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => (e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : (ENTITIES[e] ?? m)))
const tag = (xml: string, name: string) => {
  const m = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`).exec(xml)
  return m ? m[1]! : null
}

/** Resposta do cotar(): o XML da cotação vem como texto dentro de <return>. erro 0 = cotou. */
/** Avisos do SSW que acompanham uma cotação válida (a entrega é feita, com a observação). */
const SSW_WARNING = /[aá]rea de risco|dif[ií]cil acesso|agendamento|\b(?:TDA|TRT)\b/i
/** Mensagens do SSW de que o destino não é atendido. */
const SSW_NOT_SERVED = /n[aã]o (?:atend|entreg|realiz|possu[ií] (?:atendimento|cobertura|rota))|sem (?:atendimento|cobertura|rota)|fora d[ae] (?:[aá]rea|rota|abrang)|n[aã]o h[aá] (?:atendimento|rota|cobertura)|destino (?:n[aã]o|sem|bloque|inv[aá]l)|cidade (?:n[aã]o atendid|sem atendimento|bloque)|indispon[ií]vel para|bloquead/i

export function parseSswQuote(soap: string): { price: number | null; deadlineDays: number | null; error: string | null; warning?: string | null } {
  const inner = decodeXml(tag(soap, 'return') ?? soap)
  const fault = tag(soap, 'faultstring')
  const erro = tag(inner, 'erro')
  if (erro === null) return { price: null, deadlineDays: null, error: fault ? decodeXml(fault).slice(0, 200) : 'Resposta da transportadora sem a cotação.' }
  // A mensagem às vezes vem com HTML dentro (&nbsp;, &aacute;, <br>): vira texto simples.
  const msg = decodeXml(decodeXml(tag(inner, 'mensagem') ?? ''))
    .replace(/<[^>]*>/g, ' ')
    .replace(/[\u00a0\s]+/g, ' ')
    .trim()
  // Mensagem de que a transportadora não atende o destino: não é cotação, mesmo que venha valor.
  if (msg && SSW_NOT_SERVED.test(msg)) return { price: null, deadlineDays: null, error: msg.slice(0, 200) }
  // Aviso com valor (ex.: "Entrega em área de risco (opc 304)"): no SSW a cotação sai normal; o valor vale e o texto vira
  // aviso. Só os avisos conhecidos; qualquer outra mensagem de erro continua erro (a transportadora pode não atender).
  const priced = money(tag(inner, 'totalFrete'))
  if (erro.trim() !== '0' && priced !== null && priced > 0 && SSW_WARNING.test(msg)) {
    const days = Number(tag(inner, 'prazo'))
    return { price: priced, deadlineDays: Number.isFinite(days) && days >= 0 ? days : null, error: null, warning: msg || null }
  }
  if (erro.trim() !== '0') return { price: null, deadlineDays: null, error: (/login|senha/i.test(msg) ? `A transportadora recusou o acesso (${msg}). Confira domínio, login, senha e CNPJ do pagador.` : msg || `Erro ${erro.trim()} na cotação.`).slice(0, 200) }
  const price = money(tag(inner, 'totalFrete'))
  const days = Number(tag(inner, 'prazo'))
  return { price, deadlineDays: Number.isFinite(days) && days >= 0 ? days : null, error: price === null || price <= 0 ? msg || 'Sem preço para este envio.' : null }
}

/**
 * Integração de cotação online (API) ligada que corresponde à transportadora do CT-e, pelo nome dela (ou o do SSW
 * configurado). O frete dessas é calculado na hora pela própria transportadora: sem tabela no CRM, o CT-e é conciliado.
 */
export function onlineIntegrationFor(c: Partial<IntegrationsConfig> | null | undefined, ...names: (string | null | undefined)[]): string | null {
  const text = names
    .filter(Boolean)
    .join(' ')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
  if (!text || !c) return null
  const on = (x: { enabled?: boolean } | undefined) => !!x?.enabled
  if (on(c.braspress) && /braspress/.test(text)) return 'Braspress'
  if (on(c.jadlog) && /jadlog/.test(text)) return 'Jadlog'
  if (on(c.rodonaves) && /rodonaves/.test(text)) return 'Rodonaves'
  if (on(c.correios) && /correios|empresa brasileira de/.test(text)) return 'Correios'
  if (on(c.dhl) && /\bdhl\b/.test(text)) return 'DHL Express'
  for (const sw of sswList(c)) {
    const first = sw.name?.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/\s+/)[0]?.replace(/[^a-z0-9]/g, '')
    if (on(sw) && first && first.length >= 2 && new RegExp(`\\b${first}\\b`).test(text)) return sw.name
  }
  return null
}

/** CT-e emitido pela Azul (nome do emitente ou da transportadora) com a integração da Azul ligada? */
export function isAzulCarrier(c: Partial<IntegrationsConfig> | null | undefined, ...names: (string | null | undefined)[]) {
  const text = names.filter(Boolean).join(' ').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  return !!c?.azul?.enabled && !!c.azul.passwordEnc && /\bazul\b/.test(text)
}

/** Linha de deslocamento do CT-e da Azul ("DS/DESLOCAMENTO"). */
export const isDisplacement = (name: string) => /desloc|^ds\b|^ds\//i.test(name.trim())

/**
 * Frete esperado do CT-e da Azul pela recotação na API: o serviço cujo preço fica mais perto do cobrado (o CT-e não diz
 * o serviço), mais a taxa de deslocamento cadastrada quando o CT-e a cobra.
 */
export function azulExpected(quotes: { service: string; price: number | null }[], charged: number, chargedDisplacement: number, fee: number) {
  const ok = quotes.filter((q) => q.price !== null && q.price > 0) as { service: string; price: number }[]
  if (!ok.length) return null
  const base = charged - chargedDisplacement
  const best = ok.reduce((a, b) => (Math.abs(b.price - base) < Math.abs(a.price - base) ? b : a))
  const ds = chargedDisplacement > 0 ? (fee > 0 ? fee : chargedDisplacement) : 0
  return { service: best.service, price: best.price, displacement: ds, total: Math.round((best.price + ds) * 100) / 100 }
}
