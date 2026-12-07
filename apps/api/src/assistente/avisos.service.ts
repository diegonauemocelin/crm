// Prazo de resposta do Mercado Livre: avisa (notificação no celular/computador) quem pode aprovar respostas quando uma
// pergunta fica esperando uma pessoa, e repete enquanto ninguém responde. E o relatório do tempo de resposta nas faixas
// do painel do Mercado Livre.

import { Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common'
import { PushService } from '../app-movel/push.service'
import { AssistService } from './assist.service'
import { PENDING_STATUSES, REASONS } from './constantes'
import { type AnsweredBy, responseReport } from './tempo-resposta'

const TICK_MS = 5 * 60_000
const MAX_REPEATS = 3

@Injectable()
export class AssistAlertService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger('AssistAvisos')
  private timer: NodeJS.Timeout | null = null
  /** Último aviso de cada pergunta e quantos já foram (memória do processo; reiniciar só repete um aviso). */
  private readonly sent = new Map<number, { at: number; count: number }>()

  constructor(
    private readonly assist: AssistService,
    private readonly push: PushService,
  ) {}

  private get prisma() {
    return this.assist.prisma
  }

  onApplicationBootstrap() {
    this.timer = setInterval(() => void this.tick().catch((e: unknown) => this.logger.warn((e as Error).message)), TICK_MS)
    this.timer.unref()
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer)
  }

  /** Quem pode aprovar respostas (perfil com Assistente › Atendimento); sem ninguém, os administradores. */
  private async recipients(tenantId: string) {
    const perms = await this.prisma.rolePermission.findMany({ where: { module: 'assist_atendimento', canCreate: true, role: { tenantId, active: true } }, select: { roleId: true } })
    const roleIds = perms.map((p) => p.roleId)
    const users = await this.prisma.user.findMany({ where: { tenantId, active: true, deletedAt: null, ...(roleIds.length ? { roleId: { in: roleIds } } : { role: { isSystem: true } }) }, select: { id: true } })
    return users.map((u) => u.id)
  }

  /** Pergunta passou a esperar uma pessoa: avisa na hora (aguardando o cliente não conta). */
  async pending(tenantId: string, questionId: number, reason: string) {
    try {
      const s = await this.assist.ai(tenantId)
      if (s.alert_pending === false || reason === 'B') return
      const q = await this.prisma.assistQuestion.findFirst({ where: { id: questionId, tenantId }, select: { text: true, answeredAt: true } })
      if (!q || q.answeredAt) return
      await this.send(tenantId, questionId, q.text, REASONS[reason] ?? 'Necessita de análise humana', false)
    } catch (e) {
      this.logger.warn(`Aviso da pergunta #${questionId}: ${(e as Error).message}`)
    }
  }

  private async send(tenantId: string, id: number, text: string, why: string, repeat: boolean) {
    const to = await this.recipients(tenantId)
    if (!to.length) return
    const prev = this.sent.get(id)
    this.sent.set(id, { at: Date.now(), count: (prev?.count ?? 0) + 1 })
    await this.push.notify(tenantId, to, {
      title: repeat ? 'Pergunta do Mercado Livre ainda sem resposta' : 'Pergunta do Mercado Livre esperando você',
      body: `${why}: "${text.replace(/\s+/g, ' ').slice(0, 120)}"`,
      url: `/marketplaces/assistente/perguntas/${id}`,
      tag: `ml-pergunta-${id}`,
    })
  }

  /** A cada 5 minutos: repete o aviso das perguntas que seguem esperando uma pessoa. */
  private async tick() {
    const tenants = await this.prisma.assistQuestion.findMany({ where: { status: { in: PENDING_STATUSES.filter((s) => s !== 'aguardando_cliente') }, answeredAt: null }, distinct: ['tenantId'], select: { tenantId: true } })
    for (const { tenantId } of tenants) {
      const s = await this.assist.ai(tenantId)
      if (s.alert_pending === false) continue
      const every = Math.max(10, s.alert_repeat_minutes ?? 30) * 60_000
      const rows = await this.prisma.assistQuestion.findMany({
        where: { tenantId, status: { in: ['aguardando_analise', 'em_atendimento', 'aguardando_validacao'] }, answeredAt: null, externalAnsweredAt: null, pendingSince: { lte: new Date(Date.now() - every), gte: new Date(Date.now() - 7 * 86_400_000) } },
        select: { id: true, text: true, pendingReason: true, pendingSince: true },
        take: 50,
      })
      for (const q of rows) {
        const last = this.sent.get(q.id)
        if (last && (last.count > MAX_REPEATS || Date.now() - last.at < every)) continue
        await this.send(tenantId, q.id, q.text, REASONS[q.pendingReason ?? 'G'] ?? 'Necessita de análise humana', true).catch(() => undefined)
      }
    }
    // Limpa o que já tem mais de 7 dias.
    for (const [id, v] of this.sent) if (Date.now() - v.at > 7 * 86_400_000) this.sent.delete(id)
  }

  /** Tempo de resposta dos últimos dias, nas faixas do painel do Mercado Livre. */
  async report(tenantId: string, days: number) {
    const since = new Date(Date.now() - days * 86_400_000)
    const qs = await this.prisma.assistQuestion.findMany({
      where: { tenantId, receivedAt: { gte: since } },
      select: { id: true, receivedAt: true, firstSeenAt: true, answeredAt: true, externalAnsweredAt: true, pendingReason: true, status: true },
      take: 20_000,
    })
    const sent = await this.prisma.assistAttempt.findMany({
      where: { tenantId, questionId: { in: qs.map((q) => q.id) }, sendStatus: 'enviada' },
      select: { questionId: true, origin: true, reviewedById: true, sentAt: true, confirmedAt: true },
    })
    const facts = qs
      .filter((q) => q.status !== 'nao_aplicavel')
      .map((q) => {
        const a = sent.filter((x) => x.questionId === q.id).sort((x, y) => (x.sentAt?.getTime() ?? 0) - (y.sentAt?.getTime() ?? 0))[0]
        const by: AnsweredBy | null = a ? (a.origin === 'ia' ? (a.reviewedById ? 'APROVADA' : 'AUTOMATICA') : 'MANUAL') : q.externalAnsweredAt ? 'FORA_DO_CRM' : null
        const times = [a?.sentAt ?? a?.confirmedAt ?? null, q.answeredAt, q.externalAnsweredAt].filter((d): d is Date => !!d)
        return { receivedAt: q.receivedAt, firstSeenAt: q.firstSeenAt, answeredAt: times.length ? new Date(Math.min(...times.map((d) => d.getTime()))) : null, by, pendingReason: q.pendingReason }
      })
    const settings = await this.assist.ai(tenantId)
    return { days, autoReply: settings.auto_reply, minConfidence: settings.min_confidence, provider: settings.provider, alertPending: settings.alert_pending !== false, reasons: REASONS, ...responseReport(facts) }
  }
}
