import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common'
import { AuditService } from '../audit/audit.service'
import { decrypt, encrypt, sha256 } from '../common/crypto'
import type { RequestCtx } from '../common/decorators'
import { type Action, can } from '../common/permissions'
import type { AuthUser } from '../common/types'
import { env } from '../config/env'
import { FilesService } from '../files/files.service'
import type { AppPushCampaign } from '../generated/prisma/client'
import { PrismaService } from '../prisma/prisma.service'
import { cleanPropertyId, DEFAULT_GA4, GA_API, GA_TOKEN_URL, type Ga4Settings, gaBody, gaError, type GaReport, gaRows, GA_SCOPE, parseKeyFile, signJwt } from '../relatorios/ga4'
import { SettingsService } from '../settings/settings.service'
import { saoPauloToUtc, scheduleError } from '../webpush/webpush'
import {
  type AppLojaSettings,
  buildSendBody,
  campaignError,
  cleanCondition,
  cleanData,
  cleanLabel,
  cleanProjectId,
  cleanRange,
  cleanTopic,
  dailySeries,
  DEFAULT_SETTINGS,
  FCM_API,
  FCM_ROLE,
  FCM_SCOPE,
  fcmError,
  keyFileProject,
  labelFromName,
  messageIdOf,
  notificationEvents,
  payloadBytes,
  SETTINGS_KEY,
  type Target,
  targetLabel,
  targetOf,
  TOPIC_PAYLOAD_MAX,
  totalsByPlatform,
} from './app-loja'

const TICK_MS = 60_000
const IMAGE_KIND = 'app-loja-image'
const IMAGE_LIMIT = 1024 * 1024
/** Números do GA4 guardados por 15 minutos (a mesma consulta não vai ao Google a cada clique). */
const NUMBERS_CACHE_MS = 15 * 60_000
/** Envio que ficou "Enviando" por mais que isto (o servidor reiniciou no meio) vira erro, sem reenviar. */
const STUCK_MS = 10 * 60_000
const fileUrl = (id: string) => `${env.appUrl}/api/files/public/${id}`

export interface ConfigBody {
  enabled: boolean
  projectId: string
  topic: string
  condition: string
  credential: 'ga4' | 'propria'
  ga4PropertyId: string
  channelId: string
  keyFile?: string
}

export interface CampaignBody {
  name: string
  title: string
  body: string
  imageFileId?: string | null
  imageUrl?: string | null
  channelId?: string | null
  sound: boolean
  ttlSeconds?: number | null
  analyticsLabel?: string | null
  data?: { key: string; value: string }[]
}

interface Credential {
  clientEmail: string
  privateKeyEnc: string
  /** De onde veio: a conta do Google Analytics ou a chave própria do Firebase. */
  source: 'ga4' | 'propria'
}

/**
 * Marketing › App da loja: números do app (GA4) e notificações pelo Firebase Cloud Messaging (HTTP v1), por tópico.
 * A conta de serviço é a do Google Analytics (padrão) ou uma chave própria. O envio é uma chamada só por campanha
 * (o Firebase espalha para quem está no tópico); por isso um envio interrompido vira erro e nunca é refeito sozinho.
 */
