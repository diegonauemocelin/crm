import { Injectable, Logger } from '@nestjs/common'
import { GEMINI_MODELS, SECRET_KEY } from '../assistente/constantes'
import { decrypt } from '../common/crypto'
import { geminiKeyError, geminiModelsFor } from '../mercado/gemini-modelos'
import { PrismaService } from '../prisma/prisma.service'
import { SettingsService } from '../settings/settings.service'
import { type AdHistory, type AdsPlan, aiPrompt, applyAi, basePlan, parseAiJson, type PlanPeriod } from './ads-plano'
import { MARKETPLACE, todayBr } from './mercadolivre'

const GEMINI_API = 'https://generativelanguage.googleapis.com/v1beta/models'
const DAY = 86_400_000
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10)
const n = (v: unknown) => Number(v ?? 0) || 0

/**
 * Planejamento de campanhas do Mercado Livre Ads: histórico por anúncio (Product Ads) → plano base pela regra fixa →
 * refinamento pelo Gemini (validado aqui). Só leitura: nada é criado nem alterado no Mercado Livre.
 */
@Injectable()
export class AdsPlanoService {
  private readonly logger = new Logger('MlAdsPlano')

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
  ) {}

  /** Chave do Gemini: a do Assistente ML ou, se não houver, a do e-mail marketing. */
  private async key(tenantId: string) {
    let enc = (await this.settings.get<{ enc?: string }>(tenantId, SECRET_KEY('gemini'), {})).enc
    if (!enc) enc = (await this.settings.get<{ apiKeyEnc?: string | null }>(tenantId, 'email_ia', {})).apiKeyEnc ?? undefined
    if (!enc) return null
    try {
      return decrypt(enc)
    } catch {
      return null
    }
  }

  private async gemini(apiKey: string, prompt: string) {
    let last = ''
    for (const model of await geminiModelsFor(apiKey, GEMINI_MODELS)) {
      const res = await fetch(`${GEMINI_API}/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { temperature: 0.2, maxOutputTokens: 8192, responseMimeType: 'application/json' } }),
        signal: AbortSignal.timeout(2 * 60_000),
      }).catch((e: unknown) => {
        last = (e as Error).message
        return null
      })
      if (!res) continue
      const data = (await res.json().catch(() => ({}))) as { error?: { message?: string }; candidates?: { content?: { parts?: { text?: string }[] } }[] }
      if (!res.ok) {
        last = data.error?.message ?? `HTTP ${res.status}`
        if (geminiKeyError(res.status, last)) break
        continue
      }
      return (data.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? '').join('')
    }
    throw new Error(last || 'o Gemini não respondeu')
  }

  /** Somas por anúncio nos últimos N dias (até ontem), com as duas metades do período para a tendência. */
  private async history(tenantId: string, days: PlanPeriod) {
    const toMs = Date.parse(`${todayBr()}T00:00:00Z`) - DAY
    const fromMs = toMs - (days - 1) * DAY
    const midMs = fromMs + Math.floor(days / 2) * DAY
    const where = { tenantId, marketplace: MARKETPLACE, product: 'product_ads', level: 'ad' }
    const sum = { cost: true, revenue: true, clicks: true, impressions: true, units: true } as const
    const [all, first] = await Promise.all([
      this.prisma.marketplaceAdDay.groupBy({ by: ['entityId'], where: { ...where, date: { gte: new Date(fromMs), lte: new Date(toMs) } }, _sum: sum }),
      this.prisma.marketplaceAdDay.groupBy({ by: ['entityId'], where: { ...where, date: { gte: new Date(fromMs), lt: new Date(midMs) } }, _sum: { revenue: true } }),
    ])
    const ads = await this.prisma.marketplaceAd.findMany({ where: { tenantId, marketplace: MARKETPLACE, adId: { in: all.map((a) => a.entityId) } } })
    const campaigns = await this.prisma.marketplaceCampaign.findMany({ where: { tenantId, marketplace: MARKETPLACE, product: 'product_ads' }, select: { campaignId: true, name: true } })
    const campaignName = new Map(campaigns.map((c) => [c.campaignId, c.name]))
    const info = new Map(ads.map((a) => [a.adId, a]))
    const firstBy = new Map(first.map((f) => [f.entityId, n(f._sum.revenue)]))
    const rows: AdHistory[] = all.map((r) => {
      const a = info.get(r.entityId)
      const revenue = n(r._sum.revenue)
      const revenueFirst = firstBy.get(r.entityId) ?? 0
      return {
        id: r.entityId,
        title: a?.title ?? `Anúncio ${r.entityId}`,
        itemId: a?.externalId ?? null,
        campaign: a?.campaignId ? (campaignName.get(a.campaignId) ?? null) : null,
        cost: n(r._sum.cost),
        revenue,
        clicks: n(r._sum.clicks),
        impressions: n(r._sum.impressions),
        units: n(r._sum.units),
        revenueFirst,
        revenueSecond: Math.max(0, revenue - revenueFirst),
      }
    })
    return { rows, from: iso(fromMs), to: iso(toMs) }
  }

  async plan(tenantId: string, days: PlanPeriod, useAi: boolean): Promise<AdsPlan & { thumbnails: Record<string, string> }> {
    const h = await this.history(tenantId, days)
    const base = basePlan(h.rows, days, h.from, h.to)
    const thumbs = await this.prisma.marketplaceAd.findMany({ where: { tenantId, marketplace: MARKETPLACE, adId: { in: base.products.map((p) => p.id) }, thumbnail: { not: null } }, select: { adId: true, thumbnail: true } })
    const thumbnails = Object.fromEntries(thumbs.map((t) => [t.adId, t.thumbnail as string]))
    const out = (p: AdsPlan) => ({ ...p, thumbnails })
    if (base.totalCost <= 0) return out({ ...base, note: 'Sem investimento em Product Ads por anúncio neste período: sincronize o Mercado Livre ou escolha um período maior.' })
    if (!useAi) return out(base)
    const apiKey = await this.key(tenantId)
    if (!apiKey) return out({ ...base, note: 'Sem chave do Gemini cadastrada (Configurações): mostrando o plano pela regra fixa do CRM.' })
    try {
      const text = await this.gemini(apiKey, aiPrompt(base))
      const ai = applyAi(base, parseAiJson(text))
      if (ai) return out(ai)
      return out({ ...base, note: 'A resposta do Gemini não veio num formato válido: mostrando o plano pela regra fixa do CRM.' })
    } catch (e) {
      this.logger.warn(`Gemini no planejamento do ML Ads: ${(e as Error).message}`)
      return out({ ...base, note: 'O Gemini não respondeu agora: mostrando o plano pela regra fixa do CRM. Tente de novo em alguns minutos.' })
    }
  }
}
