import { BadRequestException, Injectable, Logger } from '@nestjs/common'
import { AuditService } from '../audit/audit.service'
import type { RequestCtx } from '../common/decorators'
import { decrypt, encrypt } from '../common/crypto'
import type { AuthUser } from '../common/types'
import { SettingsService } from '../settings/settings.service'
import { assertCan } from './acesso'
import {
  BRASPRESS_URL,
  braspressBody,
  DEFAULT_JADLOG,
  JADLOG_QUOTE_URL,
  jadlogAuth,
  jadlogBody,
  parseJadlog,
  parseBraspress,
  CORREIOS_BASE,
  correiosError,
  correiosDeclaredService,
  correiosPriceQuery,
  DEFAULT_INTEGRATIONS,
  INTEGRATIONS_KEY,
  type IntegrationsConfig,
  ME_BASE,
  melhorEnvioBody,
  type OnlineQuote,
  type PackageInput,
  parseCorreiosDeadline,
  parseCorreiosPrice,
  parseMelhorEnvio,
  parseMelhorEnvioServices,
  DEFAULT_DHL,
  DEFAULT_RODONAVES,
  DEFAULT_SSW,
  SSW_MORE_MAX,
  sswList,
  parseSswQuote,
  SSW_QUOTE_ACTION,
  SSW_QUOTE_URL,
  sswQuoteEnvelope,
  type SswConfig,
  DHL_BASE,
  type DhlPlace,
  dhlDomestic,
  dhlError,
  dhlInternational,
  dhlRatesQuery,
  nextBusinessDay,
  parseDhlRates,
  parseRodonaves,
  AZUL_BASE,
  AZUL_SERVICES,
  azulBody,
  isAzulCarrier,
  azulError,
  type AzulConfig,
  DEFAULT_AZUL,
  parseAzulQuote,
  parseAzulToken,
  parseRodonavesCity,
  parseRodonavesToken,
  RODONAVES_DNE_BASE,
  RODONAVES_QUOTE_BASE,
  rodonavesSimBody,
  rodonavesError,
  rodonavesHint,
  rodonavesQuoteObject,
  rodonavesTokenForm,
  type DhlConfig,
  type DhlScope,
  type RodonavesConfig,
  braspressLoginFor,
  onlineIntegrationFor,
  ALFA_QUOTE_URL,
  ALFA_TRACKING_URL,
  alfaBody,
  alfaKeyFor,
  DEFAULT_ALFA,
  parseAlfaQuote,
} from './integracoes'
import { DEFAULT_JT, isJtCarrier, type JtConfig, JT_BASE, JT_TYPES, jtCustomerDigest, jtQuoteBody, jtRequest, parseJtQuote, parseJtTracking } from './jt'
import { parseAzulTracking, parseBraspressTracking, parseJadlogTracking, parseRodonavesTracking, type TrackingResult } from './rastreio'

const JADLOG_TRACKING_URL = 'https://prd-traffic.jadlogtech.com.br/embarcador/api/tracking/consultar'
const BRASPRESS_TRACKING_BASE = 'https://api.braspress.com/v3/tracking/byNf'
const RODONAVES_TRACKING_BASE = 'https://tracking-apigateway.rte.com.br'

export interface IntegrationsInput {
  melhorEnvio?: { enabled?: boolean; token?: string | null; email?: string; sandbox?: boolean; services?: number[] }
  correios?: { enabled?: boolean; user?: string; accessCode?: string | null; postCard?: string; products?: { code: string; name: string }[] }
  braspress?: { enabled?: boolean; user?: string; password?: string | null; modal?: 'R' | 'A'; unit?: { unitId: string; user?: string; password?: string | null; remove?: boolean } }
  jadlog?: { enabled?: boolean; token?: string | null; cnpj?: string; account?: string; contract?: string; modalities?: { code: number; name: string }[]; delivery?: 'D' | 'R'; cubageFactor?: number }
  rodonaves?: { enabled?: boolean; user?: string; password?: string | null; cnpj?: string; contactName?: string; contactPhone?: string }
  azul?: { enabled?: boolean; email?: string; password?: string | null; sandbox?: boolean; pickup?: boolean; services?: string[]; cubageFactor?: number; displacementFee?: number }
  dhl?: { enabled?: boolean; apiKey?: string; apiSecret?: string | null; accountNumber?: string; sandbox?: boolean; scope?: DhlScope }
  /** index: 0 = a principal; 1 em diante = as outras transportadoras SSW (a próxima livre cria uma). remove: apaga (só as outras). */
  ssw?: { index?: number; remove?: boolean; enabled?: boolean; name?: string; domain?: string; login?: string; password?: string | null; cnpj?: string; goods?: number }
  /** Alfa: chave geral; unit = chave de uma filial (remove apaga). */
  alfa?: { enabled?: boolean; key?: string | null; unit?: { unitId: string; key?: string | null; remove?: boolean } }
  /** J&T Express: apiAccount e privateKey do Open Platform, código do cliente e senha (da base da J&T). */
  jt?: { enabled?: boolean; env?: 'PRODUCAO' | 'TESTE'; apiAccount?: string; privateKey?: string | null; customerCode?: string; password?: string | null; types?: string[]; serviceType?: '01' | '02' }
}

/** Cidades de origem e destino (a DHL pede o nome da cidade). */
export interface QuotePlaces {
  originCity: string | null
  destCity: string | null
  /** Filial da cotação (para o login da Braspress por filial). */
  unitId?: string | null
}

const TIMEOUT_MS = 10_000

/** Cotação online pelas APIs do Melhor Envio e dos Correios (contrato), junto com as tabelas na cotação. */
@Injectable()
export class IntegracoesService {
  private readonly logger = new Logger(IntegracoesService.name)
  /** Token dos Correios por empresa (vale algumas horas; pedimos outro quando vence). */
  private readonly correiosTokens = new Map<string, { token: string; until: number }>()
  /** Tokens da Rodonaves por empresa e API (cada API tem o seu; valem cerca de 8 horas). */
  private readonly rodonavesTokens = new Map<string, { token: string; until: number }>()
  /** Id da cidade na Rodonaves por CEP (não muda; evita uma consulta por cotação). */
  private readonly rodonavesCities = new Map<string, number>()
  /** Token da Azul por empresa e ambiente (vale 8 horas). */
  private readonly azulTokens = new Map<string, { token: string; until: number }>()

  constructor(
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
  ) {}

  private config(tenantId: string) {
    return this.settings.get<IntegrationsConfig>(tenantId, INTEGRATIONS_KEY, DEFAULT_INTEGRATIONS)
  }

  /** Configuração para a tela: as chaves nunca voltam, só se estão cadastradas. */
  async view(user: AuthUser) {
    assertCan(user, 'fretes_transportadoras', 'view')
    const c = await this.config(user.tenantId)
    return {
      melhorEnvio: { enabled: c.melhorEnvio.enabled, hasToken: !!c.melhorEnvio.tokenEnc, email: c.melhorEnvio.email, sandbox: c.melhorEnvio.sandbox, services: c.melhorEnvio.services },
      correios: { enabled: c.correios.enabled, user: c.correios.user, hasAccessCode: !!c.correios.accessCodeEnc, postCard: c.correios.postCard, products: c.correios.products },
      braspress: { enabled: c.braspress?.enabled ?? false, user: c.braspress?.user ?? '', hasPassword: !!c.braspress?.passwordEnc, modal: c.braspress?.modal ?? 'R', units: (c.braspress?.units ?? []).map((u) => ({ unitId: u.unitId, user: u.user, hasPassword: !!u.passwordEnc })) },
      jadlog: (({ tokenEnc, ...rest }) => ({ ...rest, hasToken: !!tokenEnc }))({ ...DEFAULT_JADLOG, ...(c.jadlog ?? {}) }),
      rodonaves: (({ passwordEnc, ...rest }) => ({ ...rest, hasPassword: !!passwordEnc }))({ ...DEFAULT_RODONAVES, ...(c.rodonaves ?? {}) }),
      dhl: (({ apiSecretEnc, ...rest }) => ({ ...rest, hasSecret: !!apiSecretEnc }))({ ...DEFAULT_DHL, ...(c.dhl ?? {}) }),
      azul: (({ passwordEnc, emission: _emission, ...rest }) => ({ ...rest, hasPassword: !!passwordEnc }))({ ...DEFAULT_AZUL, ...(c.azul ?? {}) } as AzulConfig & { emission?: unknown }),
      azulServices: AZUL_SERVICES,
      ssw: (({ passwordEnc, ...rest }) => ({ ...rest, hasPassword: !!passwordEnc }))({ ...DEFAULT_SSW, ...(c.ssw ?? {}) }),
      sswMore: (c.sswMore ?? []).map((x) => (({ passwordEnc, ...rest }) => ({ ...rest, hasPassword: !!passwordEnc }))({ ...DEFAULT_SSW, ...x })),
      alfa: { enabled: c.alfa?.enabled ?? false, hasKey: !!c.alfa?.keyEnc, units: (c.alfa?.units ?? []).filter((u) => u.keyEnc).map((u) => ({ unitId: u.unitId, hasKey: true })) },
      jt: (({ privateKeyEnc, passwordEnc, ...rest }) => ({ ...rest, hasPrivateKey: !!privateKeyEnc, hasPassword: !!passwordEnc }))({ ...DEFAULT_JT, ...(c.jt ?? {}) }),
      jtTypes: JT_TYPES,
    }
  }

