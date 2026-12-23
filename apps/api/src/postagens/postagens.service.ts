import { open, readFile, rm } from 'node:fs/promises'
import { cleanGroups } from '../whatsapp/grupos-envio'
import { randomBytes } from 'node:crypto'
import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common'
import { AuditService } from '../audit/audit.service'
import { decrypt, encrypt, safeEqual } from '../common/crypto'
import type { RequestCtx } from '../common/decorators'
import { type Action, can } from '../common/permissions'
import type { AuthUser } from '../common/types'
import { createHash } from 'node:crypto'
import { env } from '../config/env'
import { EmailAiService } from '../email/ia.service'
import { FilesService } from '../files/files.service'
import { Prisma } from '../generated/prisma/client'
import { DEFAULT_INTEGRATIONS, INTEGRATIONS_KEY, type IntegrationsConfig } from '../marketing/config'
import { auditPosts, planInsights } from '../marketing/ig-analise'
import { postTimes } from '../marketing/instagram'
import { beatSheet, checkCaption, hookScore, parseReels, reelsPrompt } from './conteudo-ig'
import { PrismaService } from '../prisma/prisma.service'
import { MailService } from '../settings/mail.service'
import { SettingsService } from '../settings/settings.service'
import { brDay, changeSummary, lastChanges, type NoticeKind, noticeText, pushHistory, reminderFor } from './avisos'
import { IG_CALLBACK_PATH, IG_GRAPH, parseSignedRequest, IG_TOKENS_KEY, type IgApp, type IgToken, InstagramLogin, authorizeUrl, needsRenewal, POSTAGENS_ACCOUNTS_KEY } from './instagram-login'
import { type AccountMetrics, MetaPublisher, type PostMetrics } from './meta'
import {
  type Account,
  captionPrompt,
  cleanAccounts,
  engagementRate,
  groupTotals,
  type CleanPost,
  cleanCaption,
  cleanPost,
  detectPostFile,
  FORMATS,
  IMAGE_MAX_BYTES,
  imagePrompt,
  jpegSize,
  repeatDates,
  type MediaInfo,
  missingForApproval,
  networksOf,
  pendingAccounts,
  type PlanInput,
  parsePlan,
  planPrompt,
  type PlanItem,
  type PlanMaterial,
  PLAN_MATERIALS,
  redoPrompt,
  recentPostsText,
  type PostFormat,
  type PostInput,
  type PostResults,
  postSystem,
  VIDEO_MAX_BYTES,
} from './postagens'

const TICK_MS = 60_000
const ACCOUNTS_KEY = POSTAGENS_ACCOUNTS_KEY
/** App do Instagram (ID e chave secreta) e os tokens das contas conectadas pelo login do Instagram. */
const IG_APP_KEY = 'postagens_ig_app'
const IG_OAUTH_KEY = 'postagens_ig_oauth'
/** Confere os tokens do Instagram a cada 6 horas (renova os que estão perto de vencer). */
const IG_RENEW_EVERY_MS = 6 * 3_600_000
/** Métricas guardadas por um tempo (cada consulta faz várias chamadas à Meta). */
const METRICS_TTL_MS = 3 * 3_600_000
/** Depois de publicada, a mídia ainda fica acessível por este tempo (a Meta pode baixar de novo ao processar). */
const PUBLIC_AFTER_MS = 2 * 86_400_000

/**
 * Postagens no Instagram e no Facebook: biblioteca de mídias, calendário, textos e imagens com a IA gratuita
 * (Gemini), aprovação e publicação na hora marcada pela Graph API (com o token do Marketing Inteligente).
 */
/** Briefing do material (só quando veio no pedido): texto livre para quem produz a imagem ou o vídeo. */
const briefingOf = (d: { briefing?: string | null }) => (d.briefing === undefined ? {} : { briefing: d.briefing?.trim().slice(0, 6000) || null })