@Injectable()
export class AppLojaService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger('AppLoja')
  private timer: NodeJS.Timeout | null = null
  private ticking = false
  private readonly tokens = new Map<string, { token: Promise<string>; until: number }>()
  private readonly numbersCache = new Map<string, { at: number; data: unknown }>()
  /** Teste: troca a chamada ao Google. */
  fetcher: typeof fetch = (input, init) => fetch(input, init)

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly files: FilesService,
    private readonly audit: AuditService,
  ) {}

  onApplicationBootstrap() {
    this.timer = setInterval(() => void this.tick(), TICK_MS)
    this.timer.unref()
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer)
  }

  private assertCan(user: AuthUser, action: Action) {
    if (!can(user.permissions, user.role.isSystem, 'app_loja', action)) throw new ForbiddenException('Você não tem permissão para esta ação.')
  }

  // ---------- Configuração ----------

  async config(tenantId: string): Promise<AppLojaSettings> {
    return this.settings.get<AppLojaSettings>(tenantId, SETTINGS_KEY, DEFAULT_SETTINGS)
  }

  private ga4(tenantId: string) {
    return this.settings.get<Ga4Settings>(tenantId, 'ga4', DEFAULT_GA4)
  }

  /** Conta de serviço usada: a chave própria (se escolhida e enviada) ou a do Google Analytics. */
  private async credential(tenantId: string, s: AppLojaSettings): Promise<Credential | null> {
    if (s.credential === 'propria') return s.privateKeyEnc && s.clientEmail ? { clientEmail: s.clientEmail, privateKeyEnc: s.privateKeyEnc, source: 'propria' } : null
    const ga = await this.ga4(tenantId)
    return ga.privateKeyEnc && ga.clientEmail ? { clientEmail: ga.clientEmail, privateKeyEnc: ga.privateKeyEnc, source: 'ga4' } : null
  }

  /** O que a tela mostra (sem a chave privada). */
  async view(user: AuthUser) {
    this.assertCan(user, 'view')
    const s = await this.config(user.tenantId)
    const ga = await this.ga4(user.tenantId)
    const cred = await this.credential(user.tenantId, s)
    const target = targetOf(s)
    return {
      enabled: s.enabled,
      projectId: s.projectId,
      topic: s.topic,
      condition: s.condition,
      credential: s.credential,
      channelId: s.channelId,
      ga4PropertyId: s.ga4PropertyId,
      ga4SitePropertyId: ga.propertyId,
      ga4Connected: !!(ga.privateKeyEnc && ga.clientEmail),
      ownKey: !!s.privateKeyEnc,
      ownKeyEmail: s.clientEmail,
      keyProjectId: s.keyProjectId,
      serviceAccount: cred?.clientEmail ?? null,
      target: target ? targetLabel(target) : null,
      ready: !!(s.enabled && s.projectId && cred && target),
      role: FCM_ROLE,
      updatedAt: s.updatedAt,
    }
  }

  async saveConfig(user: AuthUser, d: ConfigBody, ctx: RequestCtx) {
    this.assertCan(user, 'edit')
    const current = await this.config(user.tenantId)
    const projectId = d.projectId.trim() ? cleanProjectId(d.projectId) : ''
    if (projectId === null) throw new BadRequestException('ID do projeto inválido: use o ID que aparece em Configurações do projeto › Geral (ex.: meu-projeto-123), não o nome.')
    const topic = d.topic.trim() ? cleanTopic(d.topic) : ''
    if (topic === null) throw new BadRequestException('Tópico inválido: use letras, números e - _ . ~ % (sem espaços e sem /topics/).')
    let condition = ''
    if (d.condition.trim()) {
      const c = cleanCondition(d.condition)
      if ('error' in c) throw new BadRequestException(c.error)
      condition = c.value
    }
    const ga4PropertyId = d.ga4PropertyId.trim() ? cleanPropertyId(d.ga4PropertyId) : ''
    if (ga4PropertyId === null) throw new BadRequestException('ID da propriedade do GA4 inválido: só os números (Administrador › Detalhes da propriedade).')
    const channelId = d.channelId.trim()
    if (channelId && !/^[A-Za-z0-9_.-]{1,100}$/.test(channelId)) throw new BadRequestException('Canal do Android: use letras, números, ponto, hífen ou sublinhado.')

    let clientEmail = current.clientEmail
    let privateKeyEnc = current.privateKeyEnc
    let keyProjectId = current.keyProjectId
    if (d.keyFile?.trim()) {
      // Credencial nova: só quem pode mexer nas configurações da empresa.
      if (!can(user.permissions, user.role.isSystem, 'configuracoes', 'edit')) throw new ForbiddenException('Só quem edita as Configurações pode enviar a chave da conta de serviço.')
      const parsed = parseKeyFile(d.keyFile)
      if ('error' in parsed) throw new BadRequestException(parsed.error)
      clientEmail = parsed.clientEmail
      privateKeyEnc = encrypt(parsed.privateKey)
      keyProjectId = keyFileProject(d.keyFile)
    }
    const next: AppLojaSettings = {
      enabled: d.enabled,
      projectId,
      topic,
      condition: topic ? '' : condition,
      credential: d.credential === 'propria' ? 'propria' : 'ga4',
      clientEmail,
      privateKeyEnc,
      keyProjectId,
      ga4PropertyId,
      channelId,
      updatedAt: new Date().toISOString(),
    }
    if (next.enabled && !next.projectId) throw new BadRequestException('Para ligar, informe o ID do projeto do Firebase.')
    if (next.enabled && !(await this.credential(user.tenantId, next))) {
      throw new BadRequestException(next.credential === 'propria' ? 'Envie o arquivo da chave própria antes de ligar.' : 'Conecte antes a conta de serviço em Configurações › Google Analytics (ou envie uma chave própria).')
    }
    await this.settings.set(user.tenantId, SETTINGS_KEY, next)
    this.clearCache(user.tenantId)
    await this.audit.byUser(user, ctx, 'app_loja.configurado', 'settings', SETTINGS_KEY, {
      ativo: next.enabled,
      projeto: next.projectId,
      topico: next.topic || null,
      condicao: next.condition || null,
      conta: next.credential === 'propria' ? 'própria' : 'Google Analytics',
      chaveAlterada: !!d.keyFile?.trim(),
    })
    return this.view(user)
  }

  private clearCache(tenantId: string) {
    for (const k of this.tokens.keys()) if (k.startsWith(`${tenantId}:`)) this.tokens.delete(k)
    for (const k of this.numbersCache.keys()) if (k.startsWith(`${tenantId}:`)) this.numbersCache.delete(k)
  }

  // ---------- Token do Google ----------

  /** Token de 1 hora por conta e escopo (a mesma conta pede token do GA4 e do FCM). */
  private token(tenantId: string, cred: Credential, scope: string): Promise<string> {
    const key = `${tenantId}:${scope}:${sha256(cred.clientEmail + cred.privateKeyEnc)}`
    const cached = this.tokens.get(key)
    if (cached && cached.until > Date.now()) return cached.token
    const token = this.fetchToken(cred, scope).then(
      (r) => {
        this.tokens.set(key, { token: Promise.resolve(r.token), until: Date.now() + (r.expiresIn - 300) * 1000 })
        return r.token
      },
      (err: unknown) => {
        this.tokens.delete(key)
        throw err
      },
    )
    this.tokens.set(key, { token, until: Date.now() + 60_000 })
    return token
  }

  private async fetchToken(cred: Credential, scope: string) {
    let privateKey: string
    try {
      privateKey = decrypt(cred.privateKeyEnc)
    } catch {
      throw new BadRequestException('Não deu para abrir a chave guardada da conta de serviço. Envie o arquivo de novo.')
    }
    const res = await this.fetcher(GA_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: signJwt(cred.clientEmail, privateKey, Date.now(), scope) }),
      signal: AbortSignal.timeout(20_000),
      redirect: 'error',
    })
    const body = (await res.json().catch(() => null)) as { access_token?: string; expires_in?: number } | null
    if (!res.ok || !body?.access_token) throw new BadRequestException(gaError(res.status, body, cred.clientEmail))
    return { token: body.access_token, expiresIn: body.expires_in ?? 3600 }
  }

  // ---------- Envio ao Firebase ----------

  /** Uma chamada a messages:send. Devolve o id da mensagem ou o erro em português. */
  private async fcmSend(tenantId: string, s: AppLojaSettings, body: object): Promise<{ ok: true; messageId: string | null } | { ok: false; error: string }> {
    const cred = await this.credential(tenantId, s)
    if (!cred) return { ok: false, error: 'Conta de serviço não configurada.' }
    let res: Response
    try {
      const token = await this.token(tenantId, cred, FCM_SCOPE)
      res = await this.fetcher(`${FCM_API}/projects/${encodeURIComponent(s.projectId)}/messages:send`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(30_000),
        redirect: 'error',
      })
    } catch (err) {
      if (err instanceof BadRequestException) return { ok: false, error: err.message }
      return { ok: false, error: 'O Firebase não respondeu a tempo. Confira no console do Firebase se a notificação saiu antes de tentar de novo, para não mandar duas vezes.' }
    }
    const json = (await res.json().catch(() => null)) as { name?: string } | null
    if (!res.ok) {
      this.logger.warn(`FCM respondeu ${res.status} para a empresa ${tenantId}`)
      return { ok: false, error: fcmError(res.status, json, cred.clientEmail, s.projectId) }
    }
    return { ok: true, messageId: messageIdOf(json?.name) }
  }

  /**
   * Teste sem entregar nada (validate_only): confere a conta, a permissão no projeto e a API ativada. Sem tópico
   * configurado, valida contra um tópico de teste (que ninguém recebe, porque nada é entregue).
   */
  async test(user: AuthUser, ctx: RequestCtx) {
    this.assertCan(user, 'edit')
    const s = await this.config(user.tenantId)
    if (!s.projectId) return { ok: false, message: 'Informe e salve o ID do projeto do Firebase antes de testar.' }
    if (!(await this.credential(user.tenantId, s))) return { ok: false, message: 'Conecte a conta de serviço (Google Analytics ou chave própria) antes de testar.' }
    const target: Target = targetOf(s) ?? { topic: 'crm-teste-conexao' }
    const r = await this.fcmSend(user.tenantId, s, buildSendBody({ title: 'Teste do CRM', body: 'Conferência da conexão (não é entregue).', sound: false }, target, new Date(), true))
    await this.audit.byUser(user, ctx, 'app_loja.testado', 'settings', SETTINGS_KEY, { ok: r.ok })
    if (!r.ok) return { ok: false, message: r.error }
    return {
      ok: true,
      message: targetOf(s)
        ? `Conexão certa: o Firebase aceitou uma notificação de teste para o ${targetLabel(target)} (nada foi entregue).`
        : 'Conexão certa com o Firebase (nada foi entregue). Falta o tópico do app para poder enviar.',
    }
  }

  // ---------- Números do app (GA4) ----------

  async numbers(user: AuthUser, from: unknown, to: unknown) {
    this.assertCan(user, 'view')
    const today = new Date(Date.now() - 3 * 3_600_000).toISOString().slice(0, 10)
    const range = cleanRange(from, to, today)
    if (!range) throw new BadRequestException('Período inválido (no máximo um ano, até hoje).')
    const s = await this.config(user.tenantId)
    const ga = await this.ga4(user.tenantId)
    const propertyId = s.ga4PropertyId || ga.propertyId
    if (!ga.privateKeyEnc || !ga.clientEmail || !propertyId) return { connected: false as const, propertyId: propertyId || null }
    const key = `${user.tenantId}:${propertyId}:${range.from}:${range.to}`
    const hit = this.numbersCache.get(key)
    if (hit && Date.now() - hit.at < NUMBERS_CACHE_MS) return hit.data
    const cred: Credential = { clientEmail: ga.clientEmail, privateKeyEnc: ga.privateKeyEnc, source: 'ga4' }
    const token = await this.token(user.tenantId, cred, GA_SCOPE)
    const requests = [
      gaBody(range, { dimensions: ['platform'], metrics: ['activeUsers', 'newUsers', 'sessions'] }),
      gaBody(range, { dimensions: ['date', 'platform'], metrics: ['activeUsers'], limit: 2000 }),
      gaBody(range, { dimensions: ['eventName', 'platform'], metrics: ['eventCount'], limit: 500 }),
    ]
    const res = await this.fetcher(`${GA_API}/properties/${propertyId}:batchRunReports`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ requests }),
      signal: AbortSignal.timeout(30_000),
      redirect: 'error',
    })
    const body = (await res.json().catch(() => null)) as { reports?: GaReport[] } | null
    if (!res.ok) throw new BadRequestException(gaError(res.status, body, ga.clientEmail))
    const [totals, daily, events] = (body?.reports ?? []).map((r) => gaRows(r))
    const data = {
      connected: true as const,
      propertyId,
      range,
      totals: totalsByPlatform(totals ?? []),
      daily: dailySeries(daily ?? [], range.from, range.to),
      notifications: notificationEvents(events ?? []),
      firstOpen: (events ?? []).filter((r) => r.eventName === 'first_open').reduce((n, r) => n + (r.platform === 'Android' || r.platform === 'iOS' ? Number(r.eventCount) || 0 : 0), 0),
    }
    this.numbersCache.set(key, { at: Date.now(), data })
    return data
  }

  // ---------- Campanhas ----------

  private present(c: AppPushCampaign) {
    const data = c.data && typeof c.data === 'object' && !Array.isArray(c.data) ? (c.data as Record<string, string>) : {}
    return {
      id: c.id,
      name: c.name,
      title: c.title,
      body: c.body,
      imageFileId: c.imageFileId,
      imageUrl: c.imageUrl,
      image: c.imageFileId ? fileUrl(c.imageFileId) : c.imageUrl,
      channelId: c.channelId,
      sound: c.sound,
      ttlSeconds: c.ttlSeconds,
      analyticsLabel: c.analyticsLabel,
      data: Object.entries(data).map(([key, value]) => ({ key, value: String(value) })),
      status: c.status,
      scheduledAt: c.scheduledAt,
      sentAt: c.sentAt,
      finishedAt: c.finishedAt,
      target: c.target,
      fcmMessageId: c.fcmMessageId,
      error: c.error,
      createdByName: c.createdByName,
      createdAt: c.createdAt,
      updatedAt: c.updatedAt,
    }
  }

  private async own(user: AuthUser, id: string) {
    const c = await this.prisma.appPushCampaign.findFirst({ where: { id, tenantId: user.tenantId } })
    if (!c) throw new NotFoundException('Notificação não encontrada.')
    return c
  }

  async list(user: AuthUser) {
    this.assertCan(user, 'view')
    const rows = await this.prisma.appPushCampaign.findMany({ where: { tenantId: user.tenantId }, orderBy: { updatedAt: 'desc' }, take: 300 })
    return rows.map((c) => this.present(c))
  }

  async get(user: AuthUser, id: string) {
    this.assertCan(user, 'view')
    return this.present(await this.own(user, id))
  }

  /** Imagem do próprio CRM (enviada aqui) tem preferência; endereço https só sem arquivo. */
  private async fields(user: AuthUser, d: CampaignBody) {
    if (d.imageFileId) {
      const f = await this.prisma.fileAsset.findFirst({ where: { id: d.imageFileId, tenantId: user.tenantId, kind: IMAGE_KIND }, select: { id: true } })
      if (!f) throw new BadRequestException('Imagem não encontrada. Envie de novo.')
    }
    const data = cleanData(d.data)
    if ('error' in data) throw new BadRequestException(data.error)
    const label = cleanLabel(d.analyticsLabel)
    return {
      name: d.name.trim(),
      title: d.title.trim(),
      body: d.body.trim(),
      imageFileId: d.imageFileId || null,
      imageUrl: d.imageFileId ? null : d.imageUrl?.trim() || null,
      channelId: d.channelId?.trim() || null,
      sound: d.sound,
      ttlSeconds: d.ttlSeconds ?? null,
      analyticsLabel: label || null,
      data: data.value,
    }
  }

  async create(user: AuthUser, d: CampaignBody, ctx: RequestCtx) {
    this.assertCan(user, 'create')
    const err = campaignError(d, false)
    if (err) throw new BadRequestException(err)
    const c = await this.prisma.appPushCampaign.create({ data: { ...(await this.fields(user, d)), tenantId: user.tenantId, createdById: user.id, createdByName: user.name } })
    await this.audit.byUser(user, ctx, 'app_loja.criado', 'app_push_campaign', c.id, { nome: c.name })
    return this.present(c)
  }

  async update(user: AuthUser, id: string, d: CampaignBody, ctx: RequestCtx) {
    this.assertCan(user, 'create')
    const c = await this.own(user, id)
    if (!['RASCUNHO', 'AGENDADO', 'CANCELADO'].includes(c.status)) throw new BadRequestException('Notificação já enviada não pode ser alterada. Use Duplicar.')
    const err = campaignError(d, c.status === 'AGENDADO')
    if (err) throw new BadRequestException(err)
    const r = await this.prisma.appPushCampaign.updateMany({ where: { id, tenantId: user.tenantId, status: c.status }, data: await this.fields(user, d) })
    if (!r.count) throw new BadRequestException('A notificação mudou de situação enquanto você editava. Abra de novo.')
    await this.audit.byUser(user, ctx, 'app_loja.alterado', 'app_push_campaign', id, { nome: d.name })
    return this.present(await this.own(user, id))
  }

  /** Confere tudo antes de enviar ou agendar: permissão, situação, conteúdo, tamanho e configuração pronta. */
  private async readyToSend(user: AuthUser, id: string) {
    this.assertCan(user, 'edit')
    const c = await this.own(user, id)
    if (!['RASCUNHO', 'CANCELADO', 'AGENDADO'].includes(c.status)) throw new BadRequestException('Esta notificação já foi enviada.')
    const err = campaignError({ ...c, data: Object.entries((c.data ?? {}) as Record<string, string>).map(([key, value]) => ({ key, value })) }, true)
    if (err) throw new BadRequestException(err)
    const bytes = payloadBytes({ title: c.title, body: c.body, data: (c.data ?? {}) as Record<string, string> })
    if (bytes > TOPIC_PAYLOAD_MAX) throw new BadRequestException(`A notificação passou do limite do Firebase para tópico (${bytes} de ${TOPIC_PAYLOAD_MAX} bytes de título, texto e dados). Encurte o texto.`)
    const s = await this.config(user.tenantId)
    if (!s.enabled) throw new BadRequestException('Ligue o envio em Configurar antes de enviar.')
    if (!s.projectId || !(await this.credential(user.tenantId, s))) throw new BadRequestException('Configure o projeto do Firebase e a conta de serviço antes de enviar.')
    const target = targetOf(s)
    if (!target) throw new BadRequestException('Falta o tópico do app: a API do Firebase não envia para "todos que têm o app", só para um tópico em que o app inscreve os celulares. Informe o tópico em Configurar.')
    return { c, target }
  }

  async sendNow(user: AuthUser, id: string, ctx: RequestCtx) {
    const { c, target } = await this.readyToSend(user, id)
    await this.prisma.appPushCampaign.updateMany({ where: { id, status: c.status }, data: { status: 'AGENDADO', scheduledAt: new Date(), error: null } })
    await this.audit.byUser(user, ctx, 'app_loja.enviado', 'app_push_campaign', id, { nome: c.name, destino: targetLabel(target) })
    void this.tick()
    return this.present(await this.own(user, id))
  }

  async schedule(user: AuthUser, id: string, date: string, time: string, ctx: RequestCtx) {
    const { c } = await this.readyToSend(user, id)
    const at = saoPauloToUtc(date, time)
    if (!at) throw new BadRequestException('Data ou hora inválida.')
    const err = scheduleError(at, new Date())
    if (err) throw new BadRequestException(err)
    await this.prisma.appPushCampaign.updateMany({ where: { id, status: c.status }, data: { status: 'AGENDADO', scheduledAt: at, error: null } })
    await this.audit.byUser(user, ctx, 'app_loja.agendado', 'app_push_campaign', id, { nome: c.name, quando: at.toISOString() })
    return this.present(await this.own(user, id))
  }

  /** Tira do agendamento (só antes de sair): volta para os rascunhos. */
  async cancel(user: AuthUser, id: string, ctx: RequestCtx) {
    this.assertCan(user, 'edit')
    const r = await this.prisma.appPushCampaign.updateMany({ where: { id, tenantId: user.tenantId, status: 'AGENDADO' }, data: { status: 'RASCUNHO', scheduledAt: null } })
    if (!r.count) throw new BadRequestException('Só dá para cancelar uma notificação agendada que ainda não saiu. Depois de enviada, o Firebase não deixa cancelar.')
    await this.audit.byUser(user, ctx, 'app_loja.cancelado', 'app_push_campaign', id)
    return this.present(await this.own(user, id))
  }

  async duplicate(user: AuthUser, id: string, ctx: RequestCtx) {
    this.assertCan(user, 'create')
    const c = await this.own(user, id)
    const copy = await this.prisma.appPushCampaign.create({
      data: {
        tenantId: user.tenantId,
        name: `${c.name} (cópia)`.slice(0, 80),
        title: c.title,
        body: c.body,
        imageFileId: c.imageFileId,
        imageUrl: c.imageUrl,
        channelId: c.channelId,
        sound: c.sound,
        ttlSeconds: c.ttlSeconds,
        analyticsLabel: null,
        data: c.data ?? {},
        createdById: user.id,
        createdByName: user.name,
      },
    })
    await this.audit.byUser(user, ctx, 'app_loja.duplicado', 'app_push_campaign', copy.id, { de: id })
    return this.present(copy)
  }

  async remove(user: AuthUser, id: string, ctx: RequestCtx) {
    this.assertCan(user, 'delete')
    const r = await this.prisma.appPushCampaign.deleteMany({ where: { id, tenantId: user.tenantId, status: { in: ['RASCUNHO', 'CANCELADO'] } } })
    if (!r.count) throw new BadRequestException('Só rascunhos podem ser excluídos.')
    await this.audit.byUser(user, ctx, 'app_loja.excluido', 'app_push_campaign', id)
    return { ok: true }
  }

  async uploadImage(user: AuthUser, file: Express.Multer.File | undefined, ctx: RequestCtx) {
    this.assertCan(user, 'create')
    // PNG e JPG funcionam em Android e iPhone (a documentação do FCM); o Android aceita até 1 MB.
    const asset = await this.files.saveImage(user.tenantId, IMAGE_KIND, file, true, { maxBytes: IMAGE_LIMIT, types: ['png', 'jpg'] })
    await this.audit.byUser(user, ctx, 'app_loja.imagem', 'file', asset.id, { tamanho: asset.size })
    return { id: asset.id, url: fileUrl(asset.id) }
  }

  // ---------- Disparo dos agendados ----------

  /**
   * A cada minuto: marca como erro o que ficou "Enviando" (o servidor caiu no meio; não reenvia, para não mandar
   * duas vezes para todo o tópico) e dispara os agendados que venceram, cada um travado no banco antes de sair.
   */
  async tick() {
    if (this.ticking) return
    this.ticking = true
    try {
      await this.prisma.appPushCampaign.updateMany({
        where: { status: 'ENVIANDO', sentAt: { lt: new Date(Date.now() - STUCK_MS) } },
        data: { status: 'ERRO', finishedAt: new Date(), error: 'O envio foi interrompido (o servidor reiniciou). Confira no console do Firebase se a notificação saiu antes de duplicar e enviar de novo.' },
      })
      const due = await this.prisma.appPushCampaign.findMany({ where: { status: 'AGENDADO', scheduledAt: { lte: new Date() } }, orderBy: { scheduledAt: 'asc' }, take: 20 })
      for (const c of due) {
        const claimed = await this.prisma.appPushCampaign.updateMany({ where: { id: c.id, status: 'AGENDADO' }, data: { status: 'ENVIANDO', sentAt: new Date() } })
        if (!claimed.count) continue
        await this.run(c)
      }
    } catch (err) {
      this.logger.warn(`App da loja: ${(err as Error).message}`)
    } finally {
      this.ticking = false
    }
  }

  private async run(c: AppPushCampaign) {
    const finish = (data: { status: 'ENVIADO' | 'ERRO'; error?: string | null; fcmMessageId?: string | null; target?: string | null; analyticsLabel?: string | null }) =>
      this.prisma.appPushCampaign.update({ where: { id: c.id }, data: { ...data, finishedAt: new Date() } })
    try {
      const s = await this.config(c.tenantId)
      const target = targetOf(s)
      if (!s.enabled || !s.projectId || !target) return void (await finish({ status: 'ERRO', error: 'O envio pelo Firebase está desligado ou sem tópico. Confira em Configurar e envie de novo.' }))
      const data = (c.data ?? {}) as Record<string, string>
      const label = c.analyticsLabel || labelFromName(c.name, c.id)
      const body = buildSendBody(
        { title: c.title, body: c.body, imageUrl: c.imageFileId ? fileUrl(c.imageFileId) : c.imageUrl, channelId: c.channelId || s.channelId || null, sound: c.sound, ttlSeconds: c.ttlSeconds, analyticsLabel: label, data },
        target,
        new Date(),
      )
      const r = await this.fcmSend(c.tenantId, s, body)
      if (!r.ok) return void (await finish({ status: 'ERRO', error: r.error, target: targetLabel(target) }))
      await finish({ status: 'ENVIADO', error: null, fcmMessageId: r.messageId, target: targetLabel(target), analyticsLabel: label })
      this.logger.log(`App da loja: notificação ${c.id} aceita pelo Firebase (${targetLabel(target)})`)
    } catch (err) {
      await finish({ status: 'ERRO', error: `Falha ao enviar: ${(err as Error).message}`.slice(0, 500) }).catch(() => undefined)
    }
  }
}
