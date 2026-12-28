import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common'
import { endToEnd, type StoreOrder } from './ponta-a-ponta'
import { AuditService } from '../audit/audit.service'
import { decrypt, encrypt } from '../common/crypto'
import type { RequestCtx } from '../common/decorators'
import { type Action, can } from '../common/permissions'
import type { AuthUser } from '../common/types'
import { DEFAULT_GOOGLE_ADS, type GoogleAdsSettings, SCRIPT_KEY, type ScriptState } from '../googleads/googleads'
import { Prisma } from '../generated/prisma/client'
import { PrismaService } from '../prisma/prisma.service'
import { DEFAULT_GA4, type Ga4Settings, GA_TOKEN_URL, signJwt } from '../relatorios/ga4'
import { SettingsService, DEFAULT_SMTP, type SmtpSettings } from '../settings/settings.service'
import { DEFAULT_ML, ML_CONFIG_KEY, ML_SYNC_KEY, type MlConfig, type MlSyncState } from '../marketplaces/mercadolivre'
import { DEFAULT_MERCHANT_FRETE, MERCHANT_KEY, type MerchantFreteConfig } from '../merchant/frete-google'
import { type AssistState, INTEGRATION_DEFAULTS, INTEGRATION_KEY as ASSIST_INTEGRATION_KEY, type IntegrationSettings as AssistIntegration, STATE_KEY as ASSIST_STATE_KEY } from '../assistente/constantes'
import { POSTAGENS_ACCOUNTS_KEY } from '../postagens/instagram-login'
import {
  GRAPH,
  SC_SCOPE,
  TIKTOK_API,
  CONFIG_KEY,
  type ConnectionTest,
  cleanConfig,
  cleanDigits,
  cleanFilters,
  cleanMetaAccount,
  cleanSiteUrl,
  DEFAULT_CONFIG,
  DEFAULT_INTEGRATIONS,
  INTEGRATIONS_KEY,
  type IntegrationKey,
  type IntegrationsConfig,
  integrationsView,
  type MarketingConfig,
} from './config'
import {
  applyCostFilters,
  applyFilters,
  attributedCampaign,
  breakdown,
  CRM_ONLY_FILTERS,
  type CostRow,
  delta,
  type Dimension,
  type Filters,
  funnel,
  GRANULARITIES,
  type Granularity,
  indicators,
  dayStart,
  localDay,
  periods,
  PLATFORMS,
  platformOf,
  type RecordRow,
  regionOf,
  REGIONS,
  type Rules,
  series,
} from './metricas'
import { buildLive, type LiveSale } from './ao-vivo'
import { buildComparison, comparisonRange, type SaleRow } from './comparativo'
import { aggregateMap, MAP_ORIGINS, type MapOrigin, type MapRow, orderSource } from './mapa'
import { normalizePhone, ufFromPhone } from '../atendimento/br'
import { DEFAULT_ALERT_WORDS, negativeSuggestions } from '../googleads/detalhes'
import { fatigue } from './plataformas'
import { recommendations } from './recomendacoes'
import { SYNC_KEY, type SyncStates } from './sync.service'

const STATES = Object.keys(REGIONS).sort()

/** Campanha de Meta/TikTok pelo link do anúncio (utm_campaign com o número, utm_source da plataforma), dentro da janela. */
export function touchCampaign(leadAt: Date, touch: unknown, at: Date | null | undefined, platform: 'meta' | 'tiktok', windowDays: number) {
  const t = (touch ?? {}) as { source?: string; campaign?: string; campaignId?: string }
  const src = String(t.source ?? '').toLowerCase()
  const same = platform === 'tiktok' ? /tik ?tok/.test(src) : /facebook|instagram|\bmeta\b|\bfb\b|\big\b/.test(src)
  if (!same || !t.campaignId) return { id: null, name: null }
  if (at && leadAt.getTime() - at.getTime() > windowDays * 86_400_000) return { id: null, name: null }
  return { id: t.campaignId, name: t.campaign ?? null }
}

export interface AnalysisQuery {
  from?: string
  to?: string
  visao?: string
  filters: Partial<Record<keyof Filters, unknown>>
}

