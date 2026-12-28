import { ForbiddenException, Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common'
import { ServiceRecordsService } from '../atendimento/service-records.service'
import { can, type PermissionSet } from '../common/permissions'
import type { AuthUser } from '../common/types'
import { PrismaService } from '../prisma/prisma.service'
import { SettingsService } from '../settings/settings.service'
import { ChatService } from '../whatsapp/chat.service'
import { isOpen } from '../whatsapp/envio'
import { PushService } from './push.service'
import { avisoMessage, canReceiveAviso, canSeeStoreSales, cleanAviso, dayRanges, DEFAULT_AVISO, type GestorAviso, groupSellers, isManager, shouldNotify, variation } from './gestor'

const AVISO_KEY = 'app_gestor_aviso'
/** Último aviso enviado, numa chave à parte: o ciclo não regrava a configuração que o gestor muda ao mesmo tempo. */
const SENT_KEY = 'app_gestor_aviso_envio'

/**
 * Painel do gestor no app do celular: vendas de hoje (pré-vendas ganhas e pedidos pagos da loja, com ontem), fila
 * parada (pré-vendas novas e clientes sem resposta) e vendedores sem retorno. Também o aviso no celular quando a fila
 * passa do limite (no máximo um por hora, só para os gestores que ligaram).
 */
@Injectable()
export class GestorService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger('PainelGestor')
  private timer: NodeJS.Timeout | null = null
  private busy = false

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly records: ServiceRecordsService,
    private readonly chat: ChatService,
    private readonly push: PushService,
  ) {}

  onApplicationBootstrap() {
    this.timer = setInterval(() => void this.tick(), 5 * 60_000)
    this.timer.unref()
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer)
  }

  private assert(user: AuthUser) {
    if (!isManager(user.permissions, user.role.isSystem)) throw new ForbiddenException('O painel do gestor é para quem vê todas as pré-vendas ou os relatórios.')
  }

  async panel(user: AuthUser) {
    this.assert(user)
    const t = user.tenantId
    const r = dayRanges()
    const canPre = can(user.permissions, user.role.isSystem, 'pre_vendas', 'view')
    const canChat = can(user.permissions, user.role.isSystem, 'chat', 'view')
    const canStore = canSeeStoreSales(user.permissions, user.role.isSystem)
    const canAviso = canReceiveAviso(user.permissions, user.role.isSystem)
    const scope = canPre ? this.records.scope(user, 'PRE_VENDAS') : null
    const won = async (range: { from: Date; to: Date }) => {
      if (!scope) return null
      const a = await this.prisma.serviceRecord.aggregate({ where: { tenantId: t, kind: 'PRE_VENDAS', deletedAt: null, saleStatus: 'SIM', resultAt: { gte: range.from, lt: range.to }, ...scope }, _count: { _all: true }, _sum: { saleValue: true } })
      return { count: a._count._all, value: Number(a._sum.saleValue ?? 0) }
    }
    const paid = async (range: { from: Date; to: Date }) => {
      if (!canStore) return null
      const a = await this.prisma.ecommerceOrder.aggregate({ where: { tenantId: t, statusGroup: 'pago', orderedAt: { gte: range.from, lt: range.to } }, _count: { _all: true }, _sum: { total: true } })
      return { count: a._count._all, value: Number(a._sum.total ?? 0) }
    }
    const [preToday, preYesterday, preUntilNow, storeToday, storeYesterday, storeUntilNow, queue, chatAlerts, aviso] = await Promise.all([
      won(r.today),
      won(r.yesterday),
      won(r.yesterdayUntilNow),
      paid(r.today),
      paid(r.yesterday),
      paid(r.yesterdayUntilNow),
      canPre ? this.records.managerQueue(user) : null,
      canChat ? this.chat.alerts(user) : null,
      this.aviso(t),
    ])
    const sales = (today: { count: number; value: number } | null, yesterday: { count: number; value: number } | null, untilNow: { count: number; value: number } | null) =>
      today && yesterday && untilNow ? { ...today, yesterday, yesterdayUntilNow: untilNow, change: variation(today.value, untilNow.value) } : null
    const w = chatAlerts?.waiting
    return {
      day: r.day,
      updatedAt: new Date(),
      sales: { preVendas: sales(preToday, preYesterday, preUntilNow), loja: sales(storeToday, storeYesterday, storeUntilNow) },
      queue: {
        preVendas: queue ? { minutes: queue.newRecordMinutes, ...queue.waiting } : null,
        chat: w ? { closed: w.closed, yellowMinutes: w.yellowMinutes, redMinutes: w.redMinutes, count: w.count, red: w.red, items: w.items } : null,
      },
      sellers: queue ? { alertHours: queue.alertHours, total: queue.overdue.groups.reduce((s, g) => s + g.count, 0), items: groupSellers(queue.overdue.groups, queue.overdue.items, queue.overdue.sellers) } : null,
      aviso: canAviso ? { enabled: aviso.userIds.includes(user.id), threshold: aviso.threshold } : null,
    }
  }

  private async aviso(tenantId: string) {
    return cleanAviso(await this.settings.get<Partial<GestorAviso>>(tenantId, AVISO_KEY, DEFAULT_AVISO))
  }

  /** Liga/desliga o aviso para o próprio gestor; o limite vale para a empresa. */
  async setAviso(user: AuthUser, d: { enabled: boolean; threshold?: number }) {
    this.assert(user)
    if (!canReceiveAviso(user.permissions, user.role.isSystem)) throw new ForbiddenException('O aviso da fila é para quem vê todas as pré-vendas e todas as conversas.')
    const cur = await this.aviso(user.tenantId)
    const ids = new Set(cur.userIds)
    if (d.enabled) ids.add(user.id)
    else ids.delete(user.id)
    const next = cleanAviso({ ...cur, userIds: [...ids], threshold: d.threshold ?? cur.threshold })
    await this.settings.set<GestorAviso>(user.tenantId, AVISO_KEY, next)
    return { enabled: next.userIds.includes(user.id), threshold: next.threshold }
  }

  /** A cada 5 minutos: empresas com gestor que ligou o aviso e fila no limite recebem a notificação. */
  async tick(now = new Date()) {
    if (this.busy) return
    this.busy = true
    try {
      const rows = await this.prisma.tenantSetting.findMany({ where: { key: AVISO_KEY }, select: { tenantId: true, value: true } })
      for (const row of rows) {
        const cfg = cleanAviso(row.value as Partial<GestorAviso>)
        if (!cfg.userIds.length) continue
        const sent = await this.settings.get<{ lastSentAt: string | null }>(row.tenantId, SENT_KEY, { lastSentAt: null })
        const aviso = cleanAviso({ ...cfg, lastSentAt: sent.lastSentAt ?? cfg.lastSentAt })
        const hours = await this.records.hours(row.tenantId)
        const open = hours ? isOpen(hours, now) : true
        if (!shouldNotify(Number.MAX_SAFE_INTEGER, aviso, open, now.getTime())) continue
        const [pre, conv] = await Promise.all([this.records.waitingLateCount(row.tenantId), this.chat.waitingTotal(row.tenantId)])
        if (!shouldNotify(pre + conv, aviso, open, now.getTime())) continue
        const to = await this.stillManagers(row.tenantId, aviso.userIds)
        // Grava antes de enviar: outra instância (ou o próximo ciclo) não repete o aviso. Só a hora do envio, na chave
        // à parte, para não desfazer uma mudança do gestor na configuração feita durante o ciclo.
        await this.settings.set<{ lastSentAt: string }>(row.tenantId, SENT_KEY, { lastSentAt: now.toISOString() })
        if (!to.length) continue
        await this.push.notify(row.tenantId, to, { ...avisoMessage(pre, conv), url: '/app/paineis/gestor', tag: 'gestor-fila' }).catch(() => 0)
      }
    } catch (e) {
      this.logger.warn(`Aviso do painel do gestor: ${(e as Error).message}`)
    } finally {
      this.busy = false
    }
  }

  /** Só quem ainda pode receber (perfil mudou, usuário bloqueado ou excluído fica de fora): vê a empresa toda. */
  private async stillManagers(tenantId: string, ids: string[]) {
    const users = await this.prisma.user.findMany({
      where: { tenantId, id: { in: ids }, active: true, deletedAt: null },
      select: { id: true, role: { select: { isSystem: true, active: true, permissions: { where: { module: { in: ['pre_vendas', 'relatorios', 'chat'] } }, select: { module: true, canView: true, scope: true } } } } },
    })
    return users
      .filter((u) => {
        if (!u.role || !u.role.active) return false
        const perms: PermissionSet = Object.fromEntries(u.role.permissions.map((p) => [p.module, { view: p.canView, create: false, edit: false, delete: false, export: false, scope: p.scope }]))
        return isManager(perms, u.role.isSystem) && canReceiveAviso(perms, u.role.isSystem)
      })
      .map((u) => u.id)
  }
}
