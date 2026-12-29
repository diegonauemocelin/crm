import { FilesService } from '../files/files.service'
import { cleanNumberGaps } from './intervalo'
import { cleanCoupon, cleanDiscount, type CouponUse, couponProblem, discountText, emailProblem, NO_EMAIL, NO_WHATSAPP, semCompraDue, storePresets, whatsappProblem } from './loja'
import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common'
import { leadRegion } from '../atendimento/br'
import { AuditService } from '../audit/audit.service'
import type { RequestCtx } from '../common/decorators'
import { type Action, can } from '../common/permissions'
import type { AuthUser } from '../common/types'
import { env } from '../config/env'
import { type CartContent, type CartVar, cleanBlocks, collectLinks } from '../email/blocos'
import { EmailService } from '../email/email.service'
import { MagazordService } from '../integracoes/magazord.service'
import { type Automation, type AutomationRun, Prisma } from '../generated/prisma/client'
import { LeadConfigService } from '../leads/lead-config.service'
import { type LeadFilters, LeadsService } from '../leads/leads.service'
import { PrismaService } from '../prisma/prisma.service'
import { RastreamentoService } from '../rastreamento/rastreamento.service'
import { MailService } from '../settings/mail.service'
import { SettingsService } from '../settings/settings.service'
import { pagePath } from '../rastreamento/origem'
import { ChatService } from '../whatsapp/chat.service'
import { autoFieldsOf } from '../atendimento/regras'
import {
  allSteps,
  branchStart,
  cleanSteps,
  cleanTrigger,
  compile,
  emailOnly,
  EVENT_TRIGGERS,
  fillWhatsapp,
  eventMatches,
  fillMessage,
  INTERACTION_EVENTS,
  lostSalePreset,
  type Node,
  PURCHASE_EVENTS,
  type Rule,
  type Step,
  type Trigger,
  SELLER_NUMBER,
  waitMs,
} from './fluxo'

const TICK_MS = 20_000
const DAY = 86_400_000
const INACTIVITY_EVERY_MS = 60 * 60_000
/** Compras até 30 dias depois de entrar no fluxo contam para o fluxo no relatório. */
export const ATTRIBUTION_DAYS = 30
const STAGE_LABEL: Record<string, string> = { LEAD: 'Lead', QUALIFICADO: 'Qualificado', OPORTUNIDADE: 'Oportunidade', CLIENTE: 'Cliente' }

interface Cursor {
  at: string
  id: string
}
interface Cursors {
  events: Cursor
  leads: Cursor
  records: Cursor
  inactivityAt: string | null
  /** Última conferência do gatilho "Sem compra há X dias" (de hora em hora). */
  semCompraAt?: string | null
}

export interface AutomationInput {
  name: string
  description?: string | null
  trigger: unknown
  steps: unknown
  reentry: 'nunca' | 'apos_terminar'
  exitOnPurchase: boolean
  exitOnReply?: boolean
  /** Cupom criado à mão na Magazord ({cupom}) e desconto em % ({desconto}); vazios por padrão. */
  coupon?: string | null
  discount?: number | null
}

type RunCtx = Record<string, unknown> & { waiting?: string; lastEmailRecipientId?: string; waTries?: number }

/** Intervalo (minutos) entre as mensagens automáticas de WhatsApp do mesmo número. */
const WA_GAP_KEY = 'automacoes.whatsapp_intervalo'

