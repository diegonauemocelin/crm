import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common'
import type { Prisma } from '../generated/prisma/client'
import { AuditService } from '../audit/audit.service'
import type { RequestCtx } from '../common/decorators'
import { can } from '../common/permissions'
import type { AuthUser } from '../common/types'
import { PrismaService } from '../prisma/prisma.service'
import { nextGapMs, sendWindowOpen } from '../prospeccao/envio'
import { SettingsService } from '../settings/settings.service'
import { ChatService } from '../whatsapp/chat.service'
import { isOpen } from '../whatsapp/envio'
import { phoneVariants } from '../whatsapp/mensagens'
import { cleanMachine, cleanRecompra, cleanReminder, dueStatus, machineLabel, nextDue, RECOMPRA_DEFAULTS, type RecompraConfig, renderReminder } from './frota'

const TICK_MS = 60_000
const LABEL = 'Lembrete de recompra'
const KEY = 'recompra'

const MACHINE_SELECT = {
  id: true,
  leadId: true,
  brand: true,
  model: true,
  serial: true,
  year: true,
  hoursPerDay: true,
  hourMeter: true,
  hourMeterAt: true,
  notes: true,
  createdAt: true,
  reminders: { orderBy: { nextAt: 'asc' }, select: { id: true, item: true, sku: true, intervalHours: true, intervalDays: true, lastDoneAt: true, nextAt: true, active: true, lastSentAt: true } },
} satisfies Prisma.CustomerMachineSelect

/**
 * Frota do cliente: as máquinas de cada cliente (marca, modelo, série e ano), cadastradas a partir do atendimento, e os
 * lembretes de recompra (ex.: filtros a cada 250 h). O aviso pelo WhatsApp sai à mão ou sozinho, um de cada vez, com
 * intervalo aleatório entre as mensagens e só no horário comercial (para não parecer spam).
 */
