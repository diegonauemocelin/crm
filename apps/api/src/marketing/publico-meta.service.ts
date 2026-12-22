import { BadRequestException, Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common'
import { AuditService } from '../audit/audit.service'
import { decrypt } from '../common/crypto'
import type { RequestCtx } from '../common/decorators'
import type { AuthUser } from '../common/types'
import { PrismaService } from '../prisma/prisma.service'
import { SettingsService } from '../settings/settings.service'
import { DEFAULT_INTEGRATIONS, GRAPH, INTEGRATIONS_KEY, type IntegrationsConfig } from './config'
import { audienceRows, cleanPublicoMeta, DEFAULT_PUBLICO_META, due, type GraphError, metaError, type PublicoMetaConfig, type PublicoMetaRun, replaceBatches } from './publico-meta'

export const PUBLICO_META_KEY = 'mkt_publico_meta'
const TICK_MS = 60 * 60_000


/**
 * Mantém um público personalizado da Meta (lista de clientes) igual à Base de leads, uma vez por dia. Só troca as
 * pessoas desse público (usersreplace); nada mais na conta de anúncios é alterado.
 */
@Injectable()
export class PublicoMetaService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(PublicoMetaService.name)
  private timer: NodeJS.Timeout | null = null
  private readonly running = new Set<string>()
  fetcher: typeof fetch = (...a) => fetch(...a)

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
  ) {}

  onApplicationBootstrap() {
    this.timer = setInterval(() => void this.tick(), TICK_MS)
    this.timer.unref()
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer)
  }

  config(tenantId: string) {
    return this.settings.get<PublicoMetaConfig>(tenantId, PUBLICO_META_KEY, DEFAULT_PUBLICO_META)
  }

  private async integration(tenantId: string) {
    const c = { ...DEFAULT_INTEGRATIONS, ...(await this.settings.get<IntegrationsConfig>(tenantId, INTEGRATIONS_KEY, DEFAULT_INTEGRATIONS)) }
    return c.metaAds
  }

  /** Tela: configuração, contas de anúncio da integração e quantos leads entrariam. */
  async view(tenantId: string) {
    const [cfg, meta, leads] = await Promise.all([this.config(tenantId), this.integration(tenantId), this.prisma.lead.count({ where: this.leadWhere(tenantId) })])
    return { config: cfg, adAccountIds: meta.adAccountIds, hasToken: !!meta.tokenEnc, running: this.running.has(tenantId), leads }
  }

  async save(user: AuthUser, raw: Record<string, unknown>, ctx: RequestCtx) {
    const base = await this.config(user.tenantId)
    const next = cleanPublicoMeta(raw, base)
    if (next.enabled && (!next.adAccountId || !next.audienceId)) throw new BadRequestException('Escolha a conta de anúncio e o público antes de ligar.')
    // Trocou de público: a próxima troca vale para o público novo, sem esperar 24 horas.
    if (next.audienceId !== base.audienceId) next.lastRun = null
    await this.settings.set(user.tenantId, PUBLICO_META_KEY, next)
    await this.audit.byUser(user, ctx, 'marketing.publico_meta_updated', 'settings', PUBLICO_META_KEY, { ligado: next.enabled, publico: next.audienceName ?? next.audienceId })
    return this.view(user.tenantId)
  }

  /** Públicos de lista de clientes da conta (para escolher na tela). */
  async audiences(tenantId: string, adAccountId: string) {
    const meta = await this.integration(tenantId)
    if (!meta.tokenEnc) throw new BadRequestException('Configure o token da Meta Ads em Configurações › Marketing antes.')
    if (!meta.adAccountIds.includes(adAccountId)) throw new BadRequestException('Conta de anúncio fora da integração Meta Ads.')
    const token = decrypt(meta.tokenEnc)
    const out: { id: string; name: string; min: number | null; max: number | null }[] = []
    let next: string | null = `${GRAPH}/${adAccountId}/customaudiences?fields=id,name,subtype,approximate_count_lower_bound,approximate_count_upper_bound&limit=200`
    for (let page = 0; next && page < 10; page++) {
      type Page = { data?: { id: string; name?: string; subtype?: string; approximate_count_lower_bound?: number; approximate_count_upper_bound?: number }[]; paging?: { next?: string } }
      const body: Page = await this.graph<Page>(next, token)
      for (const a of body.data ?? []) {
        if (a.subtype !== 'CUSTOM') continue
        const n = (v: number | undefined) => (typeof v === 'number' && v >= 0 ? v : null)
        out.push({ id: a.id, name: a.name ?? a.id, min: n(a.approximate_count_lower_bound), max: n(a.approximate_count_upper_bound) })
      }
      const link: string | undefined = body.paging?.next
      next = link && link.startsWith('https://graph.facebook.com/') ? link : null
    }
    return out.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
  }

  /** "Atualizar agora". */
  async syncNow(user: AuthUser, ctx: RequestCtx) {
    const cfg = await this.config(user.tenantId)
    if (!cfg.enabled || !cfg.audienceId) throw new BadRequestException('Ligue e salve a atualização do público antes.')
    if (this.running.has(user.tenantId)) throw new BadRequestException('A atualização já está rodando. Aguarde alguns minutos.')
    await this.audit.byUser(user, ctx, 'marketing.publico_meta_sync', 'settings', PUBLICO_META_KEY, { publico: cfg.audienceName ?? cfg.audienceId })
    void this.run(user.tenantId)
    return { ok: true, message: 'Atualização iniciada. A Meta pode levar até 24 horas para refletir no público.' }
  }

  /** De hora em hora: atualiza os públicos ligados que passaram de 24 horas. */
  async tick(now = Date.now()) {
    try {
      const rows = await this.prisma.tenantSetting.findMany({ where: { key: PUBLICO_META_KEY }, select: { tenantId: true, value: true } })
      for (const r of rows) {
        const cfg = { ...DEFAULT_PUBLICO_META, ...((r.value as Partial<PublicoMetaConfig> | null) ?? {}) }
        if (due(cfg, now)) await this.run(r.tenantId)
      }
    } catch (err) {
      this.logger.error(`Público da Meta: ${(err as Error).message}`)
    }
  }

  /** Leads que entram: todos da Base de leads, menos excluídos, anonimizados e quem pediu descadastro. */
  private leadWhere(tenantId: string) {
    return { tenantId, deletedAt: null, anonymizedAt: null, emailOptOutAt: null, OR: [{ email: { not: null } }, { phone: { not: null } }] }
  }

  async run(tenantId: string): Promise<PublicoMetaRun | null> {
    if (this.running.has(tenantId)) return null
    this.running.add(tenantId)
    const finish = async (r: Omit<PublicoMetaRun, 'at'>) => {
      const cur = await this.config(tenantId)
      const lastRun = { at: new Date().toISOString(), ...r }
      await this.settings.set(tenantId, PUBLICO_META_KEY, { ...cur, lastRun })
      return lastRun
    }
    try {
      const cfg = await this.config(tenantId)
      const meta = await this.integration(tenantId)
      if (!cfg.audienceId) return null
      if (!meta.tokenEnc) return await finish({ ok: false, sent: 0, invalid: 0, message: 'Sem o token da Meta Ads (Configurações › Marketing).' })
      const leads = await this.prisma.lead.findMany({ where: this.leadWhere(tenantId), select: { name: true, email: true, phone: true, city: true, state: true, country: true } })
      const rows = audienceRows(leads)
      // Lista vazia apagaria o público inteiro: não envia.
      if (!rows.length) return await finish({ ok: false, sent: 0, invalid: 0, message: 'Nenhum lead com e-mail ou telefone válido para enviar.' })
      const token = decrypt(meta.tokenEnc)
      let invalid = 0
      for (const b of replaceBatches(rows, Date.now())) {
        const body = await this.graph<{ num_received?: number; num_invalid_entries?: number }>(`${GRAPH}/${cfg.audienceId}/usersreplace`, token, b)
        invalid += Number(body.num_invalid_entries ?? 0)
      }
      this.logger.log(`Público da Meta atualizado: ${rows.length} pessoa(s).`)
      return await finish({ ok: true, sent: rows.length, invalid, message: `${rows.length.toLocaleString('pt-BR')} pessoa(s) enviadas.` })
    } catch (err) {
      this.logger.warn(`Público da Meta: ${(err as Error).message}`)
      return await finish({ ok: false, sent: 0, invalid: 0, message: (err as Error).message.slice(0, 300) })
    } finally {
      this.running.delete(tenantId)
    }
  }

  private async graph<T>(url: string, token: string, json?: unknown): Promise<T> {
    const res = await this.fetcher(url, {
      method: json ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${token}`, ...(json ? { 'Content-Type': 'application/json' } : {}) },
      ...(json ? { body: JSON.stringify(json) } : {}),
      signal: AbortSignal.timeout(120_000),
    })
    const body = (await res.json().catch(() => ({}))) as T & GraphError
    if (!res.ok || body.error) throw new Error(metaError(body.error, res.status))
    return body
  }
}