/** Marketing Inteligente: lê o CRM e o investimento das plataformas e calcula os indicadores. Não grava nada no CRM. */
@Injectable()
export class MarketingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
  ) {}

  assertCan(user: AuthUser, module: string, action: Action = 'view') {
    if (!can(user.permissions, user.role.isSystem, module, action)) throw new ForbiddenException('Seu perfil não tem acesso a esta parte do Marketing Inteligente.')
  }

  config(tenantId: string) {
    return this.settings.get<MarketingConfig>(tenantId, CONFIG_KEY, DEFAULT_CONFIG)
  }

  async saveConfig(user: AuthUser, input: Partial<MarketingConfig>, ctx: RequestCtx) {
    const current = await this.config(user.tenantId)
    const origins = await this.prisma.lookupItem.findMany({ where: { tenantId: user.tenantId, type: 'ORIGEM' }, select: { id: true } })
    const next = cleanConfig(input, current, new Set(origins.map((o) => o.id)))
    if ('error' in next) throw new BadRequestException(next.error)
    await this.settings.set(user.tenantId, CONFIG_KEY, next)
    await this.audit.byUser(user, ctx, 'marketing.config_updated', 'settings', CONFIG_KEY, {
      leadQualificado: next.qualified,
      margem: next.marginPct,
      custosFixos: next.fixedMonthly,
      atribuicao: next.attribution,
      origensMarketing: next.marketingOriginIds.length,
    })
    return next
  }

  // ---------- Integrações ----------

  integrations(tenantId: string) {
    return this.settings.get<IntegrationsConfig>(tenantId, INTEGRATIONS_KEY, DEFAULT_INTEGRATIONS)
  }

  async saveIntegration(user: AuthUser, key: IntegrationKey, input: Record<string, unknown>, ctx: RequestCtx) {
    const all = await this.integrations(user.tenantId)
    const next: IntegrationsConfig = structuredClone({ ...DEFAULT_INTEGRATIONS, ...all })
    const list = (v: unknown, clean: (s: string) => string | null, label: string) => {
      const items = (Array.isArray(v) ? v : String(v ?? '').split(/[\s,;]+/)).map((x) => String(x)).filter((x) => x.trim())
      const out: string[] = []
      for (const i of items) {
        const c = clean(i)
        if (!c) throw new BadRequestException(`${label}: valor inválido (${i}).`)
        if (!out.includes(c)) out.push(c)
      }
      return out.slice(0, 20)
    }
    const token = typeof input.token === 'string' ? input.token.trim() : ''
    if (token && (token.length < 20 || token.length > 2000 || /\s/.test(token))) throw new BadRequestException('Token de acesso inválido.')
    const enabled = input.enabled === true
    if (key === 'metaAds') {
      next.metaAds = { ...next.metaAds, enabled, adAccountIds: list(input.adAccountIds, cleanMetaAccount, 'Conta de anúncios'), tokenEnc: token ? encrypt(token) : input.removeToken === true ? null : next.metaAds.tokenEnc }
      if (enabled && (!next.metaAds.tokenEnc || !next.metaAds.adAccountIds.length)) throw new BadRequestException('Para ligar, informe o token de acesso e ao menos uma conta de anúncios.')
    } else if (key === 'metaOrganic') {
      const pageId = String(input.pageId ?? '').trim()
      const instagramId = String(input.instagramId ?? '').trim()
      if (pageId && !cleanDigits(pageId)) throw new BadRequestException('ID da página do Facebook inválido (só números).')
      if (instagramId && !cleanDigits(instagramId)) throw new BadRequestException('ID da conta do Instagram inválido (só números).')
      next.metaOrganic = { ...next.metaOrganic, enabled, pageId, instagramId }
      if (enabled && !next.metaAds.tokenEnc) throw new BadRequestException('Para ligar, salve antes o token da Meta (em Meta Ads).')
      if (enabled && !pageId && !instagramId) throw new BadRequestException('Informe a página do Facebook e/ou a conta do Instagram.')
    } else if (key === 'tiktok') {
      next.tiktok = { ...next.tiktok, enabled, advertiserIds: list(input.advertiserIds, (s) => cleanDigits(s, 5, 25), 'ID do anunciante'), tokenEnc: token ? encrypt(token) : input.removeToken === true ? null : next.tiktok.tokenEnc }
      if (enabled && (!next.tiktok.tokenEnc || !next.tiktok.advertiserIds.length)) throw new BadRequestException('Para ligar, informe o token de acesso e ao menos um anunciante.')
    } else {
      const raw = String(input.siteUrl ?? '').trim()
      const siteUrl = raw ? cleanSiteUrl(raw) : ''
      if (siteUrl === null) throw new BadRequestException('Propriedade inválida: use o endereço do site (https://www.usaparts.com.br/) ou sc-domain:usaparts.com.br.')
      next.searchConsole = { ...next.searchConsole, enabled, siteUrl }
      if (enabled && !siteUrl) throw new BadRequestException('Informe a propriedade do Search Console.')
    }
    await this.settings.set(user.tenantId, INTEGRATIONS_KEY, next)
    await this.audit.byUser(user, ctx, 'marketing.integration_updated', 'settings', `${INTEGRATIONS_KEY}.${key}`, { ligado: enabled, tokenAlterado: !!token || input.removeToken === true })
    return integrationsView(next)
  }

  /** Testa a conexão só lendo (nome da conta). O resultado fica guardado para a saúde dos dados. */
  async testIntegration(user: AuthUser, key: IntegrationKey, fetcher: typeof fetch = fetch) {
    const all = { ...DEFAULT_INTEGRATIONS, ...(await this.integrations(user.tenantId)) }
    let result: ConnectionTest
    try {
      const message = await this.probe(user.tenantId, key, all, fetcher)
      result = { at: new Date().toISOString(), ok: true, message }
    } catch (err) {
      result = { at: new Date().toISOString(), ok: false, message: ((err as Error).message || 'Falha na conexão.').slice(0, 300) }
    }
    const next = structuredClone(all)
    next[key] = { ...next[key], lastTest: result } as never
    await this.settings.set(user.tenantId, INTEGRATIONS_KEY, next)
    return result
  }

  private async probe(tenantId: string, key: IntegrationKey, c: IntegrationsConfig, fetcher: typeof fetch) {
    const get = async (url: string, headers: Record<string, string> = {}) => {
      const res = await fetcher(url, { headers, signal: AbortSignal.timeout(15_000), redirect: 'error' })
      const body = (await res.json().catch(() => null)) as Record<string, unknown> | null
      return { ok: res.ok, status: res.status, body }
    }
    const metaError = (b: Record<string, unknown> | null, status: number) => {
      const e = (b?.error ?? {}) as { message?: string; code?: number }
      if (e.code === 190) return 'Token da Meta vencido ou inválido: gere um novo token do usuário do sistema.'
      if (e.code === 10 || e.code === 200) return `Sem permissão: ${key === 'metaAds' ? 'o token precisa de ads_read e a conta de anúncios atribuída ao usuário do sistema' : 'o token precisa de pages_read_engagement, instagram_basic e instagram_manage_insights, e a página/Instagram atribuídos ao usuário do sistema'}. (${e.message ?? status})`
      return `A Meta recusou (${status}): ${e.message ?? 'sem detalhe'}`
    }
    if (key === 'metaAds' || key === 'metaOrganic') {
      if (!c.metaAds.tokenEnc) throw new Error('Salve o token de acesso da Meta antes de testar.')
      const token = decrypt(c.metaAds.tokenEnc)
      const auth = { Authorization: `Bearer ${token}` }
      const ids = key === 'metaAds' ? c.metaAds.adAccountIds : [c.metaOrganic.pageId, c.metaOrganic.instagramId].filter(Boolean)
      if (!ids.length) throw new Error(key === 'metaAds' ? 'Informe ao menos uma conta de anúncios.' : 'Informe a página e/ou o Instagram.')
      const names: string[] = []
      for (const id of ids) {
        const fields = key === 'metaAds' ? 'name,account_status,currency' : id === c.metaOrganic.instagramId ? 'username,followers_count' : 'name,followers_count'
        const r = await get(`${GRAPH}/${id}?fields=${fields}`, auth)
        if (!r.ok) throw new Error(metaError(r.body, r.status))
        names.push(String(r.body?.name ?? r.body?.username ?? id))
      }
      return `Conectado: ${names.join(', ')}.`
    }
    if (key === 'tiktok') {
      if (!c.tiktok.tokenEnc) throw new Error('Salve o token de acesso do TikTok antes de testar.')
      const r = await get(`${TIKTOK_API}/advertiser/info/?advertiser_ids=${encodeURIComponent(JSON.stringify(c.tiktok.advertiserIds))}`, { 'Access-Token': decrypt(c.tiktok.tokenEnc) })
      const body = r.body as { code?: number; message?: string; data?: { list?: { name?: string }[] } } | null
      if (!r.ok || body?.code !== 0) throw new Error(`O TikTok recusou: ${body?.message ?? r.status}`)
      return `Conectado: ${(body.data?.list ?? []).map((a) => a.name).join(', ') || 'anunciante encontrado'}.`
    }
    // Search Console: usa a conta de serviço do Google Analytics (Configurações › Google Analytics).
    const ga = await this.settings.get<Ga4Settings>(tenantId, 'ga4', DEFAULT_GA4)
    if (!ga.privateKeyEnc || !ga.clientEmail) throw new Error('Envie antes o arquivo da conta de serviço em Configurações › Google Analytics (a mesma conta serve para o Search Console).')
    if (!c.searchConsole.siteUrl) throw new Error('Informe a propriedade do Search Console.')
    const tokenRes = await fetcher(GA_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: signJwt(ga.clientEmail, decrypt(ga.privateKeyEnc), Date.now(), SC_SCOPE) }),
      signal: AbortSignal.timeout(15_000),
      redirect: 'error',
    })
    const tok = (await tokenRes.json().catch(() => null)) as { access_token?: string } | null
    if (!tokenRes.ok || !tok?.access_token) throw new Error('O Google recusou a conta de serviço. Confira o arquivo de chave em Configurações › Google Analytics.')
    const r = await get(`https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(c.searchConsole.siteUrl)}`, { Authorization: `Bearer ${tok.access_token}` })
    if (r.status === 403 || r.status === 404) throw new Error(`Sem acesso à propriedade: no Search Console, em Configurações › Usuários e permissões, adicione ${ga.clientEmail} (permissão Completa ou Restrita).`)
    if (!r.ok) throw new Error(`O Search Console recusou (${r.status}).`)
    return `Conectado: ${c.searchConsole.siteUrl} (${String(r.body?.permissionLevel ?? 'acesso ok')}).`
  }

  // ---------- Dados ----------

  /** Nomes para os filtros e as tabelas (marcas, tipos de peça, origens, vendedores, filiais). */
  async names(tenantId: string) {
    const [items, units, sellers, ads] = await Promise.all([
      this.prisma.lookupItem.findMany({ where: { tenantId, type: { in: ['ORIGEM', 'MARCA', 'TIPO_PECA', 'TIPO_CLIENTE'] } }, select: { id: true, name: true, type: true, active: true }, orderBy: { name: 'asc' } }),
      this.prisma.unit.findMany({ where: { tenantId }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
      this.prisma.seller.findMany({ where: { tenantId }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
      this.settings.get<GoogleAdsSettings>(tenantId, 'google_ads', DEFAULT_GOOGLE_ADS),
    ])
    const map = new Map<string, string>()
    for (const i of [...items, ...units, ...sellers]) map.set(i.id, i.name)
    return { items, units, sellers, map, campaigns: ads.campaigns ?? {} }
  }

  async options(user: AuthUser) {
    const n = await this.names(user.tenantId)
    const since = new Date(Date.now() - 400 * 86_400_000)
    const [costCamps, recCamps] = await Promise.all([
      this.prisma.googleAdsCampaignDay.groupBy({ by: ['campaignId'], where: { tenantId: user.tenantId, date: { gte: since } }, _max: { campaignName: true } }),
      this.prisma.serviceRecord.groupBy({ by: ['adsCampaignId'], where: { tenantId: user.tenantId, kind: 'PRE_VENDAS', deletedAt: null, adsVia: 'ANUNCIO', adsCampaignId: { not: null }, leadAt: { gte: since } }, _max: { adsCampaign: true } }),
    ])
    const campaigns = new Map<string, string>()
    for (const c of costCamps) campaigns.set(c.campaignId, n.campaigns[c.campaignId] || c._max.campaignName || `Campanha nº ${c.campaignId}`)
    for (const c of recCamps) if (c.adsCampaignId && !campaigns.has(c.adsCampaignId)) campaigns.set(c.adsCampaignId, n.campaigns[c.adsCampaignId] || c._max.adsCampaign || `Campanha nº ${c.adsCampaignId}`)
    const of = (type: string) => n.items.filter((i) => i.type === type).map((i) => ({ id: i.id, name: i.name, active: i.active }))
    return {
      platforms: PLATFORMS,
      campaigns: [...campaigns.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name)),
      brands: of('MARCA'),
      partTypes: of('TIPO_PECA'),
      origins: of('ORIGEM'),
      customerTypes: of('TIPO_CLIENTE'),
      units: n.units,
      sellers: n.sellers,
      states: STATES,
      regions: ['Norte', 'Nordeste', 'Centro-Oeste', 'Sudeste', 'Sul', 'Exterior', 'Sem estado'],
      granularities: GRANULARITIES,
    }
  }

  /** Atendimentos do Pré-Vendas do período, já com plataforma, campanha atribuída e cliente novo/recorrente. */
  async loadRecords(tenantId: string, start: Date, end: Date, cfg: MarketingConfig, campaignNames: Record<string, string>) {
    const list = await this.prisma.serviceRecord.findMany({
      where: { tenantId, kind: 'PRE_VENDAS', deletedAt: null, leadAt: { gte: start, lt: end } },
      select: {
        id: true, leadId: true, phone: true, leadAt: true, forwarded: true, forwardedAt: true, returnStatus: true, returnedAt: true, saleStatus: true, saleValue: true,
        firstActionAt: true, state: true, country: true, unitId: true, sellerId: true, originId: true, customerTypeId: true, brandIds: true, partTypeIds: true,
        adsVia: true, adsCampaignId: true, adsCampaign: true, adsTouchAt: true,
        origin: { select: { name: true } },
        lead: { select: { adsFirstCampaignId: true, adsFirstCampaign: true, adsFirstAt: true, lastConversion: true, lastConversionAt: true, firstConversion: true, firstConversionAt: true } },
      },
    })
    const leadIds = [...new Set(list.map((r) => r.leadId).filter((x): x is string => !!x))]
    const phones = [...new Set(list.filter((r) => !r.leadId && r.phone).map((r) => r.phone!))]
    // Recorrente: já comprou antes do período (venda no Pré-Vendas ou pedido na loja virtual).
    const [prevSales, prevOrders] = await Promise.all([
      leadIds.length || phones.length
        ? this.prisma.serviceRecord.findMany({
            where: { tenantId, kind: 'PRE_VENDAS', deletedAt: null, saleStatus: 'SIM', leadAt: { lt: start }, OR: [...(leadIds.length ? [{ leadId: { in: leadIds } }] : []), ...(phones.length ? [{ phone: { in: phones } }] : [])] },
            select: { leadId: true, phone: true },
            distinct: ['leadId', 'phone'],
          })
        : Promise.resolve([]),
      leadIds.length ? this.prisma.ecommerceOrder.findMany({ where: { tenantId, leadId: { in: leadIds }, orderedAt: { lt: start } }, select: { leadId: true }, distinct: ['leadId'] }) : Promise.resolve([]),
    ])
    const buyers = new Set<string>([...prevSales.flatMap((s) => [s.leadId, s.phone]), ...prevOrders.map((o) => o.leadId)].filter((x): x is string => !!x))
    return list.map((r): RecordRow => {
      const source = (r.lead?.lastConversion as { source?: string } | null)?.source ?? null
      const platform = platformOf({ adsVia: r.adsVia, originName: r.origin?.name ?? null, source })
      const camp =
        platform === 'google'
          ? attributedCampaign(
              {
                leadAt: r.leadAt,
                recordCampaignId: r.adsVia === 'ANUNCIO' ? r.adsCampaignId : null,
                recordCampaign: r.adsCampaign,
                recordTouchAt: r.adsTouchAt,
                firstCampaignId: r.lead?.adsFirstCampaignId ?? null,
                firstCampaign: r.lead?.adsFirstCampaign ?? null,
                firstTouchAt: r.lead?.adsFirstAt ?? null,
              },
              cfg.attribution.model,
              cfg.attribution.windowDays,
            )
          : platform === 'meta' || platform === 'tiktok'
            ? touchCampaign(r.leadAt, cfg.attribution.model === 'primeiro' ? r.lead?.firstConversion : r.lead?.lastConversion, cfg.attribution.model === 'primeiro' ? r.lead?.firstConversionAt : r.lead?.lastConversionAt, platform, cfg.attribution.windowDays)
            : { id: null, name: null }
      return {
        id: r.id,
        leadId: r.leadId,
        dedupeKey: r.leadId ?? (r.phone ? `tel:${r.phone}` : r.id),
        leadAt: r.leadAt,
        forwarded: r.forwarded,
        forwardedAt: r.forwardedAt,
        returnStatus: r.returnStatus,
        returnedAt: r.returnedAt,
        saleStatus: r.saleStatus,
        saleValue: r.saleValue ? Number(r.saleValue) : 0,
        firstActionAt: r.firstActionAt,
        state: r.state?.trim().toUpperCase() || null,
        country: r.country,
        unitId: r.unitId,
        sellerId: r.sellerId,
        originId: r.originId,
        customerTypeId: r.customerTypeId,
        brandIds: r.brandIds,
        partTypeIds: r.partTypeIds,
        platform,
        campaignId: camp.id,
        campaignName: camp.id ? campaignNames[camp.id] || camp.name || null : null,
        recurring: (!!r.leadId && buyers.has(r.leadId)) || (!!r.phone && buyers.has(r.phone)),
      }
    })
  }

  /** Investimento por dia e campanha: Google Ads (script) + Meta Ads e TikTok Ads (sincronizados). */
  async loadCosts(tenantId: string, from: string, to: string, campaignNames: Record<string, string>): Promise<CostRow[]> {
    const range = { gte: new Date(`${from}T00:00:00Z`), lte: new Date(`${to}T00:00:00Z`) }
    const [rows, other] = await Promise.all([
      this.prisma.googleAdsCampaignDay.findMany({ where: { tenantId, date: range }, select: { date: true, campaignId: true, campaignName: true, cost: true, clicks: true, impressions: true, conversions: true } }),
      this.prisma.mktAdDay.findMany({ where: { tenantId, level: 'campaign', date: range }, select: { platform: true, date: true, campaignId: true, campaignName: true, spend: true, clicks: true, impressions: true, conversions: true } }),
    ])
    const paid: CostRow[] = other.map((r) => ({
      date: r.date.toISOString().slice(0, 10),
      platform: r.platform === 'tiktok' ? 'tiktok' : 'meta',
      campaignId: r.campaignId,
      campaignName: r.campaignName,
      cost: Number(r.spend),
      clicks: r.clicks,
      impressions: r.impressions,
      // Conversões da plataforma = compras/conversões que ela conta; leads e conversas aparecem à parte na tela da plataforma.
      conversions: Number(r.conversions),
    }))
    return [...paid, ...rows.map((r): CostRow => ({
      date: r.date.toISOString().slice(0, 10),
      platform: 'google',
      campaignId: r.campaignId,
      campaignName: campaignNames[r.campaignId] || r.campaignName,
      cost: Number(r.cost),
      clicks: r.clicks,
      impressions: r.impressions,
      conversions: Number(r.conversions),
    }))]
  }

  /**
   * Funil de ponta a ponta por canal: investimento, leads, pré-vendas, negociação, vendas da pré-venda, pedidos da loja
   * (Magazord, inclusive marketplaces) dos leads de cada canal no período e a recompra.
   */
  async endToEnd(user: AuthUser, q: { from?: string; to?: string }, now = Date.now()) {
    const p = periods(q.from, q.to, now)
    const [cfg, n] = await Promise.all([this.config(user.tenantId), this.names(user.tenantId)])
    const [rows, costs] = await Promise.all([this.loadRecords(user.tenantId, p.start, p.end, cfg, n.campaigns), this.loadCosts(user.tenantId, p.from, p.to, n.campaigns)])
    const leadIds = [...new Set(rows.map((r) => r.leadId).filter((x): x is string => !!x))]
    const paid = leadIds.length
      ? await this.prisma.ecommerceOrder.findMany({ where: { tenantId: user.tenantId, leadId: { in: leadIds }, statusGroup: 'pago', orderedAt: { lte: p.end } }, select: { leadId: true, total: true, channel: true, orderedAt: true }, orderBy: { orderedAt: 'asc' } })
      : []
    const firstPaid = new Map<string, number>()
    for (const o of paid) if (!firstPaid.has(o.leadId!)) firstPaid.set(o.leadId!, o.orderedAt.getTime())
    const orders: StoreOrder[] = paid
      .filter((o) => o.orderedAt >= p.start)
      .map((o) => ({ leadId: o.leadId!, total: Number(o.total), channel: o.channel, repeat: o.orderedAt.getTime() > (firstPaid.get(o.leadId!) ?? Infinity) }))
    return { from: p.from, to: p.to, channels: endToEnd(rows, costs, orders, PLATFORMS.map((x) => x.key)).map((c) => ({ ...c, label: c.platform === 'total' ? 'Total' : (PLATFORMS.find((x) => x.key === c.platform)?.label ?? c.platform) })) }
  }

  /** Tudo o que as telas do módulo mostram, para o período e os filtros (e o período anterior, para comparar). */
  async analysis(user: AuthUser, q: AnalysisQuery, now = Date.now()) {
    return this.analyze(user.tenantId, q, now)
  }

  async analyze(tenantId: string, q: AnalysisQuery, now = Date.now()) {
    const p = periods(q.from, q.to, now)
    const g: Granularity = GRANULARITIES.includes(q.visao as Granularity) ? (q.visao as Granularity) : p.days > 120 ? 'mes' : p.days > 45 ? 'semana' : 'dia'
    const filters = cleanFilters(q.filters)
    const [cfg, n, costSync, script, adsCfg] = await Promise.all([
      this.config(tenantId),
      this.names(tenantId),
      this.settings.get<{ syncedAt?: string }>(tenantId, 'google_ads_custos', {}),
      this.settings.get<ScriptState>(tenantId, SCRIPT_KEY, {}),
      this.settings.get<GoogleAdsSettings>(tenantId, 'google_ads', DEFAULT_GOOGLE_ADS),
    ])
    const rules: Rules = { qualified: cfg.qualified, marginPct: cfg.marginPct, fixedMonthly: cfg.fixedMonthly, marketingOriginIds: cfg.marketingOriginIds }
    const [rowsAll, prevAll, costsAll, prevCostsAll] = await Promise.all([
      this.loadRecords(tenantId, p.start, p.end, cfg, n.campaigns),
      this.loadRecords(tenantId, p.prevStart, p.prevEnd, cfg, n.campaigns),
      this.loadCosts(tenantId, p.from, p.to, n.campaigns),
      this.loadCosts(tenantId, p.prevFrom, p.prevTo, n.campaigns),
    ])
    const crmOnly = CRM_ONLY_FILTERS.filter((k) => filters[k] !== undefined)
    const rows = applyFilters(rowsAll, filters)
    const prev = applyFilters(prevAll, filters)
    // Com filtro só do CRM (marca, estado, vendedor...), o investimento não tem esse recorte: fica fora das contas de custo.
    const costs = crmOnly.length ? [] : applyCostFilters(costsAll, filters)
    const prevCosts = crmOnly.length ? [] : applyCostFilters(prevCostsAll, filters)
    const nowI = indicators(rows, costs, crmOnly.length ? { ...rules, fixedMonthly: 0 } : rules, p.days)
    const beforeI = indicators(prev, prevCosts, crmOnly.length ? { ...rules, fixedMonthly: 0 } : rules, p.days)
    const name = (key: string) => {
      if (key === 'novo') return 'Cliente novo'
      if (key === 'recorrente') return 'Cliente recorrente'
      const pl = PLATFORMS.find((x) => x.key === key)
      if (pl) return pl.label
      if (REGIONS[key]) return key
      return n.map.get(key) ?? key
    }
    const by = (d: Dimension) => breakdown(rows, costs, d, rules, p.days, name)
    const deltas = Object.fromEntries(Object.keys(nowI).map((k) => [k, delta(nowI[k as keyof typeof nowI] as number | null, beforeI[k as keyof typeof beforeI] as number | null)]))
    const f = funnel(nowI, rows)
    const byCampaign = by('campaign')
    const byState = by('state')
    const bySeller = by('seller')
    const googleRows = rows.filter((r) => r.platform === 'google')
    const extra: Awaited<ReturnType<MarketingService['recommendationExtras']>> | Record<string, undefined> = crmOnly.length ? {} : await this.recommendationExtras(tenantId, p.from, p.to, cfg, filters)
    const costStaleHours = costSync.syncedAt ? (now - Date.parse(costSync.syncedAt)) / 3_600_000 : null
    return {
      period: { from: p.from, to: p.to, days: p.days, prevFrom: p.prevFrom, prevTo: p.prevTo },
      granularity: g,
      filters,
      crmOnlyFilters: crmOnly,
      rules: { ...rules, attribution: cfg.attribution },
      updatedAt: { crm: new Date(now).toISOString(), googleAdsCost: costSync.syncedAt ?? null, googleAdsScript: script.lastCallAt ?? null, googleAdsCampaigns: adsCfg.campaignsSyncedAt ?? null },
      now: nowI,
      before: beforeI,
      deltas,
      series: series(rows, costs, p.from, p.to, g, crmOnly.length ? { ...rules, fixedMonthly: 0 } : rules),
      byPlatform: by('platform'),
      byCampaign,
      bySeller,
      byState,
      byRegion: by('region'),
      byUnit: by('unit'),
      byOrigin: by('origin'),
      byBrand: by('brand'),
      byPartType: by('partType'),
      byCustomerType: by('customerType'),
      byCliente: by('cliente'),
      funnel: f,
      recommendations: recommendations({
        period: p,
        now: nowI,
        before: beforeI,
        campaigns: byCampaign,
        states: byState,
        sellers: bySeller,
        googleWithoutCampaign: { without: googleRows.filter((r) => !r.campaignId).length, total: googleRows.length },
        forwardMedianHours: f.times.toForwardMedianHours,
        forwardSample: rows.filter((r) => r.forwardedAt).length,
        costStaleHours: crmOnly.length ? null : costStaleHours,
        negativeTerms: extra.negativeTerms,
        fatigued: extra.fatigued,
      }),
      quality: {
        records: rows.length,
        withOrigin: rows.filter((r) => r.originId).length,
        withState: rows.filter((r) => r.state).length,
        withSeller: rows.filter((r) => r.sellerId).length,
        withBrand: rows.filter((r) => r.brandIds.length).length,
        withPartType: rows.filter((r) => r.partTypeIds.length).length,
        googleLeads: googleRows.length,
        googleWithCampaign: googleRows.filter((r) => r.campaignId).length,
        duplicates: rows.length - new Set(rows.map((r) => `${r.dedupeKey}|${localDay(r.leadAt)}`)).size,
        regionsKnown: rows.filter((r) => regionOf(r.state, r.country) !== 'Sem estado').length,
      },
    }
  }

  /** Dados das plataformas para as recomendações: termos de pesquisa para negativar e anúncios cansados. */
  private async recommendationExtras(tenantId: string, from: string, to: string, cfg: MarketingConfig, filters: Filters) {
    const range = { gte: new Date(`${from}T00:00:00Z`), lte: new Date(`${to}T00:00:00Z`) }
    const camp = filters.campaignId && filters.campaignId !== '-' ? { campaignId: filters.campaignId } : {}
    const wantGoogle = !filters.platform || filters.platform === 'google'
    const wantPaid = !filters.platform || filters.platform === 'meta' || filters.platform === 'tiktok'
    const [terms, ads] = await Promise.all([
      wantGoogle
        ? this.prisma.googleAdsSearchTermDay.groupBy({ by: ['term'], where: { tenantId, date: range, ...camp }, _sum: { cost: true, clicks: true, impressions: true, conversions: true }, orderBy: { _sum: { cost: 'desc' } }, take: 2000 })
        : Promise.resolve([]),
      wantPaid
        ? this.prisma.mktAdDay.findMany({ where: { tenantId, level: 'ad', ...(filters.platform ? { platform: filters.platform } : {}), date: { gte: new Date(Date.parse(`${to}T00:00:00Z`) - 14 * 86_400_000), lte: range.lte }, ...camp } })
        : Promise.resolve([]),
    ])
    const summary = terms.map((t) => ({ term: t.term, campaignIds: [], cost: Number(t._sum.cost ?? 0), clicks: Number(t._sum.clicks ?? 0), impressions: Number(t._sum.impressions ?? 0), conversions: Number(t._sum.conversions ?? 0) }))
    const total = summary.reduce((a, t) => a + t.cost, 0)
    const sug = negativeSuggestions(summary, cfg.negativeWords ?? DEFAULT_ALERT_WORDS, { minCost: Math.max(20, total * 0.01), minClicks: 5 })
    const tired = fatigue(
      ads.map((r) => ({ entityId: r.entityId, name: r.name, campaignId: r.campaignId, campaignName: r.campaignName, parentId: r.parentId, objective: r.objective, date: r.date.toISOString().slice(0, 10), spend: Number(r.spend), impressions: r.impressions, reach: r.reach, clicks: r.clicks, leads: r.leads, conversations: r.conversations, conversions: Number(r.conversions), videoViews: r.videoViews })),
      to,
    )
    return {
      negativeTerms: sug.length ? { count: sug.length, cost: Math.round(sug.reduce((a, t) => a + t.cost, 0) * 100) / 100, examples: sug.map((t) => t.term) } : undefined,
      fatigued: tired,
    }
  }

  /**
   * Loja virtual (pedidos da Magazord): vendas pagas, ticket, pendentes e cancelados, valor por canal de venda e
   * produtos mais vendidos. Compara com o período anterior do mesmo tamanho.
   */
  async store(tenantId: string, q: { from?: string; to?: string }) {
    const p = periods(q.from, q.to)
    const T = tenantId
    const totals = async (start: Date, end: Date) => {
      const rows = await this.prisma.ecommerceOrder.groupBy({ by: ['statusGroup'], where: { tenantId: T, orderedAt: { gte: start, lt: end } }, _count: { _all: true }, _sum: { total: true } })
      const g = (k: string) => rows.find((r) => r.statusGroup === k)
      const orders = g('pago')?._count._all ?? 0
      const revenue = Math.round(Number(g('pago')?._sum.total ?? 0) * 100) / 100
      return { orders, revenue, ticket: orders ? Math.round((revenue / orders) * 100) / 100 : null, pending: g('pendente')?._count._all ?? 0, canceled: g('cancelado')?._count._all ?? 0 }
    }
    const [now, before, channels, products, coverage] = await Promise.all([
      totals(p.start, p.end),
      totals(p.prevStart, p.prevEnd),
      this.prisma.ecommerceOrder.groupBy({ by: ['channel'], where: { tenantId: T, statusGroup: 'pago', orderedAt: { gte: p.start, lt: p.end } }, _count: { _all: true }, _sum: { total: true } }),
      this.prisma.$queryRaw<{ name: string; sku: string | null; quantity: bigint; revenue: Prisma.Decimal; orders: bigint }[]>`
        SELECT max(i.name) AS name, i.sku, sum(i.quantity) AS quantity, sum(i.total) AS revenue, count(DISTINCT i."orderId") AS orders
        FROM ecommerce_order_items i JOIN ecommerce_orders o ON o.id = i."orderId"
        WHERE o."tenantId" = ${T}::uuid AND o."statusGroup" = 'pago' AND o."orderedAt" >= ${p.start} AND o."orderedAt" < ${p.end}
        GROUP BY COALESCE(i.sku, i.name), i.sku
        ORDER BY sum(i.total) DESC LIMIT 15`,
      this.prisma.ecommerceOrder.count({ where: { tenantId: T, orderedAt: { gte: p.start, lt: p.end }, itemsAt: null } }),
    ])
    const delta = (a: number | null, b: number | null) => (a === null || b === null || b === 0 ? null : Math.round(((a - b) / b) * 1000) / 10)
    return {
      period: { from: p.from, to: p.to },
      now,
      before,
      deltas: { orders: delta(now.orders, before.orders), revenue: delta(now.revenue, before.revenue), ticket: delta(now.ticket, before.ticket) },
      channels: channels
        .map((c) => ({ name: c.channel ?? 'Sem canal informado', orders: c._count._all, revenue: Math.round(Number(c._sum.total ?? 0) * 100) / 100 }))
        .map((c) => ({ ...c, share: now.revenue ? Math.round((c.revenue / now.revenue) * 1000) / 10 : null }))
        .sort((a, b) => b.revenue - a.revenue),
      products: products.map((r) => ({ name: r.name, sku: r.sku, quantity: Number(r.quantity), orders: Number(r.orders), revenue: Math.round(Number(r.revenue) * 100) / 100 })),
      /** Pedidos do período ainda sem os itens buscados na Magazord (os mais vendidos ficam incompletos). */
      pendingItems: coverage,
    }
  }

  /** E-mail marketing do período (dados do próprio CRM): envio, abertura registrada, clique e descadastro por campanha. */
  /**
   * Vendas em tempo real (hoje e ontem): atendimentos que viraram venda (hora em que a venda foi marcada no histórico,
   * ou a criação quando já nasceu vendido) e pedidos pagos da loja (e-commerce e marketplace pelo canal).
   */
  async live(tenantId: string, q: { origin?: string }) {
    const origin: MapOrigin = (MAP_ORIGINS as readonly string[]).includes(q.origin ?? '') ? (q.origin as MapOrigin) : 'tudo'
    const now = Date.now()
    const since = dayStart(localDay(new Date(now - 24 * 3_600_000)))
    const [records, orders] = await Promise.all([
      origin === 'tudo' || origin === 'atendimento'
        ? this.prisma.$queryRaw<{ name: string; city: string | null; state: string | null; value: unknown; seller: string | null; at: Date }[]>`
            SELECT r.name, r.city, r.state, r."saleValue" AS value, s.name AS seller, coalesce(h.at, r."createdAt") AS at
            FROM service_records r
            LEFT JOIN sellers s ON s.id = r."sellerId"
            LEFT JOIN LATERAL (SELECT max(x."createdAt") AS at FROM service_record_history x WHERE x."recordId" = r.id AND x.changes -> 'saleStatus' ->> 'para' = 'SIM') h ON true
            WHERE r."tenantId" = ${tenantId}::uuid AND r."deletedAt" IS NULL AND r.kind = 'PRE_VENDAS' AND r."saleStatus" = 'SIM'
              AND coalesce(h.at, r."createdAt") >= ${since}
            ORDER BY at DESC LIMIT 2000`
        : [],
      origin === 'atendimento'
        ? []
        : this.prisma.ecommerceOrder.findMany({ where: { tenantId, statusGroup: 'pago', orderedAt: { gte: since } }, orderBy: { orderedAt: 'desc' }, take: 2000, select: { code: true, total: true, channel: true, orderedAt: true, state: true, city: true, lead: { select: { name: true, city: true, state: true } } } }),
    ])
    const sales: LiveSale[] = [
      ...records.map((r) => ({ source: 'atendimento' as const, at: new Date(r.at), value: Number(r.value ?? 0), title: r.name, city: r.city, state: r.state, who: r.seller })),
      ...orders.map((o) => ({ source: orderSource(o.channel), at: o.orderedAt, value: Number(o.total), title: o.lead?.name ? `${o.lead.name} · pedido ${o.code}` : `Pedido ${o.code}`, city: o.state ? o.city : (o.lead?.city ?? null), state: o.state ?? o.lead?.state ?? null, who: o.channel })),
    ]
    return { origin, ...buildLive(sales, origin, now) }
  }

  /** Comparativo mensal do Dashboard executivo: mês anterior x mês em andamento e a projeção, por canal ou no total. */
  async comparison(tenantId: string, q: { origin?: string }, now = new Date()) {
    const channel: MapOrigin = (MAP_ORIGINS as readonly string[]).includes(q.origin ?? '') ? (q.origin as MapOrigin) : 'tudo'
    const { start, end } = comparisonRange(now)
    const [records, orders] = await Promise.all([
      this.prisma.serviceRecord.findMany({ where: { tenantId, deletedAt: null, kind: 'PRE_VENDAS', saleStatus: 'SIM', leadAt: { gte: start, lt: end } }, select: { leadAt: true, saleValue: true } }),
      this.prisma.ecommerceOrder.findMany({ where: { tenantId, statusGroup: 'pago', orderedAt: { gte: start, lt: end } }, select: { orderedAt: true, total: true, channel: true } }),
    ])
    const rows: SaleRow[] = [
      ...records.map((r) => ({ source: 'atendimento' as const, at: r.leadAt, value: Number(r.saleValue ?? 0) })),
      ...orders.map((o) => ({ source: orderSource(o.channel), at: o.orderedAt, value: Number(o.total) })),
    ]
    return buildComparison(rows, channel, now)
  }

  /** Mapa de vendas do Dashboard executivo: atendimentos do Pré-Vendas e pedidos pagos da loja (e-commerce e marketplace). */
  async map(tenantId: string, q: { from?: string; to?: string; origin?: string }) {
    const p = periods(q.from, q.to)
    const origin: MapOrigin = (MAP_ORIGINS as readonly string[]).includes(q.origin ?? '') ? (q.origin as MapOrigin) : 'tudo'
    const [records, orders] = await Promise.all([
      origin === 'tudo' || origin === 'atendimento'
        ? this.prisma.serviceRecord.findMany({ where: { tenantId, deletedAt: null, kind: 'PRE_VENDAS', leadAt: { gte: p.start, lt: p.end } }, select: { state: true, city: true, phone: true, saleStatus: true, saleValue: true } })
        : [],
      origin === 'atendimento'
        ? []
        : this.prisma.ecommerceOrder.findMany({ where: { tenantId, statusGroup: 'pago', orderedAt: { gte: p.start, lt: p.end } }, select: { total: true, channel: true, state: true, city: true, addressAt: true, lead: { select: { state: true, city: true, phone: true } } } }),
    ])
    const rows: MapRow[] = [
      ...records.map((r) => ({ source: 'atendimento' as const, state: r.state, city: r.city, phoneUf: ufFromPhone(normalizePhone(r.phone)), sale: r.saleStatus === 'SIM', value: r.saleStatus === 'SIM' ? Number(r.saleValue ?? 0) : 0 })),
      // Pedido: o endereço de entrega do próprio pedido; sem ele, o cadastro do cliente (ou o DDD do telefone).
      ...orders.map((o) => ({ source: orderSource(o.channel), state: o.state ?? o.lead?.state ?? null, city: o.state ? o.city : (o.lead?.city ?? null), phoneUf: ufFromPhone(normalizePhone(o.lead?.phone)), sale: true, value: Number(o.total) })),
    ]
    const mine = orders.filter((o) => origin === 'tudo' || orderSource(o.channel) === origin)
    // Sem endereço no pedido e sem cliente ligado no CRM: não há de onde tirar o estado.
    const ordersNoCustomer = mine.filter((o) => !o.state && !o.lead).length
    // Pedidos cujo endereço de entrega ainda vai ser lido na Magazord (aos poucos, depois da atualização).
    const ordersAddressPending = mine.filter((o) => !o.state && !o.addressAt).length
    return { period: { from: p.from, to: p.to }, origin, ...aggregateMap(rows, origin), ordersNoCustomer, ordersAddressPending }
  }

  async email(tenantId: string, q: { from?: string; to?: string }) {
    const p = periods(q.from, q.to)
    const T = tenantId
    const camp = await this.prisma.$queryRaw<{ id: string; name: string; subject: string; kind: string; sent: bigint; failed: bigint; opened: bigint; clicked: bigint; unsub: bigint; first: Date | null }[]>`
      SELECT c.id, c.name, c.subject, c.kind,
        count(*) FILTER (WHERE er.status = 'ENVIADO') AS sent,
        count(*) FILTER (WHERE er.status = 'ERRO') AS failed,
        count(er."openedAt") AS opened, count(er."clickedAt") AS clicked, count(er."unsubscribedAt") AS unsub, min(er."sentAt") AS first
      FROM email_recipients er JOIN email_campaigns c ON c.id = er."campaignId"
      WHERE c."tenantId" = ${T}::uuid AND ((er."sentAt" >= ${p.start} AND er."sentAt" < ${p.end}) OR (er."failedAt" >= ${p.start} AND er."failedAt" < ${p.end}))
      GROUP BY c.id, c.name, c.subject, c.kind ORDER BY first DESC NULLS LAST LIMIT 200`
    // Vendas de quem clicou: pedido da loja ou venda no Pré-Vendas do mesmo lead em até 7 dias depois do clique.
    const sales = await this.prisma.$queryRaw<{ campaignId: string; orders: bigint; revenue: unknown }[]>`
      WITH clicks AS (
        SELECT er."campaignId", er."leadId", min(er."clickedAt") AS at FROM email_recipients er JOIN email_campaigns c ON c.id = er."campaignId"
        WHERE c."tenantId" = ${T}::uuid AND er."clickedAt" >= ${p.start} AND er."clickedAt" < ${p.end} GROUP BY 1, 2
      )
      SELECT k."campaignId", count(*) AS orders, coalesce(sum(v.value), 0) AS revenue FROM clicks k
      JOIN LATERAL (
        SELECT o.total AS value FROM ecommerce_orders o WHERE o."tenantId" = ${T}::uuid AND o."leadId" = k."leadId" AND o."orderedAt" >= k.at AND o."orderedAt" < k.at + interval '7 days'
        UNION ALL
        SELECT r."saleValue" FROM service_records r WHERE r."tenantId" = ${T}::uuid AND r."leadId" = k."leadId" AND r."deletedAt" IS NULL AND r."saleStatus" = 'SIM' AND r."leadAt" >= k.at AND r."leadAt" < k.at + interval '7 days'
      ) v ON true
      GROUP BY 1`
    const salesBy = new Map(sales.map((s) => [s.campaignId, { orders: Number(s.orders), revenue: Number(s.revenue ?? 0) }]))
    const campaigns = camp.map((c) => {
      const sent = Number(c.sent)
      const s = salesBy.get(c.id) ?? { orders: 0, revenue: 0 }
      const rate = (x: bigint) => (sent > 0 ? Math.round((Number(x) / sent) * 1000) / 10 : null)
      return { id: c.id, name: c.name, subject: c.subject, kind: c.kind, firstSent: c.first, sent, failed: Number(c.failed), opened: Number(c.opened), clicked: Number(c.clicked), unsubscribed: Number(c.unsub), openRate: rate(c.opened), clickRate: rate(c.clicked), unsubRate: rate(c.unsub), ...s }
    })
    const sum = (k: 'sent' | 'failed' | 'opened' | 'clicked' | 'unsubscribed' | 'orders' | 'revenue') => campaigns.reduce((a, c) => a + c[k], 0)
    const sent = sum('sent')
    const r = (x: number) => (sent > 0 ? Math.round((x / sent) * 1000) / 10 : null)
    return {
      period: { from: p.from, to: p.to },
      totals: { sent, failed: sum('failed'), opened: sum('opened'), clicked: sum('clicked'), unsubscribed: sum('unsubscribed'), orders: sum('orders'), revenue: Math.round(sum('revenue') * 100) / 100, openRate: r(sum('opened')), clickRate: r(sum('clicked')), unsubRate: r(sum('unsubscribed')) },
      campaigns,
    }
  }

  /** Saúde das integrações: o que está conectado, quando atualizou e o que falta. */
  async health(tenantId: string) {
    const T = tenantId
    const [costSync, script, ads, ga4, magazord, magState, meta, integ, lastRecord, lastEmail, sync, detail] = await Promise.all([
      this.settings.get<{ syncedAt?: string }>(T, 'google_ads_custos', {}),
      this.settings.get<ScriptState>(T, SCRIPT_KEY, {}),
      this.settings.get<GoogleAdsSettings>(T, 'google_ads', DEFAULT_GOOGLE_ADS),
      this.settings.get<Ga4Settings>(T, 'ga4', DEFAULT_GA4),
      this.settings.get<{ enabled?: boolean }>(T, 'magazord', {}),
      this.settings.get<{ lastOkAt?: string | null; lastError?: string | null }>(T, 'magazord_state', {}),
      this.settings.get<{ enabled?: boolean }>(T, 'meta_lead_ads', {}),
      this.integrations(T),
      this.prisma.serviceRecord.findFirst({ where: { tenantId: T, kind: 'PRE_VENDAS', deletedAt: null }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } }),
      this.prisma.emailCampaign.findFirst({ where: { tenantId: T, startedAt: { not: null } }, orderBy: { startedAt: 'desc' }, select: { startedAt: true } }),
      this.settings.get<SyncStates>(T, SYNC_KEY, {}),
      this.settings.get<{ syncedAt?: string }>(T, 'google_ads_detalhes', {}),
    ])
    const [ml, mlSync, merchant, assistInt, assistState, posting, smtp, adsSync, numbers, competitors, sefaz] = await Promise.all([
      this.settings.get<MlConfig>(T, ML_CONFIG_KEY, DEFAULT_ML),
      this.settings.get<MlSyncState>(T, ML_SYNC_KEY, {}),
      this.settings.get<MerchantFreteConfig>(T, MERCHANT_KEY, DEFAULT_MERCHANT_FRETE),
      this.settings.get<Partial<AssistIntegration>>(T, ASSIST_INTEGRATION_KEY, {}),
      this.settings.get<AssistState>(T, ASSIST_STATE_KEY, {}),
      this.settings.get<{ accounts?: { network: string; name: string }[] }>(T, POSTAGENS_ACCOUNTS_KEY, {}),
      this.settings.get<SmtpSettings>(T, 'smtp', DEFAULT_SMTP),
      this.settings.get<{ lastAutoAt?: string; lastManualAt?: string; pausedReason?: string | null }>(T, 'google_ads_sync', {}),
      this.prisma.whatsappNumber.findMany({ where: { tenantId: T, deletedAt: null }, select: { name: true, status: true, statusReason: true, lastEventAt: true } }),
      this.prisma.mlCompetitor.findMany({ where: { tenantId: T }, select: { lastSyncAt: true, lastError: true } }),
      this.prisma.freightSefazConfig.findMany({ where: { tenantId: T }, select: { lastRunAt: true, lastStatus: true, lastMessage: true, certValidTo: true, intervalHours: true } }),
    ])
    const latest = (dates: (Date | string | null | undefined)[]) => {
      const t = dates.map((d) => (d ? new Date(d).getTime() : 0)).filter((x) => x > 0)
      return t.length ? new Date(Math.max(...t)).toISOString() : null
    }
    const c = { ...DEFAULT_INTEGRATIONS, ...integ }
    const stale = (iso: string | null | undefined, hours: number) => !iso || Date.now() - Date.parse(iso) > hours * 3_600_000
    type Status = 'ok' | 'atencao' | 'erro' | 'desligado'
    const src = (key: string, name: string, status: Status, lastAt: string | null | undefined, detail: string, metrics: string) => ({ key, name, status, lastAt: lastAt ?? null, detail, metrics })
    const tested = (t: ConnectionTest | null, enabled: boolean): Status => (!enabled ? 'desligado' : t?.ok ? 'ok' : t ? 'erro' : 'atencao')
    /** Integração sincronizada: ok quando a última sincronização deu certo e é recente; erro quando falhou. */
    const synced = (key: IntegrationKey, enabled: boolean, hours: number): { status: Status; at: string | null | undefined; detail: string | null } => {
      const st = sync[key]
      if (!enabled) return { status: 'desligado', at: st?.lastOkAt, detail: null }
      if (st?.lastError) return { status: 'erro', at: st.lastOkAt, detail: `Última sincronização falhou: ${st.lastError}` }
      if (!st?.lastOkAt) return { status: 'atencao', at: null, detail: 'Ligado; a primeira sincronização roda em até 30 minutos (ou clique em Sincronizar agora).' }
      return { status: stale(st.lastOkAt, hours) ? 'atencao' : 'ok', at: st.lastOkAt, detail: `${st.rows ?? 0} linha(s) na última sincronização.` }
    }
    const metaAds = synced('metaAds', c.metaAds.enabled, 12)
    const metaOrg = synced('metaOrganic', c.metaOrganic.enabled, 24)
    const tiktok = synced('tiktok', c.tiktok.enabled, 12)
    const sc = synced('searchConsole', c.searchConsole.enabled, 48)
    return {
      sources: [
        src('crm', 'Pré-Vendas (CRM)', 'ok', lastRecord?.createdAt.toISOString(), 'Fonte da verdade comercial: leads, atendimento, vendas e faturamento (valor da venda do Pré-Vendas).', 'Leads, atendimento, oportunidades, vendas, faturamento'),
        src('google_ads_custo', 'Google Ads: investimento (script)', costSync.syncedAt ? (stale(costSync.syncedAt, 36) ? 'erro' : 'ok') : 'atencao', costSync.syncedAt, script.lastError ? `Último envio recusado: ${script.lastError}` : script.lastCallAt ? `Último contato do script: ${new Date(script.lastCallAt).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}.` : 'Cole o script de Configurações › Google Ads e programe para rodar.', 'Investimento, cliques, impressões e conversões por campanha e palavra-chave'),
        src('google_ads_detalhe', 'Google Ads: detalhes (script ampliado)', detail.syncedAt ? (stale(detail.syncedAt, 36) ? 'atencao' : 'ok') : 'atencao', detail.syncedAt, detail.syncedAt ? 'Termos de pesquisa, dispositivo, rede, região, anúncios e páginas de destino.' : 'Cole o script novo de Configurações › Google Ads para trazer os detalhes.', 'Termos de pesquisa, dispositivo, rede, região, anúncios, grupos, páginas de destino e tipo de campanha'),
        src('google_ads_conv', 'Google Ads: conversões enviadas', !ads.enabled ? 'desligado' : adsSync.pausedReason ? 'atencao' : 'ok', latest([adsSync.lastAutoAt, adsSync.lastManualAt]), !ads.enabled ? 'Desligado em Configurações › Google Ads.' : adsSync.pausedReason ? `O Google pediu para esperar: ${adsSync.pausedReason}` : 'Vendas, perdas e retornos do Pré-Vendas voltam para o Google a cada 2 horas.', 'Conversões offline'),
        src('ga4', 'Google Analytics 4', ga4.enabled ? 'ok' : 'desligado', null, ga4.enabled ? 'Relatórios de tráfego do site, consultados na hora no Google (não há sincronização).' : 'Desligado em Configurações › Google Analytics.', 'Sessões, usuários, origem/mídia, páginas'),
        src('magazord', 'Loja virtual (Magazord)', !magazord.enabled ? 'desligado' : magState.lastError ? 'erro' : stale(magState.lastOkAt, 24) ? 'atencao' : 'ok', magState.lastOkAt, magState.lastError ? `Erro: ${magState.lastError}` : 'Pedidos, carrinhos e catálogo.', 'Pedidos, carrinhos, produtos'),
        src('meta_leads', 'Meta Lead Ads (formulários)', meta.enabled ? 'ok' : 'desligado', null, meta.enabled ? 'Leads dos formulários do Facebook/Instagram entram no CRM.' : 'Desligado em Configurações › Meta Lead Ads.', 'Leads de formulário'),
        src('meta_ads', 'Meta Ads (investimento)', metaAds.status, metaAds.at, metaAds.detail ?? c.metaAds.lastTest?.message ?? 'Conta pronta para configurar em Configurações › Marketing Inteligente.', 'Investimento, alcance, frequência, cliques, leads e conversas por campanha e anúncio'),
        src('meta_organico', 'Instagram e Facebook orgânicos', metaOrg.status, metaOrg.at, metaOrg.detail ?? c.metaOrganic.lastTest?.message ?? 'Pronto para configurar em Configurações › Marketing Inteligente.', 'Seguidores, alcance, engajamento e publicações'),
        src('tiktok', 'TikTok Ads', tiktok.status, tiktok.at, tiktok.detail ?? c.tiktok.lastTest?.message ?? 'Pronto para configurar em Configurações › Marketing Inteligente.', 'Investimento, impressões, cliques, vídeo e conversões'),
        src('search_console', 'Google Search Console', sc.status, sc.at, sc.detail ?? c.searchConsole.lastTest?.message ?? 'Pronto para configurar em Configurações › Marketing Inteligente.', 'Cliques e impressões orgânicas, CTR, posição, consultas e páginas'),
        src('email', 'E-mail marketing (CRM)', smtp.host ? 'ok' : 'atencao', lastEmail?.startedAt?.toISOString(), smtp.host ? 'Envios, aberturas registradas, cliques e descadastros das campanhas do CRM.' : 'Configure o servidor de e-mail (SMTP) em Configurações › Servidor de e-mail (SMTP) para enviar campanhas.', 'Envios, aberturas, cliques, descadastros, vendas de quem clicou'),
        whatsappSource(numbers, src),
        src(
          'mercado_livre_ads',
          'Mercado Livre Ads',
          ml.status === 'DESCONECTADO' ? 'desligado' : ml.status === 'ERRO' || mlSync.lastError ? 'erro' : stale(mlSync.lastOkAt, 30) ? 'atencao' : 'ok',
          mlSync.lastOkAt,
          ml.status === 'DESCONECTADO' ? 'Conecte a conta em Marketplaces › Mercado Livre Ads.' : ml.lastError || mlSync.lastError ? `Erro: ${ml.lastError || mlSync.lastError}` : `Conta ${ml.nickname ?? ''} conectada.${mlSync.rows != null ? ` ${mlSync.rows} linha(s) na última sincronização.` : ''}`.replace('  ', ' '),
          'Investimento, vendas e ACOS do Product Ads e Display Ads',
        ),
        assistSource({ ...INTEGRATION_DEFAULTS, ...assistInt }, assistState, src, stale),
        src(
          'ml_concorrentes',
          'Concorrentes do Mercado Livre',
          !competitors.length ? 'desligado' : competitors.some((c) => c.lastError) ? 'atencao' : stale(latest(competitors.map((c) => c.lastSyncAt)), 48) ? 'atencao' : 'ok',
          latest(competitors.map((c) => c.lastSyncAt)),
          !competitors.length
            ? 'Nenhum concorrente cadastrado em Marketplaces › Concorrentes.'
            : `${competitors.length} concorrente(s) acompanhado(s)${competitors.filter((c) => c.lastError).length ? `; ${competitors.filter((c) => c.lastError).length} com erro na última leitura` : ''}.`,
          'Preços e anúncios dos concorrentes por código',
        ),
        src(
          'google_shopping_frete',
          'Frete no Google Shopping',
          !merchant.merchantId ? 'desligado' : merchant.lastError ? 'erro' : !merchant.preparedAt ? 'atencao' : !merchant.enabled ? 'desligado' : stale(merchant.lastRunAt, 36) ? 'atencao' : 'ok',
          merchant.lastRunAt,
          !merchant.merchantId
            ? 'Configure em Resultados de Marketing › Frete no Google Shopping.'
            : merchant.lastError
              ? `Erro: ${merchant.lastError}`
              : !merchant.preparedAt
                ? 'Falta clicar em Preparar a conta.'
                : merchant.enabled
                  ? 'O frete por estado vai para o Merchant Center toda noite.'
                  : 'Conta preparada; a atualização de toda noite está desligada.',
          'Frete por estado dos produtos no Google Shopping',
        ),
        sefazSource(sefaz, src),
        src(
          'postagens',
          'Postagens (Instagram e Facebook)',
          posting.accounts?.length ? 'ok' : 'desligado',
          null,
          posting.accounts?.length ? `${posting.accounts.length} conta(s) conectada(s) para publicar: ${posting.accounts.map((a) => a.name).slice(0, 4).join(', ')}${posting.accounts.length > 4 ? '...' : ''}.` : 'Conecte as contas em Marketing › Postagens.',
          'Publicação e agendamento de posts',
        ),
      ].map((x) => ({ ...x, group: GROUP_OF[x.key] ?? 'Outras' })),
      groups: GROUPS,
    }
  }
}

type HealthStatus = 'ok' | 'atencao' | 'erro' | 'desligado'
type SrcFn = (key: string, name: string, status: HealthStatus, lastAt: string | null | undefined, detail: string, metrics: string) => { key: string; name: string; status: HealthStatus; lastAt: string | null; detail: string; metrics: string }

const GROUPS = ['Atendimento e vendas', 'Loja e marketplaces', 'Anúncios', 'Site e redes sociais', 'Fretes']
const GROUP_OF: Record<string, string> = {
  crm: 'Atendimento e vendas',
  whatsapp: 'Atendimento e vendas',
  email: 'Atendimento e vendas',
  magazord: 'Loja e marketplaces',
  mercado_livre_ads: 'Loja e marketplaces',
  assistente_ml: 'Loja e marketplaces',
  ml_concorrentes: 'Loja e marketplaces',
  google_shopping_frete: 'Loja e marketplaces',
  google_ads_custo: 'Anúncios',
  google_ads_detalhe: 'Anúncios',
  google_ads_conv: 'Anúncios',
  meta_leads: 'Anúncios',
  meta_ads: 'Anúncios',
  tiktok: 'Anúncios',
  ga4: 'Site e redes sociais',
  search_console: 'Site e redes sociais',
  meta_organico: 'Site e redes sociais',
  postagens: 'Site e redes sociais',
  sefaz_cte: 'Fretes',
}

function whatsappSource(numbers: { name: string; status: string; statusReason: string | null; lastEventAt: Date | null }[], src: SrcFn) {
  if (!numbers.length) return src('whatsapp', 'WhatsApp', 'desligado', null, 'Nenhum número cadastrado em Configurações › Números de WhatsApp.', 'Conversas, mensagens e atendimentos')
  const off = numbers.filter((n) => n.status !== 'CONECTADO')
  const deaf = numbers.filter((n) => n.status === 'CONECTADO' && n.statusReason?.startsWith('Pode estar sem receber'))
  const status: HealthStatus = off.length ? 'erro' : deaf.length ? 'atencao' : 'ok'
  const last = numbers.map((n) => n.lastEventAt?.getTime() ?? 0).reduce((a, b) => Math.max(a, b), 0)
  const detail = off.length
    ? `Desconectado: ${off.map((n) => n.name).join(', ')}. Gere o QR Code em Configurações › Números de WhatsApp.`
    : deaf.length
      ? `Pode estar sem receber: ${deaf.map((n) => n.name).join(', ')}. Gere o QR Code de novo se continuar.`
      : `${numbers.length} número(s) conectado(s).`
  return src('whatsapp', 'WhatsApp', status, last ? new Date(last).toISOString() : null, detail, 'Conversas, mensagens e atendimentos')
}

function assistSource(cfg: AssistIntegration, st: AssistState, src: SrcFn, stale: (iso: string | null | undefined, hours: number) => boolean) {
  const last = st.lastWebhookAt && (!st.lastQuestionsSyncAt || st.lastWebhookAt > st.lastQuestionsSyncAt) ? st.lastWebhookAt : st.lastQuestionsSyncAt
  if (!cfg.active) return src('assistente_ml', 'Assistente ML (perguntas)', 'desligado', last, 'O CRM ainda não assumiu as perguntas do Mercado Livre (Configurações › Assistente ML: integração).', 'Perguntas, respostas e vendas do Mercado Livre')
  const recentError = st.lastError && st.lastErrorAt && !stale(st.lastErrorAt, 6)
  const status: HealthStatus = recentError || st.ordersError ? 'atencao' : stale(last, 6) ? 'atencao' : 'ok'
  const detail = recentError ? `Último erro: ${st.lastError}` : st.ordersError ? `Vendas: ${st.ordersError}` : 'Lê as perguntas, responde e busca as vendas.'
  return src('assistente_ml', 'Assistente ML (perguntas)', status, last, detail, 'Perguntas, respostas e vendas do Mercado Livre')
}

function sefazSource(rows: { lastRunAt: Date | null; lastStatus: string | null; lastMessage: string | null; certValidTo: Date | null; intervalHours: number }[], src: SrcFn) {
  const name = 'SEFAZ: CT-e dos fretes'
  const metrics = 'CT-e emitidos contra a empresa, para a conciliação dos fretes'
  if (!rows.length) return src('sefaz_cte', name, 'desligado', null, 'Configure o certificado A1 em Logística e Fretes › Filiais e integrações › SEFAZ.', metrics)
  const now = Date.now()
  const expired = rows.filter((r) => r.certValidTo && r.certValidTo.getTime() < now)
  const expiring = rows.filter((r) => r.certValidTo && r.certValidTo.getTime() >= now && r.certValidTo.getTime() < now + 30 * 86_400_000)
  const failed = rows.filter((r) => r.lastStatus && r.lastStatus === 'ERRO')
  const last = rows.map((r) => r.lastRunAt?.getTime() ?? 0).reduce((a, b) => Math.max(a, b), 0)
  const status: HealthStatus = expired.length || failed.length ? 'erro' : expiring.length ? 'atencao' : 'ok'
  const detail = expired.length
    ? 'Certificado A1 vencido: envie o novo em Logística e Fretes › Filiais e integrações › SEFAZ.'
    : failed.length
      ? `Última captura com erro: ${failed[0]!.lastMessage ?? failed[0]!.lastStatus}`
      : expiring.length
        ? `Certificado A1 vence em ${expiring[0]!.certValidTo!.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })}: providencie o novo.`
        : `${rows.length} CNPJ(s) com captura ${rows.some((r) => r.intervalHours > 0) ? 'automática' : 'manual'}.`
  return src('sefaz_cte', name, status, last ? new Date(last).toISOString() : null, detail, metrics)
}
