import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common'
import { AuditService } from '../audit/audit.service'
import type { RequestCtx } from '../common/decorators'
import { type Action, can } from '../common/permissions'
import type { AuthUser } from '../common/types'
import { EmailAiService } from '../email/ia.service'
import { Prisma } from '../generated/prisma/client'
import { DEFAULT_MAGAZORD, MagazordService, type MagazordSettings } from '../integracoes/magazord.service'
import { parseSeoAnswer, SEO_FIELDS, type SeoField, type SeoFields, seoPrompt } from '../integracoes/seo'
import { PrismaService } from '../prisma/prisma.service'
import { SettingsService } from '../settings/settings.service'
import {
  AUTO_FIELDS,
  AUTO_SKIP_DAYS,
  autoFields,
  autoPayload,
  classifyAiError,
  cleanSeoAutoConfig,
  DAILY_CHECK_HOUR,
  dailyCheckDue,
  DEFAULT_SEO_AUTO,
  driftDecision,
  quotaResumeAt,
  type SeoAutoConfig,
  shouldQueue,
  spClock,
} from './seo-automatico'
import { SeoService } from './seo.service'

const CONFIG_KEY = 'seo_automatico'
const RUN_KEY = 'seo_automatico_fila'
const CHECK_KEY = 'seo_automatico_conferencia'
const TICK_MS = 5 * 60_000
/** Pausa entre as chamadas da IA gratuita (Gemini tem limite de pedidos por minuto). */
const AI_GAP_MS = 4_500
/** Pausa entre as leituras na Magazord (conferência diária e leitura dos produtos novos). */
const READ_GAP_MS = 400
/** Produto lido há menos que isso não é lido de novo antes da IA. */
const FRESH_MS = 10 * 60_000
/** Gemini ou Magazord fora do ar: tenta o mesmo produto de novo depois disso (até 3 vezes). */
const TEMP_PAUSE_MS = 5 * 60_000
const CONFIG_PAUSE_MS = 60 * 60_000
const BY = 'SEO automático'
const LABEL = Object.fromEntries(SEO_FIELDS.map((f) => [f.key, f.label])) as Record<SeoField, string>

export interface SeoAutoRun {
  /** rodando, pausado (limite da IA ou erro temporário: volta sozinho), parado (pela pessoa) ou concluido. */
  status: 'rodando' | 'pausado' | 'parado' | 'concluido'
  /** lendo: lendo na Magazord os produtos que o CRM ainda não conhece; ia: escrevendo e enviando. */
  phase: 'lendo' | 'ia'
  origin: 'manual' | 'diario'
  mode: SeoAutoConfig['mode']
  fields: SeoField[]
  redo: boolean
  total: number
  done: number
  sent: number
  review: number
  unchanged: number
  errors: number
  readTotal: number
  readDone: number
  startedAt: string
  finishedAt: string | null
  by: string | null
  pausedUntil: string | null
  pauseReason: string | null
  quotaStreak: number
  lastError: string | null
}

export interface SeoAutoCheck {
  day: string
  at: string
  finishedAt: string | null
  running: boolean
  checked: number
  total: number
  drifted: number
  resent: number
  review: number
  errors: number
  queuedNew: number
  lastError: string | null
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms).unref())
const pick = (f: Partial<SeoFields>, keys: readonly SeoField[]) => Object.fromEntries(keys.filter((k) => typeof f[k] === 'string').map((k) => [k, f[k]!])) as Partial<SeoFields>
const json = (v: unknown) => v as Prisma.InputJsonValue

/**
 * SEO automático: "Aplicar em todos" (a IA gratuita escreve a meta-description e a descrição resumida de cada produto
 * da loja e o CRM envia, um por vez, pausando quando a cota do Gemini acaba) e a conferência diária (às 4h de São Paulo:
 * texto que o CRM enviou e foi mudado fora dele, por alguém ou pelo ERP, volta sozinho ou fica para revisar).
 * Nunca mexe em títulos, URL nem na descrição completa (ver seo-automatico.ts).
 */
