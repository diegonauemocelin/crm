import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common'
import type { Prisma } from '../generated/prisma/client'
import { AuditService } from '../audit/audit.service'
import type { RequestCtx } from '../common/decorators'
import { type Action, can } from '../common/permissions'
import type { AuthUser } from '../common/types'
import { detectImage } from '../files/image-type'
import { FilesService } from '../files/files.service'
import { PrismaService } from '../prisma/prisma.service'
import { SettingsService } from '../settings/settings.service'
import { ChatService } from '../whatsapp/chat.service'
import { phoneVariants } from '../whatsapp/mensagens'
import { checkStage, claimCode, cleanClaim, cleanConfig, GARANTIA_DEFAULTS, type GarantiaConfig, groupClaims, type Kind, OUTCOME_LABEL, type Outcome, REASON_LABEL, type Reason, renderNotice, type Stage, STAGE_LABEL, STAGES } from './garantia'

const KEY = 'garantia'
const LABEL = 'Garantia e devoluções'
const MAX_PHOTOS = 20
const PAGE = 50

/**
 * Garantia e Devoluções: chamado aberto a partir da conversa do cliente (pedido, NF, peça, fotos e defeito), com as
 * etapas análise → fornecedor → troca/reembolso → encerrado, o aviso ao cliente pelo WhatsApp a cada etapa, o frete de
 * volta pela cotação de fretes e o relatório de defeitos por marca, peça e fornecedor.
 */