@Injectable()
export class FrotaService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger('Frota')
  private timer: NodeJS.Timeout | null = null
  private running = false
  /** Próximo envio liberado por número (intervalo aleatório entre as mensagens). */
  private nextWa = new Map<string, number>()
  random = Math.random

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly chat: ChatService,
    private readonly settings: SettingsService,
  ) {}

  onApplicationBootstrap() {
    this.timer = setInterval(() => void this.tick(), TICK_MS)
    this.timer.unref()
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer)
  }

  // ---------- Permissões ----------

  private canAny(user: AuthUser, pairs: [string, 'view' | 'create' | 'edit'][]) {
    return pairs.some(([m, a]) => can(user.permissions, user.role.isSystem, m, a))
  }

  private assertView(user: AuthUser) {
    if (!this.canAny(user, [['chat', 'view'], ['leads', 'view'], ['pos_vendas', 'view'], ['pre_vendas', 'view']])) throw new ForbiddenException('Seu perfil não pode ver a frota dos clientes.')
  }

  private assertEdit(user: AuthUser) {
    if (!this.canAny(user, [['chat', 'create'], ['leads', 'edit'], ['pos_vendas', 'edit'], ['pre_vendas', 'edit']])) throw new ForbiddenException('Seu perfil não pode alterar a frota dos clientes.')
  }

  private assertRecompra(user: AuthUser, action: 'view' | 'edit') {
    if (!can(user.permissions, user.role.isSystem, 'pos_vendas', action)) throw new ForbiddenException('Seu perfil não tem acesso aos lembretes de recompra (Pós-Vendas).')
  }

  /** Pós-Vendas "próprios": só os clientes do vendedor do usuário (responsável pelo lead). */
  private leadScope(user: AuthUser): Prisma.LeadWhereInput {
    const s = user.role.isSystem ? 'ALL' : (user.permissions.pos_vendas?.scope ?? 'ALL')
    if (s === 'OWN') return { owner: { userId: user.id } }
    if (s === 'UNIT') return user.unitId ? { unitId: user.unitId } : { id: { in: [] } }
    return {}
  }

  private async lead(user: AuthUser, leadId: string) {
    const lead = await this.prisma.lead.findFirst({ where: { id: leadId, tenantId: user.tenantId, deletedAt: null }, select: { id: true, name: true, phone: true } })
    if (!lead) throw new NotFoundException('Cliente não encontrado.')
    return lead
  }

  private async machine(user: AuthUser, id: string) {
    const m = await this.prisma.customerMachine.findFirst({ where: { id, tenantId: user.tenantId, lead: { deletedAt: null } } })
    if (!m) throw new NotFoundException('Máquina não encontrada.')
    return m
  }

  private bad<T>(fn: () => T): T {
    try {
      return fn()
    } catch (e) {
      throw new BadRequestException((e as Error).message)
    }
  }

  // ---------- Máquinas ----------

  /** Máquinas do cliente da conversa (pelo lead ligado ou pelo telefone). */
  async ofConversation(user: AuthUser, conversationId: string) {
    this.assertView(user)
    const conv = await this.chat.visibleConversation(user, conversationId)
    if (conv.category === 'GRUPO') return { leadId: null, machines: [], reseller: false }
    const lead = conv.leadId
      ? await this.prisma.lead.findFirst({ where: { id: conv.leadId, tenantId: user.tenantId, deletedAt: null }, select: { id: true } })
      : conv.phone
        ? await this.prisma.lead.findFirst({ where: { tenantId: user.tenantId, deletedAt: null, anonymizedAt: null, phone: { in: phoneVariants(conv.phone) } }, orderBy: { createdAt: 'asc' }, select: { id: true } })
        : null
    return { leadId: lead?.id ?? null, machines: lead ? await this.machinesOf(user.tenantId, lead.id) : [], reseller: lead ? await this.isReseller(user.tenantId, lead.id) : false }
  }

  /**
   * Cliente de revenda não tem frota: o atendimento mais recente do lead está com o tipo de cliente "Revenda" (nome do
   * tipo contém "revend"). A tela esconde a frota (a não ser que já tenha máquina cadastrada).
   */
  async isReseller(tenantId: string, leadId: string) {
    const r = await this.prisma.serviceRecord.findFirst({ where: { tenantId, leadId, deletedAt: null, customerTypeId: { not: null } }, orderBy: { leadAt: 'desc' }, select: { customerType: { select: { name: true } } } })
    return /revend/i.test(r?.customerType?.name ?? '')
  }

  async reseller(user: AuthUser, leadId: string) {
    this.assertView(user)
    await this.lead(user, leadId)
    return { reseller: await this.isReseller(user.tenantId, leadId) }
  }

  /** Cadastra a máquina pela conversa: usa o lead da conversa ou cria um com o nome e o telefone do contato. */
  async createFromConversation(user: AuthUser, ctx: RequestCtx, conversationId: string, raw: Record<string, unknown>) {
    this.assertEdit(user)
    const conv = await this.chat.visibleConversation(user, conversationId)
    if (conv.category === 'GRUPO') throw new BadRequestException('Grupo não tem frota: abra a conversa do cliente.')
    const found = await this.ofConversation(user, conversationId)
    let leadId = found.leadId
    if (!leadId) {
      if (!conv.phone) throw new BadRequestException('A conversa não tem telefone para cadastrar o cliente.')
      const lead = await this.prisma.lead.create({ data: { tenantId: user.tenantId, name: conv.name, phone: conv.phone, tags: ['whatsapp'], createdById: user.id } })
      leadId = lead.id
    }
    if (!conv.leadId) await this.prisma.whatsappConversation.update({ where: { id: conv.id }, data: { leadId } })
    return this.create(user, ctx, leadId, raw)
  }

  machinesOf(tenantId: string, leadId: string) {
    return this.prisma.customerMachine.findMany({ where: { tenantId, leadId }, orderBy: { createdAt: 'asc' }, select: MACHINE_SELECT })
  }

  async list(user: AuthUser, leadId: string) {
    this.assertView(user)
    await this.lead(user, leadId)
    return this.machinesOf(user.tenantId, leadId)
  }

  async create(user: AuthUser, ctx: RequestCtx, leadId: string, raw: Record<string, unknown>) {
    this.assertEdit(user)
    await this.lead(user, leadId)
    const d = this.bad(() => cleanMachine(raw))
    if ((await this.prisma.customerMachine.count({ where: { tenantId: user.tenantId, leadId } })) >= 200) throw new BadRequestException('Limite de 200 máquinas por cliente.')
    const m = await this.prisma.customerMachine.create({ data: { tenantId: user.tenantId, leadId, ...d, hourMeterAt: d.hourMeter !== null ? new Date() : null, createdById: user.id }, select: MACHINE_SELECT })
    await this.prisma.leadEvent.create({ data: { tenantId: user.tenantId, leadId, type: 'frota', title: `Máquina cadastrada: ${machineLabel(m)}` } }).catch(() => undefined)
    await this.audit.byUser(user, ctx, 'frota.maquina_criada', 'customer_machine', m.id, { maquina: machineLabel(m) })
    return m
  }

  async update(user: AuthUser, ctx: RequestCtx, id: string, raw: Record<string, unknown>) {
    this.assertEdit(user)
    const old = await this.machine(user, id)
    const d = this.bad(() => cleanMachine(raw))
    const m = await this.prisma.customerMachine.update({ where: { id }, data: { ...d, ...(d.hourMeter !== old.hourMeter ? { hourMeterAt: d.hourMeter !== null ? new Date() : null } : {}) }, select: MACHINE_SELECT })
    // Mudou a média de horas por dia: recalcula as próximas trocas por horas.
    if (d.hoursPerDay !== old.hoursPerDay) {
      for (const r of m.reminders.filter((x) => x.intervalHours)) await this.prisma.machineReminder.update({ where: { id: r.id }, data: { nextAt: nextDue(r, d.hoursPerDay) } })
    }
    await this.audit.byUser(user, ctx, 'frota.maquina_alterada', 'customer_machine', id, { maquina: machineLabel(m) })
    return this.prisma.customerMachine.findUnique({ where: { id }, select: MACHINE_SELECT })
  }

  async remove(user: AuthUser, ctx: RequestCtx, id: string) {
    this.assertEdit(user)
    const m = await this.machine(user, id)
    await this.prisma.customerMachine.delete({ where: { id } })
    await this.audit.byUser(user, ctx, 'frota.maquina_excluida', 'customer_machine', id, { maquina: machineLabel(m) })
    return { ok: true }
  }

  /** Marcas e modelos da frota cadastrada (para filtrar leads e montar segmentos de campanha). */
  async brands(user: AuthUser) {
    this.assertView(user)
    const rows = await this.prisma.customerMachine.groupBy({ by: ['brand', 'model'], where: { tenantId: user.tenantId, lead: { deletedAt: null } }, _count: { leadId: true } })
    const map = new Map<string, { brand: string; total: number; models: { model: string; total: number }[] }>()
    for (const r of rows) {
      const b = map.get(r.brand) ?? { brand: r.brand, total: 0, models: [] }
      b.total += r._count.leadId
      b.models.push({ model: r.model, total: r._count.leadId })
      map.set(r.brand, b)
    }
    return [...map.values()].sort((a, b) => b.total - a.total || a.brand.localeCompare(b.brand)).map((b) => ({ ...b, models: b.models.sort((x, y) => y.total - x.total || x.model.localeCompare(y.model)) }))
  }

  // ---------- Lembretes ----------

  async addReminder(user: AuthUser, ctx: RequestCtx, machineId: string, raw: Record<string, unknown>) {
    this.assertEdit(user)
    const m = await this.machine(user, machineId)
    const d = this.bad(() => cleanReminder(raw))
    if ((await this.prisma.machineReminder.count({ where: { machineId } })) >= 30) throw new BadRequestException('Limite de 30 lembretes por máquina.')
    const r = await this.prisma.machineReminder.create({ data: { tenantId: user.tenantId, machineId, ...d, nextAt: nextDue(d, m.hoursPerDay), createdById: user.id } })
    await this.audit.byUser(user, ctx, 'frota.lembrete_criado', 'machine_reminder', r.id, { maquina: machineLabel(m), item: d.item })
    return r
  }

  private async reminder(user: AuthUser, id: string) {
    const r = await this.prisma.machineReminder.findFirst({ where: { id, tenantId: user.tenantId }, include: { machine: true } })
    if (!r) throw new NotFoundException('Lembrete não encontrado.')
    return r
  }

  async updateReminder(user: AuthUser, ctx: RequestCtx, id: string, raw: Record<string, unknown>) {
    this.assertEdit(user)
    const r = await this.reminder(user, id)
    const d = this.bad(() => cleanReminder({ ...raw, lastDoneAt: typeof raw.lastDoneAt === 'string' ? raw.lastDoneAt : r.lastDoneAt.toISOString() }))
    const active = typeof raw.active === 'boolean' ? raw.active : r.active
    const out = await this.prisma.machineReminder.update({ where: { id }, data: { ...d, active, nextAt: nextDue(d, r.machine.hoursPerDay), ...(d.lastDoneAt.getTime() !== r.lastDoneAt.getTime() ? { lastSentAt: null } : {}) } })
    await this.audit.byUser(user, ctx, 'frota.lembrete_alterado', 'machine_reminder', id, { item: d.item, ativo: active })
    return out
  }

  /** Troca feita (venda ou o cliente avisou): a próxima conta a partir de hoje (ou da data informada). */
  async done(user: AuthUser, ctx: RequestCtx, id: string, date?: string) {
    this.assertEdit(user)
    const r = await this.reminder(user, id)
    const d = this.bad(() => cleanReminder({ ...r, lastDoneAt: date || new Date().toISOString() }))
    const out = await this.prisma.machineReminder.update({ where: { id }, data: { lastDoneAt: d.lastDoneAt, nextAt: nextDue(d, r.machine.hoursPerDay), lastSentAt: null, active: true } })
    await this.prisma.leadEvent.create({ data: { tenantId: user.tenantId, leadId: r.machine.leadId, type: 'frota', title: `Troca registrada: ${r.item} (${machineLabel(r.machine)})` } }).catch(() => undefined)
    await this.audit.byUser(user, ctx, 'frota.troca_registrada', 'machine_reminder', id, { item: r.item })
    return out
  }

  async removeReminder(user: AuthUser, ctx: RequestCtx, id: string) {
    this.assertEdit(user)
    const r = await this.reminder(user, id)
    await this.prisma.machineReminder.delete({ where: { id } })
    await this.audit.byUser(user, ctx, 'frota.lembrete_excluido', 'machine_reminder', id, { item: r.item })
    return { ok: true }
  }

  // ---------- Recompra (Pós-Vendas) ----------

  async config(tenantId: string): Promise<RecompraConfig> {
    return cleanRecompra(await this.settings.get(tenantId, KEY, RECOMPRA_DEFAULTS))
  }

  async getConfig(user: AuthUser) {
    this.assertRecompra(user, 'view')
    return this.config(user.tenantId)
  }

  async saveConfig(user: AuthUser, ctx: RequestCtx, raw: Partial<RecompraConfig>) {
    this.assertRecompra(user, 'edit')
    const cfg = cleanRecompra(raw, await this.config(user.tenantId))
    if (cfg.enabled && !cfg.numberId) throw new BadRequestException('Escolha o número de WhatsApp que envia os avisos.')
    if (cfg.numberId && !(await this.prisma.whatsappNumber.count({ where: { id: cfg.numberId, tenantId: user.tenantId, deletedAt: null } }))) throw new BadRequestException('Número de WhatsApp inválido.')
    await this.settings.set(user.tenantId, KEY, cfg)
    await this.audit.byUser(user, ctx, 'frota.recompra_config', 'settings', KEY, { automatico: cfg.enabled, diasAntes: cfg.daysBefore, intervalo: `${cfg.gapMin}-${cfg.gapMax} min` })
    return cfg
  }

  /** Lembretes que vencem até N dias (os atrasados primeiro). */
  async due(user: AuthUser, q: { days?: number; status?: string; search?: string }) {
    this.assertRecompra(user, 'view')
    const days = Math.min(Math.max(Number(q.days) || 30, 1), 365)
    const now = new Date()
    const search = (q.search ?? '').trim().slice(0, 80)
    const rows = await this.prisma.machineReminder.findMany({
      where: {
        tenantId: user.tenantId,
        active: true,
        nextAt: { lte: new Date(now.getTime() + days * 86_400_000) },
        machine: {
          lead: { AND: [{ deletedAt: null, anonymizedAt: null }, this.leadScope(user)] },
          ...(search ? { OR: [{ brand: { contains: search, mode: 'insensitive' } }, { model: { contains: search, mode: 'insensitive' } }, { lead: { name: { contains: search, mode: 'insensitive' } } }] } : {}),
        },
      },
      orderBy: { nextAt: 'asc' },
      take: 500,
      include: { machine: { select: { id: true, brand: true, model: true, year: true, serial: true, hoursPerDay: true, lead: { select: { id: true, name: true, phone: true, ownerId: true, owner: { select: { name: true } } } } } } },
    })
    // Número do vendedor do cliente: o envio à mão já vem com ele escolhido.
    const sellerNumbers = await this.sellerNumbers(user.tenantId, rows.map((r) => ({ leadId: r.machine.lead.id, ownerId: r.machine.lead.ownerId })))
    const list = rows.map((r) => ({ ...r, status: dueStatus(r.nextAt, now), sellerNumber: sellerNumbers.get(r.machine.lead.id) ?? null }))
    return q.status ? list.filter((r) => r.status === q.status || (q.status === 'NAO_ENVIADO' && !r.lastSentAt)) : list
  }

  /** Números em que o usuário pode enviar (os ligados a ele; nunca mistura números). */
  numbers(user: AuthUser) {
    this.assertRecompra(user, 'view')
    return this.chat.startOptions(user)
  }

  private async message(tenantId: string, r: { item: string; machine: { brand: string; model: string; year: number | null; serial: string | null; lead: { name: string | null } } }, template?: string) {
    const [cfg, brand] = await Promise.all([this.config(tenantId), this.settings.branding(tenantId)])
    return renderReminder(template ?? cfg.template, { nome: r.machine.lead.name, empresa: brand.shortName, maquina: machineLabel(r.machine), item: r.item, serie: r.machine.serial })
  }

  async preview(user: AuthUser, id: string) {
    this.assertRecompra(user, 'view')
    const r = await this.prisma.machineReminder.findFirst({ where: { id, tenantId: user.tenantId }, include: { machine: { include: { lead: { select: { name: true } } } } } })
    if (!r) throw new NotFoundException('Lembrete não encontrado.')
    return { text: await this.message(user.tenantId, r) }
  }

  /** Envio à mão (a pessoa revisa o texto e escolhe o número). */
  async send(user: AuthUser, ctx: RequestCtx, id: string, d: { numberId: string; text?: string }) {
    this.assertRecompra(user, 'edit')
    const number = (await this.chat.startOptions(user)).find((n) => n.id === d.numberId)
    if (!number) throw new BadRequestException('Escolha um número de WhatsApp seu.')
    const r = await this.prisma.machineReminder.findFirst({ where: { id, tenantId: user.tenantId, machine: { lead: { AND: [{ deletedAt: null, anonymizedAt: null }, this.leadScope(user)] } } }, include: { machine: { include: { lead: { select: { id: true, name: true, phone: true } } } } } })
    if (!r) throw new NotFoundException('Lembrete não encontrado.')
    if (!r.machine.lead.phone) throw new BadRequestException('O cliente não tem telefone cadastrado.')
    const wa = await this.prisma.whatsappNumber.findFirst({ where: { id: number.id, tenantId: user.tenantId, deletedAt: null } })
    if (!wa) throw new BadRequestException('Número inválido.')
    const text = (d.text ?? '').trim().slice(0, 1500) || (await this.message(user.tenantId, r))
    const sent = await this.chat.sendAutomatic(wa, r.machine.lead.phone, text, `${LABEL} (${user.name})`, { leadId: r.machine.lead.id, recordId: null, name: r.machine.lead.name }).catch((e: unknown) => {
      throw new BadRequestException((e as Error).message)
    })
    if (!sent) throw new BadRequestException('O número atingiu o limite de envios agora. Tente daqui a pouco.')
    await this.prisma.machineReminder.update({ where: { id }, data: { lastSentAt: new Date() } })
    await this.audit.byUser(user, ctx, 'frota.aviso_enviado', 'machine_reminder', id, { item: r.item, numero: wa.name })
    return { ok: true, conversationId: sent.conversationId }
  }

  /**
   * Número de WhatsApp do vendedor de cada cliente: o responsável no lead (senão o vendedor do último atendimento),
   * pelo número ligado a ele (vendedor do número, usuário do número ou atendente padrão). Só números conectados e de
   * atendimento; com mais de um, o que já conversa com o cliente.
   */
  async sellerNumbers(tenantId: string, leads: { leadId: string; ownerId: string | null }[]) {
    const out = new Map<string, { id: string; name: string; seller: string }>()
    if (!leads.length) return out
    const missing = leads.filter((l) => !l.ownerId).map((l) => l.leadId)
    const recs = missing.length
      ? await this.prisma.serviceRecord.findMany({ where: { tenantId, leadId: { in: missing }, deletedAt: null, sellerId: { not: null } }, orderBy: { leadAt: 'desc' }, distinct: ['leadId'], select: { leadId: true, sellerId: true } })
      : []
    const sellerOf = new Map(leads.map((l) => [l.leadId, l.ownerId ?? recs.find((r) => r.leadId === l.leadId)?.sellerId ?? null]))
    const sellerIds = [...new Set([...sellerOf.values()].filter((x): x is string => !!x))]
    if (!sellerIds.length) return out
    const [sellers, numbers] = await Promise.all([
      this.prisma.seller.findMany({ where: { tenantId, id: { in: sellerIds } }, select: { id: true, name: true, userId: true } }),
      this.prisma.whatsappNumber.findMany({ where: { tenantId, deletedAt: null, status: 'CONECTADO', NOT: { purpose: 'MONITORAMENTO' } }, select: { id: true, name: true, sellerIds: true, userIds: true, defaultUserId: true } }),
    ])
    const convs = await this.prisma.whatsappConversation.findMany({ where: { tenantId, leadId: { in: leads.map((l) => l.leadId) }, numberId: { in: numbers.map((n) => n.id) } }, select: { leadId: true, numberId: true } })
    for (const [leadId, sellerId] of sellerOf) {
      const s = sellers.find((x) => x.id === sellerId)
      if (!s) continue
      const mine = numbers.filter((n) => n.sellerIds.includes(s.id) || (!!s.userId && (n.userIds.includes(s.userId) || n.defaultUserId === s.userId)))
      const pick = mine.find((n) => convs.some((c) => c.leadId === leadId && c.numberId === n.id)) ?? mine[0]
      if (pick) out.set(leadId, { id: pick.id, name: pick.name, seller: s.name })
    }
    return out
  }

  // ---------- Envio automático ----------

  async tick(now = new Date()) {
    if (this.running) return
    this.running = true
    try {
      const rows = await this.prisma.tenantSetting.findMany({ where: { key: KEY }, select: { tenantId: true } })
      for (const { tenantId } of rows) await this.sendDue(tenantId, now).catch((e: unknown) => this.logger.warn(`Recompra ${tenantId}: ${(e as Error).message}`))
    } finally {
      this.running = false
    }
  }

  /**
   * Manda os avisos vencidos respeitando o horário comercial e o intervalo aleatório de cada número: o aviso sai pelo
   * número do vendedor do cliente (responsável no lead ou do último atendimento); sem vendedor com número, pelo número
   * padrão da configuração. Um aviso por número a cada rodada.
   */
  async sendDue(tenantId: string, now = new Date()) {
    const cfg = await this.config(tenantId)
    if (!cfg.enabled || !cfg.numberId) return null
    const hours = (await this.chat.rules(tenantId)).businessHours
    if (!sendWindowOpen(hours.enabled, isOpen(hours, now), now)) return null
    const due = await this.prisma.machineReminder.findMany({
      where: { tenantId, active: true, lastSentAt: null, nextAt: { lte: new Date(now.getTime() + cfg.daysBefore * 86_400_000), gte: new Date(now.getTime() - 60 * 86_400_000) }, machine: { lead: { deletedAt: null, anonymizedAt: null, phone: { not: null } } } },
      orderBy: { nextAt: 'asc' },
      take: 100,
      include: { machine: { include: { lead: { select: { id: true, name: true, phone: true, ownerId: true } } } } },
    })
    if (!due.length) return null
    const bySeller = await this.sellerNumbers(tenantId, due.map((r) => ({ leadId: r.machine.lead.id, ownerId: r.machine.lead.ownerId })))
    const used = new Set<string>()
    const sentIds: string[] = []
    for (const r of due) {
      const numberId = bySeller.get(r.machine.lead.id)?.id ?? cfg.numberId
      if (used.has(numberId)) continue
      const number = await this.prisma.whatsappNumber.findFirst({ where: { id: numberId, tenantId, deletedAt: null } })
      if (number?.status !== 'CONECTADO' || number.purpose === 'MONITORAMENTO') {
        used.add(numberId)
        continue
      }
      let at = this.nextWa.get(number.id)
      if (at === undefined) {
        const last = await this.prisma.whatsappMessage.findFirst({ where: { sentByName: LABEL, conversation: { numberId: number.id } }, orderBy: { sentAt: 'desc' }, select: { sentAt: true } })
        at = last ? last.sentAt.getTime() + cfg.gapMin * 60_000 : 0
        this.nextWa.set(number.id, at)
      }
      used.add(number.id)
      if (now.getTime() < at) continue
      // Marca antes de enviar: se o envio falhar, não fica tentando o mesmo cliente a cada minuto.
      const claimed = await this.prisma.machineReminder.updateMany({ where: { id: r.id, lastSentAt: null }, data: { lastSentAt: now } })
      if (!claimed.count) continue
      try {
        const sent = await this.chat.sendAutomatic(number, r.machine.lead.phone!, await this.message(tenantId, r, cfg.template), LABEL, { leadId: r.machine.lead.id, recordId: null, name: r.machine.lead.name })
        if (!sent) {
          await this.prisma.machineReminder.update({ where: { id: r.id }, data: { lastSentAt: null } })
          this.nextWa.set(number.id, now.getTime() + 2 * 60_000)
          continue
        }
        await this.prisma.leadEvent.create({ data: { tenantId, leadId: r.machine.lead.id, type: 'frota', title: `Aviso de recompra enviado pelo número ${number.name}: ${r.item} (${machineLabel(r.machine)})` } }).catch(() => undefined)
        sentIds.push(r.id)
      } catch (e) {
        this.logger.warn(`Aviso ${r.id}: ${(e as Error).message}`)
      }
      this.nextWa.set(number.id, now.getTime() + nextGapMs(cfg.gapMin, cfg.gapMax, this.random))
    }
    return sentIds[0] ?? null
  }
}