@Injectable()
export class PostagensService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(PostagensService.name)
  private timer: NodeJS.Timeout | null = null
  private running = false
  private readonly metricsCache = new Map<string, { at: number; data: unknown }>()
  private lastRenew = 0
  igLogin = new InstagramLogin()

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
    private readonly files: FilesService,
    private readonly ai: EmailAiService,
    private readonly mail: MailService,
  ) {}

  private lastReminders = 0

  onApplicationBootstrap() {
    this.timer = setInterval(() => void this.tick(), TICK_MS)
    this.timer.unref()
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer)
  }

  assertCan(user: AuthUser, action: Action) {
    if (!can(user.permissions, user.role.isSystem, 'postagens', action)) throw new ForbiddenException('Você não tem permissão para esta ação.')
  }

  private async integrations(tenantId: string) {
    const c = await this.settings.get<IntegrationsConfig>(tenantId, INTEGRATIONS_KEY, DEFAULT_INTEGRATIONS)
    return { ...DEFAULT_INTEGRATIONS, ...c, metaOrganic: { ...DEFAULT_INTEGRATIONS.metaOrganic, ...c.metaOrganic }, metaAds: { ...DEFAULT_INTEGRATIONS.metaAds, ...c.metaAds } }
  }

  /**
   * Contas de publicação (Instagram e páginas). Sem lista cadastrada, usa o Instagram e a página do Marketing
   * Inteligente.
   */
  async accounts(tenantId: string): Promise<Account[]> {
    const saved = (await this.settings.get<{ accounts: Account[] }>(tenantId, ACCOUNTS_KEY, { accounts: [] })).accounts ?? []
    if (saved.length) return saved
    const c = await this.integrations(tenantId)
    const out: Account[] = []
    if (/^\d{5,25}$/.test(c.metaOrganic.instagramId)) out.push({ id: `ig-${c.metaOrganic.instagramId}`, network: 'instagram', externalId: c.metaOrganic.instagramId, name: 'Instagram', group: 'Oficial' })
    if (/^\d{5,25}$/.test(c.metaOrganic.pageId)) out.push({ id: `fb-${c.metaOrganic.pageId}`, network: 'facebook', externalId: c.metaOrganic.pageId, name: 'Página do Facebook', group: 'Oficial' })
    return out
  }

  async saveAccounts(user: AuthUser, list: unknown, ctx: RequestCtx) {
    this.assertCan(user, 'edit')
    const accounts = cleanAccounts(list)
    if ('error' in accounts) throw new BadRequestException(accounts.error)
    await this.settings.set(user.tenantId, ACCOUNTS_KEY, { accounts })
    // conta do Instagram tirada da lista: o acesso dela é apagado
    const tokens = await this.igTokens(user.tenantId)
    const kept = Object.fromEntries(Object.entries(tokens).filter(([id]) => accounts.some((a) => a.via === 'instagram' && a.externalId === id)))
    if (Object.keys(kept).length !== Object.keys(tokens).length) await this.settings.set(user.tenantId, IG_TOKENS_KEY, kept)
    await this.audit.byUser(user, ctx, 'postagens.contas', 'settings', ACCOUNTS_KEY, { contas: accounts.map((a) => `${a.network}:${a.name}`) })
    return { accounts }
  }

  // ---------- Contas conectadas pelo login do Instagram ----------

  /**
   * A Meta avisa que a pessoa removeu o app (desautorizar) ou pediu a exclusão dos dados: confere a assinatura com a
   * chave secreta do app do Instagram, apaga o acesso e tira a conta da lista. Devolve o que a Meta pede na exclusão
   * (endereço para acompanhar e código de confirmação).
   */
  async igRevoked(tenantId: string, signedRequest: string, kind: 'desautorizar' | 'exclusao') {
    const app = await this.igApp(tenantId)
    if (!app.secretEnc) throw new BadRequestException('App do Instagram não configurado.')
    const data = parseSignedRequest(signedRequest, decrypt(app.secretEnc))
    if (!data?.user_id) throw new BadRequestException('Pedido sem assinatura válida.')
    const uid = data.user_id
    const tokens = await this.igTokens(tenantId)
    const ids = Object.entries(tokens)
      .filter(([id, t]) => id === uid || t.scopedIds?.includes(uid))
      .map(([id]) => id)
    if (ids.length) {
      for (const id of ids) delete tokens[id]
      await this.settings.set(tenantId, IG_TOKENS_KEY, tokens)
      const accounts = await this.accounts(tenantId)
      await this.settings.set(tenantId, ACCOUNTS_KEY, { accounts: accounts.filter((a) => !(a.network === 'instagram' && ids.includes(a.externalId))) })
    }
    const code = createHash('sha256').update(`${tenantId}|${uid}|${kind}`).digest('hex').slice(0, 16)
    await this.audit.log({ tenantId, action: kind === 'exclusao' ? 'postagens.instagram_exclusao' : 'postagens.instagram_desautorizado', entity: 'settings', entityId: IG_TOKENS_KEY, data: { contas: ids.length, codigo: code } })
    return { url: `${env.appUrl}/privacidade#exclusao`, confirmation_code: code }
  }

  igRedirectUri() {
    return `${env.appUrl}${IG_CALLBACK_PATH}`
  }

  private async igApp(tenantId: string): Promise<IgApp> {
    return { appId: '', secretEnc: null, ...(await this.settings.get<Partial<IgApp>>(tenantId, IG_APP_KEY, {})) }
  }

  private async igTokens(tenantId: string) {
    return this.settings.get<Record<string, IgToken>>(tenantId, IG_TOKENS_KEY, {})
  }

  /** ID e chave secreta do app do Instagram (Meta for Developers › app › Instagram › Configurar o login da empresa). */
  async saveIgApp(user: AuthUser, appId: string, secret: string | undefined, ctx: RequestCtx) {
    this.assertCan(user, 'edit')
    const c = await this.igApp(user.tenantId)
    if (!/^\d{5,25}$/.test(appId.trim())) throw new BadRequestException('O ID do app do Instagram tem só números.')
    if (!secret?.trim() && !c.secretEnc) throw new BadRequestException('Informe a chave secreta do app do Instagram.')
    await this.settings.set(user.tenantId, IG_APP_KEY, { appId: appId.trim(), secretEnc: secret?.trim() ? encrypt(secret.trim()) : c.secretEnc })
    await this.audit.byUser(user, ctx, 'postagens.instagram_app', 'settings', IG_APP_KEY, { appId: appId.trim(), chaveNova: !!secret?.trim() })
    return { ok: true }
  }

  /** Botão "Conectar conta do Instagram": endereço do login do Instagram. */
  async startInstagram(user: AuthUser) {
    this.assertCan(user, 'edit')
    const c = await this.igApp(user.tenantId)
    if (!c.appId || !c.secretEnc) throw new BadRequestException('Cadastre o ID e a chave secreta do app do Instagram antes de conectar.')
    const state = randomBytes(24).toString('base64url')
    await this.settings.set(user.tenantId, IG_OAUTH_KEY, { state, userId: user.id, expiresAt: new Date(Date.now() + 10 * 60_000).toISOString() })
    return { url: authorizeUrl(c.appId, this.igRedirectUri(), state) }
  }

  /** Volta do Instagram: a tela do CRM manda o code e o state; a conta entra (ou é atualizada) na lista. */
  async completeInstagram(user: AuthUser, code: string, state: string, ctx: RequestCtx) {
    this.assertCan(user, 'edit')
    const pending = await this.settings.get<{ state?: string; userId?: string; expiresAt?: string }>(user.tenantId, IG_OAUTH_KEY, {})
    if (!pending.state || !safeEqual(pending.state, state) || pending.userId !== user.id || Date.parse(pending.expiresAt ?? '') < Date.now()) {
      throw new BadRequestException('Autorização inválida ou expirada. Clique em Conectar conta do Instagram de novo.')
    }
    await this.settings.set(user.tenantId, IG_OAUTH_KEY, {})
    const app = await this.igApp(user.tenantId)
    if (!app.appId || !app.secretEnc) throw new BadRequestException('Cadastre o ID e a chave secreta do app do Instagram.')
    let r
    try {
      r = await this.igLogin.connect({ appId: app.appId, secret: decrypt(app.secretEnc) }, code, this.igRedirectUri())
    } catch (err) {
      throw new BadRequestException((err as Error).message)
    }
    if (r.accountType === 'PERSONAL') throw new BadRequestException(`A conta @${r.username} é pessoal. No Instagram, mude para conta profissional (Empresa ou Criador de conteúdo) e conecte de novo.`)
    const tokens = await this.igTokens(user.tenantId)
    const now = new Date().toISOString()
    tokens[r.userId] = { tokenEnc: encrypt(r.token), username: r.username, expiresAt: r.expiresAt, issuedAt: now, connectedBy: user.name, lastError: null, scopedIds: r.scopedIds }
    await this.settings.set(user.tenantId, IG_TOKENS_KEY, tokens)
    const accounts = await this.accounts(user.tenantId)
    const name = r.username ? `@${r.username}` : `Instagram ${r.userId}`
    const i = accounts.findIndex((a) => a.network === 'instagram' && a.externalId === r.userId)
    if (i >= 0) accounts[i] = { ...accounts[i]!, name, via: 'instagram' }
    else accounts.push({ id: `ig-${r.userId}`, network: 'instagram', externalId: r.userId, name, group: accounts[0]?.group ?? 'Oficial', via: 'instagram' })
    if (accounts.length > 30) throw new BadRequestException('Limite de 30 contas atingido: tire uma conta da lista antes de conectar outra.')
    await this.settings.set(user.tenantId, ACCOUNTS_KEY, { accounts })
    this.metricsCache.delete(user.tenantId)
    await this.audit.byUser(user, ctx, 'postagens.instagram_conectado', 'settings', IG_TOKENS_KEY, { conta: name, id: r.userId })
    return { username: r.username, accounts }
  }

  /** Renova os tokens do Instagram perto de vencer (todas as empresas). */
  async renewInstagramTokens(now = Date.now()) {
    const rows = await this.prisma.tenantSetting.findMany({ where: { key: IG_TOKENS_KEY }, select: { tenantId: true } })
    for (const { tenantId } of rows) {
      const tokens = await this.igTokens(tenantId)
      let changed = false
      for (const [id, t] of Object.entries(tokens)) {
        if (!needsRenewal(t, now)) continue
        try {
          const r = await this.igLogin.refresh(decrypt(t.tokenEnc))
          tokens[id] = { ...t, tokenEnc: encrypt(r.token), expiresAt: r.expiresAt, issuedAt: new Date(now).toISOString(), lastError: null }
        } catch (err) {
          tokens[id] = { ...t, lastError: (err as Error).message.slice(0, 300) }
          this.logger.warn(`Instagram @${t.username}: não renovou o acesso (${(err as Error).message})`)
        }
        changed = true
      }
      if (changed) await this.settings.set(tenantId, IG_TOKENS_KEY, tokens)
    }
  }

  /**
   * Quem publica por uma conta: o token da própria conta (conectada pelo login do Instagram) ou o token da Meta
   * (Marketing Inteligente).
   */
  private async publisherFor(tenantId: string, a: Account, cache: Map<string, MetaPublisher>) {
    const key = a.via === 'instagram' ? `ig:${a.externalId}` : 'meta'
    const hit = cache.get(key)
    if (hit) return hit
    let p: MetaPublisher
    if (a.via === 'instagram') {
      const t = (await this.igTokens(tenantId))[a.externalId]
      if (!t) throw new Error('Conta sem conexão com o Instagram: clique em Conectar conta do Instagram na aba Contas.')
      if (Date.parse(t.expiresAt) < Date.now()) throw new Error('A conexão desta conta com o Instagram venceu: conecte de novo na aba Contas.')
      p = new MetaPublisher(decrypt(t.tokenEnc), fetch, 5_000, IG_GRAPH)
    } else {
      const c = await this.integrations(tenantId)
      if (!c.metaAds.tokenEnc) throw new Error('Token da Meta não cadastrado (Configurações › Marketing Inteligente).')
      p = new MetaPublisher(decrypt(c.metaAds.tokenEnc))
    }
    cache.set(key, p)
    return p
  }

  /** Contas que o token da Meta alcança (para escolher quais cadastrar). */
  async discoverAccounts(user: AuthUser) {
    this.assertCan(user, 'edit')
    const c = await this.integrations(user.tenantId)
    if (!c.metaAds.tokenEnc) throw new BadRequestException('Cadastre o token da Meta em Configurações › Marketing Inteligente.')
    try {
      return { found: await new MetaPublisher(decrypt(c.metaAds.tokenEnc)).discover() }
    } catch (err) {
      throw new BadRequestException((err as Error).message)
    }
  }

  /** Conexão com a Meta para publicar: o token do Marketing Inteligente e as contas cadastradas aqui. */
  async config(user: AuthUser) {
    this.assertCan(user, 'view')
    const c = await this.integrations(user.tenantId)
    const app = await this.igApp(user.tenantId)
    const tokens = await this.igTokens(user.tenantId)
    return {
      hasToken: !!c.metaAds.tokenEnc,
      instagram: {
        appId: app.appId,
        hasSecret: !!app.secretEnc,
        redirectUri: this.igRedirectUri(),
        connections: Object.fromEntries(Object.entries(tokens).map(([id, t]) => [id, { username: t.username, expiresAt: t.expiresAt, connectedBy: t.connectedBy, lastError: t.lastError }])),
      },
      accounts: await this.accounts(user.tenantId),
      hasAi: await this.ai.available(user.tenantId),
      canApprove: can(user.permissions, user.role.isSystem, 'postagens', 'edit'),
      publicBase: env.appUrl,
    }
  }

  /** Botão "Testar publicação": permissões do token, Instagram e página. */
  async test(user: AuthUser) {
    this.assertCan(user, 'edit')
    const c = await this.integrations(user.tenantId)
    const accounts = await this.accounts(user.tenantId)
    const viaMeta = accounts.filter((a) => a.via !== 'instagram')
    const viaIg = accounts.filter((a) => a.via === 'instagram')
    if (!c.metaAds.tokenEnc && !viaIg.length) throw new BadRequestException('Conecte uma conta do Instagram na aba Contas ou cadastre o token da Meta em Configurações › Marketing Inteligente.')
    const checks: { name: string; ok: boolean; message: string }[] = []
    if (c.metaAds.tokenEnc && (viaMeta.length || !viaIg.length)) checks.push(...(await new MetaPublisher(decrypt(c.metaAds.tokenEnc)).check(viaMeta)))
    const cache = new Map<string, MetaPublisher>()
    for (const a of viaIg) {
      try {
        const r = await (await this.publisherFor(user.tenantId, a, cache)).instagramCheck(a)
        checks.push({ ...r, message: `${r.message} · conectada pelo login do Instagram` })
      } catch (err) {
        checks.push({ name: `Instagram ${a.name}`, ok: false, message: (err as Error).message })
      }
    }
    return { checks }
  }

  // ---------- Métricas ----------

  /**
   * Métricas de cada conta (últimos 28 dias), somadas por grupo, o perfil dos seguidores (Instagram) e os números das
   * postagens publicadas pelo CRM nos últimos 60 dias. Guardadas por 3 horas; "Atualizar" busca de novo.
   */
  async metrics(user: AuthUser, refresh: boolean) {
    this.assertCan(user, 'view')
    const hit = this.metricsCache.get(user.tenantId)
    if (!refresh && hit && Date.now() - hit.at < METRICS_TTL_MS) return hit.data
    const c = await this.integrations(user.tenantId)
    const accounts = await this.accounts(user.tenantId)
    if (!c.metaAds.tokenEnc && !accounts.some((a) => a.via === 'instagram')) throw new BadRequestException('Conecte uma conta do Instagram na aba Contas ou cadastre o token da Meta em Configurações › Marketing Inteligente.')
    const cache = new Map<string, MetaPublisher>()
    const rows: (Account & AccountMetrics & { engagement: number | null; error: string | null })[] = []
    for (const a of accounts) {
      try {
        const meta = await this.publisherFor(user.tenantId, a, cache)
        const m = a.network === 'instagram' ? await meta.instagramMetrics(a.externalId) : await meta.facebookMetrics(a.externalId)
        rows.push({ ...a, ...m, engagement: engagementRate(m), error: null })
      } catch (err) {
        rows.push({ ...a, followers: null, posts: null, reach: null, engaged: null, interactions: null, likes: null, comments: null, saves: null, shares: null, demographics: null, warnings: [], engagement: null, error: (err as Error).message.slice(0, 300) })
      }
    }
    const since = new Date(Date.now() - 60 * 86_400_000)
    const published = await this.prisma.socialPost.findMany({ where: { tenantId: user.tenantId, publishedAt: { gte: since } }, orderBy: { publishedAt: 'desc' }, take: 30, select: { id: true, title: true, format: true, publishedAt: true, results: true, mediaIds: true } })
    const posts: { postId: string; title: string; format: string; publishedAt: Date | null; mediaId: string | null; accountId: string; account: string; network: string; group: string; permalink: string | null; metrics: PostMetrics | null; engagement: number | null; error: string | null }[] = []
    for (const p of published) {
      for (const [accountId, r] of Object.entries((p.results as PostResults | null) ?? {})) {
        if (!r.id) continue
        const a = accounts.find((x) => x.id === accountId)
        const base = { postId: p.id, title: p.title, format: p.format, publishedAt: p.publishedAt, mediaId: p.mediaIds[0] ?? null, accountId, account: a?.name ?? r.name ?? accountId, network: a?.network ?? r.network ?? 'instagram', group: a?.group ?? 'Geral', permalink: r.permalink ?? null }
        try {
          const meta = await this.publisherFor(user.tenantId, a ?? { id: accountId, network: base.network as 'instagram' | 'facebook', externalId: '', name: base.account, group: base.group }, cache)
          const m = await meta.postMetrics(base.network as 'instagram' | 'facebook', r.id, a?.network === 'facebook' ? a.externalId : undefined)
          posts.push({ ...base, metrics: m, engagement: engagementRate({ followers: a ? (rows.find((x) => x.id === a.id)?.followers ?? null) : null, reach: m.reach, interactions: m.interactions }), error: null })
        } catch (err) {
          posts.push({ ...base, metrics: null, engagement: null, error: (err as Error).message.slice(0, 200) })
        }
      }
    }
    const data = { at: new Date().toISOString(), accounts: rows, groups: groupTotals(rows), posts }
    this.metricsCache.set(user.tenantId, { at: Date.now(), data })
    return data
  }

  // ---------- Biblioteca de mídias ----------

  async media(user: AuthUser, q: { kind?: string; page?: number }) {
    this.assertCan(user, 'view')
    const where: Prisma.SocialMediaWhereInput = { tenantId: user.tenantId, ...(q.kind === 'imagem' || q.kind === 'video' ? { kind: q.kind } : {}) }
    const page = Math.max(1, q.page ?? 1)
    const [total, items] = await Promise.all([
      this.prisma.socialMedia.count({ where }),
      this.prisma.socialMedia.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (page - 1) * 60, take: 60, select: { id: true, kind: true, mime: true, name: true, source: true, width: true, height: true, size: true, createdByName: true, createdAt: true } }),
    ])
    return { total, page, items }
  }

  /**
   * Nova mídia: imagem JPEG (o navegador converte e enquadra antes de enviar) ou vídeo MP4/MOV. O tipo é conferido
   * pelos bytes, não pelo nome do arquivo.
   */
  async addMedia(user: AuthUser, file: Express.Multer.File | undefined, d: { name?: string; source?: string; width?: number; height?: number }) {
    // O arquivo chega gravado em disco (vídeo de até 300 MB não passa pela memória); o temporário sempre sai daqui.
    const tmp = file?.path ?? null
    try {
      this.assertCan(user, 'create')
      if (!file || (!file.size && !file.buffer?.length)) throw new BadRequestException('Escolha um arquivo.')
      const head = tmp ? await readHead(tmp, 64) : file.buffer
      const type = detectPostFile(head)
      if (!type) throw new BadRequestException('Formato não aceito: imagem JPEG ou vídeo MP4.')
      if (type.kind === 'imagem' && file.size > IMAGE_MAX_BYTES) throw new BadRequestException('Imagem maior que 8 MB (limite do Instagram).')
      if (type.kind === 'video' && file.size > VIDEO_MAX_BYTES) throw new BadRequestException('Vídeo maior que 300 MB (limite da Meta para Reels).')
      const buffer = type.kind === 'imagem' ? (tmp ? await readFile(tmp) : file.buffer) : null
      const size = buffer ? jpegSize(buffer) : null
      const w = size?.width ?? (Number.isFinite(d.width) ? Math.round(d.width!) : null)
      const h = size?.height ?? (Number.isFinite(d.height) ? Math.round(d.height!) : null)
      const asset = buffer ? await this.files.saveBuffer(user.tenantId, 'postagem', buffer, type.mime, type.ext) : tmp ? await this.files.saveTempFile(user.tenantId, 'postagem', tmp, file.size, type.mime, type.ext) : await this.files.saveBuffer(user.tenantId, 'postagem', file.buffer, type.mime, type.ext)
      const source = ['upload', 'arte', 'catalogo', 'ia', 'video'].includes(d.source ?? '') ? d.source! : 'upload'
      const name = (d.name ?? file.originalname ?? '').trim().slice(0, 120) || (type.kind === 'imagem' ? 'Imagem' : 'Vídeo')
      return await this.prisma.socialMedia.create({
        data: { tenantId: user.tenantId, fileId: asset.id, kind: type.kind, mime: type.mime, name, source, width: w, height: h, size: file.size, createdById: user.id, createdByName: user.name.slice(0, 120) },
        select: { id: true, kind: true, mime: true, name: true, source: true, width: true, height: true, size: true, createdByName: true, createdAt: true },
      })
    } finally {
      if (tmp) await rm(tmp, { force: true }).catch(() => undefined)
    }
  }

  /** Arquivo da mídia no disco (enviado em partes: vídeo grande não passa pela memória e o player pode avançar). */
  async mediaFile(user: AuthUser, id: string) {
    this.assertCan(user, 'view')
    const m = await this.prisma.socialMedia.findFirst({ where: { id, tenantId: user.tenantId } })
    if (!m) throw new NotFoundException()
    const { full } = await this.files.pathOf(m.fileId)
    return { mime: m.mime, path: full }
  }

  async removeMedia(user: AuthUser, id: string, ctx: RequestCtx) {
    this.assertCan(user, 'delete')
    const m = await this.prisma.socialMedia.findFirst({ where: { id, tenantId: user.tenantId } })
    if (!m) throw new NotFoundException('Mídia não encontrada.')
    const used = await this.prisma.socialPost.count({ where: { tenantId: user.tenantId, mediaIds: { has: id }, status: { in: ['EM_APROVACAO', 'APROVADO', 'PUBLICANDO'] } } })
    if (used) throw new BadRequestException('Esta mídia está numa postagem em aprovação ou agendada. Tire da postagem antes de apagar.')
    await this.prisma.socialMedia.delete({ where: { id } })
    await this.files.remove(m.fileId)
    await this.audit.byUser(user, ctx, 'postagens.midia_apagada', 'social_media', id, { nome: m.name })
    return { ok: true }
  }

  /** Produtos do catálogo da loja (com foto), para usar a foto numa postagem. */
  async products(user: AuthUser, search?: string) {
    this.assertCan(user, 'view')
    const s = search?.trim()
    return this.prisma.storeProduct.findMany({
      where: { tenantId: user.tenantId, active: true, image: { not: null }, ...(s ? { OR: [{ name: { contains: s, mode: 'insensitive' } }, { code: { contains: s } }, { brand: { contains: s, mode: 'insensitive' } }] } : {}) },
      orderBy: { name: 'asc' },
      take: 40,
      select: { id: true, code: true, name: true, brand: true, url: true },
    })
  }

  /**
   * Foto de um produto do catálogo, baixada pelo servidor (a tela não pode ler imagens de outro site para montar a arte).
   * Só o endereço cadastrado do produto, só https e no máximo 8 MB.
   */
  async productImage(user: AuthUser, id: string) {
    this.assertCan(user, 'create')
    const p = await this.prisma.storeProduct.findFirst({ where: { id, tenantId: user.tenantId }, select: { image: true } })
    if (!p?.image || !/^https:\/\//i.test(p.image)) throw new NotFoundException('Produto sem foto.')
    const res = await fetch(p.image, { signal: AbortSignal.timeout(20_000), redirect: 'follow' }).catch(() => null)
    if (!res?.ok) throw new BadRequestException('Não foi possível baixar a foto do produto.')
    const buf = Buffer.from(await res.arrayBuffer())
    if (buf.length > IMAGE_MAX_BYTES) throw new BadRequestException('Foto do produto maior que 8 MB.')
    const mime = (res.headers.get('content-type') ?? '').split(';')[0]!.trim()
    if (!/^image\/(jpeg|png|webp|gif)$/.test(mime)) throw new BadRequestException('A foto do produto não é uma imagem comum (JPEG, PNG ou WEBP).')
    return { mime, content: buf }
  }

  // ---------- Postagens ----------

  private shape(p: Prisma.SocialPostGetPayload<object>) {
    return {
      id: p.id,
      title: p.title,
      caption: p.caption,
      accountIds: p.accountIds,
      networks: p.networks,
      format: p.format,
      mediaIds: p.mediaIds,
      scheduledAt: p.scheduledAt,
      status: p.status,
      results: p.results,
      error: p.error,
      reviewNote: p.reviewNote,
      preApproved: p.preApproved,
      briefing: p.briefing,
      assigneeId: p.assigneeId,
      assigneeName: p.assigneeName,
      history: lastChanges(p.history),
      createdByName: p.createdByName,
      updatedByName: p.updatedByName,
      submittedAt: p.submittedAt,
      approvedByName: p.approvedByName,
      approvedAt: p.approvedAt,
      publishedAt: p.publishedAt,
      whatsapp: p.whatsapp,
      whatsappSendId: p.whatsappSendId,
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
    }
  }

  /** Calendário: as postagens do período (pela data marcada; sem data, pela criação) e as que aguardam aprovação. */
  async list(user: AuthUser, q: { from?: string; to?: string; status?: string }) {
    this.assertCan(user, 'view')
    const from = q.from && Number.isFinite(Date.parse(q.from)) ? new Date(q.from) : new Date(Date.now() - 31 * 86_400_000)
    const to = q.to && Number.isFinite(Date.parse(q.to)) ? new Date(q.to) : new Date(Date.now() + 62 * 86_400_000)
    const where: Prisma.SocialPostWhereInput = {
      tenantId: user.tenantId,
      ...(q.status ? { status: q.status } : { OR: [{ scheduledAt: { gte: from, lte: to } }, { scheduledAt: null, createdAt: { gte: from } }, { publishedAt: { gte: from, lte: to } }] }),
    }
    const rows = await this.prisma.socialPost.findMany({ where, orderBy: [{ scheduledAt: 'asc' }, { createdAt: 'asc' }], take: 500 })
    const counts = await this.prisma.socialPost.groupBy({ by: ['status'], where: { tenantId: user.tenantId, status: { in: ['EM_APROVACAO', 'ERRO'] } }, _count: true })
    return { items: rows.map((r) => this.shape(r)), waiting: counts.find((c) => c.status === 'EM_APROVACAO')?._count ?? 0, errors: counts.find((c) => c.status === 'ERRO')?._count ?? 0 }
  }

  private async load(user: AuthUser, id: string) {
    const p = await this.prisma.socialPost.findFirst({ where: { id, tenantId: user.tenantId } })
    if (!p) throw new NotFoundException('Postagem não encontrada.')
    return p
  }

  async get(user: AuthUser, id: string) {
    this.assertCan(user, 'view')
    return this.shape(await this.load(user, id))
  }

  private async mediaInfo(tenantId: string, ids: string[]): Promise<MediaInfo[]> {
    if (!ids.length) return []
    const rows = await this.prisma.socialMedia.findMany({ where: { tenantId, id: { in: ids } }, select: { id: true, kind: true, width: true, height: true, size: true } })
    return ids.map((id) => rows.find((r) => r.id === id)).filter((r): r is NonNullable<typeof r> => !!r).map((r) => ({ id: r.id, kind: r.kind as MediaInfo['kind'], width: r.width, height: r.height, size: r.size }))
  }

  private async clean(tenantId: string, d: PostInput): Promise<CleanPost> {
    const c = cleanPost(d, await this.accounts(tenantId))
    if ('error' in c) throw new BadRequestException(c.error)
    return { ...c, whatsappGroups: cleanGroups(d.whatsapp?.groups).length }
  }

  /**
   * "Também no WhatsApp": número de atendimento da empresa e os grupos escolhidos. Só quem pode programar envio para
   * grupos (Marketing › Grupos do WhatsApp) marca ou muda; sem mudança, fica o que estava.
   */
  private async whatsappOf(user: AuthUser, d: PostInput, current: Prisma.JsonValue | null = null): Promise<{ whatsapp?: Prisma.InputJsonValue | typeof Prisma.DbNull }> {
    if (d.whatsapp === undefined) return {}
    const groups = cleanGroups(d.whatsapp?.groups)
    if (!d.whatsapp || !groups.length) return current ? { whatsapp: Prisma.DbNull } : {}
    const next = { numberId: d.whatsapp.numberId ?? '', groups }
    if (current && JSON.stringify(current) === JSON.stringify(next)) return {}
    if (!can(user.permissions, user.role.isSystem, 'whatsapp_grupos', 'create')) throw new ForbiddenException('Você não tem permissão para enviar pelo WhatsApp para grupos.')
    const n = await this.prisma.whatsappNumber.findFirst({ where: { id: next.numberId, tenantId: user.tenantId, deletedAt: null, purpose: 'ATENDIMENTO' }, select: { id: true } })
    if (!n) throw new BadRequestException('Escolha o número de WhatsApp do envio.')
    return { whatsapp: next as unknown as Prisma.InputJsonValue }
  }

  /** O que está gravado na postagem, como entrada para as regras. */
  private stored(p: Prisma.SocialPostGetPayload<object>): PostInput {
    return { title: p.title, caption: p.caption, accountIds: p.accountIds, format: p.format, mediaIds: p.mediaIds, scheduledAt: p.scheduledAt?.toISOString() ?? null, whatsapp: (p.whatsapp as PostInput['whatsapp']) ?? null }
  }

  async create(user: AuthUser, d: PostInput, ctx: RequestCtx) {
    this.assertCan(user, 'create')
    const c = await this.clean(user.tenantId, d)
    const media = await this.mediaInfo(user.tenantId, c.mediaIds)
    const assignee = await this.assigneeOf(user.tenantId, d.assigneeId)
    const { whatsappGroups: _g, ...fields } = c
    const wa = await this.whatsappOf(user, d)
    const p = await this.prisma.socialPost.create({
      data: { tenantId: user.tenantId, ...fields, ...wa, ...briefingOf(d), ...assignee, history: pushHistory([], { at: new Date().toISOString(), by: user.name, what: 'criou a postagem' }) as unknown as Prisma.InputJsonValue, mediaIds: media.map((m) => m.id), publicToken: randomBytes(24).toString('base64url'), createdById: user.id, createdByName: user.name.slice(0, 120) },
    })
    await this.audit.byUser(user, ctx, 'postagens.criada', 'social_post', p.id, { titulo: p.title })
    if (p.assigneeId && p.assigneeId !== user.id) this.notify('ATRIBUIDA', [p], user.name)
    return this.shape(p)
  }

  /**
   * Salva o conteúdo. Postagem aprovada que muda de conteúdo volta para aprovação (o que foi aprovado era outra coisa);
   * só a data muda sem nova aprovação quando quem muda pode aprovar.
   */
  async update(user: AuthUser, id: string, d: PostInput, ctx: RequestCtx) {
    this.assertCan(user, 'create')
    const p = await this.load(user, id)
    if (p.status === 'PUBLICANDO' || p.status === 'PUBLICADO') throw new BadRequestException('Postagem já publicada (ou publicando): não dá mais para mudar.')
    const c = await this.clean(user.tenantId, d)
    const media = await this.mediaInfo(user.tenantId, c.mediaIds)
    const content = c.caption !== p.caption || c.format !== p.format || c.accountIds.join() !== p.accountIds.join() || media.map((m) => m.id).join() !== p.mediaIds.join()
    const approver = can(user.permissions, user.role.isSystem, 'postagens', 'edit')
    // Aprovada ou com erro: mudar o conteúdo pede nova aprovação; só salvar (ou mudar o título/data) mantém como está,
    // e a com erro continua pronta para "Publicar agora".
    const back = (p.status === 'APROVADO' && (content || !approver)) || (p.status === 'ERRO' && content)
    // Texto aprovado antes do material: mudar o texto (sem poder aprovar) pede nova aprovação.
    const textChanged = c.caption !== p.caption || c.format !== p.format || c.accountIds.join() !== p.accountIds.join()
    const dropPre = p.preApproved && textChanged && !approver
    const assignee = d.assigneeId === undefined ? {} : await this.assigneeOf(user.tenantId, d.assigneeId)
    const next = { ...p, ...c, ...briefingOf(d), ...assignee, mediaIds: media.map((m) => m.id), scheduledAt: c.scheduledAt ? new Date(c.scheduledAt) : null }
    const what = changeSummary(p, next)
    const history = what.length ? (pushHistory(p.history, { at: new Date().toISOString(), by: user.name, what: `alterou ${what.join(', ')}` }) as unknown as Prisma.InputJsonValue) : undefined
    const { whatsappGroups: _g, ...fields } = c
    const wa = await this.whatsappOf(user, d, p.whatsapp)
    const r = await this.prisma.socialPost.update({
      where: { id },
      data: { ...fields, ...wa, ...briefingOf(d), ...assignee, ...(history ? { history } : {}), ...(dropPre ? { preApproved: false, approvedById: null, approvedByName: null, approvedAt: null } : {}), mediaIds: media.map((m) => m.id), updatedByName: user.name.slice(0, 120), ...(back ? { status: 'EM_APROVACAO', approvedById: null, approvedByName: null, approvedAt: null, submittedAt: new Date() } : {}), ...(back && p.status === 'ERRO' ? { error: null } : {}) },
    })
    await this.audit.byUser(user, ctx, 'postagens.alterada', 'social_post', id, { titulo: r.title, voltouParaAprovacao: back })
    // Avisa o responsável: postagem passada para ele, ou alterada por outra pessoa.
    if (r.assigneeId && r.assigneeId !== user.id && what.length) this.notify(r.assigneeId !== p.assigneeId ? 'ATRIBUIDA' : 'ALTERADA', [r], user.name, what)
    return { ...this.shape(r), message: back ? 'Salvo. Como a postagem mudou, ela voltou para aprovação.' : 'Salvo.' }
  }

  async remove(user: AuthUser, id: string, ctx: RequestCtx) {
    this.assertCan(user, 'delete')
    const p = await this.load(user, id)
    if (p.status === 'PUBLICANDO') throw new BadRequestException('A postagem está sendo publicada agora. Aguarde terminar.')
    await this.prisma.socialPost.delete({ where: { id } })
    await this.audit.byUser(user, ctx, 'postagens.apagada', 'social_post', id, { titulo: p.title, situacao: p.status })
    return { ok: true, message: p.status === 'PUBLICADO' ? 'Apagada do CRM. A publicação continua no Instagram/Facebook (apague por lá, se quiser).' : 'Postagem apagada.' }
  }

  /** Manda para aprovação (confere se está completa). */
  async submit(user: AuthUser, id: string, ctx: RequestCtx) {
    this.assertCan(user, 'create')
    const p = await this.load(user, id)
    if (!['RASCUNHO', 'ERRO'].includes(p.status)) throw new BadRequestException('Só rascunhos vão para aprovação.')
    const c = await this.clean(user.tenantId, this.stored(p))
    const missing = missingForApproval(c, await this.mediaInfo(user.tenantId, c.mediaIds))
    if (missing.length) throw new BadRequestException(`Falta completar: ${missing.join(' ')}`)
    // Texto já aprovado: com o material anexado, fica agendada direto (sem nova aprovação).
    if (p.preApproved && (await this.integrations(user.tenantId)).metaAds.tokenEnc) {
      await this.prisma.socialPost.update({ where: { id }, data: { status: 'APROVADO', submittedAt: new Date(), approvedAt: new Date(), reviewNote: null, error: null, history: pushHistory(p.history, { at: new Date().toISOString(), by: user.name, what: 'anexou o material: agendada (texto já aprovado)' }) as unknown as Prisma.InputJsonValue } })
      await this.audit.byUser(user, ctx, 'postagens.agendada_pre_aprovada', 'social_post', id, { titulo: p.title, aprovadoPor: p.approvedByName })
      return { ok: true, message: p.scheduledAt && p.scheduledAt.getTime() > Date.now() + 60_000 ? `Texto já aprovado: agendada para ${p.scheduledAt.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' })}.` : 'Texto já aprovado: sai no próximo minuto.' }
    }
    await this.prisma.socialPost.update({ where: { id }, data: { status: 'EM_APROVACAO', submittedAt: new Date(), reviewNote: null, error: null } })
    await this.audit.byUser(user, ctx, 'postagens.enviada_aprovacao', 'social_post', id, { titulo: p.title })
    return { ok: true, message: 'Enviada para aprovação.' }
  }

  /** Aprovar: fica agendada (sem data, ou com a data já chegando, sai no próximo minuto). */
  async approve(user: AuthUser, id: string, ctx: RequestCtx) {
    this.assertCan(user, 'edit')
    const p = await this.load(user, id)
    if (p.status !== 'EM_APROVACAO') throw new BadRequestException('Esta postagem não está aguardando aprovação.')
    const c = await this.clean(user.tenantId, this.stored(p))
    // Sem o material ainda (veio do plano com IA): aprova o texto e volta para o responsável anexar a imagem/vídeo.
    if (!c.mediaIds.length) {
      await this.prisma.socialPost.update({ where: { id }, data: { status: 'RASCUNHO', preApproved: true, approvedById: user.id, approvedByName: user.name.slice(0, 120), approvedAt: new Date(), reviewNote: null, history: pushHistory(p.history, { at: new Date().toISOString(), by: user.name, what: 'aprovou o texto' }) as unknown as Prisma.InputJsonValue } })
      await this.audit.byUser(user, ctx, 'postagens.texto_aprovado', 'social_post', id, { titulo: p.title })
      const after = await this.prisma.socialPost.findUnique({ where: { id } })
      if (after?.assigneeId && after.assigneeId !== user.id) this.notify('ALTERADA', [after], user.name, ['texto aprovado'])
      return { ok: true, message: 'Texto aprovado. Quando o responsável anexar a imagem ou o vídeo e mandar, ela fica agendada direto.' }
    }
    const missing = missingForApproval(c, await this.mediaInfo(user.tenantId, c.mediaIds))
    if (missing.length) throw new BadRequestException(`Não dá para aprovar: ${missing.join(' ')}`)
    // Só para o WhatsApp (sem contas da Meta), não precisa do token da Meta.
    const conn = await this.integrations(user.tenantId)
    if (c.accountIds.length && !conn.metaAds.tokenEnc) throw new BadRequestException('Cadastre o token da Meta em Configurações › Marketing Inteligente antes de aprovar.')
    await this.prisma.socialPost.update({ where: { id }, data: { status: 'APROVADO', approvedById: user.id, approvedByName: user.name.slice(0, 120), approvedAt: new Date(), reviewNote: null } })
    await this.audit.byUser(user, ctx, 'postagens.aprovada', 'social_post', id, { titulo: p.title, quando: p.scheduledAt?.toISOString() ?? 'assim que aprovada' })
    return { ok: true, message: p.scheduledAt && p.scheduledAt.getTime() > Date.now() + 60_000 ? `Aprovada: sai em ${p.scheduledAt.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' })}.` : 'Aprovada: sai no próximo minuto.' }
  }

  /** Devolver para ajustes, com o motivo. */
  async reject(user: AuthUser, id: string, note: string, ctx: RequestCtx) {
    this.assertCan(user, 'edit')
    const p = await this.load(user, id)
    if (!['EM_APROVACAO', 'APROVADO'].includes(p.status)) throw new BadRequestException('Só postagens em aprovação ou agendadas podem voltar para rascunho.')
    await this.prisma.socialPost.update({ where: { id }, data: { status: 'RASCUNHO', reviewNote: note.trim().slice(0, 500) || null, approvedById: null, approvedByName: null, approvedAt: null } })
    await this.audit.byUser(user, ctx, 'postagens.devolvida', 'social_post', id, { titulo: p.title, motivo: note.slice(0, 200) })
    return { ok: true, message: p.status === 'APROVADO' ? 'Agendamento cancelado: a postagem voltou para rascunho.' : 'Devolvida para ajustes.' }
  }

  /**
   * Repete a postagem em outros dias (Stories recorrentes, por exemplo): uma cópia por data, no mesmo horário (ou no
   * informado), com o mesmo texto, mídias e contas. Aprovada (e quem repete pode aprovar): as cópias já saem
   * agendadas; aprovada por outra pessoa, as cópias vão para aprovação; sem aprovação, viram rascunho.
   */
  async repeat(user: AuthUser, id: string, d: { dates?: string[]; weekdays?: number[]; until?: string | null; time?: string | null }, ctx: RequestCtx) {
    this.assertCan(user, 'create')
    const p = await this.load(user, id)
    const sp = (dt: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(dt).replace(', ', 'T')
    const now = sp(new Date())
    const own = p.scheduledAt ? sp(p.scheduledAt) : null
    const time = typeof d.time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(d.time) ? d.time : (own?.slice(11, 16) ?? '09:00')
    const dates = repeatDates({ dates: d.dates, weekdays: d.weekdays, until: d.until, from: now.slice(0, 10), skip: own?.slice(0, 10) ?? null, today: now.slice(0, 10) }).filter((day) => `${day}T${time}` > now)
    if (!dates.length) throw new BadRequestException('Escolha pelo menos um dia (de hoje em diante, num horário que ainda não passou).')
    const approved = !!p.approvedAt && !p.preApproved && ['APROVADO', 'PUBLICANDO', 'PUBLICADO', 'ERRO'].includes(p.status)
    const approver = can(user.permissions, user.role.isSystem, 'postagens', 'edit')
    const status = approved ? (approver ? 'APROVADO' : 'EM_APROVACAO') : 'RASCUNHO'
    const at = new Date().toISOString()
    await this.prisma.socialPost.createMany({
      data: dates.map((day) => ({
        tenantId: user.tenantId,
        title: p.title,
        caption: p.caption,
        accountIds: p.accountIds,
        networks: p.networks,
        format: p.format,
        mediaIds: p.mediaIds,
        ...(p.whatsapp ? { whatsapp: p.whatsapp as Prisma.InputJsonValue } : {}),
        briefing: p.briefing,
        assigneeId: p.assigneeId,
        assigneeName: p.assigneeName,
        preApproved: p.preApproved,
        // Horário de Brasília (sem horário de verão).
        scheduledAt: new Date(`${day}T${time}:00-03:00`),
        status,
        publicToken: randomBytes(24).toString('base64url'),
        history: pushHistory([], { at, by: user.name, what: `repetiu a postagem de ${own ? `${own.slice(8, 10)}/${own.slice(5, 7)}` : 'outro dia'}` }) as unknown as Prisma.InputJsonValue,
        createdById: user.id,
        createdByName: user.name.slice(0, 120),
        ...(status === 'APROVADO' ? { approvedById: user.id, approvedByName: user.name.slice(0, 120), approvedAt: new Date(), submittedAt: new Date() } : status === 'EM_APROVACAO' ? { submittedAt: new Date() } : p.preApproved ? { approvedById: p.approvedById, approvedByName: p.approvedByName, approvedAt: p.approvedAt } : {}),
      })),
    })
    await this.audit.byUser(user, ctx, 'postagens.repetida', 'social_post', id, { titulo: p.title, dias: dates, horario: time, situacao: status })
    const list = dates.map((x) => `${x.slice(8, 10)}/${x.slice(5, 7)}`).join(', ')
    return { ok: true, count: dates.length, message: `${dates.length} cópia(s) às ${time} (${list}): ${status === 'APROVADO' ? 'já agendadas' : status === 'EM_APROVACAO' ? 'enviadas para aprovação' : 'em rascunho'}.` }
  }

  /** Publicar agora (aprovada ou com erro: tenta de novo só as redes que faltaram). */
  async publishNow(user: AuthUser, id: string, ctx: RequestCtx) {
    this.assertCan(user, 'edit')
    const p = await this.load(user, id)
    if (!['APROVADO', 'ERRO'].includes(p.status)) throw new BadRequestException(p.status === 'EM_APROVACAO' ? 'Aprove a postagem antes de publicar.' : p.status === 'RASCUNHO' ? 'A postagem está em rascunho: envie para aprovação e aprove antes de publicar.' : p.status === 'PUBLICANDO' ? 'A postagem está sendo publicada agora. Aguarde terminar.' : p.status === 'PUBLICADO' ? 'A postagem já foi publicada.' : 'Esta postagem não pode ser publicada agora.')
    if (p.status === 'ERRO' && !p.approvedAt) throw new BadRequestException('Aprove a postagem antes de publicar.')
    const claimed = await this.prisma.socialPost.updateMany({ where: { id, status: p.status }, data: { status: 'PUBLICANDO' } })
    if (!claimed.count) throw new BadRequestException('A postagem já está sendo publicada.')
    await this.audit.byUser(user, ctx, 'postagens.publicar_agora', 'social_post', id, { titulo: p.title })
    const r = await this.publish(id)
    return { ok: r.status === 'PUBLICADO', status: r.status, message: r.status === 'PUBLICADO' ? 'Publicada.' : `Não publicou: ${r.error ?? 'erro'}` }
  }

  // ---------- Publicação ----------

  /** A cada minuto: publica as aprovadas cuja hora chegou (sem data = assim que aprovadas). */
  async tick() {
    if (this.running) return
    this.running = true
    try {
      const due = await this.prisma.socialPost.findMany({ where: { status: 'APROVADO', OR: [{ scheduledAt: null }, { scheduledAt: { lte: new Date() } }] }, orderBy: { scheduledAt: 'asc' }, take: 10, select: { id: true } })
      for (const d of due) {
        const claimed = await this.prisma.socialPost.updateMany({ where: { id: d.id, status: 'APROVADO' }, data: { status: 'PUBLICANDO' } })
        if (claimed.count) await this.publish(d.id)
      }
      // Ficou "publicando" (o servidor reiniciou no meio): volta como erro para alguém conferir e tentar de novo.
      await this.prisma.socialPost.updateMany({ where: { status: 'PUBLICANDO', updatedAt: { lt: new Date(Date.now() - 30 * 60_000) } }, data: { status: 'ERRO', error: 'A publicação foi interrompida. Confira no Instagram/Facebook se saiu e, se não, publique de novo.' } })
      if (Date.now() - this.lastReminders > 30 * 60_000) {
        this.lastReminders = Date.now()
        await this.remind()
      }
      if (Date.now() - this.lastRenew > IG_RENEW_EVERY_MS) {
        this.lastRenew = Date.now()
        await this.renewInstagramTokens()
      }
    } catch (err) {
      this.logger.warn(`Postagens: ${(err as Error).message}`)
    } finally {
      this.running = false
    }
  }

  /** Endereço público de uma mídia da postagem (a Meta baixa daqui). */
  mediaUrl(token: string, mediaId: string) {
    return `${env.appUrl}/api/public/postagens/${token}/${mediaId}`
  }

  private async publish(id: string) {
    const p = await this.prisma.socialPost.findUniqueOrThrow({ where: { id } })
    const results: PostResults = { ...((p.results as PostResults | null) ?? {}) }
    let error: string | null = null
    try {
      const cache = new Map<string, MetaPublisher>()
      const media = await this.prisma.socialMedia.findMany({ where: { tenantId: p.tenantId, id: { in: p.mediaIds } }, select: { id: true, kind: true } })
      const ordered = p.mediaIds.map((m) => media.find((x) => x.id === m)).filter((m): m is NonNullable<typeof m> => !!m)
      if (!ordered.length) throw new Error('As mídias da postagem foram apagadas da biblioteca.')
      const input = { format: p.format as PostFormat, caption: p.caption, media: ordered.map((m) => ({ kind: m.kind as 'imagem' | 'video', url: this.mediaUrl(p.publicToken, m.id) })) }
      const accounts = await this.accounts(p.tenantId)
      // Uma conta por vez: cada uma tem o seu resultado (e a nova tentativa pula as que já saíram).
      for (const id of pendingAccounts(p.accountIds, results)) {
        const a = accounts.find((x) => x.id === id)
        try {
          if (!a) throw new Error('Conta removida da lista de contas de Postagens.')
          const meta = await this.publisherFor(p.tenantId, a, cache)
          const r = a.network === 'instagram' ? await meta.instagram(a.externalId, input) : await meta.facebook(a.externalId, input)
          results[id] = { ...r, network: a.network, name: a.name }
        } catch (err) {
          results[id] = { error: (err as Error).message.slice(0, 400), at: new Date().toISOString(), network: a?.network, name: a?.name ?? id }
        }
      }
      const failed = p.accountIds.filter((id) => !results[id]?.id)
      if (failed.length) error = failed.map((id) => `${results[id]?.network === 'facebook' ? 'Facebook' : 'Instagram'} ${results[id]?.name ?? ''}: ${results[id]?.error ?? 'não publicou'}`).join(' · ')
    } catch (err) {
      error = (err as Error).message.slice(0, 400)
    }
    const done = !error
    const r = await this.prisma.socialPost.update({ where: { id }, data: { status: done ? 'PUBLICADO' : 'ERRO', results: results as unknown as Prisma.InputJsonValue, error, ...(done ? { publishedAt: new Date() } : {}) } })
    await this.audit.log({ tenantId: p.tenantId, action: done ? 'postagens.publicada' : 'postagens.erro', entity: 'social_post', entityId: id, data: { titulo: p.title, erro: error } })
    if (error) this.logger.warn(`Postagem não publicada (${p.title}): ${error}`)
    return r
  }

  /** Mídia para a Meta baixar: só de postagem aprovada, publicando, com erro ou publicada há pouco. */
  async publicMedia(token: string, mediaId: string) {
    const p = await this.prisma.socialPost.findFirst({ where: { publicToken: token, mediaIds: { has: mediaId } }, select: { tenantId: true, status: true, publishedAt: true } })
    const open = p && (['APROVADO', 'PUBLICANDO', 'ERRO'].includes(p.status) || (p.status === 'PUBLICADO' && p.publishedAt && Date.now() - p.publishedAt.getTime() < PUBLIC_AFTER_MS))
    if (!p || !open) throw new NotFoundException()
    const m = await this.prisma.socialMedia.findFirst({ where: { id: mediaId, tenantId: p.tenantId } })
    if (!m) throw new NotFoundException()
    const { full } = await this.files.pathOf(m.fileId)
    return { mime: m.mime, path: full }
  }

  // ---------- IA ----------

  private async system(tenantId: string) {
    const b = await this.settings.branding(tenantId)
    return postSystem(b.shortName || b.appName, await this.ai.about(tenantId))
  }

  /** Prévia do feed e conferência da legenda (tamanho, primeira linha, gancho, hashtags, um pedido, palavras de busca). */
  checkCaption(user: AuthUser, d: { caption?: string; keywords?: string[] }) {
    this.assertCan(user, 'view')
    return checkCaption((d.caption ?? '').slice(0, 5000), d.keywords ?? [])
  }

  /** Nota de cada abertura (melhor primeiro) e o tempo das falas do roteiro. */
  checkReels(user: AuthUser, d: { hooks?: string[]; lines?: { text: string; screen?: string }[]; seconds?: number }) {
    this.assertCan(user, 'view')
    const hooks = (d.hooks ?? []).filter((h) => h.trim()).slice(0, 6).map(hookScore).sort((a, b) => b.score - a.score)
    return { hooks, sheet: beatSheet((d.lines ?? []).slice(0, 20), Math.min(90, Math.max(7, Number(d.seconds) || 30))) }
  }

  /** Roteiro de Reels com a IA: 3 aberturas com nota, as falas com o tempo de cada uma e a legenda. */
  async aiReels(user: AuthUser, d: { topic?: string; productId?: string; seconds?: number; instruction?: string }) {
    this.assertCan(user, 'create')
    const product = d.productId ? await this.prisma.storeProduct.findFirst({ where: { id: d.productId, tenantId: user.tenantId }, select: { name: true, brand: true, code: true } }) : null
    if (!d.topic?.trim() && !product) throw new BadRequestException('Escreva o tema do Reels (ex.: sinais de que o filtro de ar da JS200 precisa de troca).')
    const seconds = Math.min(90, Math.max(7, Number(d.seconds) || 30))
    const raw = await this.ai.complete(user.tenantId, await this.system(user.tenantId), reelsPrompt({ topic: (d.topic ?? '').slice(0, 500), seconds, product, instruction: d.instruction?.slice(0, 400) }), 3000)
    const r = parseReels(raw)
    if (!r) throw new BadRequestException('A IA não devolveu um roteiro válido. Tente de novo.')
    return { ...this.checkReels(user, { hooks: r.hooks, lines: r.lines, seconds }), lines: r.lines, caption: r.caption, seconds }
  }

  /** O que deu resultado no Instagram nos últimos 90 dias (para o plano da semana): formatos, dias, horários e posts. */
  private async results(tenantId: string) {
    const since = new Date(Date.now() - 90 * 86_400_000)
    const posts = await this.prisma.mktSocialPost.findMany({
      where: { tenantId, network: 'instagram', publishedAt: { gte: since } },
      select: { postId: true, profileId: true, publishedAt: true, format: true, caption: true, permalink: true, reach: true, likes: true, comments: true, shares: true, saves: true },
      take: 2000,
    })
    if (!posts.length) return { text: '', findings: [] as string[] }
    const audit = auditPosts(posts, posts)
    const times = postTimes(posts).best.map((b) => b.label)
    return { text: planInsights(audit, times), findings: audit.measured >= 3 ? [...audit.findings, ...(times.length ? [`Horários com mais alcance: ${times.join('; ')}.`] : [])] : [] }
  }

  async aiCaption(user: AuthUser, d: { topic?: string; network?: string; format?: string; productId?: string; current?: string; instruction?: string; keywords?: string[] }) {
    this.assertCan(user, 'create')
    const product = d.productId ? await this.prisma.storeProduct.findFirst({ where: { id: d.productId, tenantId: user.tenantId }, select: { name: true, brand: true, code: true, url: true } }) : null
    const prompt = captionPrompt({ topic: (d.topic ?? '').slice(0, 500), network: d.network === 'facebook' ? 'Facebook' : d.network === 'ambos' ? 'Instagram e Facebook' : 'Instagram', format: (FORMATS as readonly string[]).includes(d.format ?? '') ? d.format! : 'FEED', product, current: d.current?.slice(0, 2200), instruction: d.instruction?.slice(0, 400), keywords: (d.keywords ?? []).slice(0, 10) })
    if (!d.topic?.trim() && !product && !d.current?.trim()) throw new BadRequestException('Escreva o tema, escolha um produto ou escreva a legenda para a IA melhorar.')
    const raw = await this.ai.complete(user.tenantId, await this.system(user.tenantId), prompt, 1500)
    return { caption: cleanCaption(raw) }
  }

  async aiPlan(user: AuthUser, d: Partial<PlanInput> & { accountIds?: string[] }) {
    this.assertCan(user, 'create')
    const day = /^\d{4}-\d{2}-\d{2}$/
    if (!day.test(d.from ?? '') || !day.test(d.to ?? '') || d.from! > d.to!) throw new BadRequestException('Escolha o período (de / até).')
    if (Date.parse(d.to!) - Date.parse(d.from!) > 62 * 86_400_000) throw new BadRequestException('Período de no máximo 2 meses por vez.')
    const input: PlanInput = {
      from: d.from!,
      to: d.to!,
      perWeek: Math.min(14, Math.max(1, Math.round(Number(d.perWeek) || 3))),
      themes: (d.themes ?? '').slice(0, 800),
      networks: networksOf(d.accountIds ?? [], await this.accounts(user.tenantId)),
      formats: (d.formats ?? []).filter((f): f is PostFormat => (FORMATS as readonly string[]).includes(f)),
      times: (d.times ?? []).filter((t) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t)).slice(0, 6),
    }
    if (!input.networks.length) input.networks = ['instagram', 'facebook']
    if (!input.formats.length) input.formats = ['FEED', 'STORIES']
    // Com base no que deu resultado: a análise dos posts dos últimos 90 dias vai junto no pedido.
    const results = await this.results(user.tenantId)
    input.results = results.text
    input.recent = await this.recentText(user.tenantId)
    const raw = await this.ai.complete(user.tenantId, await this.system(user.tenantId), planPrompt(input), 16000)
    const items = parsePlan(raw, input)
    if (!items.length) throw new BadRequestException('A IA não devolveu um calendário válido. Tente de novo (ou diminua o período).')
    return { items, basedOn: results.findings }
  }

  /**
   * Refaz uma postagem do plano conforme a instrução escrita (e o texto editado), com os dados da empresa e os posts
   * recentes. Mantém a data, o horário e o tipo de material.
   */
  async aiRedo(user: AuthUser, d: { item: Partial<PlanItem>; instruction?: string; accountIds?: string[] }) {
    this.assertCan(user, 'create')
    const it = d.item ?? {}
    const material = (PLAN_MATERIALS as readonly string[]).includes(it.material ?? '') ? (it.material as PlanMaterial) : (FORMATS as readonly string[]).includes(it.format ?? '') ? (it.format as PlanMaterial) : 'FEED'
    if (!/^\d{4}-\d{2}-\d{2}$/.test(it.date ?? '') || !/^([01]\d|2[0-3]):[0-5]\d$/.test(it.time ?? '')) throw new BadRequestException('Postagem sem data ou horário.')
    const instruction = (d.instruction ?? '').trim().slice(0, 800)
    const networks = networksOf(d.accountIds ?? [], await this.accounts(user.tenantId))
    const [results, recent] = await Promise.all([this.results(user.tenantId), this.recentText(user.tenantId)])
    const input: PlanInput = { from: it.date!, to: it.date!, perWeek: 1, themes: '', networks: networks.length ? networks : ['instagram', 'facebook'], formats: [material], times: [it.time!], results: results.text, recent }
    const prompt = redoPrompt({ title: (it.title ?? '').slice(0, 120), caption: (it.caption ?? '').slice(0, 2500), briefing: (it.briefing ?? '').slice(0, 6000), material }, instruction, input)
    const raw = await this.ai.complete(user.tenantId, await this.system(user.tenantId), prompt, 4000)
    const item = parsePlan(raw, input)[0]
    if (!item) throw new BadRequestException('A IA não devolveu a postagem refeita. Tente de novo ou mude a instrução.')
    return { item: { ...item, date: it.date!, time: it.time! } }
  }

  /** Os últimos posts publicados e o que já está agendado (a IA sugere assuntos diferentes, seguindo os que deram resultado). */
  private async recentText(tenantId: string) {
    const [published, planned] = await Promise.all([
      this.prisma.mktSocialPost.findMany({ where: { tenantId, publishedAt: { gte: new Date(Date.now() - 120 * 86_400_000) } }, orderBy: { publishedAt: 'desc' }, take: 30, select: { publishedAt: true, format: true, caption: true, likes: true, comments: true, shares: true, saves: true } }),
      this.prisma.socialPost.findMany({ where: { tenantId, status: { not: 'ERRO' }, scheduledAt: { gte: new Date(Date.now() - 30 * 86_400_000) } }, orderBy: { scheduledAt: 'asc' }, take: 40, select: { scheduledAt: true, title: true } }),
    ])
    return recentPostsText(
      published.map((p) => ({ date: p.publishedAt.toISOString().slice(0, 10), format: p.format, caption: p.caption ?? '', interactions: p.likes === null && p.comments === null ? null : (p.likes ?? 0) + (p.comments ?? 0) + (p.shares ?? 0) + (p.saves ?? 0) })),
      planned.map((p) => ({ date: p.scheduledAt!.toISOString().slice(0, 10), title: p.title })),
    )
  }

  /** Cria os rascunhos do calendário sugerido (sem mídia: escolha as imagens em cada um). */
  async createDrafts(user: AuthUser, d: { items: { date: string; time: string; format: string; title: string; caption: string; imageIdea?: string; briefing?: string }[]; accountIds: string[]; assigneeId?: string | null; mode?: 'RASCUNHO' | 'APROVACAO' | 'APROVADO' }, ctx: RequestCtx) {
    this.assertCan(user, 'create')
    // Rascunho, mandar o texto para aprovação, ou já aprovar o texto (quem pode aprovar): com o material, sai agendada.
    const mode = d.mode === 'APROVADO' || d.mode === 'APROVACAO' ? d.mode : 'RASCUNHO'
    if (mode === 'APROVADO') this.assertCan(user, 'edit')
    const stage =
      mode === 'APROVADO'
        ? { preApproved: true, approvedById: user.id, approvedByName: user.name.slice(0, 120), approvedAt: new Date() }
        : mode === 'APROVACAO'
          ? { status: 'EM_APROVACAO', submittedAt: new Date() }
          : {}
    const list = (d.items ?? []).slice(0, 40)
    const assignee = await this.assigneeOf(user.tenantId, d.assigneeId)
    const created: Prisma.SocialPostGetPayload<object>[] = []
    let n = 0
    for (const it of list) {
      const at = Date.parse(`${it.date}T${it.time}:00-03:00`)
      const c = await this.clean(user.tenantId, { title: it.title, caption: it.caption, format: it.format, accountIds: d.accountIds, scheduledAt: Number.isFinite(at) ? new Date(at).toISOString() : null })
      const made = await this.prisma.socialPost.create({ data: { tenantId: user.tenantId, ...c, briefing: (it.briefing ?? '').trim().slice(0, 6000) || (it.imageIdea ? `Imagem: ${it.imageIdea.slice(0, 900)}` : null), ...assignee, ...stage, history: pushHistory([], { at: new Date().toISOString(), by: user.name, what: mode === 'APROVADO' ? 'criou pelo plano com IA e aprovou o texto' : mode === 'APROVACAO' ? 'criou pelo plano com IA e mandou o texto para aprovação' : 'criou pelo plano com IA' }) as unknown as Prisma.InputJsonValue, publicToken: randomBytes(24).toString('base64url'), createdById: user.id, createdByName: user.name.slice(0, 120) } })
      created.push(made)
      n++
    }
    await this.audit.byUser(user, ctx, 'postagens.calendario_ia', 'social_post', undefined, { rascunhos: n })
    if (assignee.assigneeId && assignee.assigneeId !== user.id && created.length) this.notify('ATRIBUIDA', created, user.name)
    const next = mode === 'APROVADO' ? 'Texto já aprovado: com a imagem ou o vídeo anexado, cada uma fica agendada direto.' : mode === 'APROVACAO' ? 'O texto foi para aprovação; depois, é só anexar a imagem ou o vídeo.' : 'Escolha a imagem de cada uma e mande para aprovação.'
    return { ok: true, created: n, message: `${n} postagem(ns) criada(s) no calendário${assignee.assigneeName ? ` para ${assignee.assigneeName}` : ''}. ${next}` }
  }

  // ---------- Responsável e avisos por e-mail ----------

  /** Quem pode ser responsável: usuários ativos com permissão de criar postagens (ou Administrador). */
  async assignees(user: AuthUser) {
    this.assertCan(user, 'view')
    const users = await this.prisma.user.findMany({
      where: { tenantId: user.tenantId, active: true, deletedAt: null, role: { OR: [{ isSystem: true }, { permissions: { some: { module: 'postagens', canCreate: true } } }] } },
      orderBy: { name: 'asc' },
      select: { id: true, name: true },
    })
    return { items: users }
  }

  /** Responsável escolhido (precisa ser usuário ativo da empresa); null/vazio tira o responsável. */
  private async assigneeOf(tenantId: string, id: string | null | undefined): Promise<{ assigneeId: string | null; assigneeName: string | null }> {
    if (!id) return { assigneeId: null, assigneeName: null }
    const u = await this.prisma.user.findFirst({ where: { id, tenantId, active: true, deletedAt: null }, select: { id: true, name: true } })
    if (!u) throw new BadRequestException('Responsável não encontrado (usuário inativo ou de outra empresa).')
    return { assigneeId: u.id, assigneeName: u.name.slice(0, 120) }
  }

  /** E-mail ao responsável, em segundo plano (falha só vai para o log). Várias postagens: um e-mail só. */
  private notify(kind: NoticeKind, posts: Prisma.SocialPostGetPayload<object>[], by: string, what?: string[]) {
    void this.sendNotice(kind, posts, by, what).catch((err: unknown) => this.logger.warn(`Aviso de postagem (${kind}) não enviado: ${(err as Error).message}`))
  }

  private async sendNotice(kind: NoticeKind, posts: Prisma.SocialPostGetPayload<object>[], by: string, what?: string[], reminder?: ReturnType<typeof reminderFor>) {
    const first = posts[0]
    if (!first?.assigneeId) return
    const u = await this.prisma.user.findFirst({ where: { id: first.assigneeId, tenantId: first.tenantId, active: true, deletedAt: null }, select: { name: true, email: true } })
    if (!u?.email) return
    const branding = await this.settings.branding(first.tenantId)
    const texts = posts.map((p) => noticeText(kind, p, { by, what, reminder }))
    const subject = posts.length > 1 ? `${posts.length} postagens novas para você` : texts[0]!.subject
    const blocks = texts.map((t) => t.lines.join('\n'))
    const link = `${env.appUrl}/postagens${posts.length === 1 ? `?postagem=${first.id}` : ''}`
    const intro = posts.length > 1 ? `${by} criou ${posts.length} postagens para você produzir:` : ''
    await this.mail.sendNotice(first.tenantId, {
      to: u.email,
      subject: `${subject} - ${branding.appName}`,
      text: `Olá, ${u.name}.\n\n${intro ? `${intro}\n\n` : ''}${blocks.join('\n\n')}\n\n${link}`,
      html: this.mail.simpleTemplate(branding, {
        title: subject,
        greeting: `Olá, ${u.name}.`,
        body: [intro, ...blocks].filter(Boolean).join('\n\n'),
        buttonLabel: posts.length > 1 ? 'Ver o calendário' : 'Abrir a postagem',
        buttonUrl: link,
        footnote: 'Aviso automático das Postagens. Você recebe porque é o responsável pelo material.',
      }),
    })
  }

  /** Lembrete diário do prazo do material para o responsável (postagens ainda em rascunho perto da data). */
  private async remind() {
    const now = new Date()
    const soon = new Date(now.getTime() + 4 * 86_400_000)
    const posts = await this.prisma.socialPost.findMany({ where: { assigneeId: { not: null }, status: { in: ['RASCUNHO', 'ERRO'] }, scheduledAt: { gte: new Date(now.getTime() - 3 * 86_400_000), lte: soon } }, take: 300 })
    for (const p of posts) {
      const r = reminderFor(p, now)
      if (!r) continue
      // Marca antes de enviar: um lembrete por dia, mesmo que o envio falhe.
      const claimed = await this.prisma.socialPost.updateMany({ where: { id: p.id, OR: [{ remindedAt: null }, { remindedAt: { lt: new Date(`${brDay(now)}T03:00:00Z`) } }] }, data: { remindedAt: now } })
      if (!claimed.count) continue
      await this.sendNotice('PRAZO', [p], 'Sistema', undefined, r).catch((err: unknown) => this.logger.warn(`Lembrete de postagem não enviado: ${(err as Error).message}`))
    }
  }

  /** Imagem com a IA gratuita (volta para a tela, que enquadra, converte em JPEG e guarda na biblioteca). */
  async aiImage(user: AuthUser, d: { idea?: string; format?: string }) {
    this.assertCan(user, 'create')
    const idea = (d.idea ?? '').trim().slice(0, 600)
    if (idea.length < 5) throw new BadRequestException('Descreva a imagem (ex.: escavadeira trabalhando em obra, ao entardecer).')
    const format = (FORMATS as readonly string[]).includes(d.format ?? '') ? (d.format as PostFormat) : 'FEED'
    return this.ai.image(user.tenantId, imagePrompt(idea, format), format === 'FEED' ? '1:1' : '9:16')
  }
}

/** Primeiros bytes do arquivo (para conferir o tipo sem ler o vídeo inteiro). */
async function readHead(path: string, n: number) {
  const fh = await open(path, 'r')
  try {
    const buf = Buffer.alloc(n)
    const { bytesRead } = await fh.read(buf, 0, n, 0)
    return buf.subarray(0, bytesRead)
  } finally {
    await fh.close()
  }
}