@Injectable()
export class SeoAutoService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(SeoAutoService.name)
  private timer: NodeJS.Timeout | null = null
  private boot: NodeJS.Timeout | null = null
  /** Fila sendo processada nesta instância, por empresa. */
  private readonly running = new Set<string>()
  /** Conferência diária em andamento, por empresa. */
  private readonly checking = new Set<string>()

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
    private readonly magazord: MagazordService,
    private readonly ai: EmailAiService,
    private readonly seo: SeoService,
  ) {}

  onApplicationBootstrap() {
    this.timer = setInterval(() => void this.tick(), TICK_MS)
    this.timer.unref()
    // Depois de reiniciar, continua a fila que estava rodando.
    this.boot = setTimeout(() => void this.tick(), 60_000)
    this.boot.unref()
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer)
    if (this.boot) clearTimeout(this.boot)
  }

  private assertCan(user: AuthUser, action: Action) {
    if (!can(user.permissions, user.role.isSystem, 'seo_ecommerce', action)) throw new ForbiddenException('Você não tem permissão para esta ação.')
  }

  private async store(tenantId: string) {
    return { ...DEFAULT_MAGAZORD, ...(await this.settings.get<Partial<MagazordSettings>>(tenantId, 'magazord', {})) }
  }

  async config(tenantId: string) {
    return cleanSeoAutoConfig(await this.settings.get<Partial<SeoAutoConfig>>(tenantId, CONFIG_KEY, {}))
  }

  private async getRun(tenantId: string) {
    const r = await this.prisma.tenantSetting.findUnique({ where: { tenantId_key: { tenantId, key: RUN_KEY } }, select: { value: true } })
    return (r?.value as SeoAutoRun | null) ?? null
  }

  /** Lê e grava na hora (a pessoa pode ter parado a fila enquanto um produto era processado). */
  private async patchRun(tenantId: string, fn: (r: SeoAutoRun) => SeoAutoRun) {
    const cur = await this.getRun(tenantId)
    if (!cur) return null
    return this.settings.set(tenantId, RUN_KEY, fn(cur))
  }

  private async getCheck(tenantId: string) {
    const r = await this.prisma.tenantSetting.findUnique({ where: { tenantId_key: { tenantId, key: CHECK_KEY } }, select: { value: true } })
    return (r?.value as SeoAutoCheck | null) ?? null
  }

  // ---------- Agendamento ----------

  /** A cada 5 minutos: continua a fila (ou volta da pausa da cota) e roda a conferência diária a partir das 4h. */
  async tick(now = Date.now()) {
    try {
      const rows = await this.prisma.tenantSetting.findMany({ where: { key: 'magazord' }, select: { tenantId: true, value: true } })
      for (const r of rows) {
        const s = { ...DEFAULT_MAGAZORD, ...(r.value as Partial<MagazordSettings>) }
        if (!s.enabled) continue
        const T = r.tenantId
        const run = await this.getRun(T)
        if (run && !this.running.has(T)) {
          if (run.status === 'rodando') void this.loop(T)
          else if (run.status === 'pausado' && (!run.pausedUntil || Date.parse(run.pausedUntil) <= now)) {
            await this.patchRun(T, (x) => (x.status === 'pausado' ? { ...x, status: 'rodando', pausedUntil: null, pauseReason: null } : x))
            void this.loop(T)
          }
        }
        if (this.checking.has(T)) continue
        const check = await this.getCheck(T)
        if (!dailyCheckDue(check?.day, now)) continue
        // Só para quem já usou o automático ou tem texto enviado pelo CRM para proteger.
        const guarded = await this.prisma.seoAutoItem.count({ where: { tenantId: T, sentAt: { not: null } } })
        if (run || guarded) void this.dailyCheck(T, null)
      }
    } catch (err) {
      this.logger.warn(`SEO automático: ${(err as Error).message}`)
    }
  }

  // ---------- Tela ----------

  async view(user: AuthUser) {
    this.assertCan(user, 'view')
    const T = user.tenantId
    const [config, run, check, groups, drifted, aiAvailable] = await Promise.all([
      this.config(T),
      this.getRun(T),
      this.getCheck(T),
      this.prisma.seoAutoItem.groupBy({ by: ['status'], where: { tenantId: T }, _count: true }),
      this.prisma.seoAutoItem.findMany({
        where: { tenantId: T, driftFields: { isEmpty: false } },
        orderBy: { driftAt: 'desc' },
        take: 200,
        select: { id: true, sent: true, driftFields: true, driftValues: true, driftAt: true, product: { select: { id: true, name: true, productCode: true, derivationCode: true, image: true } } },
      }),
      this.ai.available(T),
    ])
    const guarded = await this.prisma.seoAutoItem.count({ where: { tenantId: T, sentAt: { not: null } } })
    return {
      config,
      run: run ? { ...run, running: this.running.has(T) } : null,
      check: check ? { ...check, running: this.checking.has(T) } : null,
      counts: Object.fromEntries(groups.map((g) => [g.status, g._count])),
      guarded,
      drifted,
      aiAvailable,
      checkHour: DAILY_CHECK_HOUR,
      skipDays: AUTO_SKIP_DAYS,
      fields: SEO_FIELDS.filter((f) => [...AUTO_FIELDS, 'searchKeywords'].includes(f.key)).map((f) => ({ key: f.key, label: f.label })),
    }
  }

  async saveConfig(user: AuthUser, raw: Record<string, unknown>, ctx: RequestCtx) {
    this.assertCan(user, 'edit')
    const next = cleanSeoAutoConfig(raw, await this.config(user.tenantId))
    await this.settings.set(user.tenantId, CONFIG_KEY, next)
    await this.audit.byUser(user, ctx, 'seo.automatico.config', 'settings', CONFIG_KEY, { ...next })
    return this.view(user)
  }

  /** Quantos produtos ativos entrariam no "Aplicar em todos" (para a confirmação). */
  async preview(user: AuthUser, redo: boolean) {
    this.assertCan(user, 'view')
    const T = user.tenantId
    const catalog = await this.seo.catalogByPopularity(T)
    const { queue, unknown } = await this.plan(T, catalog, redo)
    return { products: queue.length, unknown, catalog: catalog.length, fields: autoFields(await this.config(T)).map((k) => LABEL[k]) }
  }

  /**
   * Produtos que entram na fila: os do CRM com alguma derivação ativa na loja, na ordem dos mais vendidos e mais
   * vistos. `unknown` = códigos da loja que o CRM ainda não leu (são lidos antes, na fase "lendo").
   */
  private async plan(tenantId: string, catalog: string[], redo: boolean) {
    const order = new Map(catalog.map((c, i) => [c, i]))
    const products = await this.prisma.seoProduct.findMany({ where: { tenantId }, select: { id: true, productCode: true, derivationCode: true, derivations: true, autoItem: { select: { id: true, status: true, processedAt: true } } } })
    const covered = new Set<string>()
    const queue: { id: string; itemId: string | null; priority: number }[] = []
    for (const p of products) {
      const codes = [...p.derivations, p.derivationCode, p.productCode]
      codes.forEach((c) => covered.add(c))
      const idx = codes.map((c) => order.get(c)).filter((n): n is number => n !== undefined)
      if (!idx.length) continue
      if (!shouldQueue(p.autoItem, redo)) continue
      queue.push({ id: p.id, itemId: p.autoItem?.id ?? null, priority: Math.min(...idx) })
    }
    return { queue, unknown: catalog.filter((c) => !covered.has(c)).length, uncovered: catalog.filter((c) => !covered.has(c)) }
  }

  /** Coloca os produtos na fila (status PENDENTE). Devolve quantos entraram. */
  private async enqueue(tenantId: string, queue: { id: string; itemId: string | null; priority: number }[]) {
    const now = new Date()
    const fresh = queue.filter((q) => !q.itemId)
    for (let i = 0; i < fresh.length; i += 500) {
      await this.prisma.seoAutoItem.createMany({ data: fresh.slice(i, i + 500).map((q) => ({ tenantId, seoProductId: q.id, status: 'PENDENTE', priority: q.priority, queuedAt: now })), skipDuplicates: true })
    }
    const old = queue.filter((q) => q.itemId)
    for (let i = 0; i < old.length; i += 500) {
      const part = old.slice(i, i + 500)
      await this.prisma.$executeRaw`
        UPDATE seo_auto_items a SET status = 'PENDENTE', priority = v.p, "queuedAt" = ${now}, attempts = 0, error = NULL, "updatedAt" = ${now}
        FROM unnest(${part.map((q) => q.itemId!)}::uuid[], ${part.map((q) => q.priority)}::int[]) AS v(id, p)
        WHERE a.id = v.id AND a."tenantId" = ${tenantId}::uuid`
    }
    return queue.length
  }

  /** Botão "Aplicar em todos". */
  async start(user: AuthUser, d: { redo?: boolean; mode?: string }, ctx: RequestCtx) {
    this.assertCan(user, 'edit')
    const T = user.tenantId
    if (!(await this.store(T)).enabled) throw new BadRequestException('Ligue a integração com a Magazord em Configurações › Loja virtual (Magazord).')
    if (!(await this.ai.available(T))) throw new BadRequestException('Para usar a IA, cadastre a chave do Gemini em Configurações › E-mail marketing (é gratuita no Google AI Studio).')
    const cur = await this.getRun(T)
    if (this.running.has(T) || cur?.status === 'rodando' || cur?.status === 'pausado') throw new BadRequestException('O SEO automático já está rodando. Pare a fila antes de começar de novo.')
    const cfg = await this.config(T)
    const mode = d.mode === 'revisar' || d.mode === 'enviar' ? d.mode : cfg.mode
    const run: SeoAutoRun = {
      status: 'rodando',
      phase: 'lendo',
      origin: 'manual',
      mode,
      fields: autoFields(cfg),
      redo: !!d.redo,
      total: 0,
      done: 0,
      sent: 0,
      review: 0,
      unchanged: 0,
      errors: 0,
      readTotal: 0,
      readDone: 0,
      startedAt: new Date().toISOString(),
      finishedAt: null,
      by: user.name.slice(0, 120),
      pausedUntil: null,
      pauseReason: null,
      quotaStreak: 0,
      lastError: null,
    }
    // Fila antiga (parada) sai: a nova é montada do zero.
    await this.prisma.seoAutoItem.updateMany({ where: { tenantId: T, status: 'PENDENTE' }, data: { status: 'NENHUM' } })
    await this.settings.set(T, RUN_KEY, run)
    await this.audit.byUser(user, ctx, 'seo.automatico.iniciado', 'settings', RUN_KEY, { modo: mode, campos: run.fields, refazer: run.redo })
    void this.loop(T)
    return { ok: true, message: mode === 'enviar' ? 'SEO automático iniciado: a IA escreve e o CRM envia para a loja, um produto por vez. Acompanhe o andamento aqui.' : 'SEO automático iniciado: as sugestões aparecem em "Para revisar" conforme ficam prontas.' }
  }

  async stop(user: AuthUser, ctx: RequestCtx) {
    this.assertCan(user, 'edit')
    const r = await this.patchRun(user.tenantId, (x) => (x.status === 'rodando' || x.status === 'pausado' ? { ...x, status: 'parado', pausedUntil: null, pauseReason: `Parado por ${user.name}.`.slice(0, 200) } : x))
    if (!r) throw new NotFoundException('Nenhuma fila do SEO automático.')
    await this.audit.byUser(user, ctx, 'seo.automatico.parado', 'settings', RUN_KEY, { feitos: r.done, total: r.total })
    return { ok: true, message: 'Fila parada. O produto em andamento termina e os outros ficam esperando "Continuar".' }
  }

  async resume(user: AuthUser) {
    this.assertCan(user, 'edit')
    const T = user.tenantId
    if (!(await this.ai.available(T))) throw new BadRequestException('Para usar a IA, cadastre a chave do Gemini em Configurações › E-mail marketing (é gratuita no Google AI Studio).')
    const r = await this.patchRun(T, (x) => (x.status === 'parado' || x.status === 'pausado' || x.status === 'concluido' ? { ...x, status: 'rodando', pausedUntil: null, pauseReason: null, finishedAt: null } : x))
    if (!r) throw new NotFoundException('Nenhuma fila do SEO automático.')
    void this.loop(T)
    return { ok: true, message: 'Fila retomada.' }
  }

  // ---------- Fila ----------

  /** Processa a fila, um produto por vez, até acabar, ser parada ou pausar (cota da IA, erro temporário, configuração). */
  private async loop(tenantId: string) {
    if (this.running.has(tenantId)) return
    this.running.add(tenantId)
    try {
      let system: string | null = null
      for (;;) {
        const run = await this.getRun(tenantId)
        if (!run || run.status !== 'rodando') return
        if (run.phase === 'lendo') {
          await this.prepare(tenantId, run)
          continue
        }
        const item = await this.prisma.seoAutoItem.findFirst({ where: { tenantId, status: 'PENDENTE' }, orderBy: [{ priority: 'asc' }, { queuedAt: 'asc' }], include: { product: true } })
        if (!item) {
          const done = await this.patchRun(tenantId, (x) => (x.status === 'rodando' ? { ...x, status: 'concluido', finishedAt: new Date().toISOString(), pausedUntil: null, pauseReason: null } : x))
          if (done?.status === 'concluido') await this.audit.log({ tenantId, action: 'seo.automatico.concluido', entity: 'settings', entityId: RUN_KEY, data: { enviados: done.sent, revisar: done.review, sem_mudanca: done.unchanged, erros: done.errors } })
          return
        }
        try {
          system ??= await this.seo.aiSystem(tenantId)
          const result = await this.processItem(tenantId, item, run, system)
          await this.patchRun(tenantId, (x) => ({ ...x, done: x.done + 1, [result]: x[result] + 1, quotaStreak: 0 }))
        } catch (err) {
          const msg = (err as Error).message.slice(0, 300)
          const kind = classifyAiError(msg)
          if (kind === 'cota') {
            const streak = run.quotaStreak + 1
            const until = new Date(quotaResumeAt(streak, Date.now()))
            await this.patchRun(tenantId, (x) => (x.status === 'rodando' ? { ...x, status: 'pausado', quotaStreak: streak, pausedUntil: until.toISOString(), pauseReason: `Limite do plano gratuito do Gemini. Continua sozinho às ${until.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' })}.` } : x))
            return
          }
          if (kind === 'config' || (kind === 'temporario' && item.attempts < 2)) {
            if (kind === 'temporario') await this.prisma.seoAutoItem.update({ where: { id: item.id }, data: { attempts: { increment: 1 }, error: msg } })
            const until = new Date(Date.now() + (kind === 'config' ? CONFIG_PAUSE_MS : TEMP_PAUSE_MS))
            await this.patchRun(tenantId, (x) => (x.status === 'rodando' ? { ...x, status: 'pausado', pausedUntil: until.toISOString(), pauseReason: kind === 'config' ? `${msg} Tenta de novo em 1 hora.` : `${msg} Tenta de novo em 5 minutos.`, lastError: msg } : x))
            return
          }
          await this.prisma.seoAutoItem.update({ where: { id: item.id }, data: { status: 'ERRO', error: msg, processedAt: new Date(), attempts: { increment: 1 } } })
          await this.patchRun(tenantId, (x) => ({ ...x, done: x.done + 1, errors: x.errors + 1, lastError: `${item.product.derivationCode}: ${msg}`.slice(0, 300) }))
        }
        await sleep(AI_GAP_MS)
      }
    } catch (err) {
      this.logger.warn(`SEO automático: fila parou com erro: ${(err as Error).message}`)
    } finally {
      this.running.delete(tenantId)
    }
  }

  /** Fase "lendo": lê na Magazord os produtos ativos que o CRM ainda não conhece e monta a fila. */
  private async prepare(tenantId: string, run: SeoAutoRun) {
    const catalog = await this.seo.catalogByPopularity(tenantId)
    const { uncovered } = await this.plan(tenantId, catalog, run.redo)
    await this.patchRun(tenantId, (x) => ({ ...x, readTotal: x.readDone + uncovered.length }))
    const seen = new Set<string>()
    for (const code of uncovered) {
      if (seen.has(code)) continue
      const cur = await this.getRun(tenantId)
      if (!cur || cur.status !== 'rodando') return
      try {
        const p = await this.seo.read(tenantId, code)
        p.derivations.forEach((d) => seen.add(d))
      } catch {
        // Produto que não abre na Magazord fica fora desta vez (a análise do catálogo tenta de novo depois).
      }
      await this.patchRun(tenantId, (x) => ({ ...x, readDone: x.readDone + 1 }))
      await sleep(READ_GAP_MS)
    }
    const { queue } = await this.plan(tenantId, catalog, run.redo)
    const total = await this.enqueue(tenantId, queue)
    await this.patchRun(tenantId, (x) => (x.status === 'rodando' ? { ...x, phase: 'ia', total } : x))
  }

  /** Um produto: lê, pede à IA só os campos permitidos e envia o que mudou (ou deixa para revisar). */
  private async processItem(tenantId: string, item: Prisma.SeoAutoItemGetPayload<{ include: { product: true } }>, run: SeoAutoRun, system: string): Promise<'sent' | 'review' | 'unchanged'> {
    let p = item.product
    if (Date.now() - p.checkedAt.getTime() > FRESH_MS) p = await this.seo.read(tenantId, p.derivationCode)
    const current = p.fields as unknown as SeoFields
    // Sem a página de SEO criada na Magazord não dá para gravar a meta-description; a descrição resumida vai assim mesmo.
    const allowed = run.fields.filter((k) => k !== 'metaDescription' || !!p.pageId)
    const facts = { name: p.name, code: p.derivationCode, brand: p.brand, categories: p.categories, attributes: (p.attributes as { name: string; value: string }[]) ?? [], ean: p.ean }
    const answer = parseSeoAnswer(await this.ai.complete(tenantId, system, seoPrompt(facts, current, '', allowed), 2000))
    if (!answer) throw new Error('a IA não respondeu no formato esperado')
    const { fields, payload } = autoPayload(current, pick(answer, allowed), { searchKeywords: allowed.includes('searchKeywords') })
    const note = !p.pageId && run.fields.includes('metaDescription') ? 'Sem a página de SEO na Magazord: a meta-description não foi enviada.' : null
    if (!fields.length) {
      await this.prisma.seoAutoItem.update({ where: { id: item.id }, data: { status: 'SEM_MUDANCA', processedAt: new Date(), error: note } })
      return 'unchanged'
    }
    const proposed = { ...current, ...payload }
    const base = { tenantId, seoProductId: p.id, before: json(current), proposed: json(proposed), sendFields: fields, source: 'automatico', createdByName: BY }
    if (run.mode === 'revisar') {
      await this.prisma.seoChange.updateMany({ where: { seoProductId: p.id, status: 'SUGERIDA' }, data: { status: 'DESCARTADA' } })
      await this.prisma.seoChange.create({ data: base })
      await this.prisma.seoAutoItem.update({ where: { id: item.id }, data: { status: 'REVISAR', processedAt: new Date(), error: note } })
      return 'review'
    }
    await this.magazord.seoWrite(tenantId, { productCode: p.productCode, pageId: p.pageId, fields: payload })
    await this.prisma.seoChange.updateMany({ where: { seoProductId: p.id, status: 'SUGERIDA', source: 'automatico' }, data: { status: 'DESCARTADA' } })
    await this.prisma.seoChange.create({ data: { ...base, status: 'ENVIADA', sentAt: new Date(), sentByName: BY } })
    await this.seo.guardSent(tenantId, p.id, payload)
    // Confere na loja o que ficou gravado.
    const after = await this.seo.read(tenantId, p.derivationCode).catch(() => null)
    const miss = after ? driftDecision(pick(payload, AUTO_FIELDS), after.fields as unknown as SeoFields, false).fields : []
    await this.prisma.seoAutoItem.update({
      where: { id: item.id },
      data: { status: 'ENVIADO', processedAt: new Date(), checkedAt: after ? new Date() : undefined, error: miss.length ? `A loja não ficou com o texto enviado em: ${miss.map((k) => LABEL[k]).join(', ')}.` : note },
    })
    return 'sent'
  }

  // ---------- Conferência diária ----------

  /** Botão "Conferir agora". */
  async checkNow(user: AuthUser, ctx: RequestCtx) {
    this.assertCan(user, 'edit')
    if (this.checking.has(user.tenantId)) throw new BadRequestException('A conferência já está rodando.')
    if (!(await this.store(user.tenantId)).enabled) throw new BadRequestException('Ligue a integração com a Magazord em Configurações › Loja virtual (Magazord).')
    await this.audit.byUser(user, ctx, 'seo.automatico.conferir', 'settings', CHECK_KEY, {})
    void this.dailyCheck(user.tenantId, user.name)
    return { ok: true, message: 'Conferência iniciada: o CRM lê na loja os textos que enviou e compara.' }
  }

  /**
   * Lê na loja cada produto com texto enviado pelo CRM e compara. Mudou fora do CRM: reenvia (com "Reenviar sozinho")
   * ou deixa na lista "Alterados fora do CRM". Depois põe os produtos novos na fila (com "Incluir produtos novos").
   */
  async dailyCheck(tenantId: string, by: string | null) {
    if (this.checking.has(tenantId)) return
    this.checking.add(tenantId)
    const state: SeoAutoCheck = { day: spClock(Date.now()).day, at: new Date().toISOString(), finishedAt: null, running: true, checked: 0, total: 0, drifted: 0, resent: 0, review: 0, errors: 0, queuedNew: 0, lastError: null }
    try {
      await this.settings.set(tenantId, CHECK_KEY, state)
      const cfg = await this.config(tenantId)
      const items = await this.prisma.seoAutoItem.findMany({ where: { tenantId, sentAt: { not: null } }, orderBy: { sentAt: 'asc' }, select: { id: true, seoProductId: true, sent: true, product: { select: { derivationCode: true } } } })
      state.total = items.length
      for (const [i, it] of items.entries()) {
        try {
          const p = await this.seo.read(tenantId, it.product.derivationCode)
          const sent = (it.sent as Partial<SeoFields> | null) ?? {}
          const d = driftDecision(sent, p.fields as unknown as SeoFields, cfg.resend)
          state.checked++
          if (d.action === 'ok') {
            await this.prisma.seoAutoItem.update({ where: { id: it.id }, data: { checkedAt: new Date(), driftFields: [], driftValues: Prisma.DbNull, driftAt: null } })
          } else {
            state.drifted++
            if (d.action === 'reenviar') {
              await this.resendFields(tenantId, it.id, p, sent, d.fields, `${BY} (conferência diária)`)
              state.resent++
            } else {
              await this.prisma.seoAutoItem.update({ where: { id: it.id }, data: { checkedAt: new Date(), driftFields: d.fields, driftValues: json(pick(p.fields as unknown as SeoFields, d.fields)), driftAt: new Date() } })
              state.review++
            }
          }
        } catch (err) {
          state.errors++
          state.lastError = `${it.product.derivationCode}: ${(err as Error).message}`.slice(0, 300)
        }
        if (i % 25 === 24) await this.settings.set(tenantId, CHECK_KEY, state)
        await sleep(READ_GAP_MS)
      }
      if (cfg.includeNew) state.queuedNew = await this.queueNew(tenantId, cfg)
      state.finishedAt = new Date().toISOString()
      state.running = false
      await this.settings.set(tenantId, CHECK_KEY, state)
      await this.audit.log({ tenantId, action: 'seo.automatico.conferencia', entity: 'settings', entityId: CHECK_KEY, data: { por: by ?? 'agendada', conferidos: state.checked, alterados: state.drifted, reenviados: state.resent, para_revisar: state.review, erros: state.errors, novos: state.queuedNew } })
    } catch (err) {
      this.logger.warn(`SEO automático: conferência falhou: ${(err as Error).message}`)
      state.lastError = (err as Error).message.slice(0, 300)
      state.finishedAt = new Date().toISOString()
      state.running = false
      await this.settings.set(tenantId, CHECK_KEY, state).catch(() => undefined)
    } finally {
      this.checking.delete(tenantId)
    }
  }

  /** Grava de novo na loja o texto que o CRM tinha enviado (sem chamar a IA) e registra em "Enviadas" (com Desfazer). */
  private async resendFields(tenantId: string, itemId: string, p: Awaited<ReturnType<SeoService['read']>>, sent: Partial<SeoFields>, fields: SeoField[], byName: string) {
    const current = p.fields as unknown as SeoFields
    const payload = pick(sent, fields)
    await this.magazord.seoWrite(tenantId, { productCode: p.productCode, pageId: p.pageId, fields: payload })
    await this.prisma.seoChange.create({
      data: { tenantId, seoProductId: p.id, before: json(current), proposed: json({ ...current, ...payload }), sendFields: Object.keys(payload), status: 'ENVIADA', source: 'automatico', createdByName: byName.slice(0, 120), sentByName: byName.slice(0, 120), sentAt: new Date() },
    })
    await this.prisma.seoAutoItem.update({ where: { id: itemId }, data: { driftFields: [], driftValues: Prisma.DbNull, driftAt: null, resentAt: new Date(), resendCount: { increment: 1 }, checkedAt: new Date() } })
    await this.seo.read(tenantId, p.derivationCode).catch(() => undefined)
  }

  /** Produtos ativos que nunca passaram pelo automático entram na fila (e a fila anda, se não foi parada). */
  private async queueNew(tenantId: string, cfg: SeoAutoConfig) {
    const run = await this.getRun(tenantId)
    if (!run) return 0
    const catalog = await this.seo.catalogByPopularity(tenantId)
    const { queue } = await this.plan(tenantId, catalog, false)
    const fresh = queue.filter((q) => !q.itemId)
    // Itens só com texto protegido (envio manual) e nunca processados também contam como novos.
    const known = queue.filter((q) => q.itemId)
    const neverDone = known.length ? await this.prisma.seoAutoItem.findMany({ where: { id: { in: known.map((q) => q.itemId!) }, processedAt: null, status: 'NENHUM' }, select: { id: true } }) : []
    const ids = new Set(neverDone.map((n) => n.id))
    const add = [...fresh, ...known.filter((q) => ids.has(q.itemId!))]
    if (!add.length) return 0
    await this.enqueue(tenantId, add)
    if (run.status === 'rodando' || run.status === 'pausado') {
      await this.patchRun(tenantId, (x) => ({ ...x, total: x.total + add.length }))
    } else if (run.status === 'concluido') {
      await this.settings.set(tenantId, RUN_KEY, {
        ...run,
        status: 'rodando',
        phase: 'ia',
        origin: 'diario',
        mode: cfg.mode,
        fields: autoFields(cfg),
        redo: false,
        total: add.length,
        done: 0,
        sent: 0,
        review: 0,
        unchanged: 0,
        errors: 0,
        readTotal: 0,
        readDone: 0,
        startedAt: new Date().toISOString(),
        finishedAt: null,
        by: null,
        pausedUntil: null,
        pauseReason: null,
        quotaStreak: 0,
        lastError: null,
      } satisfies SeoAutoRun)
      void this.loop(tenantId)
    }
    // Parada pela pessoa: os novos ficam esperando o "Continuar".
    return add.length
  }

  // ---------- Alterados fora do CRM ----------

  private async drifted(user: AuthUser, id: string) {
    const it = await this.prisma.seoAutoItem.findFirst({ where: { id, tenantId: user.tenantId, driftFields: { isEmpty: false } }, include: { product: true } })
    if (!it) throw new NotFoundException('Produto não está mais na lista de alterados.')
    return it
  }

  /** Volta para a loja o texto que o CRM tinha enviado. */
  async resend(user: AuthUser, id: string, ctx: RequestCtx) {
    this.assertCan(user, 'edit')
    const it = await this.drifted(user, id)
    try {
      const p = await this.seo.read(user.tenantId, it.product.derivationCode)
      const sent = (it.sent as Partial<SeoFields> | null) ?? {}
      const d = driftDecision(sent, p.fields as unknown as SeoFields, true)
      if (!d.fields.length) {
        await this.prisma.seoAutoItem.update({ where: { id: it.id }, data: { driftFields: [], driftValues: Prisma.DbNull, driftAt: null, checkedAt: new Date() } })
        return { ok: true, message: 'A loja já está com o texto do CRM.' }
      }
      await this.resendFields(user.tenantId, it.id, p, sent, d.fields, user.name)
      await this.audit.byUser(user, ctx, 'seo.automatico.reenviado', 'seo_product', p.id, { produto: p.productCode, campos: d.fields })
      return { ok: true, message: 'Texto do CRM enviado de novo para a loja.' }
    } catch (err) {
      throw new BadRequestException(`A Magazord não aceitou: ${(err as Error).message}`)
    }
  }

  /** Fica com o texto que está na loja: o CRM para de proteger esses campos. */
  async accept(user: AuthUser, id: string, ctx: RequestCtx) {
    this.assertCan(user, 'edit')
    const it = await this.drifted(user, id)
    await this.seo.guardDrop(user.tenantId, it.seoProductId, it.driftFields)
    await this.audit.byUser(user, ctx, 'seo.automatico.aceito', 'seo_product', it.seoProductId, { produto: it.product.productCode, campos: it.driftFields })
    return { ok: true, message: 'Mantido o texto da loja. O CRM não reenvia mais esses campos deste produto.' }
  }
}