@Injectable()
export class AutomacoesService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(AutomacoesService.name)
  private timer: NodeJS.Timeout | null = null
  private busy = false
  private emailBudget = 0

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly email: EmailService,
    private readonly leads: LeadsService,
    private readonly scoring: LeadConfigService,
    private readonly tracking: RastreamentoService,
    private readonly mail: MailService,
    private readonly audit: AuditService,
    private readonly magazord: MagazordService,
    private readonly files: FilesService,
    private readonly chat?: ChatService,
  ) {}

  onApplicationBootstrap() {
    this.timer = setInterval(() => void this.tick(), TICK_MS)
    this.timer.unref()
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer)
  }

  assertCan(user: AuthUser, action: Action) {
    if (!can(user.permissions, user.role.isSystem, 'automacoes', action)) throw new ForbiddenException('Você não tem permissão para esta ação.')
  }

  // ---------- Cadastro dos fluxos ----------

  async list(user: AuthUser) {
    this.assertCan(user, 'view')
    const rows = await this.prisma.automation.findMany({ where: { tenantId: user.tenantId }, orderBy: [{ active: 'desc' }, { name: 'asc' }] })
    const counts = await this.prisma.automationRun.groupBy({ by: ['automationId', 'status'], where: { tenantId: user.tenantId }, _count: { _all: true } })
    return rows.map(({ tenantId: _t, steps, ...a }) => {
      const of = (s: string) => counts.find((c) => c.automationId === a.id && c.status === s)?._count._all ?? 0
      return { ...a, stepCount: allSteps(steps as unknown as Step[]).length, running: of('ATIVO'), finished: of('CONCLUIDO') + of('SAIU') + of('ERRO'), entered: of('ATIVO') + of('CONCLUIDO') + of('SAIU') + of('ERRO') }
    })
  }

  private async load(user: AuthUser, id: string) {
    const a = await this.prisma.automation.findFirst({ where: { id, tenantId: user.tenantId } })
    if (!a) throw new NotFoundException('Automação não encontrada.')
    return a
  }

  async get(user: AuthUser, id: string) {
    this.assertCan(user, 'view')
    const { tenantId: _t, ...a } = await this.load(user, id)
    const running = await this.prisma.automationRun.count({ where: { automationId: id, status: 'ATIVO' } })
    return { ...a, running }
  }

  /** Passos que apontam para cadastros (modelo, vendedor, usuários) precisam existir nesta empresa. */
  private async checkRefs(tenantId: string, steps: Step[]) {
    for (const s of allSteps(steps)) {
      if (s.type === 'enviar_email' && !(await this.prisma.emailCampaign.count({ where: { id: s.templateId, tenantId, kind: 'MODELO' } }))) throw new BadRequestException('Um passo "Enviar e-mail" usa um modelo que não existe mais.')
      if ((s.type === 'alterar_vendedor' || (s.type === 'criar_atendimento' && s.ownerId)) && !(await this.prisma.seller.count({ where: { id: (s as { ownerId: string }).ownerId, tenantId } })))
        throw new BadRequestException('Um passo usa um vendedor que não existe mais.')
      if (s.type === 'notificar' && (await this.prisma.user.count({ where: { id: { in: s.userIds }, tenantId } })) !== s.userIds.length) throw new BadRequestException('O passo "Avisar a equipe" tem um usuário que não existe mais.')
    }
  }

  /**
   * Texto com {cupom} precisa do cupom preenchido (o código criado à mão na Magazord; o CRM não cria cupons) e com
   * {desconto}, do desconto: senão o fluxo não liga. Vale para o WhatsApp e para os modelos de e-mail dos passos.
   */
  private async checkCoupon(tenantId: string, steps: Step[], coupon: string | null, discount: number | null) {
    const uses: CouponUse[] = []
    for (const s of allSteps(steps)) {
      if (s.type === 'enviar_whatsapp') uses.push({ label: 'O passo "Enviar WhatsApp"', text: s.text })
      if (s.type === 'enviar_email') {
        const tpl = await this.prisma.emailCampaign.findFirst({ where: { id: s.templateId, tenantId, kind: 'MODELO' }, select: { name: true, subject: true, preheader: true, blocks: true, coupon: true } })
        if (tpl) uses.push({ label: `O e-mail "${tpl.name}"`, text: JSON.stringify([tpl.subject, tpl.preheader ?? '', tpl.blocks]), ownCoupon: tpl.coupon })
      }
    }
    const problem = couponProblem(uses, coupon, discount)
    if (problem) throw new BadRequestException(problem)
  }

  async create(user: AuthUser, name: string, ctx: RequestCtx) {
    this.assertCan(user, 'create')
    const a = await this.prisma.automation.create({ data: { tenantId: user.tenantId, name: name.trim(), trigger: { type: 'lead_novo' }, steps: [], createdById: user.id } })
    await this.audit.byUser(user, ctx, 'automation.created', 'automation', a.id, { nome: a.name })
    return { id: a.id }
  }

  /** Fluxo pronto (por ora, "Recuperar venda perdida"): nasce desligado para a equipe conferir os textos e ligar. */
  async fromPreset(user: AuthUser, preset: string, ctx: RequestCtx) {
    this.assertCan(user, 'create')
    if (preset === 'loja') return this.createStorePresets(user, ctx)
    if (preset !== 'venda-perdida') throw new NotFoundException('Modelo de fluxo não encontrado.')
    const tenant = await this.prisma.tenant.findUnique({ where: { id: user.tenantId }, select: { name: true } })
    const p = lostSalePreset((tenant?.name ?? '').trim().slice(0, 60) || 'nossa equipe')
    const a = await this.prisma.automation.create({
      data: { tenantId: user.tenantId, name: p.name, description: p.description, trigger: p.trigger as unknown as Prisma.InputJsonValue, steps: p.steps as unknown as Prisma.InputJsonValue, reentry: p.reentry, exitOnPurchase: p.exitOnPurchase, exitOnReply: p.exitOnReply, createdById: user.id },
    })
    await this.audit.byUser(user, ctx, 'automation.created', 'automation', a.id, { nome: a.name, modelo: preset })
    return { id: a.id }
  }

  /**
   * Modelos da loja: os 4 fluxos (pós-compra, pedido entregue, carrinho abandonado, 30 dias sem compra) e os modelos
   * de e-mail deles, todos desligados. Pode clicar de novo: o que já existe (pelo nome) não é criado outra vez.
   */
  private async createStorePresets(user: AuthUser, ctx: RequestCtx) {
    const tenant = await this.prisma.tenant.findUnique({ where: { id: user.tenantId }, select: { name: true } })
    const presets = storePresets((tenant?.name ?? '').trim().slice(0, 60) || 'nossa loja')
    const created: string[] = []
    let existing = 0
    for (const p of presets) {
      if (await this.prisma.automation.count({ where: { tenantId: user.tenantId, name: p.name } })) {
        existing++
        continue
      }
      const ids = new Map<string, string>()
      for (const e of p.emails) {
        const found = await this.prisma.emailCampaign.findFirst({ where: { tenantId: user.tenantId, kind: 'MODELO', name: e.name }, select: { id: true } })
        if (found) {
          ids.set(e.key, found.id)
          continue
        }
        const checked = cleanBlocks(e.blocks)
        if ('error' in checked) throw new BadRequestException(`Modelo de e-mail "${e.name}": ${checked.error}`)
        const tpl = await this.prisma.emailCampaign.create({
          data: { tenantId: user.tenantId, kind: 'MODELO', name: e.name, subject: e.subject, preheader: e.preheader, blocks: checked.blocks as unknown as Prisma.InputJsonValue, links: collectLinks(checked.blocks), createdById: user.id },
        })
        ids.set(e.key, tpl.id)
      }
      const steps = JSON.parse(JSON.stringify(p.steps).replace(/<email:([a-z-]+)>/g, (_m, k: string) => ids.get(k) ?? '')) as Step[]
      const a = await this.prisma.automation.create({
        data: { tenantId: user.tenantId, name: p.name, description: p.description, trigger: p.trigger as unknown as Prisma.InputJsonValue, steps: steps as unknown as Prisma.InputJsonValue, reentry: p.reentry, exitOnPurchase: p.exitOnPurchase, exitOnReply: p.exitOnReply, createdById: user.id },
      })
      created.push(a.id)
      await this.audit.byUser(user, ctx, 'automation.created', 'automation', a.id, { nome: a.name, modelo: `loja:${p.key}` })
    }
    return { created: created.length, existing, ids: created }
  }

  async save(user: AuthUser, id: string, d: AutomationInput, ctx: RequestCtx) {
    this.assertCan(user, 'edit')
    const current = await this.load(user, id)
    const t = cleanTrigger(d.trigger)
    if ('error' in t) throw new BadRequestException(t.error)
    const s = cleanSteps(d.steps)
    if ('error' in s) throw new BadRequestException(s.error)
    await this.checkRefs(user.tenantId, s.steps)
    if (current.active && !s.steps.length) throw new BadRequestException('Um fluxo ligado precisa de pelo menos um passo.')
    const coupon = d.coupon === undefined ? current.coupon : cleanCoupon(d.coupon)
    const discount = d.discount === undefined ? current.discount : cleanDiscount(d.discount)
    if (current.active) await this.checkCoupon(user.tenantId, s.steps, coupon, discount)
    const a = await this.prisma.automation.update({
      where: { id },
      data: {
        name: d.name.trim(),
        description: d.description?.trim() || null,
        trigger: t.trigger as unknown as Prisma.InputJsonValue,
        steps: s.steps as unknown as Prisma.InputJsonValue,
        reentry: d.reentry === 'apos_terminar' ? 'apos_terminar' : 'nunca',
        exitOnPurchase: d.exitOnPurchase,
        exitOnReply: d.exitOnReply ?? current.exitOnReply,
        coupon,
        discount,
      },
    })
    await this.audit.byUser(user, ctx, 'automation.updated', 'automation', id, { nome: a.name, gatilho: t.trigger.type, passos: allSteps(s.steps).length })
    const { tenantId: _t, ...rest } = a
    return rest
  }

  async setActive(user: AuthUser, id: string, active: boolean, ctx: RequestCtx) {
    this.assertCan(user, 'edit')
    const a = await this.load(user, id)
    if (active) {
      const steps = a.steps as unknown as Step[]
      if (!steps.length) throw new BadRequestException('Adicione pelo menos um passo antes de ligar o fluxo.')
      await this.checkRefs(user.tenantId, steps)
      await this.checkCoupon(user.tenantId, steps, a.coupon, a.discount)
    }
    await this.prisma.automation.update({ where: { id }, data: { active, ...(active && !a.active ? { activatedAt: new Date() } : {}) } })
    await this.audit.byUser(user, ctx, active ? 'automation.activated' : 'automation.paused', 'automation', id, { nome: a.name })
    if (active) void this.tick()
    return { ok: true }
  }

  async duplicate(user: AuthUser, id: string, ctx: RequestCtx) {
    this.assertCan(user, 'create')
    const a = await this.load(user, id)
    const copy = await this.prisma.automation.create({
      data: { tenantId: user.tenantId, name: `${a.name} (cópia)`.slice(0, 120), description: a.description, trigger: a.trigger as Prisma.InputJsonValue, steps: a.steps as Prisma.InputJsonValue, reentry: a.reentry, exitOnPurchase: a.exitOnPurchase, exitOnReply: a.exitOnReply, coupon: a.coupon, discount: a.discount, createdById: user.id },
    })
    await this.audit.byUser(user, ctx, 'automation.duplicated', 'automation', copy.id, { origem: id })
    return { id: copy.id }
  }

  async remove(user: AuthUser, id: string, ctx: RequestCtx) {
    this.assertCan(user, 'delete')
    const a = await this.load(user, id)
    if (a.active) throw new BadRequestException('Desligue o fluxo antes de excluir.')
    await this.prisma.automation.delete({ where: { id } })
    await this.audit.byUser(user, ctx, 'automation.deleted', 'automation', id, { nome: a.name })
  }

  /** Coloca no fluxo, agora, os leads de um segmento (gatilho "Manual" ou para incluir a base atual). */
  async enrollSegment(user: AuthUser, id: string, segmentId: string, ctx: RequestCtx) {
    this.assertCan(user, 'edit')
    const a = await this.load(user, id)
    if (!a.active) throw new BadRequestException('Ligue o fluxo antes de colocar leads nele.')
    const seg = await this.prisma.emailSegment.findFirst({ where: { id: segmentId, tenantId: user.tenantId } })
    if (!seg) throw new BadRequestException('Segmento não encontrado.')
    const leads = await this.prisma.lead.findMany({ where: { AND: [this.leads.where(user, seg.filters as LeadFilters), { anonymizedAt: null }] }, select: { id: true }, take: 20_000 })
    let entered = 0
    for (const l of leads) if (await this.enroll(a, l.id, { origem: `segmento "${seg.name}"` })) entered++
    await this.audit.byUser(user, ctx, 'automation.segment_enrolled', 'automation', id, { segmento: seg.name, leads: leads.length, entraram: entered })
    void this.tick()
    return { total: leads.length, entered }
  }

  async removeRun(user: AuthUser, id: string, runId: string, ctx: RequestCtx) {
    this.assertCan(user, 'edit')
    const run = await this.prisma.automationRun.findFirst({ where: { id: runId, automationId: id, tenantId: user.tenantId } })
    if (!run) throw new NotFoundException('Passagem não encontrada.')
    if (run.status !== 'ATIVO') throw new BadRequestException('Este lead já saiu do fluxo.')
    await this.finish(run, 'SAIU', `Retirado do fluxo por ${user.name}.`)
    await this.audit.byUser(user, ctx, 'automation.run_removed', 'automation', id, { lead: run.leadId })
    return { ok: true }
  }

  // ---------- Relatório ----------

  async report(user: AuthUser, id: string) {
    this.assertCan(user, 'view')
    await this.load(user, id)
    const [byStatus, byStep, emails, sales, runs, wa] = await Promise.all([
      this.prisma.automationRun.groupBy({ by: ['status'], where: { automationId: id }, _count: { _all: true } }),
      this.prisma.automationLog.groupBy({ by: ['stepId', 'kind'], where: { automationId: id, stepId: { not: null } }, _count: { _all: true } }),
      this.prisma.$queryRaw<{ sent: bigint; opened: bigint; clicked: bigint }[]>`
        SELECT count(*) AS sent, count(er."openedAt") AS opened, count(er."clickedAt") AS clicked
        FROM email_recipients er JOIN automation_runs r ON r.id = er."runId"
        WHERE r."automationId" = ${id}::uuid AND er.status = 'ENVIADO'`,
      this.prisma.$queryRaw<{ orders: bigint; revenue: string | null }[]>`
        SELECT count(*) AS orders, sum(t.total)::text AS revenue FROM (
          SELECT DISTINCT o.id, o.total FROM automation_runs r
          JOIN ecommerce_orders o ON o."leadId" = r."leadId" AND o."statusGroup" = 'pago'
            AND o."orderedAt" >= r."startedAt" AND o."orderedAt" <= r."startedAt" + make_interval(days => ${ATTRIBUTION_DAYS})
          WHERE r."automationId" = ${id}::uuid) t`,
      this.prisma.automationRun.findMany({
        where: { automationId: id },
        orderBy: { startedAt: 'desc' },
        take: 100,
        select: { id: true, status: true, stepId: true, nextRunAt: true, startedAt: true, finishedAt: true, exitReason: true, lead: { select: { id: true, name: true, email: true } } },
      }),
      // WhatsApp: quem recebeu a 1ª mensagem do fluxo, quem respondeu depois dela e quem comprou em até 30 dias
      // (venda registrada no atendimento, pedido pago na loja ou compra no site).
      this.prisma.$queryRaw<{ sent: bigint; replied: bigint; sold: bigint; revenue: string | null }[]>`
        WITH s AS (
          SELECT l."runId", min(l."createdAt") AS at FROM automation_logs l WHERE l."automationId" = ${id}::uuid AND l.kind = 'whatsapp' GROUP BY l."runId"
        ), x AS (
          SELECT s.at, r."tenantId", r."leadId",
            ${this.repliedSql(Prisma.sql`r."tenantId"`, Prisma.sql`r."leadId"`, Prisma.sql`s.at`)} AS replied,
            (SELECT sum(CASE WHEN jsonb_typeof(e.data->'valor') = 'number' THEN (e.data->>'valor')::numeric ELSE 0 END) FROM lead_events e
              WHERE e."leadId" = r."leadId" AND e.type = 'venda' AND e."occurredAt" >= s.at AND e."occurredAt" <= s.at + make_interval(days => ${ATTRIBUTION_DAYS})) AS venda,
            EXISTS (SELECT 1 FROM lead_events e WHERE e."leadId" = r."leadId" AND e.type IN ('venda', 'compra_site') AND e."occurredAt" >= s.at AND e."occurredAt" <= s.at + make_interval(days => ${ATTRIBUTION_DAYS})) AS bought,
            (SELECT sum(o.total) FROM ecommerce_orders o WHERE o."leadId" = r."leadId" AND o."statusGroup" = 'pago' AND o."orderedAt" >= s.at AND o."orderedAt" <= s.at + make_interval(days => ${ATTRIBUTION_DAYS})) AS loja
          FROM s JOIN automation_runs r ON r.id = s."runId"
        )
        SELECT count(*) AS sent, count(*) FILTER (WHERE replied) AS replied, count(*) FILTER (WHERE bought OR loja IS NOT NULL) AS sold,
          (sum(COALESCE(venda, 0)) + sum(COALESCE(loja, 0)))::text AS revenue
        FROM x`,
    ])
    // Sem contato: quem ficou sem o WhatsApp e/ou o e-mail do fluxo por não ter celular ou e-mail válido no cadastro.
    const noContact = await this.prisma.$queryRaw<{ runId: string; wa: boolean; em: boolean }[]>`
      SELECT l."runId", bool_or(l.message LIKE ${`${NO_WHATSAPP}%`}) AS wa, bool_or(l.message LIKE ${`${NO_EMAIL}%`}) AS em
      FROM automation_logs l WHERE l."automationId" = ${id}::uuid AND l.kind = 'sem_contato' GROUP BY l."runId"`
    const nc = new Map(noContact.map((r) => [r.runId, r]))
    const reached = new Set(
      noContact.length
        ? (await this.prisma.automationLog.findMany({ where: { automationId: id, runId: { in: noContact.map((r) => r.runId) }, kind: { in: ['whatsapp', 'email'] } }, select: { runId: true }, distinct: ['runId'] })).map((r) => r.runId)
        : [],
    )
    const of = (s: string) => byStatus.find((b) => b.status === s)?._count._all ?? 0
    const steps: Record<string, Record<string, number>> = {}
    for (const b of byStep) (steps[b.stepId!] ??= {})[b.kind] = b._count._all
    return {
      entered: byStatus.reduce((n, b) => n + b._count._all, 0),
      running: of('ATIVO'),
      completed: of('CONCLUIDO'),
      exited: of('SAIU'),
      errors: of('ERRO'),
      emails: { sent: Number(emails[0]?.sent ?? 0), opened: Number(emails[0]?.opened ?? 0), clicked: Number(emails[0]?.clicked ?? 0) },
      sales: { orders: Number(sales[0]?.orders ?? 0), revenue: Number(sales[0]?.revenue ?? 0), days: ATTRIBUTION_DAYS },
      whatsapp: { sent: Number(wa[0]?.sent ?? 0), replied: Number(wa[0]?.replied ?? 0), sold: Number(wa[0]?.sold ?? 0), revenue: Number(wa[0]?.revenue ?? 0) },
      noContact: {
        whatsapp: noContact.filter((r) => r.wa).length,
        email: noContact.filter((r) => r.em).length,
        // Não recebeu nada do fluxo (nem WhatsApp nem e-mail) por falta de contato.
        none: noContact.filter((r) => !reached.has(r.runId)).length,
      },
      steps,
      runs: runs.map((r) => ({ ...r, noWhatsapp: !!nc.get(r.id)?.wa, noEmail: !!nc.get(r.id)?.em })),
    }
  }

  async runLogs(user: AuthUser, id: string, runId: string) {
    this.assertCan(user, 'view')
    const run = await this.prisma.automationRun.findFirst({ where: { id: runId, automationId: id, tenantId: user.tenantId }, select: { id: true } })
    if (!run) throw new NotFoundException('Passagem não encontrada.')
    return this.prisma.automationLog.findMany({ where: { runId }, orderBy: { createdAt: 'asc' }, select: { id: true, stepId: true, kind: true, message: true, createdAt: true } })
  }

  /** Fluxos de que o lead participa (tela do lead). */
  async forLead(user: AuthUser, leadId: string) {
    this.assertCan(user, 'view')
    return this.prisma.automationRun.findMany({
      where: { leadId, tenantId: user.tenantId },
      orderBy: { startedAt: 'desc' },
      take: 30,
      select: { id: true, status: true, startedAt: true, finishedAt: true, exitReason: true, automation: { select: { id: true, name: true } } },
    })
  }

  // ---------- Intervalo do WhatsApp ----------

  /** Próximo envio liberado de cada número (intervalo aleatório entre as mensagens automáticas, contra bloqueio). */
  private readonly waNext = new Map<string, number>()

  async waGap(tenantId: string) {
    const c = await this.settings.get<{ min?: number; max?: number; porCliente?: number; numeros?: unknown }>(tenantId, WA_GAP_KEY, {})
    const min = Number.isFinite(c.min) ? Math.min(60, Math.max(1, c.min!)) : 2
    const max = Number.isFinite(c.max) ? Math.min(120, Math.max(min, c.max!)) : Math.max(min, 10)
    // Um WhatsApp automático por cliente a cada X horas, somando os fluxos (padrão 24 h; 0 = sem limite).
    const porCliente = Number.isFinite(c.porCliente) ? Math.min(720, Math.max(0, Math.round(c.porCliente!))) : 24
    return { min, max, porCliente, numeros: cleanNumberGaps(c.numeros) }
  }

  /**
   * Espera (ms) até a próxima mensagem automática do número: a regra própria do número (segundos, ex.: o número das
   * pré-notas) ou a geral (minutos). Sorteada na faixa, contra bloqueio.
   */
  async waGapMs(tenantId: string, numberId: string) {
    const g = await this.waGap(tenantId)
    const own = g.numeros.find((n) => n.numberId === numberId)
    return own ? Math.round((own.min + Math.random() * (own.max - own.min)) * 1000) : Math.round((g.min + Math.random() * (g.max - g.min)) * 60_000)
  }

  /** Quando o número fica livre para a próxima mensagem automática (automações e reativação usam a mesma vez). */
  waFreeAt(numberId: string) {
    return this.waNext.get(numberId) ?? 0
  }

  /**
   * Depois de reiniciar ou atualizar o sistema: o intervalo de cada número volta a contar da última mensagem automática
   * enviada (gravada no chat), para a fila não mandar a próxima na hora só porque o servidor reiniciou.
   */
  private waRestored: Promise<void> | null = null
  restoreWaGaps() {
    this.waRestored ??= this.loadWaGaps().catch((e: unknown) => this.logger.warn(`Intervalo do WhatsApp: ${(e as Error).message}`))
    return this.waRestored
  }

  private async loadWaGaps() {
    const rows = await this.prisma.$queryRaw<{ numberId: string; tenantId: string; at: Date }[]>`
      SELECT c."numberId", c."tenantId", max(m."sentAt") AS at
      FROM whatsapp_messages m JOIN whatsapp_conversations c ON c.id = m."conversationId"
      WHERE m."fromMe" AND m."sentAt" > now() - interval '3 hours' AND (m."sentByName" LIKE 'Automação%' OR m."sentByName" LIKE 'Reativação%')
      GROUP BY c."numberId", c."tenantId"`
    for (const r of rows) {
      const next = new Date(r.at).getTime() + (await this.waGapMs(r.tenantId, r.numberId))
      if (next > (this.waNext.get(r.numberId) ?? 0)) this.waNext.set(r.numberId, next)
    }
  }

  /**
   * Segura o número até `until` (a reativação usa um intervalo maior que o das automações). Número com regra própria
   * (ex.: o das pré-notas) fica só com a regra dele: a reativação não atrasa as outras mensagens dele.
   */
  async waHold(tenantId: string, numberId: string, until: number) {
    if ((await this.waGap(tenantId)).numeros.some((n) => n.numberId === numberId)) return
    if (until > (this.waNext.get(numberId) ?? 0)) this.waNext.set(numberId, until)
  }

  /** Marca que o número acabou de mandar uma mensagem automática: a próxima espera o intervalo (aleatório). */
  async waUsed(tenantId: string, numberId: string) {
    this.waNext.set(numberId, Date.now() + (await this.waGapMs(tenantId, numberId)))
  }

  /** Coloca leads escolhidos (ex.: uma lista da reativação) num fluxo ligado. */
  async enrollLeads(user: AuthUser, id: string, leadIds: string[], origem: string, ctx: RequestCtx) {
    this.assertCan(user, 'edit')
    const a = await this.load(user, id)
    if (!a.active) throw new BadRequestException('Ligue o fluxo antes de colocar clientes nele.')
    let entered = 0
    for (const leadId of [...new Set(leadIds)].slice(0, 20_000)) if (await this.enroll(a, leadId, { origem })) entered++
    await this.audit.byUser(user, ctx, 'automation.leads_enrolled', 'automation', id, { origem, leads: leadIds.length, entraram: entered })
    void this.tick()
    return { total: leadIds.length, entered, flow: a.name }
  }

  async gapView(user: AuthUser) {
    this.assertCan(user, 'view')
    return this.waGap(user.tenantId)
  }

  async saveGap(user: AuthUser, d: { min: number; max: number; porCliente?: number; numeros?: unknown }, ctx: RequestCtx) {
    this.assertCan(user, 'edit')
    const min = Math.min(60, Math.max(1, Math.round(d.min)))
    const max = Math.min(120, Math.max(min, Math.round(d.max)))
    const before = await this.waGap(user.tenantId)
    const porCliente = d.porCliente === undefined ? before.porCliente : Math.min(720, Math.max(0, Math.round(d.porCliente)))
    const numeros = d.numeros === undefined ? before.numeros : cleanNumberGaps(d.numeros)
    await this.settings.set(user.tenantId, WA_GAP_KEY, { min, max, porCliente, numeros })
    // A regra nova do número vale já: libera a espera antiga (ex.: 10 minutos que ainda faltavam).
    for (const n of numeros) this.waNext.delete(n.numberId)
    await this.audit.byUser(user, ctx, 'automacoes.intervalo_whatsapp', 'tenant_setting', WA_GAP_KEY, { min, max, porCliente, numeros })
    return { min, max, porCliente, numeros }
  }

  async options(user: AuthUser) {
    this.assertCan(user, 'view')
    const [templates, users, segments] = await Promise.all([
      this.prisma.emailCampaign.findMany({ where: { tenantId: user.tenantId, kind: 'MODELO' }, orderBy: { name: 'asc' }, select: { id: true, name: true, subject: true } }),
      this.prisma.user.findMany({ where: { tenantId: user.tenantId, active: true }, orderBy: { name: 'asc' }, select: { id: true, name: true, email: true } }),
      this.prisma.emailSegment.findMany({ where: { tenantId: user.tenantId }, orderBy: { name: 'asc' }, select: { id: true, name: true } }),
    ])
    const campaigns = await this.prisma.emailCampaign.findMany({ where: { tenantId: user.tenantId, kind: 'CAMPANHA', status: { in: ['ENVIANDO', 'ENVIADA', 'PAUSADA'] } }, orderBy: { createdAt: 'desc' }, take: 50, select: { id: true, name: true } })
    // Números de WhatsApp para o passo "Enviar WhatsApp".
    const numbers = await this.prisma.whatsappNumber.findMany({ where: { tenantId: user.tenantId, deletedAt: null }, orderBy: { createdAt: 'asc' }, select: { id: true, name: true, status: true } })
    return { templates, users, segments, campaigns, numbers }
  }

  // ---------- Motor ----------

  /** A cada 20 s: novos acontecimentos fazem leads entrarem; depois roda os passos que venceram. */
  async tick() {
    if (this.busy) return
    this.busy = true
    try {
      const autos = await this.prisma.automation.findMany({ where: { active: true } })
      const byTenant = new Map<string, Automation[]>()
      for (const a of autos) byTenant.set(a.tenantId, [...(byTenant.get(a.tenantId) ?? []), a])
      const tenants = new Set([...byTenant.keys(), ...(await this.tenantsWithActiveRuns())])
      for (const tenantId of tenants) await this.scan(tenantId, byTenant.get(tenantId) ?? [])
      const rates = new Map<string, number>()
      for (const tenantId of tenants) rates.set(tenantId, (await this.email.config(tenantId)).ratePerMinute || 60)
      this.emailBudget = Math.max(1, Math.ceil(Math.min(...[...rates.values(), 60]) / (60_000 / TICK_MS)))
      await this.restoreWaGaps()
      await this.exitOnReplies()
      await this.exitOnEmailBlocked()
      await this.runDue()
    } catch (err) {
      this.logger.error(`Automações: ${(err as Error).message}`)
    } finally {
      this.busy = false
    }
  }

  private async tenantsWithActiveRuns() {
    const rows = await this.prisma.automationRun.findMany({ where: { status: 'ATIVO' }, distinct: ['tenantId'], select: { tenantId: true } })
    return rows.map((r) => r.tenantId)
  }

  private async cursors(tenantId: string): Promise<Cursors> {
    const now = { at: new Date().toISOString(), id: '00000000-0000-0000-0000-000000000000' }
    const c = await this.settings.get<Partial<Cursors>>(tenantId, 'automation_cursor', {})
    if (c.events && c.leads && c.records) return c as Cursors
    // Primeira vez: começa de agora (ligar as automações não processa o passado).
    const fresh = { events: now, leads: now, records: now, inactivityAt: null }
    await this.settings.set(tenantId, 'automation_cursor', fresh)
    return fresh
  }

  private after(c: Cursor): Prisma.LeadEventWhereInput {
    const at = new Date(c.at)
    return { OR: [{ createdAt: { gt: at } }, { createdAt: at, id: { gt: c.id } }] }
  }

  private async scan(tenantId: string, autos: Automation[]) {
    const cur = await this.cursors(tenantId)
    const trig = (a: Automation) => a.trigger as unknown as Trigger
    const since = (a: Automation, at: Date) => !!a.activatedAt && at >= a.activatedAt

    // Acontecimentos do histórico do lead (formulário, carrinho, compra, e-mail...).
    const types = [...new Set([...Object.keys(EVENT_TRIGGERS), ...PURCHASE_EVENTS])]
    const events = await this.prisma.leadEvent.findMany({ where: { tenantId, type: { in: types }, ...this.after(cur.events) }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: 500 })
    // Visitas a páginas de produto do catálogo (gatilho "Viu produtos da loja"): o nome do produto vai no evento.
    const products = autos.some((a) => trig(a).type === 'produto_visto') ? await this.productPages(tenantId, events.filter((e) => e.type === 'visita').map((e) => (e.data as { pagina?: string } | null)?.pagina)) : new Map<string, string>()
    for (const e of events) {
      const raw = (e.data ?? null) as Record<string, unknown> | null
      // Produto visto (página do catálogo) ou o primeiro item do carrinho: vira {produto} no WhatsApp.
      const cartItem = Array.isArray(raw?.itens) ? (raw.itens as { name?: unknown }[])[0]?.name : undefined
      const product = e.type === 'visita' ? products.get(pagePath(String(raw?.pagina ?? '')) ?? '') : typeof cartItem === 'string' ? cartItem : undefined
      const data = product && e.type === 'visita' ? { ...raw, produto: product } : raw
      if (PURCHASE_EVENTS.includes(e.type)) await this.exitOnPurchase(e.leadId)
      for (const a of autos) {
        if (!since(a, e.createdAt) || data?.automacao === a.id || !eventMatches(trig(a), { type: e.type, title: e.title, data })) continue
        if (trig(a).type === 'etapa') {
          const lead = await this.prisma.lead.findUnique({ where: { id: e.leadId }, select: { stage: true } })
          if (lead?.stage !== trig(a).stage) continue
        }
        await this.enroll(a, e.leadId, { evento: (product && trig(a).type === 'produto_visto' ? `Viu o produto ${product}` : e.title).slice(0, 200), ...(data?.carrinho ? { carrinho: data.carrinho } : {}), ...(product ? { produto: product } : {}), ...(typeof data?.recordId === 'string' ? { recordId: data.recordId } : {}), ...(typeof data?.motivo === 'string' ? { motivo: data.motivo } : {}) })
      }
    }
    if (events.length) cur.events = { at: events.at(-1)!.createdAt.toISOString(), id: events.at(-1)!.id }

    // Leads novos.
    const newLeadAutos = autos.filter((a) => trig(a).type === 'lead_novo')
    const leads = await this.prisma.lead.findMany({
      where: { tenantId, OR: [{ createdAt: { gt: new Date(cur.leads.at) } }, { createdAt: new Date(cur.leads.at), id: { gt: cur.leads.id } }] },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: 500,
      select: { id: true, originId: true, createdAt: true },
    })
    if (newLeadAutos.length && leads.length) {
      const imported = new Set(
        (await this.prisma.leadEvent.findMany({ where: { leadId: { in: leads.map((l) => l.id) }, type: 'importado' }, select: { leadId: true }, distinct: ['leadId'] })).map((x) => x.leadId),
      )
      for (const l of leads)
        for (const a of newLeadAutos) {
          const t = trig(a)
          if (!since(a, l.createdAt) || (t.originId && t.originId !== l.originId) || (!t.includeImported && imported.has(l.id))) continue
          await this.enroll(a, l.id, { evento: 'Lead novo' })
        }
    }
    if (leads.length) cur.leads = { at: leads.at(-1)!.createdAt.toISOString(), id: leads.at(-1)!.id }

    // Atendimentos que foram para o Pós-Vendas.
    const postAutos = autos.filter((a) => trig(a).type === 'pos_venda')
    const records = await this.prisma.serviceRecord.findMany({
      where: { tenantId, kind: 'POS_VENDAS', OR: [{ createdAt: { gt: new Date(cur.records.at) } }, { createdAt: new Date(cur.records.at), id: { gt: cur.records.id } }] },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: 500,
      select: { id: true, leadId: true, createdAt: true },
    })
    for (const r of records) for (const a of postAutos) if (r.leadId && since(a, r.createdAt)) await this.enroll(a, r.leadId, { evento: 'Entrou no Pós-Vendas', atendimento: r.id })
    if (records.length) cur.records = { at: records.at(-1)!.createdAt.toISOString(), id: records.at(-1)!.id }

    // Inatividade (uma vez por hora).
    const idle = autos.filter((a) => trig(a).type === 'inatividade')
    if (idle.length && (!cur.inactivityAt || Date.now() - Date.parse(cur.inactivityAt) >= INACTIVITY_EVERY_MS)) {
      for (const a of idle) await this.scanInactivity(tenantId, a)
      cur.inactivityAt = new Date().toISOString()
    }

    // Sem compra há X dias (de hora em hora; cada cliente entra uma vez por última compra).
    const noPurchase = autos.filter((a) => trig(a).type === 'sem_compra')
    if (noPurchase.length && (!cur.semCompraAt || Date.now() - Date.parse(cur.semCompraAt) >= INACTIVITY_EVERY_MS)) {
      for (const a of noPurchase) await this.scanNoPurchase(tenantId, a)
      cur.semCompraAt = new Date().toISOString()
    }
    await this.settings.set(tenantId, 'automation_cursor', cur)
  }

  /** Nome do produto de cada página vista que é página de produto do catálogo da loja. */
  private async productPages(tenantId: string, urls: (string | undefined)[]) {
    const paths = [...new Set(urls.map((u) => pagePath(u)).filter((x): x is string => !!x))]
    if (!paths.length) return new Map<string, string>()
    const rows = await this.prisma.storeProduct.findMany({ where: { tenantId, path: { in: paths } }, select: { path: true, name: true }, orderBy: { name: 'asc' } })
    const out = new Map<string, string>()
    for (const r of rows) if (r.path && !out.has(r.path)) out.set(r.path, r.name)
    return out
  }

  /**
   * Leads que ficaram X dias sem acessar o site (ou sem nenhuma interação). Só entra quem passou do prazo
   * depois que o fluxo foi ligado, para não disparar para a base antiga inteira de uma vez.
   */
  private async scanInactivity(tenantId: string, a: Automation) {
    const t = a.trigger as unknown as Trigger
    const days = t.days ?? 30
    const types = t.kind === 'interacao' ? INTERACTION_EVENTS : ['visita']
    const cutoff = new Date(Date.now() - days * DAY)
    const floor = new Date((a.activatedAt ?? new Date()).getTime() - days * DAY)
    const rows = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT l.id FROM leads l
      JOIN LATERAL (SELECT max(e."occurredAt") AS last FROM lead_events e WHERE e."leadId" = l.id AND e.type = ANY(${types})) x ON true
      WHERE l."tenantId" = ${tenantId}::uuid AND l."deletedAt" IS NULL AND l."anonymizedAt" IS NULL
        AND x.last IS NOT NULL AND x.last < ${cutoff} AND x.last >= ${floor}
        AND NOT EXISTS (SELECT 1 FROM automation_runs r WHERE r."automationId" = ${a.id}::uuid AND r."leadId" = l.id AND r."startedAt" >= x.last)
      LIMIT 500`
    for (const r of rows) await this.enroll(a, r.id, { evento: t.kind === 'interacao' ? `${days} dias sem interação` : `${days} dias sem acessar o site` })
  }

  /**
   * Clientes da loja (com pedido pago na Magazord, de qualquer canal: site ou marketplace) cuja última compra passou
   * de X dias. Conta também a compra registrada no atendimento (evento "venda"), para não chamar de volta quem comprou
   * com o vendedor. Só entra quem cruzou o prazo depois que o fluxo foi ligado e uma vez por última compra.
   */
  private async scanNoPurchase(tenantId: string, a: Automation) {
    const t = a.trigger as unknown as Trigger
    const days = t.days ?? 30
    if (!a.activatedAt) return
    const now = new Date()
    const cutoff = new Date(now.getTime() - days * DAY)
    const floor = new Date(a.activatedAt.getTime() - days * DAY)
    const rows = await this.prisma.$queryRaw<{ id: string; last: Date; ran: Date | null }[]>`
      SELECT l.id, x.last, (SELECT max(r."startedAt") FROM automation_runs r WHERE r."automationId" = ${a.id}::uuid AND r."leadId" = l.id) AS ran
      FROM leads l
      JOIN LATERAL (
        SELECT GREATEST(
          (SELECT max(o."orderedAt") FROM ecommerce_orders o WHERE o."leadId" = l.id AND o."statusGroup" = 'pago'),
          (SELECT max(e."occurredAt") FROM lead_events e WHERE e."leadId" = l.id AND e.type = ANY(${PURCHASE_EVENTS}))
        ) AS last
      ) x ON true
      WHERE l."tenantId" = ${tenantId}::uuid AND l."deletedAt" IS NULL AND l."anonymizedAt" IS NULL AND l."emailOptOutAt" IS NULL
        AND EXISTS (SELECT 1 FROM ecommerce_orders o WHERE o."leadId" = l.id AND o."statusGroup" = 'pago')
        AND x.last < ${cutoff} AND x.last >= ${floor}
        AND NOT EXISTS (SELECT 1 FROM automation_runs r WHERE r."automationId" = ${a.id}::uuid AND r."leadId" = l.id AND r."startedAt" >= x.last)
      LIMIT 2000`
    let entered = 0
    for (const r of rows) {
      if (entered >= 500) break
      if (!semCompraDue({ lastPurchase: new Date(r.last), now, days, activatedAt: a.activatedAt, lastRunAt: r.ran ? new Date(r.ran) : null })) continue
      if (await this.enroll(a, r.id, { evento: `${days} dias sem compra`, ultimaCompra: new Date(r.last).toISOString() })) entered++
    }
  }

  /** Lead entra no fluxo (se ainda não está nele e se as regras de reentrada deixam). */
  /**
   * E-mail de carrinho abandonado: o carrinho do lead (o do gatilho ou o mais recente) e o link de volta. Não envia
   * quando o cliente já comprou ou quando o modelo mostra o carrinho e não há produtos. O cupom é o informado no
   * próprio e-mail (criado à mão na Magazord).
   */
  private async cartEmail(run: AutomationRun, s: Extract<Step, { type: 'enviar_email' }>, ctx: Record<string, unknown>): Promise<{ stop?: { kind: 'pulado' | 'erro'; message: string }; cart?: CartContent | null; vars?: Partial<Record<CartVar, string>>; externalId?: string }> {
    const uses = await this.email.templateUses(run.tenantId, s.templateId)
    if (!uses.cart && !uses.link) return {}
    const info = await this.magazord.cartForEmail(run.tenantId, run.leadId, typeof ctx.carrinho === 'string' ? ctx.carrinho : null).catch(() => null)
    if (info?.purchased) return { stop: { kind: 'pulado', message: 'O cliente já finalizou a compra deste carrinho: e-mail não enviado.' } }
    if (!info?.content.items.length) return { stop: { kind: 'pulado', message: 'Sem carrinho com produtos para mostrar: e-mail não enviado.' } }
    return { cart: info.content, vars: { link_carrinho: info.content.url ?? '' }, externalId: info.externalId }
  }

  /** Mensagem da campanha de carrinho abandonado enviada: o carrinho fica "Campanha enviada" na tela de carrinhos. */
  private async markCart(run: AutomationRun, a: Automation, ctx: Record<string, unknown>, channel: 'e-mail' | 'WhatsApp', externalId?: string | null) {
    const type = String((a.trigger as { type?: unknown } | null)?.type ?? '')
    if (!externalId && typeof ctx.carrinho !== 'string' && !['carrinho', 'carrinho_abandonado', 'checkout'].includes(type)) return
    const when = new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' })
    await this.magazord
      .markCartCampaign(run.tenantId, run.leadId, externalId ?? (typeof ctx.carrinho === 'string' ? ctx.carrinho : null), `Campanha "${a.name}": ${channel} enviado em ${when}.`, `Automação: ${a.name}`)
      .catch(() => undefined)
  }

  async enroll(a: Automation, leadId: string, context: Record<string, unknown>) {
    // Quem se descadastrou dos e-mails não entra mais em fluxo nenhum.
    const lead = await this.prisma.lead.findFirst({ where: { id: leadId, tenantId: a.tenantId, deletedAt: null, anonymizedAt: null, emailOptOutAt: null }, select: { id: true } })
    if (!lead) return false
    const last = await this.prisma.automationRun.findFirst({ where: { automationId: a.id, leadId }, orderBy: { startedAt: 'desc' }, select: { status: true, startedAt: true } })
    if (last?.status === 'ATIVO') return false
    // Reentrada: só se permitido e nunca duas vezes no mesmo dia (evita fluxo que dispara a si mesmo).
    if (last && (a.reentry !== 'apos_terminar' || Date.now() - last.startedAt.getTime() < DAY)) return false
    const first = (a.steps as unknown as Step[])[0]?.id ?? null
    const run = await this.prisma.automationRun.create({
      data: { tenantId: a.tenantId, automationId: a.id, leadId, stepId: first, nextRunAt: first ? new Date() : null, status: first ? 'ATIVO' : 'CONCLUIDO', finishedAt: first ? null : new Date(), context: context as Prisma.InputJsonValue },
    })
    await this.log(run, null, 'entrou', `Entrou no fluxo: ${String(context.evento ?? context.origem ?? 'gatilho')}.`)
    return true
  }

  /**
   * Fluxos com "Sair quando responder no WhatsApp": quem mandou mensagem (de verdade, não figurinha nem reação) desde
   * que entrou no fluxo sai dele, mesmo no meio de uma espera. Confere uma vez por minuto.
   */
  private repliesAt = 0
  private async exitOnReplies() {
    if (Date.now() - this.repliesAt < 60_000) return
    this.repliesAt = Date.now()
    const rows = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT r.id FROM automation_runs r
      JOIN automations a ON a.id = r."automationId" AND a."exitOnReply" AND a.active
      WHERE r.status = 'ATIVO' AND ${this.repliedSql(Prisma.sql`r."tenantId"`, Prisma.sql`r."leadId"`, Prisma.sql`r."startedAt"`)}
      LIMIT 500`
    if (!rows.length) return
    const runs = await this.prisma.automationRun.findMany({ where: { id: { in: rows.map((r) => r.id) }, status: 'ATIVO' } })
    for (const r of runs) await this.finish(r, 'SAIU', 'Respondeu no WhatsApp (alguém já está conversando com ele).')
  }

  /**
   * Fluxos só de e-mail: quem teve o e-mail devolvido (não existe), marcado como incorreto ou se descadastrou sai do
   * fluxo, mesmo no meio de uma espera. Confere uma vez por minuto.
   */
  private emailBlockedAt = 0
  private async exitOnEmailBlocked() {
    if (Date.now() - this.emailBlockedAt < 60_000) return
    this.emailBlockedAt = Date.now()
    const runs = await this.prisma.automationRun.findMany({
      where: { status: 'ATIVO', lead: { OR: [{ emailBouncedAt: { not: null } }, { emailInvalidAt: { not: null } }, { emailOptIn: false, emailOptOutAt: { not: null } }, { email: null }] } },
      include: { automation: { select: { steps: true } }, lead: { select: { email: true, emailBouncedAt: true, emailInvalidAt: true } } },
      take: 2000,
    })
    for (const r of runs) {
      if (!emailOnly(r.automation.steps as unknown as Step[])) continue
      const why = !r.lead.email ? 'Lead sem e-mail.' : r.lead.emailBouncedAt ? 'E-mail incorreto: devolvido no envio (o endereço não existe).' : r.lead.emailInvalidAt ? 'E-mail incorreto.' : 'Descadastrou do e-mail marketing.'
      const { automation: _a, lead: _l, ...run } = r
      await this.finish(run, 'SAIU', why)
    }
  }

  /** O lead mandou mensagem no WhatsApp (texto, áudio, foto...; figurinha não conta) depois de `since`? */
  private repliedSql(tenantId: Prisma.Sql, leadId: Prisma.Sql, since: Prisma.Sql) {
    return Prisma.sql`EXISTS (
      SELECT 1 FROM whatsapp_conversations c
      JOIN whatsapp_messages m ON m."conversationId" = c.id
      WHERE c."tenantId" = ${tenantId}
        AND (c."leadId" = ${leadId} OR c.phone IN (SELECT p FROM leads l, LATERAL unnest(ARRAY[l.phone, regexp_replace(l.phone, '^\\+55(\\d{2})9(\\d{8})$', '+55\\1\\2')]) p WHERE l.id = ${leadId} AND l.phone IS NOT NULL))
        AND m."fromMe" = false AND m.internal = false AND m."deletedAt" IS NULL AND m.type <> 'figurinha' AND m."sentAt" > ${since})`
  }

  private async replied(tenantId: string, leadId: string, since: Date) {
    const r = await this.prisma.$queryRaw<{ ok: boolean }[]>`SELECT ${this.repliedSql(Prisma.sql`${tenantId}::uuid`, Prisma.sql`${leadId}::uuid`, Prisma.sql`${since}`)} AS ok`
    return !!r[0]?.ok
  }

  private async exitOnPurchase(leadId: string) {
    const runs = await this.prisma.automationRun.findMany({ where: { leadId, status: 'ATIVO', automation: { exitOnPurchase: true } } })
    for (const r of runs) await this.finish(r, 'SAIU', 'Comprou (objetivo do fluxo atingido).')
  }

  private async finish(run: AutomationRun, status: 'CONCLUIDO' | 'SAIU' | 'ERRO', reason: string) {
    await this.prisma.automationRun.update({ where: { id: run.id }, data: { status, finishedAt: new Date(), nextRunAt: null, exitReason: reason.slice(0, 300) } })
    await this.log(run, run.stepId, status === 'CONCLUIDO' ? 'concluiu' : status === 'ERRO' ? 'erro' : 'saiu', reason)
  }

  private log(run: Pick<AutomationRun, 'id' | 'automationId' | 'leadId'>, stepId: string | null, kind: string, message: string) {
    return this.prisma.automationLog.create({ data: { runId: run.id, automationId: run.automationId, leadId: run.leadId, stepId, kind, message: message.slice(0, 500) } })
  }

  private async runDue() {
    const runs = await this.prisma.automationRun.findMany({
      where: { status: 'ATIVO', nextRunAt: { lte: new Date() }, automation: { active: true } },
      orderBy: { nextRunAt: 'asc' },
      take: 200,
      include: { automation: true },
    })
    const maps = new Map<string, Map<string, Node>>()
    for (const run of runs) {
      const a = run.automation
      if (!maps.has(a.id)) maps.set(a.id, compile(a.steps as unknown as Step[]))
      try {
        await this.advance(run, a, maps.get(a.id)!)
      } catch (err) {
        this.logger.warn(`Automação ${a.id.slice(0, 8)}: ${(err as Error).message}`)
        await this.finish(run, 'ERRO', `Erro inesperado: ${(err as Error).message}`)
      }
    }
  }

  /** Anda pelo fluxo até uma espera, o fim ou o limite de passos por ciclo. */
  private async advance(run: AutomationRun, a: Automation, map: Map<string, Node>) {
    // Descadastrou dos e-mails (antes desta versão ou por outro caminho): sai do fluxo, sem mandar mais nada.
    const out = await this.prisma.lead.findUnique({ where: { id: run.leadId }, select: { emailOptOutAt: true } })
    if (out?.emailOptOutAt) return this.finish(run, 'SAIU', 'Descadastrou-se dos e-mails: saiu do fluxo.')
    const ctx = { ...((run.context ?? {}) as RunCtx) }
    let stepId = run.stepId
    for (let guard = 0; stepId && guard < 25; guard++) {
      const node = map.get(stepId)
      if (!node) return this.finish(run, 'SAIU', 'O passo em que o lead estava foi removido do fluxo.')
      const s = node.step
      switch (s.type) {
        case 'esperar': {
          if (ctx.waiting !== s.id) {
            ctx.waiting = s.id
            const at = new Date(Date.now() + waitMs(s))
            await this.prisma.automationRun.update({ where: { id: run.id }, data: { stepId, nextRunAt: at, context: ctx as Prisma.InputJsonValue } })
            await this.log(run, s.id, 'passo', `Esperando ${s.amount} ${s.unit} (até ${at.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}).`)
            return
          }
          delete ctx.waiting
          stepId = node.next
          break
        }
        case 'condicao': {
          const ok = await this.evaluate(s.match, s.rules, run, ctx)
          await this.log(run, s.id, ok ? 'sim' : 'nao', ok ? 'Condição atendida: seguiu pelo caminho "Sim".' : 'Condição não atendida: seguiu pelo caminho "Não".')
          stepId = branchStart(node, ok)
          break
        }
        case 'enviar_email': {
          // Só para quem tem e-mail de verdade no cadastro (pedido de marketplace às vezes vem sem ou mascarado).
          const noEmail = emailProblem(await this.contactOf(run))
          if (noEmail) {
            await this.log(run, s.id, 'sem_contato', `${NO_EMAIL}: ${noEmail}. E-mail não enviado.`)
            stepId = node.next
            break
          }
          if (this.emailBudget <= 0) {
            // Limite de envios por minuto: continua no próximo ciclo.
            await this.prisma.automationRun.update({ where: { id: run.id }, data: { stepId, nextRunAt: new Date(Date.now() + TICK_MS), context: ctx as Prisma.InputJsonValue } })
            return
          }
          this.emailBudget--
          // Carrinho abandonado: produtos do carrinho do cliente, link de volta e o cupom (quando o modelo usa).
          const prep = await this.cartEmail(run, s, ctx)
          if (prep.stop) {
            await this.log(run, s.id, prep.stop.kind, prep.stop.message)
            stepId = node.next
            break
          }
          // Cupom e desconto da automação (quando preenchidos, valem no lugar do cupom do modelo de e-mail).
          const vars = { ...(a.coupon ? { cupom: a.coupon } : {}), ...(a.discount ? { desconto: discountText(a.discount) } : {}), ...prep.vars }
          const r = await this.email.sendAutomationEmail({ tenantId: run.tenantId, templateId: s.templateId, leadId: run.leadId, runId: run.id, automationId: a.id, automationName: a.name, cart: prep.cart, vars })
          if (r.status === 'tentar_depois') {
            await this.prisma.automationRun.update({ where: { id: run.id }, data: { stepId, nextRunAt: new Date(Date.now() + 5 * 60_000), context: ctx as Prisma.InputJsonValue } })
            await this.log(run, s.id, 'aviso', `${r.message} Nova tentativa em 5 minutos.`)
            return
          }
          if (r.recipientId) ctx.lastEmailRecipientId = r.recipientId
          if (r.status === 'enviado' && prep.cart) await this.markCart(run, a, ctx, 'e-mail', prep.externalId)
          await this.log(run, s.id, r.status === 'enviado' ? 'email' : r.status === 'pulado' ? 'pulado' : 'erro', r.message)
          stepId = node.next
          break
        }
        case 'enviar_whatsapp': {
          const r = await this.sendWhatsapp(s, run, a, ctx)
          if (typeof r === 'object') {
            // Na fila do número: volta na hora liberada, no mesmo passo.
            await this.prisma.automationRun.update({ where: { id: run.id }, data: { stepId, nextRunAt: r.waitUntil, context: ctx as Prisma.InputJsonValue } })
            return
          }
          if (r === 'tentar_depois') {
            await this.prisma.automationRun.update({ where: { id: run.id }, data: { stepId, nextRunAt: new Date(Date.now() + 5 * 60_000), context: ctx as Prisma.InputJsonValue } })
            return
          }
          delete ctx.waTries
          stepId = node.next
          break
        }
        case 'encerrar':
          await this.saveCtx(run.id, ctx)
          return this.finish(run, 'CONCLUIDO', 'Fluxo encerrado pelo passo "Encerrar".')
        default:
          await this.action(s, run, a)
          stepId = node.next
      }
    }
    if (stepId) {
      await this.prisma.automationRun.update({ where: { id: run.id }, data: { stepId, nextRunAt: new Date(), context: ctx as Prisma.InputJsonValue } })
      return
    }
    await this.saveCtx(run.id, ctx)
    await this.finish(run, 'CONCLUIDO', 'Chegou ao fim do fluxo.')
  }

  private saveCtx(runId: string, ctx: RunCtx) {
    return this.prisma.automationRun.update({ where: { id: runId }, data: { context: ctx as Prisma.InputJsonValue } })
  }

  private async action(s: Step, run: AutomationRun, a: Automation) {
    const tag = { automacao: a.id }
    switch (s.type) {
      case 'adicionar_tag':
      case 'remover_tag': {
        await this.tracking.tagLead(run.leadId, s.type === 'adicionar_tag' ? s.tags : [], s.type === 'remover_tag' ? s.tags : [])
        await this.scoring.rescore(run.tenantId, [run.leadId])
        await this.log(run, s.id, 'passo', `${s.type === 'adicionar_tag' ? 'Tag adicionada' : 'Tag removida'}: ${s.tags.join(', ')}.`)
        return
      }
      case 'alterar_vendedor': {
        const seller = await this.prisma.seller.findFirst({ where: { id: s.ownerId, tenantId: run.tenantId }, select: { id: true, name: true, unitId: true } })
        if (!seller) return void (await this.log(run, s.id, 'erro', 'Vendedor não existe mais: passo ignorado.'))
        await this.prisma.lead.update({ where: { id: run.leadId }, data: { ownerId: seller.id, ...(seller.unitId ? { unitId: seller.unitId } : {}) } })
        await this.prisma.leadEvent.create({ data: { tenantId: run.tenantId, leadId: run.leadId, type: 'automacao', title: `Automação "${a.name}": vendedor trocado para ${seller.name}`.slice(0, 300), data: tag } })
        await this.log(run, s.id, 'passo', `Vendedor trocado para ${seller.name}.`)
        return
      }
      case 'alterar_etapa': {
        const lead = await this.prisma.lead.findUnique({ where: { id: run.leadId }, select: { stage: true } })
        if (lead?.stage === s.stage) return void (await this.log(run, s.id, 'passo', `Já estava na etapa ${STAGE_LABEL[s.stage]}.`))
        await this.prisma.lead.update({ where: { id: run.leadId }, data: { stage: s.stage as never } })
        await this.prisma.leadEvent.create({ data: { tenantId: run.tenantId, leadId: run.leadId, type: 'estagio', title: `Estágio: ${STAGE_LABEL[lead?.stage ?? 'LEAD']} → ${STAGE_LABEL[s.stage]} (automação "${a.name}")`.slice(0, 300), data: tag } })
        await this.log(run, s.id, 'passo', `Etapa alterada para ${STAGE_LABEL[s.stage]}.`)
        return
      }
      case 'criar_atendimento': {
        const id = await this.preVendas(run, a, s.ownerId, s.note)
        await this.log(run, s.id, 'passo', id ? 'Atendimento criado na fila de Pré-Vendas.' : 'Já havia um atendimento de Pré-Vendas aberto nas últimas 24 horas.')
        return
      }
      case 'notificar': {
        const [users, lead, smtp] = await Promise.all([
          this.prisma.user.findMany({ where: { id: { in: s.userIds }, tenantId: run.tenantId, active: true }, select: { email: true } }),
          this.prisma.lead.findUnique({ where: { id: run.leadId }, select: { name: true, email: true, phone: true } }),
          this.settings.smtp(run.tenantId),
        ])
        if (!users.length || !smtp.host) return void (await this.log(run, s.id, 'erro', !smtp.host ? 'Servidor de e-mail não configurado: aviso não enviado.' : 'Nenhum usuário ativo para avisar.'))
        const link = `${env.appUrl}/leads/${run.leadId}`
        const text = fillMessage(s.message, { name: lead?.name ?? null, email: lead?.email ?? null, phone: lead?.phone ?? null, link, automation: a.name })
        const esc = (v: string) => v.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
        await this.mail.sendWith(smtp, {
          to: users.map((u) => u.email).join(', '),
          subject: `[Automação] ${a.name}: ${lead?.name ?? lead?.email ?? 'lead'}`.slice(0, 200),
          text: `${text}\n\nAbrir o lead: ${link}`,
          html: `<p>${esc(text).replace(/\n/g, '<br>')}</p><p><a href="${esc(link)}">Abrir o lead no CRM</a></p>`,
        })
        await this.log(run, s.id, 'passo', `Aviso enviado para ${users.length} pessoa(s) da equipe.`)
        return
      }
    }
  }

  /**
   * Passo "Enviar WhatsApp": pelo número escolhido (ou o primeiro conectado), com {nome} e {produto}; pode abrir
   * pré-venda junto (a conversa já fica ligada a ela). Sem número conectado, tenta de novo a cada 5 minutos por 1 hora.
   */
  private async sendWhatsapp(s: Extract<Step, { type: 'enviar_whatsapp' }>, run: AutomationRun, a: Automation, ctx: RunCtx): Promise<'ok' | 'tentar_depois' | { waitUntil: Date }> {
    if (!this.chat) return void (await this.log(run, s.id, 'erro', 'WhatsApp indisponível neste servidor: passo pulado.')), 'ok'
    const lead = await this.prisma.lead.findUnique({ where: { id: run.leadId }, select: { name: true, phone: true, anonymizedAt: true, deletedAt: true } })
    if (!lead || lead.deletedAt || lead.anonymizedAt) return void (await this.log(run, s.id, 'pulado', 'Lead excluído: WhatsApp não enviado.')), 'ok'
    // Só para quem tem celular válido no cadastro (pedido de marketplace às vezes vem sem telefone).
    const noPhone = whatsappProblem(await this.contactOf(run))
    if (noPhone || !lead.phone) return void (await this.log(run, s.id, 'sem_contato', `${NO_WHATSAPP}: ${noPhone ?? 'sem telefone no cadastro'}. WhatsApp não enviado.`)), 'ok'
    const phone = lead.phone
    const numbers = await this.prisma.whatsappNumber.findMany({ where: { tenantId: run.tenantId, deletedAt: null, status: 'CONECTADO', NOT: { purpose: 'MONITORAMENTO' } }, orderBy: { createdAt: 'asc' } })
    let number = (s.numberId && s.numberId !== SELLER_NUMBER ? numbers.find((n) => n.id === s.numberId) : s.numberId ? null : numbers[0]) ?? null
    if (s.numberId === SELLER_NUMBER) {
      // Número do vendedor do cliente: a resposta cai direto no WhatsApp dele.
      const mine = await this.sellerNumbersOf(run)
      if (mine === null) return void (await this.log(run, s.id, 'pulado', 'Cliente sem vendedor responsável, ou o vendedor não tem número de WhatsApp: mensagem não enviada.')), 'ok'
      number = numbers.find((n) => mine.includes(n.id)) ?? null
    }
    const tries = (ctx.waTries ?? 0) + 1
    if (!number) {
      if (tries <= 12) {
        ctx.waTries = tries
        await this.log(run, s.id, 'aviso', `${s.numberId === SELLER_NUMBER ? 'O número do vendedor' : s.numberId ? 'O número escolhido' : 'Nenhum número de WhatsApp'} está desconectado. Nova tentativa em 5 minutos.`)
        return 'tentar_depois'
      }
      return void (await this.log(run, s.id, 'erro', 'WhatsApp desconectado por mais de 1 hora: mensagem não enviada.')), 'ok'
    }
    // Um WhatsApp automático por cliente a cada X horas, somando todos os fluxos e a reativação: espera a vez dele.
    const limit = (await this.waGap(run.tenantId)).porCliente
    if (limit > 0) {
      const last = await this.prisma.whatsappMessage.findFirst({
        where: { tenantId: run.tenantId, fromMe: true, sentAt: { gte: new Date(Date.now() - limit * 3_600_000) }, conversation: { leadId: run.leadId }, OR: [{ sentByName: { startsWith: 'Automação' } }, { sentByName: { startsWith: 'Reativação' } }] },
        orderBy: { sentAt: 'desc' },
        select: { sentAt: true },
      })
      if (last) {
        const at = new Date(last.sentAt.getTime() + limit * 3_600_000)
        if (ctx.waHeldLogged !== s.id) {
          ctx.waHeldLogged = s.id
          await this.log(run, s.id, 'aviso', `O cliente recebeu outro WhatsApp automático há menos de ${limit} h: esta mensagem sai em ${at.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}.`)
        }
        await this.prisma.automationRun.update({ where: { id: run.id }, data: { nextRunAt: at, context: ctx as Prisma.InputJsonValue } })
        return { waitUntil: at }
      }
    }
    delete ctx.waHeldLogged
    // Intervalo entre as mensagens automáticas do mesmo número (como nas outras campanhas): espera a vez.
    const free = this.waNext.get(number.id) ?? 0
    if (free > Date.now()) {
      await this.prisma.automationRun.update({ where: { id: run.id }, data: { nextRunAt: new Date(free) } })
      return { waitUntil: new Date(free) }
    }
    const product = typeof ctx.produto === 'string' ? ctx.produto : null
    const text = fillWhatsapp(s.text, { name: lead.name, product, seller: await this.sellerName(run, ctx), reason: typeof ctx.motivo === 'string' ? ctx.motivo : null, coupon: a.coupon, discount: discountText(a.discount) })
    const recordId = s.openRecord ? await this.preVendas(run, a, null, `Automação "${a.name}": mensagem de WhatsApp enviada pelo número ${number.name}.`) : null
    try {
      const image = s.imageId ? await this.imageOf(run.tenantId, s.imageId) : null
      if (s.imageId && !image) await this.log(run, s.id, 'aviso', 'A imagem escolhida foi apagada da biblioteca: enviado só o texto.')
      const sent = await this.chat.sendAutomatic(number, phone, text, `Automação: ${a.name}`.slice(0, 120), { leadId: run.leadId, recordId, name: lead.name }, image ?? undefined)
      if (!sent) return 'tentar_depois'
      this.waNext.set(number.id, Date.now() + (await this.waGapMs(run.tenantId, number.id)))
    } catch (err) {
      return void (await this.log(run, s.id, 'erro', `WhatsApp não enviado: ${(err as Error).message}`)), 'ok'
    }
    await this.prisma.leadEvent.create({ data: { tenantId: run.tenantId, leadId: run.leadId, type: 'automacao', title: `Automação "${a.name}": WhatsApp enviado (${number.name})`.slice(0, 300), data: { automacao: a.id } } })
    await this.markCart(run, a, ctx, 'WhatsApp')
    await this.log(run, s.id, 'whatsapp', `WhatsApp enviado pelo número ${number.name}${recordId ? ' e pré-venda aberta' : s.openRecord ? ' (já havia pré-venda aberta nas últimas 24 h)' : ''}.`)
    return 'ok'
  }

  /** Contatos do cadastro do lead para decidir os canais (WhatsApp e/ou e-mail). */
  private async contactOf(run: Pick<AutomationRun, 'leadId' | 'tenantId'>) {
    const [lead, optOut] = await Promise.all([
      this.prisma.lead.findUnique({ where: { id: run.leadId }, select: { phone: true, email: true, emailOptIn: true, emailBouncedAt: true, emailInvalidAt: true } }),
      // Respondeu SAIR na reativação: não recebe mais WhatsApp automático.
      this.prisma.reactivationMember.count({ where: { tenantId: run.tenantId, leadId: run.leadId, optOutAt: { not: null } } }),
    ])
    return { phone: lead?.phone ?? null, email: lead?.email ?? null, emailOptIn: lead?.emailOptIn ?? false, emailBouncedAt: lead?.emailBouncedAt ?? null, emailInvalidAt: lead?.emailInvalidAt ?? null, whatsappOptOut: optOut > 0 }
  }

  /** Imagem da biblioteca do marketing (e-mail) para mandar no WhatsApp; null se não existe mais. */
  private async imageOf(tenantId: string, id: string) {
    const f = await this.files.read(id).catch(() => null)
    if (!f || f.asset.tenantId !== tenantId || f.asset.kind !== 'email-image') return null
    const ext = f.asset.mime.split('/')[1] ?? 'jpg'
    return { content: f.content, fileName: `imagem.${ext}`, mime: f.asset.mime, image: true }
  }

  /**
   * Números de WhatsApp do vendedor do cliente (o responsável no lead; sem ele, o do último atendimento): vendedor do
   * número, usuário do número ou atendente padrão. null = sem vendedor ou o vendedor não tem número.
   */
  private async sellerNumbersOf(run: AutomationRun): Promise<string[] | null> {
    const lead = await this.prisma.lead.findUnique({ where: { id: run.leadId }, select: { ownerId: true } })
    const sellerId = lead?.ownerId ?? (await this.prisma.serviceRecord.findFirst({ where: { tenantId: run.tenantId, leadId: run.leadId, deletedAt: null, sellerId: { not: null } }, orderBy: { leadAt: 'desc' }, select: { sellerId: true } }))?.sellerId ?? null
    if (!sellerId) return null
    const seller = await this.prisma.seller.findFirst({ where: { id: sellerId, tenantId: run.tenantId }, select: { id: true, userId: true } })
    if (!seller) return null
    const nums = await this.prisma.whatsappNumber.findMany({ where: { tenantId: run.tenantId, deletedAt: null, NOT: { purpose: 'MONITORAMENTO' } }, select: { id: true, sellerIds: true, userIds: true, defaultUserId: true } })
    const mine = nums.filter((n) => n.sellerIds.includes(seller.id) || (!!seller.userId && (n.userIds.includes(seller.userId) || n.defaultUserId === seller.userId))).map((n) => n.id)
    return mine.length ? mine : null
  }

  /** {vendedor}: quem atendeu (o vendedor do atendimento que disparou o fluxo) ou o vendedor do lead. */
  private async sellerName(run: AutomationRun, ctx: RunCtx) {
    const record = typeof ctx.recordId === 'string' ? await this.prisma.serviceRecord.findFirst({ where: { id: ctx.recordId, tenantId: run.tenantId }, select: { sellerId: true } }) : null
    const sellerId = record?.sellerId ?? (await this.prisma.lead.findUnique({ where: { id: run.leadId }, select: { ownerId: true } }))?.ownerId ?? null
    if (!sellerId) return null
    return (await this.prisma.seller.findFirst({ where: { id: sellerId, tenantId: run.tenantId }, select: { name: true } }))?.name ?? null
  }

  /** Abre um atendimento de Pré-Vendas para o lead (sem duplicar se já há um aberto nas últimas 24 h). */
  private async preVendas(run: AutomationRun, a: Automation, ownerId: string | null, note: string) {
    const recent = await this.prisma.serviceRecord.findFirst({ where: { tenantId: run.tenantId, leadId: run.leadId, kind: 'PRE_VENDAS', deletedAt: null, createdAt: { gte: new Date(Date.now() - DAY) } }, select: { id: true } })
    if (recent) return null
    const lead = await this.prisma.lead.findUnique({ where: { id: run.leadId }, select: { name: true, email: true, phone: true, state: true, city: true, ownerId: true, unitId: true } })
    if (!lead) return null
    const sellerId = ownerId ?? lead.ownerId
    const seller = sellerId ? await this.prisma.seller.findFirst({ where: { id: sellerId, tenantId: run.tenantId }, select: { id: true, unitId: true } }) : null
    const origin =
      (await this.prisma.lookupItem.findFirst({ where: { tenantId: run.tenantId, type: 'ORIGEM', name: { equals: 'Automação', mode: 'insensitive' } }, select: { id: true } })) ??
      (await this.prisma.lookupItem.create({ data: { tenantId: run.tenantId, type: 'ORIGEM', name: 'Automação' }, select: { id: true } }))
    const fields = {
      leadAt: new Date(),
      name: (lead.name ?? lead.email ?? 'Lead da automação').slice(0, 160),
      phone: lead.phone,
      email: lead.email,
      state: lead.state,
      city: lead.city,
      sellerId: seller?.id ?? null,
      unitId: seller?.unitId ?? lead.unitId ?? null,
      originId: origin.id,
      notes: [`Criado pela automação "${a.name}".`, note || null].filter(Boolean).join('\n').slice(0, 5000),
    }
    const record = await this.prisma.serviceRecord.create({
      data: {
        tenantId: run.tenantId,
        kind: 'PRE_VENDAS',
        ...fields,
        autoFields: autoFieldsOf(fields),
        leadId: run.leadId,
        history: { create: { userName: `Automação "${a.name}"`.slice(0, 120), action: 'criado automaticamente', changes: {} } },
      },
    })
    await this.prisma.leadEvent.create({ data: { tenantId: run.tenantId, leadId: run.leadId, type: 'atendimento', title: `Atendimento de Pré-Vendas (automação "${a.name}")`.slice(0, 300), data: { recordId: record.id, automacao: a.id } } })
    await this.scoring.rescore(run.tenantId, [run.leadId])
    return record.id
  }

  // ---------- Condições ----------

  private async evaluate(match: 'todas' | 'qualquer', rules: Rule[], run: AutomationRun, ctx: RunCtx) {
    for (const r of rules) {
      const ok = (await this.check(r, run, ctx)) !== !!r.negate
      if (match === 'qualquer' && ok) return true
      if (match === 'todas' && !ok) return false
    }
    return match === 'todas'
  }

  private async lastEvent(leadId: string, types: string[], since: Date) {
    return this.prisma.leadEvent.findFirst({ where: { leadId, type: { in: types }, occurredAt: { gte: since } }, orderBy: { occurredAt: 'desc' }, select: { occurredAt: true } })
  }

  private async check(r: Rule, run: AutomationRun, ctx: RunCtx): Promise<boolean> {
    const since = new Date(Date.now() - (r.days ?? 30) * DAY)
    const leadId = run.leadId
    switch (r.type) {
      case 'carrinho_abandonado':
      case 'checkout_sem_compra': {
        const ev = await this.lastEvent(leadId, [r.type === 'carrinho_abandonado' ? 'carrinho_abandonado' : 'checkout'], since)
        if (!ev) return false
        return !(await this.lastEvent(leadId, PURCHASE_EVENTS, ev.occurredAt))
      }
      case 'comprou':
        return !!(await this.lastEvent(leadId, PURCHASE_EVENTS, since))
      case 'sem_visita':
        return !(await this.lastEvent(leadId, ['visita'], since))
      case 'sem_interacao':
        return !(await this.lastEvent(leadId, INTERACTION_EVENTS, since))
      case 'abriu_email':
      case 'clicou_email': {
        const field = r.type === 'abriu_email' ? 'openedAt' : 'clickedAt'
        if (r.scope !== 'qualquer') {
          if (!ctx.lastEmailRecipientId) return false
          const rec = await this.prisma.emailRecipient.findUnique({ where: { id: ctx.lastEmailRecipientId }, select: { openedAt: true, clickedAt: true } })
          return !!rec?.[field]
        }
        return !!(await this.lastEvent(leadId, r.type === 'abriu_email' ? ['email_aberto', 'email_clique'] : ['email_clique'], since))
      }
      case 'respondeu_whatsapp':
        return this.replied(run.tenantId, leadId, r.scope === 'qualquer' ? since : run.startedAt)
    }
    const lead = await this.prisma.lead.findUnique({ where: { id: leadId }, select: { tags: true, stage: true, scoreGrade: true, originId: true, ownerId: true, phone: true, email: true, emailOptIn: true, emailBouncedAt: true, emailInvalidAt: true, country: true, state: true } })
    if (!lead) return false
    switch (r.type) {
      case 'tem_tag':
        return lead.tags.includes(r.tag!)
      case 'etapa':
        return lead.stage === r.stage
      case 'nota':
        return !!lead.scoreGrade && (r.grades ?? []).includes(lead.scoreGrade)
      case 'origem':
        return lead.originId === r.originId
      case 'vendedor':
        return r.ownerId === 'nenhum' ? !lead.ownerId : r.ownerId ? lead.ownerId === r.ownerId : !!lead.ownerId
      case 'tem_telefone':
        return !!lead.phone
      case 'aceita_email':
        return !!lead.email && lead.emailOptIn && !lead.emailBouncedAt && !lead.emailInvalidAt
      case 'regiao': {
        const region = leadRegion(lead.country, lead.state, lead.phone)
        return !!region && (r.regions ?? []).includes(region)
      }
    }
    return false
  }
}