@Injectable()
export class GarantiaService {
  private readonly logger = new Logger('Garantia')

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly chat: ChatService,
    private readonly settings: SettingsService,
    private readonly files: FilesService,
  ) {}

  private assert(user: AuthUser, action: Action) {
    if (!can(user.permissions, user.role.isSystem, 'garantia', action)) throw new ForbiddenException('Seu perfil não tem acesso a Garantia e devoluções.')
  }

  private bad<T>(fn: () => T): T {
    try {
      return fn()
    } catch (e) {
      throw new BadRequestException((e as Error).message)
    }
  }

  async config(tenantId: string): Promise<GarantiaConfig> {
    return cleanConfig(await this.settings.get(tenantId, KEY, GARANTIA_DEFAULTS))
  }

  async getConfig(user: AuthUser) {
    this.assert(user, 'view')
    return this.config(user.tenantId)
  }

  async saveConfig(user: AuthUser, ctx: RequestCtx, raw: Partial<GarantiaConfig>) {
    this.assert(user, 'edit')
    const cfg = cleanConfig(raw, await this.config(user.tenantId))
    await this.settings.set(user.tenantId, KEY, cfg)
    await this.audit.byUser(user, ctx, 'garantia.config', 'settings', KEY, { avisar: cfg.notify })
    return cfg
  }

  // ---------- Abrir pela conversa ----------

  /** Dados para abrir o chamado pela conversa: cliente, máquinas da frota, últimos pedidos e as fotos recebidas. */
  async fromConversation(user: AuthUser, conversationId: string) {
    this.assert(user, 'create')
    const conv = await this.chat.visibleConversation(user, conversationId)
    const lead = conv.leadId
      ? await this.prisma.lead.findFirst({ where: { id: conv.leadId, tenantId: user.tenantId, deletedAt: null }, select: { id: true, name: true } })
      : conv.phone
        ? await this.prisma.lead.findFirst({ where: { tenantId: user.tenantId, deletedAt: null, anonymizedAt: null, phone: { in: phoneVariants(conv.phone) } }, orderBy: { createdAt: 'asc' }, select: { id: true, name: true } })
        : null
    const [photos, machines, orders, open] = await Promise.all([
      this.prisma.whatsappMessage.findMany({
        where: { conversationId: conv.id, type: 'imagem', fileId: { not: null }, sentAt: { gte: new Date(Date.now() - 60 * 86_400_000) } },
        orderBy: { sentAt: 'desc' },
        take: 40,
        select: { id: true, fileId: true, fromMe: true, sentAt: true, text: true },
      }),
      lead ? this.prisma.customerMachine.findMany({ where: { tenantId: user.tenantId, leadId: lead.id }, orderBy: { createdAt: 'asc' }, select: { brand: true, model: true, year: true, serial: true } }) : [],
      lead ? this.prisma.ecommerceOrder.findMany({ where: { tenantId: user.tenantId, leadId: lead.id }, orderBy: { orderedAt: 'desc' }, take: 5, select: { code: true, orderedAt: true } }) : [],
      this.prisma.warrantyClaim.findMany({ where: { tenantId: user.tenantId, conversationId: conv.id, stage: { not: 'ENCERRADO' } }, select: { id: true, number: true, partName: true, stage: true } }),
    ])
    return {
      conversationId: conv.id,
      customerName: lead?.name ?? conv.name,
      phone: conv.phone,
      leadId: lead?.id ?? null,
      machines: machines.map((m) => `${m.brand} ${m.model}${m.year ? ` (${m.year})` : ''}${m.serial ? ` · série ${m.serial}` : ''}`),
      orders: orders.map((o) => ({ code: o.code, at: o.orderedAt })),
      photos: photos.map((p) => ({ messageId: p.id, fromMe: p.fromMe, sentAt: p.sentAt, caption: p.text })),
      open,
    }
  }

  private async nextNumber(tenantId: string) {
    const last = await this.prisma.warrantyClaim.findFirst({ where: { tenantId }, orderBy: { number: 'desc' }, select: { number: true } })
    return (last?.number ?? 0) + 1
  }

  async create(user: AuthUser, ctx: RequestCtx, raw: Record<string, unknown>) {
    this.assert(user, 'create')
    const d = this.bad(() => cleanClaim(raw))
    let conv: { id: string; leadId: string | null; phone: string | null; name: string | null } | null = null
    let fileIds: string[] = []
    if (typeof raw.conversationId === 'string' && raw.conversationId) {
      conv = await this.chat.visibleConversation(user, raw.conversationId)
      // Fotos: só as recebidas nesta conversa.
      const ids = Array.isArray(raw.photoMessageIds) ? raw.photoMessageIds.filter((x): x is string => typeof x === 'string').slice(0, MAX_PHOTOS) : []
      if (ids.length) {
        const msgs = await this.prisma.whatsappMessage.findMany({ where: { id: { in: ids }, conversationId: conv.id, fileId: { not: null } }, select: { fileId: true } })
        fileIds = msgs.map((m) => m.fileId!)
      }
    }
    const leadId = conv?.leadId ?? (conv?.phone ? (await this.prisma.lead.findFirst({ where: { tenantId: user.tenantId, deletedAt: null, phone: { in: phoneVariants(conv.phone) } }, select: { id: true } }))?.id : null) ?? null
    const lead = leadId ? await this.prisma.lead.findFirst({ where: { id: leadId, tenantId: user.tenantId }, select: { name: true, phone: true } }) : null
    const customerName = (typeof raw.customerName === 'string' && raw.customerName.trim().slice(0, 160)) || lead?.name || conv?.name || null
    const phone = conv?.phone ?? lead?.phone ?? null
    const cfg = await this.config(user.tenantId)
    for (let attempt = 0; ; attempt++) {
      try {
        const number = await this.nextNumber(user.tenantId)
        const claim = await this.prisma.warrantyClaim.create({
          data: { tenantId: user.tenantId, number, ...d, notify: d.notify && cfg.notify, leadId, conversationId: conv?.id ?? null, customerName, phone, fileIds, createdById: user.id, createdByName: user.name, assignedUserId: user.id },
        })
        await this.prisma.warrantyEvent.create({ data: { claimId: claim.id, stage: 'ANALISE', text: `Chamado aberto (${d.kind === 'GARANTIA' ? 'garantia' : 'devolução'}: ${REASON_LABEL[d.reason as Reason]}).`, userName: user.name } })
        if (leadId) await this.prisma.leadEvent.create({ data: { tenantId: user.tenantId, leadId, type: 'garantia', title: `${d.kind === 'GARANTIA' ? 'Garantia' : 'Devolução'} ${claimCode(number)} aberta: ${d.partName}`, userId: user.id, userName: user.name } }).catch(() => undefined)
        await this.audit.byUser(user, ctx, 'garantia.chamado_aberto', 'warranty_claim', claim.id, { numero: number, peca: d.partName })
        if (claim.notify) await this.notice(user, claim.id, 'ANALISE')
        return this.get(user, claim.id)
      } catch (e) {
        if ((e as { code?: string }).code === 'P2002' && attempt < 4) continue
        throw e
      }
    }
  }

  // ---------- Lista e detalhe ----------

  async list(user: AuthUser, q: { stage?: string; kind?: string; search?: string; page?: number; open?: string }) {
    this.assert(user, 'view')
    const search = (q.search ?? '').trim().slice(0, 80)
    const num = /^#?\d{1,7}$/.test(search) ? Number(search.replace('#', '')) : null
    const where: Prisma.WarrantyClaimWhereInput = {
      tenantId: user.tenantId,
      ...(q.stage ? { stage: q.stage } : q.open === 'true' ? { stage: { not: 'ENCERRADO' } } : {}),
      ...(q.kind ? { kind: q.kind } : {}),
      ...(search
        ? {
            OR: [
              ...(num !== null ? [{ number: num }] : []),
              ...(['customerName', 'partName', 'sku', 'orderCode', 'invoiceNumber', 'supplier', 'partBrand'] as const).map((f) => ({ [f]: { contains: search, mode: 'insensitive' as const } })),
            ],
          }
        : {}),
    }
    const page = Math.max(1, Number(q.page) || 1)
    const [items, total, counts] = await Promise.all([
      this.prisma.warrantyClaim.findMany({ where, orderBy: [{ createdAt: 'desc' }], skip: (page - 1) * PAGE, take: PAGE, select: { id: true, number: true, kind: true, stage: true, outcome: true, customerName: true, phone: true, partName: true, sku: true, partBrand: true, supplier: true, orderCode: true, invoiceNumber: true, reason: true, createdAt: true, updatedAt: true, closedAt: true, createdByName: true } }),
      this.prisma.warrantyClaim.count({ where }),
      this.prisma.warrantyClaim.groupBy({ by: ['stage'], where: { tenantId: user.tenantId }, _count: { _all: true } }),
    ])
    return { items, total, page, pageSize: PAGE, byStage: Object.fromEntries(STAGES.map((s) => [s, counts.find((c) => c.stage === s)?._count._all ?? 0])) }
  }

  private async load(user: AuthUser, id: string) {
    const c = await this.prisma.warrantyClaim.findFirst({ where: { id, tenantId: user.tenantId } })
    if (!c) throw new NotFoundException('Chamado não encontrado.')
    return c
  }

  async get(user: AuthUser, id: string) {
    this.assert(user, 'view')
    const c = await this.prisma.warrantyClaim.findFirst({ where: { id, tenantId: user.tenantId }, include: { events: { orderBy: { createdAt: 'desc' } } } })
    if (!c) throw new NotFoundException('Chamado não encontrado.')
    // Frete de volta: cotações com a referência do chamado.
    const quotes = await this.prisma.freightQuote.findMany({
      where: { tenantId: user.tenantId, reference: { startsWith: `Garantia ${claimCode(c.number)}` } },
      orderBy: { createdAt: 'desc' },
      take: 5,
      select: { id: true, code: true, bestTotal: true, selectedTotal: true, status: true, createdAt: true },
    })
    return { ...c, quotes }
  }

  async update(user: AuthUser, ctx: RequestCtx, id: string, raw: Record<string, unknown>) {
    this.assert(user, 'edit')
    const old = await this.load(user, id)
    const d = this.bad(() => cleanClaim({ ...old, ...raw }))
    const money = (v: unknown) => (v === null || v === '' ? null : v === undefined ? undefined : Number.isFinite(Number(v)) && Number(v) >= 0 ? Math.round(Number(v) * 100) / 100 : undefined)
    await this.prisma.warrantyClaim.update({
      where: { id },
      data: { ...d, ...(money(raw.freightValue) !== undefined ? { freightValue: money(raw.freightValue) } : {}), ...(money(raw.refundValue) !== undefined ? { refundValue: money(raw.refundValue) } : {}) },
    })
    await this.audit.byUser(user, ctx, 'garantia.chamado_alterado', 'warranty_claim', id, { numero: old.number })
    return this.get(user, id)
  }

  /** Muda a etapa (com a solução quando é troca/reembolso ou encerrado) e avisa o cliente, se ligado. */
  async move(user: AuthUser, ctx: RequestCtx, id: string, d: { stage: string; outcome?: string | null; note?: string | null; notify?: boolean }) {
    this.assert(user, 'edit')
    const old = await this.load(user, id)
    const { stage, outcome } = this.bad(() => checkStage(d.stage, d.outcome ?? old.outcome))
    if (stage === old.stage && outcome === old.outcome) throw new BadRequestException('O chamado já está nesta etapa.')
    await this.prisma.warrantyClaim.update({ where: { id }, data: { stage, outcome, closedAt: stage === 'ENCERRADO' ? new Date() : null } })
    const note = (d.note ?? '').trim().slice(0, 2000)
    const text = `${STAGE_LABEL[old.stage as Stage] ?? old.stage} → ${STAGE_LABEL[stage]}${outcome ? ` (${OUTCOME_LABEL[outcome]})` : ''}${note ? `: ${note}` : ''}`
    const ev = await this.prisma.warrantyEvent.create({ data: { claimId: id, stage, text, userName: user.name } })
    await this.audit.byUser(user, ctx, 'garantia.etapa', 'warranty_claim', id, { numero: old.number, de: old.stage, para: stage, solucao: outcome })
    if (old.notify && d.notify !== false && stage !== old.stage) await this.notice(user, id, stage, ev.id)
    return this.get(user, id)
  }

  async note(user: AuthUser, ctx: RequestCtx, id: string, text: string) {
    this.assert(user, 'edit')
    const c = await this.load(user, id)
    const t = text.trim().slice(0, 2000)
    if (t.length < 2) throw new BadRequestException('Escreva a nota.')
    await this.prisma.warrantyEvent.create({ data: { claimId: id, text: t, userName: user.name } })
    await this.audit.byUser(user, ctx, 'garantia.nota', 'warranty_claim', id, { numero: c.number })
    return this.get(user, id)
  }

  async remove(user: AuthUser, ctx: RequestCtx, id: string) {
    this.assert(user, 'delete')
    const c = await this.load(user, id)
    await this.prisma.warrantyClaim.delete({ where: { id } })
    await this.audit.byUser(user, ctx, 'garantia.chamado_excluido', 'warranty_claim', id, { numero: c.number, peca: c.partName })
    return { ok: true }
  }

  /** Reenvia (ou envia) o aviso da etapa atual ao cliente. */
  async resend(user: AuthUser, ctx: RequestCtx, id: string) {
    this.assert(user, 'edit')
    const c = await this.load(user, id)
    const r = await this.notice(user, id, c.stage as Stage)
    await this.audit.byUser(user, ctx, 'garantia.aviso', 'warranty_claim', id, { numero: c.number, enviado: r.sent })
    if (!r.sent) throw new BadRequestException(r.reason)
    return this.get(user, id)
  }

  /** Aviso pelo WhatsApp: pelo número da conversa do chamado (nunca mistura números); registra o resultado no histórico. */
  private async notice(user: AuthUser, id: string, stage: Stage, eventId?: string): Promise<{ sent: boolean; reason: string }> {
    const c = await this.load(user, id)
    const record = async (notice: string) => {
      if (eventId) await this.prisma.warrantyEvent.update({ where: { id: eventId }, data: { notice } })
      else await this.prisma.warrantyEvent.create({ data: { claimId: id, stage, text: `Aviso da etapa ${STAGE_LABEL[stage]}`, notice, userName: user.name } })
    }
    const fail = async (reason: string) => {
      await record(`Não enviado: ${reason}`)
      return { sent: false, reason }
    }
    if (!c.conversationId || !c.phone) return fail('chamado sem conversa de WhatsApp.')
    const conv = await this.prisma.whatsappConversation.findFirst({ where: { id: c.conversationId, tenantId: user.tenantId }, select: { numberId: true, phone: true } })
    const number = conv ? await this.prisma.whatsappNumber.findFirst({ where: { id: conv.numberId, tenantId: user.tenantId, deletedAt: null } }) : null
    if (!number) return fail('o número de WhatsApp da conversa não existe mais.')
    const [cfg, brand] = await Promise.all([this.config(user.tenantId), this.settings.branding(user.tenantId)])
    const text = renderNotice(cfg.notices[stage], { nome: c.customerName, numero: c.number, peca: c.partName, outcome: c.outcome as Outcome | null, kind: c.kind as Kind, empresa: brand.shortName })
    try {
      const sent = await this.chat.sendAutomatic(number, conv!.phone ?? c.phone, text, `${LABEL} (${user.name})`, { leadId: c.leadId, recordId: null, name: c.customerName })
      if (!sent) return fail('limite de envios do número no momento; use "Avisar de novo" daqui a pouco.')
      await record(text)
      return { sent: true, reason: '' }
    } catch (e) {
      this.logger.warn(`Aviso ${c.number}: ${(e as Error).message}`)
      return fail((e as Error).message)
    }
  }

  // ---------- Fotos ----------

  async addPhoto(user: AuthUser, ctx: RequestCtx, id: string, file: { buffer: Buffer; size: number } | undefined) {
    this.assert(user, 'edit')
    const c = await this.load(user, id)
    if (!file?.buffer?.length) throw new BadRequestException('Envie a foto.')
    if (c.fileIds.length >= MAX_PHOTOS) throw new BadRequestException(`No máximo ${MAX_PHOTOS} fotos por chamado.`)
    const img = detectImage(file.buffer)
    if (!img || img.mime === 'image/x-icon') throw new BadRequestException('Envie uma foto (JPG, PNG, GIF ou WEBP).')
    const saved = await this.files.saveBuffer(user.tenantId, 'garantia', file.buffer, img.mime, img.ext)
    await this.prisma.warrantyClaim.update({ where: { id }, data: { fileIds: { push: saved.id } } })
    await this.audit.byUser(user, ctx, 'garantia.foto', 'warranty_claim', id, { numero: c.number })
    return this.get(user, id)
  }

  async removePhoto(user: AuthUser, ctx: RequestCtx, id: string, fileId: string) {
    this.assert(user, 'edit')
    const c = await this.load(user, id)
    await this.prisma.warrantyClaim.update({ where: { id }, data: { fileIds: c.fileIds.filter((f) => f !== fileId) } })
    await this.audit.byUser(user, ctx, 'garantia.foto_removida', 'warranty_claim', id, { numero: c.number })
    return this.get(user, id)
  }

  /** Foto do chamado (inclusive as que vieram do chat): só quem vê os chamados. */
  async photo(user: AuthUser, id: string, fileId: string) {
    this.assert(user, 'view')
    const c = await this.load(user, id)
    if (!c.fileIds.includes(fileId)) throw new NotFoundException()
    const { asset, content } = await this.files.read(fileId)
    if (asset.tenantId !== user.tenantId) throw new NotFoundException()
    const img = detectImage(content)
    return { mime: img && img.mime !== 'image/x-icon' ? img.mime : 'application/octet-stream', content }
  }

  // ---------- Relatório ----------

  async report(user: AuthUser, q: { from?: string; to?: string }) {
    this.assert(user, 'view')
    const from = q.from && /^\d{4}-\d{2}-\d{2}$/.test(q.from) ? new Date(`${q.from}T00:00:00-03:00`) : new Date(Date.now() - 365 * 86_400_000)
    const to = q.to && /^\d{4}-\d{2}-\d{2}$/.test(q.to) ? new Date(`${q.to}T23:59:59.999-03:00`) : new Date()
    const rows = await this.prisma.warrantyClaim.findMany({
      where: { tenantId: user.tenantId, createdAt: { gte: from, lte: to } },
      select: { stage: true, outcome: true, quantity: true, kind: true, reason: true, partBrand: true, partName: true, sku: true, supplier: true, createdAt: true, closedAt: true, refundValue: true, freightValue: true },
      take: 20_000,
    })
    const closed = rows.filter((r) => r.closedAt)
    const days = closed.length ? closed.reduce((s, r) => s + (r.closedAt!.getTime() - r.createdAt.getTime()) / 86_400_000, 0) / closed.length : null
    return {
      from,
      to,
      total: rows.length,
      open: rows.filter((r) => r.stage !== 'ENCERRADO').length,
      garantias: rows.filter((r) => r.kind === 'GARANTIA').length,
      devolucoes: rows.filter((r) => r.kind === 'DEVOLUCAO').length,
      avgDaysToClose: days === null ? null : Math.round(days * 10) / 10,
      refunds: rows.reduce((s, r) => s + Number(r.refundValue ?? 0), 0),
      freight: rows.reduce((s, r) => s + Number(r.freightValue ?? 0), 0),
      byBrand: groupClaims(rows, (r) => r.partBrand as string | null).slice(0, 30),
      byPart: groupClaims(rows, (r) => (r.sku ? `${r.sku as string} · ${r.partName as string}` : (r.partName as string))).slice(0, 30),
      bySupplier: groupClaims(rows, (r) => r.supplier as string | null).slice(0, 30),
      byReason: groupClaims(rows, (r) => REASON_LABEL[r.reason as Reason] ?? (r.reason as string)),
      byOutcome: groupClaims(
        rows.filter((r) => r.outcome),
        (r) => OUTCOME_LABEL[r.outcome as Outcome] ?? (r.outcome as string),
      ),
    }
  }
}