  /** Nome da integração de cotação online (API) ligada que atende esta transportadora, ou null. */
  async onlineFor(tenantId: string, ...names: (string | null | undefined)[]) {
    return onlineIntegrationFor(await this.config(tenantId), ...names)
  }

  /** A cotação internacional (DHL Express) está ligada? Para a tela de cotação (sem expor a configuração). */
  async internationalEnabled(tenantId: string) {
    const c = await this.config(tenantId)
    const d = { ...DEFAULT_DHL, ...(c.dhl ?? {}) }
    return d.enabled && !!d.apiSecretEnc && dhlInternational(d.scope)
  }

  async save(user: AuthUser, d: IntegrationsInput, ctx: RequestCtx) {
    assertCan(user, 'fretes_transportadoras', 'edit')
    const c = await this.config(user.tenantId)
    const me = { ...c.melhorEnvio }
    if (d.melhorEnvio) {
      const m = d.melhorEnvio
      if (m.token !== undefined) me.tokenEnc = m.token && m.token.trim() ? encrypt(m.token.trim()) : null
      if (m.email !== undefined) me.email = m.email.trim().slice(0, 120)
      if (m.sandbox !== undefined) me.sandbox = m.sandbox
      if (m.services !== undefined) me.services = [...new Set(m.services.filter((x) => Number.isInteger(x) && x > 0))].slice(0, 100)
      if (m.enabled !== undefined) me.enabled = m.enabled
      if (me.enabled && (!me.tokenEnc || !/^\S+@\S+\.\S+$/.test(me.email))) throw new BadRequestException('Para ligar o Melhor Envio, informe o token e o e-mail de contato da conta.')
    }
    const co = { ...c.correios }
    if (d.correios) {
      const k = d.correios
      if (k.user !== undefined) co.user = k.user.trim().slice(0, 60)
      if (k.accessCode !== undefined) co.accessCodeEnc = k.accessCode && k.accessCode.trim() ? encrypt(k.accessCode.trim()) : null
      if (k.postCard !== undefined) co.postCard = k.postCard.replace(/\D/g, '').slice(0, 20)
      if (k.products !== undefined) co.products = k.products.map((p) => ({ code: p.code.replace(/\D/g, '').slice(0, 10), name: p.name.trim().slice(0, 40) })).filter((p) => p.code && p.name).slice(0, 10)
      if (k.enabled !== undefined) co.enabled = k.enabled
      if (co.enabled && (!co.user || !co.accessCodeEnc || !co.postCard || !co.products.length)) throw new BadRequestException('Para ligar os Correios, informe o usuário, o código de acesso à API, o cartão de postagem e ao menos um serviço do contrato.')
    }
    const br = { ...(c.braspress ?? DEFAULT_INTEGRATIONS.braspress) }
    if (d.braspress) {
      const b = d.braspress
      if (b.user !== undefined) br.user = b.user.trim().slice(0, 60)
      if (b.password !== undefined) br.passwordEnc = b.password && b.password.trim() ? encrypt(b.password.trim()) : null
      if (b.modal !== undefined) br.modal = b.modal === 'A' ? 'A' : 'R'
      if (b.unit) {
        // Login de uma filial: cria, troca ou apaga (a senha em branco mantém a guardada).
        const list = [...(br.units ?? [])]
        const i = list.findIndex((x) => x.unitId === b.unit!.unitId)
        if (b.unit.remove) {
          if (i >= 0) list.splice(i, 1)
        } else {
          const cur = i >= 0 ? list[i]! : { unitId: b.unit.unitId, user: '', passwordEnc: null }
          const next = { ...cur, ...(b.unit.user !== undefined ? { user: b.unit.user.trim().slice(0, 60) } : {}), ...(b.unit.password !== undefined ? { passwordEnc: b.unit.password && b.unit.password.trim() ? encrypt(b.unit.password.trim()) : null } : {}) }
          if (!next.user || !next.passwordEnc) throw new BadRequestException('Informe o usuário e a senha da API da Braspress desta filial.')
          if (i >= 0) list[i] = next
          else list.push(next)
        }
        br.units = list
      }
      if (b.enabled !== undefined) br.enabled = b.enabled
      if (br.enabled && !((br.user && br.passwordEnc) || (br.units ?? []).some((x) => x.user && x.passwordEnc))) throw new BadRequestException('Para ligar a Braspress, informe o usuário e a senha da API (fornecidos pela Braspress), geral ou de uma filial.')
    }
    const al = { ...DEFAULT_ALFA, ...(c.alfa ?? {}) }
    if (d.alfa) {
      const a = d.alfa
      if (a.key !== undefined) al.keyEnc = a.key && a.key.trim() ? encrypt(a.key.trim()) : null
      if (a.unit) {
        // Chave de uma filial: cria, troca ou apaga.
        const list = [...(al.units ?? [])].filter((x) => x.unitId !== a.unit!.unitId)
        if (!a.unit.remove) {
          if (!a.unit.key?.trim()) throw new BadRequestException('Informe a chave da API da Alfa desta filial.')
          list.push({ unitId: a.unit.unitId, keyEnc: encrypt(a.unit.key.trim()) })
        }
        al.units = list
      }
      if (a.enabled !== undefined) al.enabled = a.enabled
      if (al.enabled && !al.keyEnc && !(al.units ?? []).some((x) => x.keyEnc)) throw new BadRequestException('Para ligar a Alfa, informe a chave da API (pedida ao comercial da matriz da Alfa), geral ou de uma filial.')
    }
    const jl = { ...DEFAULT_JADLOG, ...(c.jadlog ?? {}) }
    if (d.jadlog) {
      const j = d.jadlog
      if (j.token !== undefined) jl.tokenEnc = j.token && j.token.trim() ? encrypt(j.token.trim()) : null
      if (j.cnpj !== undefined) jl.cnpj = j.cnpj.replace(/\D/g, '').slice(0, 14)
      if (j.account !== undefined) jl.account = j.account.replace(/\D/g, '').slice(0, 6)
      if (j.contract !== undefined) jl.contract = j.contract.replace(/\D/g, '').slice(0, 3)
      if (j.modalities !== undefined) jl.modalities = j.modalities.map((m) => ({ code: Math.trunc(Number(m.code)), name: String(m.name ?? '').trim().slice(0, 40) })).filter((m) => Number.isInteger(m.code) && m.code >= 0 && m.name).slice(0, 3)
      if (j.delivery !== undefined) jl.delivery = j.delivery === 'R' ? 'R' : 'D'
      if (j.cubageFactor !== undefined) jl.cubageFactor = Number.isFinite(j.cubageFactor) && j.cubageFactor > 0 ? Math.min(1000, j.cubageFactor) : 0
      if (j.enabled !== undefined) jl.enabled = j.enabled
      if (jl.cnpj && jl.cnpj.length !== 14) throw new BadRequestException('CNPJ do tomador da Jadlog inválido (14 dígitos).')
      if (jl.enabled && (!jl.tokenEnc || !jl.modalities.length)) throw new BadRequestException('Para ligar a Jadlog, informe o token da API e ao menos uma modalidade do contrato (fornecidos pela Jadlog).')
    }
    const prevRt = { ...DEFAULT_RODONAVES, ...(c.rodonaves ?? {}) }
    const rt = { ...prevRt }
    if (d.rodonaves) {
      const r = d.rodonaves
      if (r.user !== undefined) rt.user = r.user.trim().slice(0, 80)
      if (r.password !== undefined) rt.passwordEnc = r.password && r.password.trim() ? encrypt(r.password.trim()) : null
      if (r.cnpj !== undefined) rt.cnpj = r.cnpj.replace(/\D/g, '').slice(0, 14)
      if (r.contactName !== undefined) rt.contactName = r.contactName.trim().slice(0, 80)
      if (r.contactPhone !== undefined) rt.contactPhone = r.contactPhone.replace(/\D/g, '').slice(0, 13)
      if (r.enabled !== undefined) rt.enabled = r.enabled
      if (rt.cnpj && rt.cnpj.length !== 14 && rt.cnpj.length !== 11) throw new BadRequestException('CPF/CNPJ do cliente na Rodonaves inválido (11 ou 14 dígitos).')
      if (rt.enabled && (!rt.user || !rt.passwordEnc || !rt.contactName || rt.contactPhone.length < 10)) throw new BadRequestException('Para ligar a Rodonaves, informe o usuário e a senha da API, o nome e o telefone (com DDD) do contato da cotação.')
    }
    const prevAz = { ...DEFAULT_AZUL, ...(c.azul ?? {}) }
    const az = { ...prevAz }
    if (d.azul) {
      const x = d.azul
      if (x.email !== undefined) az.email = x.email.trim().slice(0, 120)
      if (x.password !== undefined) az.passwordEnc = x.password && x.password.trim() ? encrypt(x.password.trim()) : null
      if (x.sandbox !== undefined) az.sandbox = x.sandbox
      if (x.pickup !== undefined) az.pickup = x.pickup
      if (x.services !== undefined) az.services = [...new Set(x.services.map((v) => String(v).trim().toUpperCase()).filter((v) => (AZUL_SERVICES as readonly string[]).includes(v)))]
      if (x.cubageFactor !== undefined) az.cubageFactor = Number.isFinite(x.cubageFactor) && x.cubageFactor > 0 ? Math.min(1000, x.cubageFactor) : 0
      if (x.displacementFee !== undefined) az.displacementFee = Number.isFinite(x.displacementFee) && x.displacementFee > 0 ? Math.round(Math.min(10_000, x.displacementFee) * 100) / 100 : 0
      if (x.enabled !== undefined) az.enabled = x.enabled
      if (az.enabled && (!az.email || !az.passwordEnc)) throw new BadRequestException('Para ligar a Azul Cargo, informe o e-mail e a senha da API (recebidos no cadastro do Integração Fácil).')
    }
    const prevDhl = { ...DEFAULT_DHL, ...(c.dhl ?? {}) }
    const dh = { ...prevDhl }
    if (d.dhl) {
      const x = d.dhl
      if (x.apiKey !== undefined) dh.apiKey = x.apiKey.trim().slice(0, 120)
      if (x.apiSecret !== undefined) dh.apiSecretEnc = x.apiSecret && x.apiSecret.trim() ? encrypt(x.apiSecret.trim()) : null
      if (x.accountNumber !== undefined) dh.accountNumber = x.accountNumber.replace(/\D/g, '').slice(0, 12)
      if (x.sandbox !== undefined) dh.sandbox = x.sandbox
      if (x.scope !== undefined) dh.scope = x.scope === 'NACIONAL' || x.scope === 'INTERNACIONAL' ? x.scope : 'AMBOS'
      if (x.enabled !== undefined) dh.enabled = x.enabled
      if (dh.enabled && (!dh.apiKey || !dh.apiSecretEnc || !dh.accountNumber)) throw new BadRequestException('Para ligar a DHL Express, informe a API Key, a API Secret e o número da conta DHL.')
    }
    // SSW: a principal (index 0) e as outras transportadoras do sistema SSW (index 1 em diante).
    const more = (c.sswMore ?? []).map((x) => ({ ...DEFAULT_SSW, ...x }))
    const idx = d.ssw?.index ?? 0
    if (d.ssw && (!Number.isInteger(idx) || idx < 0 || idx > Math.min(more.length + 1, SSW_MORE_MAX))) throw new BadRequestException('Transportadora SSW inválida.')
    if (d.ssw?.remove && idx >= 1) more.splice(idx - 1, 1)
    const sw = idx === 0 || !d.ssw ? { ...DEFAULT_SSW, ...(c.ssw ?? {}) } : (more[idx - 1] ?? { ...DEFAULT_SSW, name: '', domain: '' })
    if (d.ssw && !d.ssw.remove) {
      const x = d.ssw
      if (x.name !== undefined) sw.name = x.name.trim().slice(0, 60) || DEFAULT_SSW.name
      if (x.domain !== undefined) sw.domain = x.domain.trim().toUpperCase().slice(0, 10)
      // O SSW só aceita o login em minúsculas ("USAPARTS" dá "Usuario invalido"; "usaparts" funciona).
      if (x.login !== undefined) sw.login = x.login.trim().toLowerCase().slice(0, 60)
      if (x.password !== undefined) sw.passwordEnc = x.password && x.password.trim() ? encrypt(x.password.trim()) : null
      if (x.cnpj !== undefined) sw.cnpj = x.cnpj.replace(/\D/g, '').slice(0, 14)
      if (x.goods !== undefined) sw.goods = Number.isInteger(x.goods) && x.goods > 0 && x.goods < 100000 ? x.goods : 1
      if (x.enabled !== undefined) sw.enabled = x.enabled
      if (sw.cnpj && sw.cnpj.length !== 14) throw new BadRequestException('CNPJ do pagador inválido (14 dígitos).')
      if (sw.enabled && (!sw.domain || !sw.login || !sw.passwordEnc)) throw new BadRequestException(`Para ligar a ${sw.name || 'transportadora'}, informe o domínio, o login e a senha da API (fornecidos pela transportadora).`)
      if (idx >= 1) {
        if (!sw.name || !sw.domain) throw new BadRequestException('Informe o nome da transportadora e o domínio dela no SSW.')
        more[idx - 1] = sw
      }
    }
    const main = idx === 0 ? sw : { ...DEFAULT_SSW, ...(c.ssw ?? {}) }
    const domains = [main, ...more].filter((x) => x.enabled).map((x) => x.domain)
    if (new Set(domains).size !== domains.length) throw new BadRequestException('Duas transportadoras SSW ligadas com o mesmo domínio.')
    const jt: JtConfig = { ...DEFAULT_JT, ...(c.jt ?? {}) }
    if (d.jt) {
      const j = d.jt
      if (j.env !== undefined) jt.env = j.env === 'TESTE' ? 'TESTE' : 'PRODUCAO'
      if (j.apiAccount !== undefined) jt.apiAccount = j.apiAccount.replace(/\D/g, '').slice(0, 30)
      if (j.privateKey !== undefined) jt.privateKeyEnc = j.privateKey && j.privateKey.trim() ? encrypt(j.privateKey.trim()) : null
      if (j.customerCode !== undefined) jt.customerCode = j.customerCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 30)
      if (j.password !== undefined) jt.passwordEnc = j.password && j.password.trim() ? encrypt(j.password.trim()) : null
      if (j.types !== undefined) jt.types = [...new Set(j.types.filter((t) => t in JT_TYPES))]
      if (j.serviceType !== undefined) jt.serviceType = j.serviceType === '02' ? '02' : '01'
      if (j.enabled !== undefined) jt.enabled = j.enabled
      if (jt.enabled && (!jt.apiAccount || !jt.privateKeyEnc || !jt.customerCode || !jt.passwordEnc || !jt.types.length)) throw new BadRequestException('Para ligar a J&T, informe apiAccount e privateKey (Open Platform), o código do cliente e a senha (da base da J&T) e ao menos um tipo de envio.')
    }
    await this.settings.set(user.tenantId, INTEGRATIONS_KEY, { melhorEnvio: me, correios: co, braspress: br, jadlog: jl, rodonaves: rt, azul: az, dhl: dh, ssw: main, sswMore: more, alfa: al, jt })
    if (az.email !== prevAz.email || az.passwordEnc !== prevAz.passwordEnc || az.sandbox !== prevAz.sandbox) for (const k of [...this.azulTokens.keys()]) if (k.startsWith(`${user.tenantId}|`)) this.azulTokens.delete(k)
    if (rt.user !== prevRt.user || rt.passwordEnc !== prevRt.passwordEnc) for (const k of [...this.rodonavesTokens.keys()]) if (k.startsWith(`${user.tenantId}|`)) this.rodonavesTokens.delete(k)
    if (co.user !== c.correios.user || co.accessCodeEnc !== c.correios.accessCodeEnc || co.postCard !== c.correios.postCard) this.correiosTokens.delete(user.tenantId)
    await this.audit.byUser(user, ctx, 'frete.integracoes.alteradas', 'settings', INTEGRATIONS_KEY, {
      melhorEnvio: { ligado: me.enabled, token: d.melhorEnvio?.token !== undefined ? 'alterado' : undefined, servicos: me.services.length },
      correios: { ligado: co.enabled, usuario: co.user, codigoAcesso: d.correios?.accessCode !== undefined ? 'alterado' : undefined, cartao: co.postCard, servicos: co.products.map((p) => p.code) },
      braspress: { ligado: br.enabled, usuario: br.user, senha: d.braspress?.password !== undefined ? 'alterada' : undefined, modal: br.modal },
      jadlog: { ligado: jl.enabled, token: d.jadlog?.token !== undefined ? 'alterado' : undefined, cnpj: jl.cnpj, conta: jl.account, contrato: jl.contract, modalidades: jl.modalities.map((m) => m.code), entrega: jl.delivery, cubagem: jl.cubageFactor },
      rodonaves: { ligado: rt.enabled, usuario: rt.user, senha: d.rodonaves?.password !== undefined ? 'alterada' : undefined, cnpj: rt.cnpj, contato: rt.contactName },
      azul: { ligado: az.enabled, email: az.email, senha: d.azul?.password !== undefined ? 'alterada' : undefined, homologacao: az.sandbox, coleta: az.pickup, servicos: az.services, cubagem: az.cubageFactor },
      dhl: { ligado: dh.enabled, apiKey: dh.apiKey, apiSecret: d.dhl?.apiSecret !== undefined ? 'alterada' : undefined, conta: dh.accountNumber, teste: dh.sandbox, abrangencia: dh.scope },
      alfa: d.alfa ? { ligado: al.enabled, chave: d.alfa.key !== undefined ? 'alterada' : undefined, filial: d.alfa.unit ? { id: d.alfa.unit.unitId, apagada: d.alfa.unit.remove || undefined } : undefined } : undefined,
      jt: d.jt ? { ligado: jt.enabled, ambiente: jt.env, apiAccount: jt.apiAccount, privateKey: d.jt.privateKey !== undefined ? 'alterada' : undefined, cliente: jt.customerCode, senha: d.jt.password !== undefined ? 'alterada' : undefined, tipos: jt.types, servico: jt.serviceType } : undefined,
      ssw: { transportadora: idx, removida: d.ssw?.remove || undefined, ligado: sw.enabled, nome: sw.name, dominio: sw.domain, login: sw.login, senha: d.ssw?.password !== undefined ? 'alterada' : undefined, cnpj: sw.cnpj, mercadoria: sw.goods },
    })
    return this.view(user)
  }

  private meHeaders(token: string, email: string) {
    return { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, 'User-Agent': `CRM fretes (${email})` }
  }

  /** Serviços do Melhor Envio (transportadora e modalidade) para escolher quais aparecem na cotação. */
  async melhorEnvioServices(user: AuthUser) {
    assertCan(user, 'fretes_transportadoras', 'view')
    const c = await this.config(user.tenantId)
    if (!c.melhorEnvio.tokenEnc) throw new BadRequestException('Cadastre o token do Melhor Envio primeiro.')
    const base = c.melhorEnvio.sandbox ? ME_BASE.sandbox : ME_BASE.prod
    const res = await fetch(`${base}/api/v2/me/shipment/services`, { headers: this.meHeaders(decrypt(c.melhorEnvio.tokenEnc), c.melhorEnvio.email || 'contato@example.com'), signal: AbortSignal.timeout(TIMEOUT_MS) }).catch((e: unknown) => {
      throw new BadRequestException(`Melhor Envio não respondeu: ${(e as Error).message}`)
    })
    if (!res.ok) throw new BadRequestException(res.status === 401 ? 'Melhor Envio recusou o token (gere outro no painel do Melhor Envio).' : `Melhor Envio respondeu HTTP ${res.status}.`)
    return parseMelhorEnvioServices(await res.json())
  }

  private async melhorEnvio(c: IntegrationsConfig['melhorEnvio'], from: string, to: string, p: PackageInput): Promise<OnlineQuote[]> {
    const base = c.sandbox ? ME_BASE.sandbox : ME_BASE.prod
    const res = await fetch(`${base}/api/v2/me/shipment/calculate`, { method: 'POST', headers: this.meHeaders(decrypt(c.tokenEnc!), c.email), body: JSON.stringify(melhorEnvioBody(from, to, p, c.services)), signal: AbortSignal.timeout(TIMEOUT_MS) })
    if (!res.ok) throw new Error(res.status === 401 ? 'token recusado (gere outro no painel do Melhor Envio)' : `HTTP ${res.status}`)
    const all = parseMelhorEnvio(await res.json())
    return c.services.length ? all.filter((q) => c.services.includes(Number(q.serviceId))) : all
  }

  private async correiosToken(tenantId: string, c: IntegrationsConfig['correios']) {
    const hit = this.correiosTokens.get(tenantId)
    if (hit && hit.until > Date.now() + 60_000) return hit.token
    const basic = Buffer.from(`${c.user}:${decrypt(c.accessCodeEnc!)}`).toString('base64')
    const res = await fetch(`${CORREIOS_BASE}/token/v1/autentica/cartaopostagem`, { method: 'POST', headers: { Authorization: `Basic ${basic}`, 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ numero: c.postCard }), signal: AbortSignal.timeout(TIMEOUT_MS) })
    const body = (await res.json().catch(() => null)) as { token?: string; expiraEm?: string } | null
    if (!res.ok || !body?.token) throw new Error(res.status === 401 ? 'usuário ou código de acesso à API recusado' : (correiosError(body) ?? `HTTP ${res.status} ao autenticar`))
    const until = body.expiraEm ? Date.parse(body.expiraEm) : NaN
    this.correiosTokens.set(tenantId, { token: body.token, until: Number.isFinite(until) ? until : Date.now() + 3_600_000 })
    return body.token
  }

  private async correios(tenantId: string, c: IntegrationsConfig['correios'], from: string, to: string, p: PackageInput): Promise<OnlineQuote[]> {
    const token = await this.correiosToken(tenantId, c)
    const h = { Authorization: `Bearer ${token}`, Accept: 'application/json' }
    return Promise.all(
      c.products.map(async (prod): Promise<OnlineQuote> => {
        const base: OnlineQuote = { source: 'CORREIOS', serviceId: prod.code, carrier: 'Correios', service: prod.name, price: null, deadlineDays: null, error: null }
        try {
          const priceOf = (declared: string | null) => fetch(`${CORREIOS_BASE}/preco/v1/nacional/${prod.code}?${correiosPriceQuery(from, to, p, declared)}`, { headers: h, signal: AbortSignal.timeout(TIMEOUT_MS) })
          const [first, dl] = await Promise.all([
            priceOf(correiosDeclaredService(prod)),
            fetch(`${CORREIOS_BASE}/prazo/v1/nacional/${prod.code}?${new URLSearchParams({ cepOrigem: from, cepDestino: to })}`, { headers: h, signal: AbortSignal.timeout(TIMEOUT_MS) }),
          ])
          let pr = first
          let pb = await pr.json().catch(() => null)
          let noDeclared = false
          // O contrato não aceita o Valor Declarado deste produto: cota sem ele (o preço vem sem o seguro).
          if (!pr.ok && p.value > 0 && /valor declarado|servi[cç]o adicional/i.test(correiosError(pb) ?? '')) {
            pr = await priceOf(null)
            pb = await pr.json().catch(() => null)
            noDeclared = pr.ok
          }
          const db = await dl.json().catch(() => null)
          const price = pr.ok ? parseCorreiosPrice(pb) : null
          return { ...base, service: noDeclared ? `${prod.name} (sem valor declarado)` : prod.name, price, deadlineDays: dl.ok ? parseCorreiosDeadline(db) : null, error: price === null ? (correiosError(pb) ?? `HTTP ${pr.status}`) : null }
        } catch (e) {
          return { ...base, error: (e as Error).message.slice(0, 200) }
        }
      }),
    )
  }

  private async braspress(c: IntegrationsConfig['braspress'], d: { from: string; to: string; senderDoc: string | null; recipientDoc: string | null; unitId?: string | null }, p: PackageInput): Promise<OnlineQuote[]> {
    const base: OnlineQuote = { source: 'BRASPRESS', serviceId: c.modal, carrier: 'Braspress', service: c.modal === 'A' ? 'Aéreo' : 'Rodoviário', price: null, deadlineDays: null, error: null }
    if (!d.senderDoc) return [{ ...base, error: 'Cadastre o CNPJ da filial de origem (Logística e Fretes › Filiais) para cotar na Braspress.' }]
    if (!d.recipientDoc) return [{ ...base, error: 'Informe o CPF/CNPJ do destinatário para cotar na Braspress.' }]
    // Login da filial de origem (a Braspress dá um usuário por CNPJ); sem login próprio, o geral.
    const login = braspressLoginFor(c, d.unitId)
    if (!login.user || !login.passwordEnc) return [{ ...base, error: 'Esta filial não tem login da API da Braspress e não há login geral (Logística e Fretes › Filiais e integrações).' }]
    const basic = Buffer.from(`${login.user}:${decrypt(login.passwordEnc)}`).toString('base64')
    const res = await fetch(BRASPRESS_URL, { method: 'POST', headers: { Authorization: `Basic ${basic}`, 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(braspressBody({ senderDoc: d.senderDoc, recipientDoc: d.recipientDoc, from: d.from, to: d.to, modal: c.modal }, p)), signal: AbortSignal.timeout(TIMEOUT_MS) })
    const body = await res.json().catch(() => null)
    if (res.status === 401) {
      // Mostra o que a Braspress respondeu e o CNPJ que foi como remetente (o acesso da API é ligado ao CNPJ do cliente).
      const said = parseBraspress(body).error
      const cnpj = d.senderDoc.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5')
      return [{ ...base, error: `Braspress recusou o acesso (HTTP 401)${said ? `: ${said}` : ''}. Remetente enviado: CNPJ ${cnpj}, usuário ${login.user}${login.unit ? ' (login da filial)' : ' (login geral)'}. Confira o usuário e a senha da API em Logística e Fretes › Filiais e integrações e se esse CNPJ está liberado no acesso da Braspress.` }]
    }
    const r = parseBraspress(body)
    return [{ ...base, price: res.ok ? r.price : null, deadlineDays: r.deadlineDays, error: res.ok ? r.error : (r.error ?? `HTTP ${res.status}`) }]
  }

  private async alfa(c: NonNullable<IntegrationsConfig['alfa']>, d: { from: string; to: string; senderDoc: string | null; recipientDoc: string | null; unitId?: string | null }, p: PackageInput): Promise<OnlineQuote[]> {
    const base: OnlineQuote = { source: 'ALFA', serviceId: 'RODO', carrier: 'Alfa Transportes', service: 'Rodoviário', price: null, deadlineDays: null, error: null }
    // Chave da filial de origem (a Alfa pode dar uma por CNPJ); sem chave própria, a geral.
    const k = alfaKeyFor(c, d.unitId)
    // Filial sem chave (nem geral): nessa filial a Alfa é cotada pela tabela; a cotação online não aparece (sem card de erro).
    if (!k.keyEnc) return []
    const res = await fetch(ALFA_QUOTE_URL, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(alfaBody({ key: decrypt(k.keyEnc), from: d.from, to: d.to, senderDoc: d.senderDoc, recipientDoc: d.recipientDoc }, p)), signal: AbortSignal.timeout(TIMEOUT_MS) })
    const body = await res.json().catch(() => null)
    if (!body) return [{ ...base, error: `A Alfa não respondeu a cotação (HTTP ${res.status}).` }]
    const r = parseAlfaQuote(body)
    const keyHint = /IDENTIFICA/i.test(r.error ?? '') ? ` Confira a chave da API${k.unit ? ' desta filial' : ' geral'} em Logística e Fretes › Filiais e integrações.` : ''
    return [{ ...base, price: r.price, deadlineDays: r.deadlineDays, error: r.error ? `${r.error}${keyHint}`.slice(0, 260) : null, warning: r.warning ?? null }]
  }

  /** Código do cliente e a assinatura dele (vão no corpo de todos os pedidos da J&T). */
  private jtCustomer(jt: JtConfig) {
    return { customerCode: jt.customerCode, digest: jtCustomerDigest(jt.customerCode, decrypt(jt.passwordEnc!), decrypt(jt.privateKeyEnc!)) }
  }

  /** Chamada à API da J&T (assinada), com as credenciais da integração. Devolve o corpo da resposta (code/msg/data). */
  async jtCall(tenantId: string, path: string, biz: Record<string, unknown>): Promise<unknown> {
    const c = { ...DEFAULT_JT, ...((await this.config(tenantId)).jt ?? {}) }
    if (!c.apiAccount || !c.privateKeyEnc || !c.passwordEnc || !c.customerCode) throw new BadRequestException('Configure a J&T (apiAccount, privateKey, código do cliente e senha) em Logística e Fretes › Filiais › Cotação online.')
    const withCustomer = path === 'logistics/trace' || biz.customerCode ? biz : { ...biz, ...this.jtCustomer(c) }
    const req = jtRequest(withCustomer, { apiAccount: c.apiAccount, privateKey: decrypt(c.privateKeyEnc) })
    const res = await fetch(`${JT_BASE[c.env]}/${path}`, { method: 'POST', headers: req.headers, body: req.body, signal: AbortSignal.timeout(30_000) })
    const body = await res.json().catch(() => null)
    if (!body) throw new Error(`A J&T respondeu HTTP ${res.status}.`)
    return body
  }

  /** Coleta da J&T (01 = coleta na filial, 02 = a empresa leva). */
  async jtServiceType(tenantId: string) {
    return (await this.config(tenantId)).jt?.serviceType ?? '01'
  }

  /** A J&T está ligada (para a tela de etiquetas). */
  async jtEnabled(tenantId: string) {
    const c = (await this.config(tenantId)).jt
    return !!(c?.enabled && c.privateKeyEnc && c.passwordEnc) ? { enabled: true, types: c.types.map((t) => ({ code: `JT:${t}`, name: `J&T Express · ${JT_TYPES[t] ?? t}` })) } : { enabled: false, types: [] }
  }

  /**
   * Rastreamento pela API da transportadora (Jadlog, Braspress, Rodonaves, Azul pela chave), pelo número da NF e o CNPJ do emitente, com
   * as credenciais da cotação. Transportadora sem integração ligada: null (o rastreio segue pelo SSW).
   */
  async carrierTracking(tenantId: string, unitId: string | null, carrierName: string, nf: { number: string; cnpj: string; key: string | null }): Promise<TrackingResult | null> {
    const c = await this.config(tenantId)
    const name = carrierName.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    if (isJtCarrier(carrierName) && nf.key && c.jt?.enabled && c.jt.privateKeyEnc) {
      // J&T: pela chave da NF-e (command 1), com as credenciais da integração.
      return parseJtTracking(await this.jtCall(tenantId, 'logistics/trace', { command: 1, invoiceAccessKey: nf.key }))
    }
    if (/jadlog/.test(name) && c.jadlog?.enabled && c.jadlog.tokenEnc) {
      const res = await fetch(JADLOG_TRACKING_URL, { method: 'POST', headers: { Authorization: jadlogAuth(decrypt(c.jadlog.tokenEnc)), 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ consulta: [{ df: { nf: nf.number, cnpjRemetente: nf.cnpj, tpDocumento: 2 } }] }), signal: AbortSignal.timeout(15_000) })
      const body = await res.json().catch(() => null)
      if (!body) throw new Error(`O rastreamento da Jadlog respondeu HTTP ${res.status}.`)
      return parseJadlogTracking(body)
    }
    if (/braspress/.test(name) && c.braspress?.enabled) {
      const login = braspressLoginFor(c.braspress, unitId)
      if (!login.user || !login.passwordEnc) return null
      const basic = Buffer.from(`${login.user}:${decrypt(login.passwordEnc)}`).toString('base64')
      const res = await fetch(`${BRASPRESS_TRACKING_BASE}/${nf.cnpj}/${nf.number}/json`, { headers: { Authorization: `Basic ${basic}`, Accept: 'application/json' }, signal: AbortSignal.timeout(15_000) })
      const body = await res.json().catch(() => null)
      if (!body) throw new Error(`O rastreamento da Braspress respondeu HTTP ${res.status}.`)
      return parseBraspressTracking(body)
    }
    if (/rodonaves|\brte\b/.test(name) && c.rodonaves?.enabled && c.rodonaves.passwordEnc) {
      const rt = { ...DEFAULT_RODONAVES, ...c.rodonaves }
      const q: Record<string, string> = nf.key ? { InvoiceKey: nf.key } : { TaxIdRegistration: nf.cnpj, InvoiceNumber: nf.number }
      const res = await this.rodonavesFetch(tenantId, rt, RODONAVES_TRACKING_BASE, `/api/v1/tracking?${new URLSearchParams(q)}`)
      const body = await res.json().catch(() => null)
      if (!body) throw new Error(`O rastreamento da Rodonaves respondeu HTTP ${res.status}.`)
      return parseRodonavesTracking(body)
    }
    if (/\bazul\b/.test(name) && nf.key && c.azul?.enabled && c.azul.passwordEnc) {
      const az = { ...DEFAULT_AZUL, ...c.azul }
      const r = await this.azulPost(tenantId, az, '/api/Rastreio/Consultar', (token) => ({ Token: token, Awb: '', ChaveNfe: nf.key, Pedido: '' }), 15_000)
      if (!r.body) throw new Error(`O rastreamento da Azul respondeu HTTP ${r.status}.`)
      return parseAzulTracking(r.body)
    }
    return null
  }

  /** Rastreamento na Alfa pelo número da NF (chave da filial de origem ou a geral). Sem chave, devolve null. */
  async alfaTracking(tenantId: string, unitId: string | null, nf: string, senderCnpj: string | null): Promise<unknown> {
    const c = await this.config(tenantId)
    if (!c.alfa?.enabled) return null
    const k = alfaKeyFor(c.alfa, unitId)
    if (!k.keyEnc) return null
    const res = await fetch(ALFA_TRACKING_URL, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ idr: decrypt(k.keyEnc), merNF: Number(nf), ...(senderCnpj ? { tomCnpj: senderCnpj } : {}) }), signal: AbortSignal.timeout(15_000) })
    const body = await res.json().catch(() => null)
    if (!res.ok && !body) throw new Error(`O rastreamento da Alfa respondeu HTTP ${res.status}.`)
    return body
  }

  private async jadlog(c: NonNullable<IntegrationsConfig['jadlog']>, d: { from: string; to: string; senderDoc: string | null }, p: PackageInput): Promise<OnlineQuote[]> {
    const fail = (error: string) => c.modalities.map((m) => ({ source: 'JADLOG' as const, serviceId: String(m.code), carrier: 'Jadlog', service: m.name, price: null, deadlineDays: null, error }))
    const cnpj = c.cnpj || d.senderDoc
    if (!cnpj) return fail('Informe o CNPJ do tomador na integração da Jadlog ou cadastre o CNPJ da filial de origem.')
    const res = await fetch(JADLOG_QUOTE_URL, {
      method: 'POST',
      headers: { Authorization: jadlogAuth(decrypt(c.tokenEnc!)), 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(jadlogBody(c, { from: d.from, to: d.to, cnpj }, p, c.modalities.map((m) => m.code))),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    const body = await res.json().catch(() => null)
    if (res.status === 401 || res.status === 403) return fail('A Jadlog recusou o token da API: confira se o token foi colado inteiro e se está liberado para a API de frete (simulador do embarcador).')
    if (!res.ok && !body) return fail(`HTTP ${res.status}`)
    return parseJadlog(body, c.modalities)
  }

  /** Cotação no SSW (TW Transportes e outras que usam o sistema SSW). */
  private async ssw(c: SswConfig, d: { from: string; to: string; senderDoc: string | null; recipientDoc: string | null }, p: PackageInput): Promise<OnlineQuote[]> {
    const base: OnlineQuote = { source: 'SSW', serviceId: c.domain, carrier: c.name, service: 'Rodoviário', price: null, deadlineDays: null, error: null }
    const cnpj = c.cnpj || d.senderDoc
    if (!cnpj) return [{ ...base, error: `Informe o CNPJ do pagador na integração da ${c.name} ou cadastre o CNPJ da filial de origem.` }]
    const res = await fetch(SSW_QUOTE_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/xml; charset=utf-8', SOAPAction: `"${SSW_QUOTE_ACTION}"` },
      body: sswQuoteEnvelope({ domain: c.domain, login: c.login.trim().toLowerCase(), password: decrypt(c.passwordEnc!), cnpj, goods: c.goods }, d, p),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    const text = await res.text().catch(() => '')
    if (!res.ok && !text) return [{ ...base, error: `HTTP ${res.status}` }]
    const r = parseSswQuote(text)
    return [{ ...base, ...r }]
  }

  /** Token da Azul (8 horas), guardado até perto de vencer. */
  private async azulToken(tenantId: string, c: AzulConfig, fresh = false) {
    const base = c.sandbox ? AZUL_BASE.sandbox : AZUL_BASE.prod
    const key = `${tenantId}|${c.sandbox ? 'hmg' : 'prd'}`
    const hit = this.azulTokens.get(key)
    if (!fresh && hit && hit.until > Date.now()) return hit.token
    const res = await fetch(`${base}/api/Autenticacao/AutenticarUsuario`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ Email: c.email, Senha: decrypt(c.passwordEnc!) }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    const body = await res.json().catch(() => null)
    const token = res.ok ? parseAzulToken(body) : null
    if (!token) throw new Error(res.status === 401 ? `e-mail ou senha da API recusados${c.sandbox ? ' (homologação)' : ''}` : (azulError(body) ?? `HTTP ${res.status} na autenticação`))
    // Vale 8 horas; renova 30 minutos antes.
    this.azulTokens.set(key, { token, until: Date.now() + 7.5 * 3_600_000 })
    return token
  }

  /** Chamada autenticada à API da Azul (o token vai no corpo); token recusado: pede outro e tenta uma vez mais. */
  async azulPost(tenantId: string, c: AzulConfig, path: string, build: (token: string) => unknown, timeoutMs = 30_000): Promise<{ status: number; body: unknown }> {
    const base = c.sandbox ? AZUL_BASE.sandbox : AZUL_BASE.prod
    let out = { status: 0, body: null as unknown }
    for (const fresh of [false, true]) {
      const token = await this.azulToken(tenantId, c, fresh)
      const res = await fetch(`${base}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(build(token)), signal: AbortSignal.timeout(timeoutMs) })
      out = { status: res.status, body: await res.json().catch(() => null) }
      if (res.status !== 401) break
    }
    return out
  }

  /** Recotação na Azul para conferir um CT-e (null = integração desligada ou CT-e de outra transportadora). */
  async azulRequote(tenantId: string, names: (string | null | undefined)[], d: { from: string; to: string }, p: PackageInput) {
    const c = await this.config(tenantId)
    if (!isAzulCarrier(c, ...names)) return null
    const az = { ...DEFAULT_AZUL, ...c.azul! }
    return { quotes: await this.azul(tenantId, az, d, p), fee: az.displacementFee ?? 0 }
  }

  /** Cotação na Azul: um preço por serviço (EXPRESSO, STANDARD...). Token recusado: pede outro e tenta uma vez mais. */
  private async azul(tenantId: string, c: AzulConfig, d: { from: string; to: string }, p: PackageInput): Promise<OnlineQuote[]> {
    const base = c.sandbox ? AZUL_BASE.sandbox : AZUL_BASE.prod
    const fail = (error: string): OnlineQuote[] => [{ source: 'AZUL', serviceId: '', carrier: 'Azul Cargo', service: '', price: null, deadlineDays: null, error }]
    const call = async (service?: string) => {
      let res: Response | null = null
      let body: unknown = null
      for (const fresh of [false, true]) {
        const token = await this.azulToken(tenantId, c, fresh)
        res = await fetch(`${base}/api/Cotacao/Enviar`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify(azulBody({ token, from: d.from, to: d.to, service }, p, c)),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        })
        body = await res.json().catch(() => null)
        if (res.status !== 401) break
      }
      return { res, body }
    }
    const { res, body } = await call()
    if (!res) return fail('A Azul não respondeu.')
    if (res.status === 401 || res.status === 403) return fail('A Azul recusou o acesso à cotação (confira o e-mail e a senha da API e se o recurso Cotação está ativo no Integração Fácil).')
    const ok = res.ok && res.status !== 201 && res.status !== 204 && !(body as { HasErrors?: boolean } | null)?.HasErrors
    const list = ok ? parseAzulQuote(body, c.services) : []
    // Serviços escolhidos que não vieram (ex.: ECOMM_CORP, da tabela corporativa): pede cada um pelo nome.
    const norm = (x: string) => x.toUpperCase().replace(/[^A-Z0-9]/g, '')
    const missing = c.services.filter((sv) => !list.some((q) => norm(q.serviceId) === norm(sv))).slice(0, AZUL_SERVICES.length)
    const extra = await Promise.all(
      missing.map(async (sv) => {
        const r = await call(sv).catch(() => null)
        if (!r?.res || !r.res.ok || r.res.status === 201 || r.res.status === 204 || (r.body as { HasErrors?: boolean } | null)?.HasErrors) return null
        const got = parseAzulQuote(r.body, [])[0]
        // O nome do serviço fica como a Azul chama (ECOMM_CORP): é o que vai na emissão da etiqueta.
        return got ? { ...got, serviceId: sv, service: sv } : null
      }),
    )
    const all = [...list, ...extra.filter((x): x is OnlineQuote => !!x)]
    if (all.length) return all
    if (!ok) return fail(res.status === 201 || res.status === 204 ? 'A Azul não tem serviço para este trecho.' : (azulError(body) ?? `HTTP ${res.status}`))
    return fail(c.services.length ? `A Azul não devolveu os serviços escolhidos (${c.services.join(', ')}) para este trecho.` : 'A Azul não tem serviço para este trecho.')
  }

  /** Token de uma API da Rodonaves (cada base tem o seu), guardado até perto de vencer. */
  private async rodonavesToken(tenantId: string, c: RodonavesConfig, base: string, fresh = false) {
    const key = `${tenantId}|${base}`
    const hit = this.rodonavesTokens.get(key)
    if (!fresh && hit && hit.until > Date.now() + 60_000) return hit.token
    const res = await fetch(`${base}/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }, body: rodonavesTokenForm(c.user, decrypt(c.passwordEnc!)).toString(), signal: AbortSignal.timeout(TIMEOUT_MS) })
    const body = await res.json().catch(() => null)
    const t = res.ok ? parseRodonavesToken(body) : null
    if (!t) throw new Error(res.status === 400 || res.status === 401 ? 'usuário ou senha da API recusados (peça o acesso à API na filial de vínculo da Rodonaves)' : (rodonavesError(body) ?? `HTTP ${res.status} ao autenticar`))
    this.rodonavesTokens.set(key, { token: t.token, until: Date.now() + t.expiresInSec * 1000 })
    return t.token
  }

  /** Chamada autenticada à Rodonaves; token recusado (venceu antes da hora): pede outro e tenta uma vez mais. */
  private async rodonavesFetch(tenantId: string, c: RodonavesConfig, base: string, path: string, init: RequestInit = {}) {
    const call = async (fresh: boolean) => {
      const token = await this.rodonavesToken(tenantId, c, base, fresh)
      return fetch(`${base}${path}`, { ...init, headers: { ...(init.headers as Record<string, string> | undefined), Authorization: `Bearer ${token}`, Accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT_MS) })
    }
    const res = await call(false)
    return res.status === 401 ? call(true) : res
  }

  private async rodonavesCity(tenantId: string, c: RodonavesConfig, cep: string) {
    const hit = this.rodonavesCities.get(cep)
    if (hit) return hit
    const res = await this.rodonavesFetch(tenantId, c, RODONAVES_DNE_BASE, `/api/cities/byzipcode?${new URLSearchParams({ zipCode: cep })}`)
    const body = await res.json().catch(() => null)
    if (res.status === 403) throw new Error('o usuário da API não tem acesso à consulta de CEP (peça o recurso "CEP" na filial de vínculo)')
    const id = res.ok ? parseRodonavesCity(body) : null
    if (!id) throw new Error(`CEP ${cep} não encontrado na Rodonaves${res.ok ? '' : ` (HTTP ${res.status})`}`)
    if (this.rodonavesCities.size > 5000) this.rodonavesCities.clear()
    this.rodonavesCities.set(cep, id)
    return id
  }

  private async rodonaves(tenantId: string, c: RodonavesConfig, d: { from: string; to: string; senderDoc: string | null; recipientDoc: string | null }, p: PackageInput): Promise<OnlineQuote[]> {
    const base: OnlineQuote = { source: 'RODONAVES', serviceId: 'RODONAVES', carrier: 'Rodonaves', service: 'Rodoviário', price: null, deadlineDays: null, error: null }
    const cnpj = c.cnpj || d.senderDoc
    if (!cnpj) return [{ ...base, error: 'Informe o CNPJ do cliente na integração da Rodonaves ou cadastre o CNPJ da filial de origem.' }]
    const from = d.from.replace(/\D/g, '')
    const to = d.to.replace(/\D/g, '')
    const [originCityId, destCityId] = await Promise.all([this.rodonavesCity(tenantId, c, from), this.rodonavesCity(tenantId, c, to)])
    // Simulação: não precisa do destinatário cadastrado na Rodonaves nem dos endereços (a gera-cotacao precisa).
    const res = await this.rodonavesFetch(tenantId, c, RODONAVES_QUOTE_BASE, '/api/v1/simula-cotacao', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(rodonavesSimBody({ from, to, originCityId, destCityId, cnpj }, p)),
    })
    const raw = await res.text().catch(() => '')
    let body: unknown = raw
    try {
      body = JSON.parse(raw)
    } catch {
      // texto puro (ex.: só o valor ou uma mensagem)
    }
    if (res.status === 401 || res.status === 403) return [{ ...base, error: 'A Rodonaves recusou o acesso à cotação (confira o usuário da API e o recurso "cotação" na filial de vínculo).' }]
    const r = parseRodonaves(body)
    // Sem preço numa resposta aceita: registra só o formato (nomes dos campos e situação), sem os dados do cliente.
    if (res.ok && r.price === null) {
      const o = rodonavesQuoteObject(body)
      this.logger.warn(`Rodonaves sem preço: HTTP ${res.status}, ${Array.isArray(body) ? 'lista' : typeof body}, campos: ${Object.keys(o).join(', ').slice(0, 300) || '(nenhum)'}; Status=${String(o.Status ?? o.status ?? '')}; Value=${typeof o.Value}${typeof o.Value === 'number' ? `(${o.Value})` : ''}`)
    }
    return [{ ...base, serviceId: r.protocol ?? base.serviceId, price: res.ok && !r.error ? r.price : null, deadlineDays: res.ok && !r.error ? r.deadlineDays : null, error: res.ok ? r.error : rodonavesHint(rodonavesError(body) ?? `HTTP ${res.status}`) }]
  }

  private async dhlRates(c: DhlConfig, origin: DhlPlace, dest: DhlPlace, customs: boolean, p: PackageInput): Promise<OnlineQuote[]> {
    const basic = Buffer.from(`${c.apiKey}:${decrypt(c.apiSecretEnc!)}`).toString('base64')
    const q = dhlRatesQuery({ account: c.accountNumber, origin, dest, customs, date: nextBusinessDay() }, p)
    const res = await fetch(`${c.sandbox ? DHL_BASE.test : DHL_BASE.prod}/rates?${q}`, { headers: { Authorization: `Basic ${basic}`, Accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT_MS) })
    const body = await res.json().catch(() => null)
    const fail = (error: string): OnlineQuote[] => [{ source: 'DHL', serviceId: '', carrier: 'DHL Express', service: '', price: null, deadlineDays: null, error }]
    if (res.status === 401 || res.status === 403) return fail('A DHL recusou a API Key ou a API Secret (confira também o ambiente de teste).')
    if (!res.ok) return fail(dhlError(body) ?? `HTTP ${res.status}`)
    const list = parseDhlRates(body)
    // Na cotação nacional os valores entram na comparação em reais: preço em outra moeda não entra.
    return customs ? list : list.map((q) => (q.price !== null && /\([A-Z]{3}\)$/.test(q.service) ? { ...q, price: null, deadlineDays: null, error: 'A DHL respondeu em outra moeda; não entra na comparação em reais.' } : q))
  }

  /** Cotação internacional na DHL Express (fora da cotação normal, que é só para CEPs do Brasil). */
  async dhlInternationalQuote(tenantId: string, origin: DhlPlace, dest: DhlPlace, p: PackageInput): Promise<OnlineQuote[]> {
    const c = await this.config(tenantId)
    const d = { ...DEFAULT_DHL, ...(c.dhl ?? {}) }
    if (!d.enabled || !d.apiSecretEnc) throw new BadRequestException('A DHL Express não está ligada (Logística e Fretes › Filiais › Cotação online).')
    if (!dhlInternational(d.scope)) throw new BadRequestException('A DHL Express está configurada só para envios nacionais. Para cotar envios internacionais, mude a abrangência em Logística e Fretes › Filiais › Cotação online.')
    return this.dhlRates(d, origin, dest, true, p).catch((e: unknown) => [{ source: 'DHL' as const, serviceId: '', carrier: 'DHL Express', service: '', price: null, deadlineDays: null, error: `DHL Express: ${(e as Error).message}`.slice(0, 200) }])
  }

  /**
   * Chamada à API dos Correios com o contrato da empresa (token do cartão de postagem): etiquetas (Pré-postagem).
   * Devolve o status e o corpo como vieram.
   */
  async correiosCall(tenantId: string, method: 'GET' | 'POST' | 'DELETE', path: string, body?: unknown): Promise<{ status: number; body: unknown }> {
    const c = await this.config(tenantId)
    if (!c.correios.enabled || !c.correios.accessCodeEnc || !c.correios.postCard) throw new BadRequestException('Ligue os Correios (usuário, código de acesso e cartão de postagem) em Logística e Fretes › Filiais › Cotação online.')
    const token = await this.correiosToken(tenantId, c.correios)
    const res = await fetch(`${CORREIOS_BASE}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(60_000),
    })
    return { status: res.status, body: await res.json().catch(() => null) }
  }

  /** Serviços do contrato dos Correios cadastrados (para escolher na etiqueta). */
  async correiosProducts(tenantId: string) {
    const c = await this.config(tenantId)
    return { enabled: !!(c.correios.enabled && c.correios.accessCodeEnc && c.correios.postCard), products: c.correios.products }
  }

  /** Só os Correios (contrato), para a resposta automática de frete no Mercado Livre. Erro quando não está configurado. */
  async correiosQuote(tenantId: string, from: string, to: string, p: PackageInput): Promise<OnlineQuote[]> {
    const c = await this.config(tenantId)
    if (!c.correios.enabled || !c.correios.accessCodeEnc) throw new Error('A cotação dos Correios não está ligada (Logística e Fretes › Filiais › Cotação online).')
    return this.correios(tenantId, c.correios, from, to, p)
  }

  /** Cotação online nas integrações ligadas; falha de uma não derruba a outra nem a cotação das tabelas. */
  async quote(
    tenantId: string,
    from: string,
    to: string,
    p: PackageInput,
    docs: { senderDoc: string | null; recipientDoc: string | null } = { senderDoc: null, recipientDoc: null },
    places: QuotePlaces = { originCity: null, destCity: null },
  ): Promise<OnlineQuote[]> {
    const c = await this.config(tenantId)
    const jobs: Promise<OnlineQuote[]>[] = []
    if (c.rodonaves?.enabled && c.rodonaves.passwordEnc) {
      const rt = { ...DEFAULT_RODONAVES, ...c.rodonaves }
      jobs.push(
        this.rodonaves(tenantId, rt, { from, to, ...docs }, p).catch((e: unknown) => [{ source: 'RODONAVES' as const, serviceId: '', carrier: 'Rodonaves', service: '', price: null, deadlineDays: null, error: `Rodonaves: ${(e as Error).message}`.slice(0, 200) }]),
      )
    }
    if (c.azul?.enabled && c.azul.passwordEnc) {
      const az = { ...DEFAULT_AZUL, ...c.azul }
      jobs.push(this.azul(tenantId, az, { from, to }, p).catch((e: unknown) => [{ source: 'AZUL' as const, serviceId: '', carrier: 'Azul Cargo', service: '', price: null, deadlineDays: null, error: `Azul Cargo: ${(e as Error).message}`.slice(0, 200) }]))
    }
    if (c.dhl?.enabled && c.dhl.apiSecretEnc && dhlDomestic(c.dhl.scope)) {
      const dh = { ...DEFAULT_DHL, ...c.dhl }
      const fail = (error: string) => [{ source: 'DHL' as const, serviceId: '', carrier: 'DHL Express', service: '', price: null, deadlineDays: null, error }]
      jobs.push(
        !places.originCity || !places.destCity
          ? Promise.resolve(fail('A DHL precisa da cidade de origem e de destino (cadastre a cidade da filial).'))
          : this.dhlRates(dh, { country: 'BR', postalCode: from, city: places.originCity }, { country: 'BR', postalCode: to, city: places.destCity }, false, p).catch((e: unknown) => fail(`DHL Express: ${(e as Error).message}`.slice(0, 200))),
      )
    }
    for (const sw of sswList(c).filter((x) => x.enabled && x.passwordEnc)) {
      jobs.push(this.ssw(sw, { from, to, ...docs }, p).catch((e: unknown) => [{ source: 'SSW' as const, serviceId: '', carrier: sw.name, service: '', price: null, deadlineDays: null, error: `${sw.name}: ${(e as Error).message}`.slice(0, 200) }]))
    }
    if (c.braspress?.enabled && (c.braspress.passwordEnc || (c.braspress.units ?? []).some((u) => u.passwordEnc))) {
      jobs.push(
        this.braspress(c.braspress, { from, to, ...docs, unitId: places.unitId ?? null }, p).catch((e: unknown) => [{ source: 'BRASPRESS' as const, serviceId: '', carrier: 'Braspress', service: '', price: null, deadlineDays: null, error: `Braspress: ${(e as Error).message}`.slice(0, 200) }]),
      )
    }
    if (c.alfa?.enabled && (c.alfa.keyEnc || (c.alfa.units ?? []).some((u) => u.keyEnc))) {
      jobs.push(this.alfa(c.alfa, { from, to, ...docs, unitId: places.unitId ?? null }, p).catch((e: unknown) => [{ source: 'ALFA' as const, serviceId: '', carrier: 'Alfa Transportes', service: '', price: null, deadlineDays: null, error: `Alfa: ${(e as Error).message}`.slice(0, 200) }]))
    }
    if (c.jt?.enabled && c.jt.privateKeyEnc && c.jt.passwordEnc && c.jt.types.length) {
      const jt = c.jt
      jobs.push(
        Promise.all(jt.types.map((t) => this.jtCall(tenantId, 'spmComCost/getComCostAndTime', jtQuoteBody({ ...this.jtCustomer(jt), serviceType: jt.serviceType }, from, to, p, t)).then((b) => parseJtQuote(b, t)))).catch((e: unknown) => [
          { source: 'JT' as const, serviceId: '', carrier: 'J&T Express', service: '', price: null, deadlineDays: null, error: `J&T: ${(e as Error).message}`.slice(0, 200) },
        ]),
      )
    }
    if (c.jadlog?.enabled && c.jadlog.tokenEnc && c.jadlog.modalities.length) {
      jobs.push(
        this.jadlog(c.jadlog, { from, to, senderDoc: docs.senderDoc }, p).catch((e: unknown) => [{ source: 'JADLOG' as const, serviceId: '', carrier: 'Jadlog', service: '', price: null, deadlineDays: null, error: `Jadlog: ${(e as Error).message}`.slice(0, 200) }]),
      )
    }
    if (c.melhorEnvio.enabled && c.melhorEnvio.tokenEnc) {
      jobs.push(
        this.melhorEnvio(c.melhorEnvio, from, to, p).catch((e: unknown) => {
          this.logger.warn(`Melhor Envio: ${(e as Error).message}`)
          return [{ source: 'MELHOR_ENVIO' as const, serviceId: '', carrier: 'Melhor Envio', service: '', price: null, deadlineDays: null, error: `Melhor Envio: ${(e as Error).message}`.slice(0, 200) }]
        }),
      )
    }
    if (c.correios.enabled && c.correios.accessCodeEnc) {
      jobs.push(
        this.correios(tenantId, c.correios, from, to, p).catch((e: unknown) => {
          this.logger.warn(`Correios: ${(e as Error).message}`)
          return [{ source: 'CORREIOS' as const, serviceId: '', carrier: 'Correios', service: '', price: null, deadlineDays: null, error: `Correios: ${(e as Error).message}`.slice(0, 200) }]
        }),
      )
    }
    return (await Promise.all(jobs)).flat()
  }
}
