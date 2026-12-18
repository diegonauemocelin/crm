import { BadRequestException, Injectable, Logger, NotFoundException, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common'
import { normalizePhone } from '../atendimento/br'
import { AuditService } from '../audit/audit.service'
import { AutomacoesService } from '../automacoes/automacoes.service'
import type { RequestCtx } from '../common/decorators'
import { can } from '../common/permissions'
import type { AuthUser } from '../common/types'
import { FilesService } from '../files/files.service'
import type { Prisma } from '../generated/prisma/client'
import { normalizeTags } from '../leads/mapeamento'
import { PrismaService } from '../prisma/prisma.service'
import { SettingsService } from '../settings/settings.service'
import { ChatService } from '../whatsapp/chat.service'
import { detectOutgoing, safeFileName, uploadName } from '../whatsapp/envio'
import { INLINE_MEDIA_MAX_BYTES, MEDIA_MAX_BYTES } from '../whatsapp/mensagens'
import { daysSince, fillText, isAutoReply, isLandline, isOptOut, OPT_OUT_LINE, type ReactivationLimits, reactivationLimits, startOfDayBr, LIST_KINDS, type ListKind, matchSeller, MEMBER_STATUS, membersCsv, type MemberStatus, memberStatus, nextBusinessTime, parseSheet, sheetRows } from './reativacao'

const TICK_MS = 30_000
const SYNC_MS = 10 * 60_000
const MAX_BYTES = 10 * 1024 * 1024
/** Origem da pré-venda de quem respondeu. */
const ORIGIN = 'Reativação de clientes'
/** Espera antes de abrir a pré-venda de quem respondeu (o chat pode abrir uma sozinho, sem duplicar). */
const RECORD_GRACE_MS = 15 * 60_000
const LIMITS_KEY = 'reativacao.limites'
/** Erros seguidos no mesmo envio que pausam a fila (número restrito, desconectado...). */
const MAX_ERRORS = 3
const r2 = (n: number) => Math.round(n * 100) / 100

type Member = Prisma.ReactivationMemberGetPayload<object>

/** Etiquetas do lead na reativação: "reativação" e o nome da lista (ex.: "revenda rs"). */
function leadTags(listName: string) {
  return normalizeTags(['reativação', listName.replace(/[,;|]/g, ' ')])
}

/** Etiquetas do lead com as da reativação (tira a antiga "Reativação · lista"); null = nada muda. */
function mergeTags(current: string[], add: string[]) {
  const kept = current.filter((t) => !/^reativação · /i.test(t))
  const out = [...new Set([...kept, ...add])]
  return out.length === current.length && out.every((t) => current.includes(t)) ? null : out
}

/** Tipo dos anexos enviados do computador para o envio da reativação. */
const ATTACHMENT_KIND = 'reativacao-anexo'

/**
 * Reativação de clientes adormecidos: listas importadas da planilha do ERP (consumidor final, revenda), envio manual
 * pelo WhatsApp do vendedor de cada cliente (fila com intervalo entre mensagens, só em horário comercial), fluxos de
 * marketing e o acompanhamento de quem recebeu, respondeu, virou pré-venda e comprou.
 */
@Injectable()
export class ReativacaoService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(ReativacaoService.name)
  private timer: NodeJS.Timeout | null = null
  private busy = false
  /** Erros seguidos por envio (pausa automática). */
  private readonly errors = new Map<string, number>()
  private lastSync = 0

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly files: FilesService,
    private readonly flows: AutomacoesService,
    private readonly chat: ChatService,
    private readonly settings: SettingsService,
  ) {}

  // ---------- Limites (proteção do número) ----------

  async limits(tenantId: string) {
    return reactivationLimits(await this.settings.get<Partial<ReactivationLimits>>(tenantId, LIMITS_KEY, {}))
  }

  async saveLimits(user: AuthUser, d: Partial<ReactivationLimits>, ctx: RequestCtx) {
    this.assertCan(user, 'edit')
    const v = reactivationLimits(d)
    await this.settings.set(user.tenantId, LIMITS_KEY, v)
    await this.audit.byUser(user, ctx, 'reativacao.limites', 'tenant_setting', undefined, { ...v })
    return v
  }

  onApplicationBootstrap() {
    this.timer = setInterval(() => void this.tick(), TICK_MS)
    this.timer.unref()
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer)
  }

  private assertCan(user: AuthUser, action: 'view' | 'create' | 'edit' | 'delete') {
    if (!can(user.permissions, user.role.isSystem, 'reativacao', action)) throw new BadRequestException('Você não tem permissão para a reativação de clientes.')
  }

  private async list(user: AuthUser, id: string) {
    const l = await this.prisma.reactivationList.findFirst({ where: { id, tenantId: user.tenantId } })
    if (!l) throw new NotFoundException('Lista não encontrada.')
    return l
  }

  // ---------- Importação ----------

  /**
   * Importa a planilha do ERP numa lista (nova ou existente): liga cada cliente ao lead pelo código (cria o lead se não
   * existe), com o vendedor responsável e o telefone, se vier. Importar de novo a mesma lista atualiza (ex.: com os
   * telefones) sem perder o que já aconteceu.
   */
  async importSheet(user: AuthUser, d: { listId?: string; name?: string; kind?: string }, file: Express.Multer.File | undefined, ctx: RequestCtx) {
    this.assertCan(user, 'create')
    if (!file?.buffer?.length) throw new BadRequestException('Envie a planilha.')
    if (file.size > MAX_BYTES) throw new BadRequestException('Planilha grande demais (limite de 10 MB).')
    let parsed
    try {
      parsed = parseSheet(await sheetRows(file.buffer))
    } catch (e) {
      throw new BadRequestException(`Não consegui ler a planilha: ${(e as Error).message}`)
    }
    if (parsed.missing.length) throw new BadRequestException(`A planilha não tem as colunas ${parsed.missing.join(' e ')}.`)
    if (!parsed.rows.length) throw new BadRequestException('Nenhum cliente na planilha.')
    const kind = (d.kind && d.kind in LIST_KINDS ? d.kind : 'CONSUMIDOR') as ListKind
    const list = d.listId
      ? await this.list(user, d.listId)
      : await this.prisma.reactivationList.create({ data: { tenantId: user.tenantId, name: (d.name?.trim() || `${LIST_KINDS[kind]} ${new Date().toLocaleDateString('pt-BR')}`).slice(0, 80), kind, createdByName: user.name.slice(0, 120) } })
    const sellers = await this.prisma.seller.findMany({ where: { tenantId: user.tenantId }, select: { id: true, name: true, unitId: true } })
    const tags = leadTags(list.name)
    const s = { total: parsed.rows.length, novos: 0, atualizados: 0, leadsCriados: 0, comWhatsapp: 0, semTelefone: 0, telefonesFixos: [] as string[], telefonesInvalidos: [] as string[], vendedoresNaoEncontrados: new Set<string>() }
    for (const r of parsed.rows) {
      const seller = matchSeller(sellers, r.seller)
      if (r.seller && !seller) s.vendedoresNaoEncontrados.add(r.seller)
      if (r.badPhone) s.telefonesInvalidos.push(`${r.name}: ${r.badPhone}`)
      const codes = [...new Set([r.code, r.code.replace(/^0+/, ''), r.code.replace(/\D/g, '')].filter(Boolean))]
      let lead = await this.prisma.lead.findFirst({ where: { tenantId: user.tenantId, deletedAt: null, customerCode: { in: codes } }, select: { id: true, phone: true, ownerId: true, clientSellerId: true, tags: true, lastSaleAt: true, state: true } })
      const lastSale = r.lastSaleAt ? new Date(`${r.lastSaleAt}T12:00:00Z`) : null
      if (!lead) {
        // Lead novo já com o que a planilha tem: código, vendedor do cliente (carteira), estado, última compra e as etiquetas.
        lead = await this.prisma.lead.create({
          data: { tenantId: user.tenantId, name: r.name, company: r.name, customerCode: r.code, state: r.state, phone: r.phone, ownerId: seller?.id ?? null, clientSellerId: seller?.id ?? null, unitId: seller?.unitId ?? null, stage: 'CLIENTE', tags, lastSaleAt: lastSale },
          select: { id: true, phone: true, ownerId: true, clientSellerId: true, tags: true, lastSaleAt: true, state: true },
        })
        s.leadsCriados++
      } else {
        await this.prisma.lead.update({
          where: { id: lead.id },
          data: {
            ...(r.phone && !lead.phone ? { phone: r.phone } : {}),
            ...(seller && !lead.ownerId ? { ownerId: seller.id } : {}),
            ...(seller && !lead.clientSellerId ? { clientSellerId: seller.id } : {}),
            ...(r.state && !lead.state ? { state: r.state } : {}),
            ...(lastSale && (!lead.lastSaleAt || lead.lastSaleAt < lastSale) ? { lastSaleAt: lastSale } : {}),
            ...(mergeTags(lead.tags, tags) ? { tags: mergeTags(lead.tags, tags)! } : {}),
          },
        })
      }
      const phone = r.phone ?? lead.phone ?? null
      if (phone && isLandline(phone)) s.telefonesFixos.push(r.name)
      else if (phone) s.comWhatsapp++
      else s.semTelefone++
      // Coluna vazia ou que não veio na planilha não apaga o que já está na lista (ex.: a segunda planilha só com telefones).
      const data = {
        leadId: lead.id,
        name: r.name,
        ...(r.seller ? { sellerName: r.seller, sellerId: seller?.id ?? null } : {}),
        ...(r.state ? { state: r.state } : {}),
        ...(r.branch ? { branch: r.branch } : {}),
        ...(r.registeredAt ? { registeredAt: new Date(r.registeredAt) } : {}),
        ...(r.lastSaleAt ? { lastSaleAt: new Date(r.lastSaleAt) } : {}),
        ...(r.revenue360 !== null ? { revenue360: r.revenue360 } : {}),
        ...(phone ? { phone } : {}),
      }
      const prev = await this.prisma.reactivationMember.findUnique({ where: { listId_code: { listId: list.id, code: r.code } }, select: { id: true } })
      if (prev) {
        await this.prisma.reactivationMember.update({ where: { id: prev.id }, data })
        s.atualizados++
      } else {
        await this.prisma.reactivationMember.create({ data: { tenantId: user.tenantId, listId: list.id, code: r.code, sellerName: r.seller, sellerId: seller?.id ?? null, ...data, phone } })
        s.novos++
      }
    }
    await this.audit.byUser(user, ctx, 'reativacao.importada', 'reactivation_list', list.id, { lista: list.name, arquivo: file.originalname?.slice(0, 120), clientes: s.total, novos: s.novos, atualizados: s.atualizados, comWhatsapp: s.comWhatsapp })
    return { listId: list.id, listName: list.name, ...s, vendedoresNaoEncontrados: [...s.vendedoresNaoEncontrados] }
  }

  /** Lista em CSV (Excel) com a situação de cada cliente; fica no registro de auditoria. */
  async exportList(user: AuthUser, listId: string, ctx: RequestCtx) {
    this.assertCan(user, 'view')
    const l = await this.list(user, listId)
    const rows = await this.enrich(user.tenantId, await this.prisma.reactivationMember.findMany({ where: { listId }, orderBy: [{ revenue360: { sort: 'desc', nulls: 'last' } }, { name: 'asc' }] }))
    await this.audit.byUser(user, ctx, 'reativacao.lista_exportada', 'reactivation_list', l.id, { lista: l.name, clientes: rows.length })
    const name = l.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '') || 'lista'
    return { fileName: `reativacao-${name}-${new Date().toISOString().slice(0, 10)}.csv`, content: membersCsv(rows) }
  }

  async renameList(user: AuthUser, id: string, d: { name?: string; kind?: string }) {
    this.assertCan(user, 'edit')
    await this.list(user, id)
    return this.prisma.reactivationList.update({ where: { id }, data: { ...(d.name?.trim() ? { name: d.name.trim().slice(0, 80) } : {}), ...(d.kind && d.kind in LIST_KINDS ? { kind: d.kind } : {}) } })
  }

  async deleteList(user: AuthUser, id: string, ctx: RequestCtx) {
    this.assertCan(user, 'delete')
    const l = await this.list(user, id)
    const sends = await this.prisma.reactivationSend.findMany({ where: { listId: id }, select: { id: true } })
    await this.prisma.$transaction([
      this.prisma.reactivationSendItem.deleteMany({ where: { sendId: { in: sends.map((x) => x.id) } } }),
      this.prisma.reactivationSend.deleteMany({ where: { listId: id } }),
      this.prisma.reactivationMember.deleteMany({ where: { listId: id } }),
      this.prisma.reactivationList.delete({ where: { id } }),
    ])
    await this.audit.byUser(user, ctx, 'reativacao.lista_apagada', 'reactivation_list', id, { lista: l.name })
    return { ok: true }
  }

  // ---------- Painel ----------

  /** Situação de cada cliente (com a venda da pré-venda), para o painel e a lista. */
  private async enrich(tenantId: string, members: Member[]) {
    const recordIds = members.map((m) => m.recordId).filter((x): x is string => !!x)
    const leadIds = members.map((m) => m.leadId).filter((x): x is string => !!x)
    const [records, leads] = await Promise.all([
      recordIds.length ? this.prisma.serviceRecord.findMany({ where: { tenantId, id: { in: recordIds } }, select: { id: true, saleStatus: true, saleValue: true } }) : [],
      leadIds.length ? this.prisma.lead.findMany({ where: { tenantId, id: { in: leadIds } }, select: { id: true, phone: true } }) : [],
    ])
    return members.map((m) => {
      const rec = records.find((r) => r.id === m.recordId)
      const sold = rec?.saleStatus === 'SIM'
      const lost = rec?.saleStatus === 'NAO'
      const phone = m.phone ?? leads.find((l) => l.id === m.leadId)?.phone ?? null
      return {
        ...m,
        phone,
        revenue360: m.revenue360 === null ? null : Number(m.revenue360),
        daysWithoutPurchase: daysSince(m.lastSaleAt),
        landline: isLandline(phone),
        // Telefone fixo conta como sem WhatsApp (não entra no envio).
        status: memberStatus({ phone: isLandline(phone) ? null : phone, firstSentAt: m.firstSentAt, respondedAt: m.respondedAt, recordId: m.recordId, sold, lost }),
        saleValue: sold && rec?.saleValue !== null && rec?.saleValue !== undefined ? Number(rec.saleValue) : null,
      }
    })
  }

  /** Painel: cada lista com o funil (importados → com WhatsApp → receberam → responderam → em atendimento → compraram). */
  async overview(user: AuthUser) {
    this.assertCan(user, 'view')
    const lists = await this.prisma.reactivationList.findMany({ where: { tenantId: user.tenantId }, orderBy: { createdAt: 'desc' } })
    const members = await this.enrich(user.tenantId, await this.prisma.reactivationMember.findMany({ where: { tenantId: user.tenantId } }))
    const sends = await this.prisma.reactivationSend.findMany({ where: { tenantId: user.tenantId, status: { in: ['FILA', 'PAUSADO'] } }, select: { id: true, listId: true, status: true, total: true, startAt: true } })
    const pending = sends.length ? await this.prisma.reactivationSendItem.groupBy({ by: ['sendId', 'status'], where: { sendId: { in: sends.map((x) => x.id) } }, _count: { _all: true } }) : []
    const funnel = (ms: typeof members) => {
      const reached = ms.filter((m) => m.firstSentAt)
      const responded = ms.filter((m) => m.respondedAt)
      const sold = ms.filter((m) => m.status === 'VENDEU')
      return {
        total: ms.length,
        comWhatsapp: ms.filter((m) => m.status !== 'SEM_TELEFONE').length,
        receberam: reached.length,
        responderam: responded.length,
        emAtendimento: ms.filter((m) => m.status === 'PRE_VENDA').length,
        perderam: ms.filter((m) => m.status === 'PERDEU').length,
        compraram: sold.length,
        vendido: r2(sold.reduce((t, m) => t + (m.saleValue ?? 0), 0)),
        taxaResposta: reached.length ? r2((responded.length / reached.length) * 100) : null,
        faturamentoAnterior: r2(ms.reduce((t, m) => t + (m.revenue360 ?? 0), 0)),
      }
    }
    const bySeller = new Map<string, typeof members>()
    for (const m of members) {
      const k = m.sellerName ?? 'Sem vendedor'
      bySeller.set(k, [...(bySeller.get(k) ?? []), m])
    }
    return {
      total: funnel(members),
      lists: lists.map((l) => {
        const ms = members.filter((m) => m.listId === l.id)
        const active = sends.filter((x) => x.listId === l.id)
        const left = pending.filter((p) => active.some((a) => a.id === p.sendId) && p.status === 'PENDENTE').reduce((t, p) => t + p._count._all, 0)
        return { ...l, kindLabel: LIST_KINDS[l.kind as ListKind] ?? l.kind, ...funnel(ms), sending: active.length ? { left, paused: active.every((a) => a.status === 'PAUSADO'), startAt: active.find((a) => a.startAt && a.startAt.getTime() > Date.now())?.startAt?.toISOString() ?? null } : null }
      }),
      sellers: [...bySeller.entries()].map(([seller, ms]) => ({ seller, ...funnel(ms) })).sort((a, b) => b.total - a.total),
      statusLabels: MEMBER_STATUS,
      numbers: await this.prisma.whatsappNumber.findMany({ where: { tenantId: user.tenantId, deletedAt: null, NOT: { purpose: 'MONITORAMENTO' } }, select: { id: true, name: true, status: true }, orderBy: { name: 'asc' } }),
      nextWindow: nextBusinessTime()?.toISOString() ?? null,
      limits: await this.limits(user.tenantId),
    }
  }

  /** Clientes de uma lista (ou de todas), com a situação; os de maior faturamento anterior primeiro. */
  async members(user: AuthUser, f: { listId?: string; status?: string; seller?: string; search?: string }) {
    this.assertCan(user, 'view')
    const where: Prisma.ReactivationMemberWhereInput = { tenantId: user.tenantId, ...(f.listId ? { listId: f.listId } : {}), ...(f.seller ? { sellerName: f.seller === 'Sem vendedor' ? null : f.seller } : {}) }
    const term = f.search?.trim()
    if (term) where.OR = [{ name: { contains: term, mode: 'insensitive' } }, { code: { contains: term } }, { phone: { contains: term.replace(/\D/g, '') || term } }]
    const rows = await this.enrich(user.tenantId, await this.prisma.reactivationMember.findMany({ where, orderBy: [{ revenue360: { sort: 'desc', nulls: 'last' } }, { name: 'asc' }], take: 5000 }))
    return f.status && f.status in MEMBER_STATUS ? rows.filter((r) => r.status === f.status) : rows
  }

  /** Telefone de um cliente (quando a planilha veio sem): grava no cliente e no lead. */
  async setPhone(user: AuthUser, memberId: string, raw: string) {
    this.assertCan(user, 'edit')
    const m = await this.prisma.reactivationMember.findFirst({ where: { id: memberId, tenantId: user.tenantId } })
    if (!m) throw new NotFoundException('Cliente não encontrado.')
    const phone = normalizePhone(raw)
    if (!phone) throw new BadRequestException('Telefone inválido. Use DDD + número (ex.: 49 99999-0000).')
    await this.prisma.reactivationMember.update({ where: { id: m.id }, data: { phone } })
    if (m.leadId) await this.prisma.lead.updateMany({ where: { id: m.leadId, tenantId: user.tenantId, phone: null }, data: { phone } })
    return { phone }
  }

  // ---------- Envio manual ----------

  /**
   * Envio manual para a lista: uma fila com os clientes escolhidos (por situação), cada um pelo WhatsApp do vendedor
   * dele, com o intervalo entre mensagens de cada número (o mesmo das automações) e só em horário comercial.
   */
  /** Anexo do computador para o envio (foto, vídeo MP4, PDF, Word, Excel...): guardado até o envio usar. */
  async uploadAttachment(user: AuthUser, file: Express.Multer.File | undefined) {
    this.assertCan(user, 'create')
    if (!file?.buffer?.length) throw new BadRequestException('Escolha um arquivo.')
    if (file.size > MEDIA_MAX_BYTES) throw new BadRequestException('Arquivo maior que 64 MB. Para arquivos maiores, envie um link (ex.: Google Drive) na mensagem.')
    const kind = detectOutgoing(file.buffer, file.originalname ?? '')
    if (!kind || kind.kind === 'audio') throw new BadRequestException('Tipo de arquivo não aceito. Envie foto (JPG, PNG, WEBP), vídeo MP4, PDF, Word, Excel, CSV ou TXT.')
    const asset = await this.files.saveBuffer(user.tenantId, ATTACHMENT_KIND, file.buffer, kind.mime, kind.ext)
    return { id: asset.id, fileName: safeFileName(uploadName(file.originalname), kind.ext), kind: kind.kind, size: file.size }
  }

  async createSend(user: AuthUser, listId: string, d: { text: string; imageId?: string | null; fileName?: string | null; numberId?: string | null; startAt?: string | null; optOutLine?: boolean; statuses?: string[]; memberIds?: string[] }, ctx: RequestCtx) {
    this.assertCan(user, 'create')
    const l = await this.list(user, listId)
    const text = d.text.replace(/\r\n/g, '\n').trim()
    if (!text) throw new BadRequestException('Escreva a mensagem.')
    if (text.length > 1000) throw new BadRequestException('Mensagem longa demais (máximo 1.000 caracteres).')
    if (d.imageId && !(await this.prisma.fileAsset.count({ where: { id: d.imageId, tenantId: user.tenantId, kind: { in: ['email-image', ATTACHMENT_KIND] } } }))) throw new BadRequestException('Anexo não encontrado. Escolha o arquivo de novo.')
    if (d.numberId && !(await this.prisma.whatsappNumber.count({ where: { id: d.numberId, tenantId: user.tenantId, deletedAt: null, NOT: { purpose: 'MONITORAMENTO' } } }))) throw new BadRequestException('Número de WhatsApp não encontrado.')
    const startAt = d.startAt ? new Date(d.startAt) : null
    if (startAt && (Number.isNaN(startAt.getTime()) || startAt.getTime() < Date.now() - 5 * 60_000)) throw new BadRequestException('A data de início já passou. Escolha uma data futura ou deixe em branco para começar já.')
    if (startAt && startAt.getTime() > Date.now() + 90 * 86_400_000) throw new BadRequestException('Programe o início para até 90 dias.')
    const open = await this.prisma.reactivationSend.count({ where: { listId, status: { in: ['FILA', 'PAUSADO'] } } })
    if (open) throw new BadRequestException('Esta lista já tem um envio em andamento. Espere terminar ou cancele.')
    let members = await this.enrich(user.tenantId, await this.prisma.reactivationMember.findMany({ where: { listId, ...(d.memberIds?.length ? { id: { in: d.memberIds } } : {}) } }))
    members = members.filter((m) => m.phone && m.status !== 'SEM_TELEFONE' && !m.optOutAt)
    if (d.statuses?.length) members = members.filter((m) => d.statuses!.includes(m.status))
    if (!members.length) throw new BadRequestException('Nenhum cliente com WhatsApp nesta escolha.')
    const send = await this.prisma.reactivationSend.create({ data: { tenantId: user.tenantId, listId, text, imageId: d.imageId ?? null, fileName: d.imageId ? (d.fileName?.trim().slice(0, 120) || null) : null, numberId: d.numberId ?? null, startAt, optOutLine: d.optOutLine !== false, total: members.length, createdByName: user.name.slice(0, 120) } })
    await this.prisma.reactivationSendItem.createMany({ data: members.map((m) => ({ tenantId: user.tenantId, sendId: send.id, memberId: m.id })) })
    await this.audit.byUser(user, ctx, 'reativacao.envio_criado', 'reactivation_send', send.id, { lista: l.name, clientes: members.length, anexo: d.imageId ? (d.fileName ?? 'imagem') : undefined, numero: d.numberId ?? 'do vendedor', inicio: startAt?.toISOString() })
    void this.tick()
    return { id: send.id, total: members.length }
  }

  async sends(user: AuthUser, listId: string) {
    this.assertCan(user, 'view')
    await this.list(user, listId)
    const rows = await this.prisma.reactivationSend.findMany({ where: { listId }, orderBy: { createdAt: 'desc' }, take: 50 })
    const counts = rows.length ? await this.prisma.reactivationSendItem.groupBy({ by: ['sendId', 'status'], where: { sendId: { in: rows.map((r) => r.id) } }, _count: { _all: true } }) : []
    return rows.map((r) => ({ ...r, counts: Object.fromEntries(counts.filter((c) => c.sendId === r.id).map((c) => [c.status, c._count._all])) }))
  }

  async sendItems(user: AuthUser, sendId: string) {
    this.assertCan(user, 'view')
    const send = await this.prisma.reactivationSend.findFirst({ where: { id: sendId, tenantId: user.tenantId } })
    if (!send) throw new NotFoundException('Envio não encontrado.')
    const items = await this.prisma.reactivationSendItem.findMany({ where: { sendId }, take: 5000 })
    const members = await this.prisma.reactivationMember.findMany({ where: { id: { in: items.map((i) => i.memberId) } }, select: { id: true, name: true, sellerName: true, phone: true } })
    return items.map((i) => ({ ...i, member: members.find((m) => m.id === i.memberId) ?? null })).sort((a, b) => (b.sentAt?.getTime() ?? 0) - (a.sentAt?.getTime() ?? 0))
  }

  async setSendStatus(user: AuthUser, sendId: string, status: 'FILA' | 'PAUSADO' | 'CANCELADO', ctx: RequestCtx) {
    this.assertCan(user, 'edit')
    const send = await this.prisma.reactivationSend.findFirst({ where: { id: sendId, tenantId: user.tenantId } })
    if (!send) throw new NotFoundException('Envio não encontrado.')
    if (!['FILA', 'PAUSADO'].includes(send.status)) throw new BadRequestException('Este envio já terminou.')
    await this.prisma.reactivationSend.update({ where: { id: sendId }, data: { status, ...(status === 'FILA' ? { pauseReason: null } : {}), ...(status === 'CANCELADO' ? { finishedAt: new Date() } : {}) } })
    if (status === 'CANCELADO') await this.prisma.reactivationSendItem.updateMany({ where: { sendId, status: 'PENDENTE' }, data: { status: 'PULADO', error: 'Envio cancelado.' } })
    await this.audit.byUser(user, ctx, `reativacao.envio_${status.toLowerCase()}`, 'reactivation_send', sendId, {})
    if (status === 'FILA') void this.tick()
    return { ok: true }
  }

  // ---------- Fluxos ----------

  /** Coloca os clientes da lista (com lead) num fluxo de marketing ligado (ex.: sequência de mensagens). */
  async enrollFlow(user: AuthUser, listId: string, automationId: string, statuses: string[] | undefined, ctx: RequestCtx) {
    this.assertCan(user, 'create')
    const l = await this.list(user, listId)
    let members = await this.enrich(user.tenantId, await this.prisma.reactivationMember.findMany({ where: { listId, leadId: { not: null }, optOutAt: null } }))
    if (statuses?.length) members = members.filter((m) => statuses.includes(m.status))
    if (!members.length) throw new BadRequestException('Nenhum cliente nesta escolha.')
    return this.flows.enrollLeads(user, automationId, members.map((m) => m.leadId!), `reativação "${l.name}"`, ctx)
  }

  // ---------- Fila e acompanhamento ----------

  async tick() {
    if (this.busy) return
    this.busy = true
    try {
      if (!nextBusinessTime()) {
        await this.flows.restoreWaGaps()
        await this.sendBatch()
      }
      if (Date.now() - this.lastSync > SYNC_MS) {
        this.lastSync = Date.now()
        await this.sync()
      }
    } catch (e) {
      this.logger.warn(`Reativação: ${(e as Error).message}`)
    } finally {
      this.busy = false
    }
  }

  /** Números de WhatsApp de cada vendedor (vendedor do número, usuário do número ou atendente padrão), conectados. */
  private async sellerNumbers(tenantId: string) {
    const [sellers, numbers] = await Promise.all([
      this.prisma.seller.findMany({ where: { tenantId }, select: { id: true, userId: true } }),
      this.prisma.whatsappNumber.findMany({ where: { tenantId, deletedAt: null, NOT: { purpose: 'MONITORAMENTO' } } }),
    ])
    const out = new Map<string, typeof numbers>()
    for (const s of sellers) out.set(s.id, numbers.filter((n) => n.sellerIds.includes(s.id) || (!!s.userId && (n.userIds.includes(s.userId) || n.defaultUserId === s.userId))))
    return out
  }

  /** Uma mensagem por número livre a cada volta (o intervalo de cada número é o mesmo das automações). */
  private async sendBatch() {
    const sends = await this.prisma.reactivationSend.findMany({ where: { status: 'FILA', OR: [{ startAt: null }, { startAt: { lte: new Date() } }] }, orderBy: { createdAt: 'asc' } })
    const used = new Set<string>()
    const today = startOfDayBr()
    // Envios de hoje por número (limite diário da reativação).
    const counts = new Map((await this.prisma.reactivationSendItem.groupBy({ by: ['numberId'], where: { status: 'ENVIADO', sentAt: { gte: today }, numberId: { not: null } }, _count: { _all: true } })).map((r) => [r.numberId!, r._count._all]))
    const limitsOf = new Map<string, ReactivationLimits>()
    for (const send of sends) {
      if (!limitsOf.has(send.tenantId)) limitsOf.set(send.tenantId, await this.limits(send.tenantId))
      const lim = limitsOf.get(send.tenantId)!
      const items = await this.prisma.reactivationSendItem.findMany({ where: { sendId: send.id, status: 'PENDENTE' }, take: 300 })
      if (!items.length) {
        await this.prisma.reactivationSend.update({ where: { id: send.id }, data: { status: 'CONCLUIDO', finishedAt: new Date() } })
        continue
      }
      const [byseller, list] = await Promise.all([this.sellerNumbers(send.tenantId), this.prisma.reactivationList.findUnique({ where: { id: send.listId }, select: { name: true } })])
      const members = await this.prisma.reactivationMember.findMany({ where: { id: { in: items.map((i) => i.memberId) } } })
      const image = send.imageId ? await this.attachment(send.tenantId, send.imageId, send.fileName) : null
      const fixed = send.numberId ? await this.prisma.whatsappNumber.findFirst({ where: { id: send.numberId, tenantId: send.tenantId, deletedAt: null } }) : null
      for (const it of items) {
        const m = members.find((x) => x.id === it.memberId)
        const skip = (error: string) => this.prisma.reactivationSendItem.update({ where: { id: it.id }, data: { status: 'PULADO', error } })
        if (!m) {
          await skip('Cliente removido da lista.')
          continue
        }
        const lead = m.leadId ? await this.prisma.lead.findUnique({ where: { id: m.leadId }, select: { phone: true, ownerId: true, deletedAt: true, anonymizedAt: true } }) : null
        const phone = m.phone ?? lead?.phone ?? null
        if (!phone || !/^\+\d{10,15}$/.test(phone)) {
          await skip('Sem WhatsApp.')
          continue
        }
        if (lead?.deletedAt || lead?.anonymizedAt) {
          await skip('Cliente excluído ou anonimizado.')
          continue
        }
        if (m.optOutAt) {
          await skip('O cliente pediu para não receber mais (respondeu SAIR).')
          continue
        }
        const sellerId = m.sellerId ?? lead?.ownerId ?? null
        const nums = send.numberId ? (fixed ? [fixed] : []) : sellerId ? (byseller.get(sellerId) ?? []) : []
        if (send.numberId && !fixed) {
          await skip('O número escolhido para o envio foi excluído.')
          continue
        }
        if (!nums.length) {
          await skip(sellerId ? 'O vendedor não tem número de WhatsApp no CRM.' : 'Cliente sem vendedor.')
          continue
        }
        const number = nums.find((n) => n.status === 'CONECTADO')
        // Número do vendedor desconectado: fica na fila para quando conectar.
        if (!number || used.has(number.id) || this.flows.waFreeAt(number.id) > Date.now()) continue
        // Limite do dia por número: o resto fica na fila para o próximo dia útil.
        if ((counts.get(number.id) ?? 0) >= lim.porDia) continue
        used.add(number.id)
        try {
          const body = fillText(send.text, { name: m.name, seller: m.sellerName })
          const text = send.optOutLine ? `${body}\n\n${OPT_OUT_LINE}` : body
          // Anexo só para quem já respondeu: arquivo na primeira mensagem para quem não conversa há meses gera denúncia.
          const doc = image && m.respondedAt ? image : undefined
          const sent = await this.chat.sendAutomatic(number, phone, text, `Reativação: ${list?.name ?? 'lista'}`.slice(0, 120), { leadId: m.leadId, recordId: null, name: m.name }, doc)
          if (!sent) {
            used.add(number.id)
            continue
          }
          counts.set(number.id, (counts.get(number.id) ?? 0) + 1)
          this.errors.delete(send.id)
          await this.flows.waUsed(send.tenantId, number.id)
          await this.flows.waHold(send.tenantId, number.id, Date.now() + Math.round((lim.min + Math.random() * (lim.max - lim.min)) * 60_000))
          const now = new Date()
          await this.prisma.reactivationSendItem.update({ where: { id: it.id }, data: { status: 'ENVIADO', sentAt: now, numberId: number.id } })
          await this.prisma.reactivationMember.update({ where: { id: m.id }, data: { firstSentAt: m.firstSentAt ?? now, lastSentAt: now, sentCount: { increment: 1 } } })
          if (m.leadId) await this.prisma.leadEvent.create({ data: { tenantId: send.tenantId, leadId: m.leadId, type: 'reativacao', title: `Reativação "${list?.name ?? ''}": WhatsApp enviado (${number.name})`.slice(0, 300), data: { envio: send.id } } })
        } catch (e) {
          const msg = (e as Error).message
          // Número que não tem WhatsApp: pula (não é falha do envio).
          const noWa = /não tem WhatsApp/.test(msg)
          await this.prisma.reactivationSendItem.update({ where: { id: it.id }, data: noWa ? { status: 'PULADO', error: 'O número não tem WhatsApp.' } : { status: 'ERRO', error: msg.slice(0, 300) } })
          if (noWa) continue
          // Erros seguidos (número restrito, desconectado...): pausa a fila para não insistir.
          const n = (this.errors.get(send.id) ?? 0) + 1
          this.errors.set(send.id, n)
          if (n >= MAX_ERRORS) {
            this.errors.delete(send.id)
            await this.prisma.reactivationSend.update({ where: { id: send.id }, data: { status: 'PAUSADO', pauseReason: `Pausado sozinho: ${MAX_ERRORS} erros seguidos no envio (último: ${msg.slice(0, 160)}). Confira o número no celular antes de retomar.` } })
            this.logger.warn(`Reativação: envio ${send.id.slice(0, 8)} pausado após ${MAX_ERRORS} erros seguidos (${msg.slice(0, 120)})`)
            break
          }
        }
      }
    }
  }

  /** Leads das listas já importadas: vendedor do cliente (para o chat mostrar) e as etiquetas da reativação. */
  private async fixLeads(members: Member[]) {
    const lists = new Map((await this.prisma.reactivationList.findMany({ where: { id: { in: [...new Set(members.map((m) => m.listId))] } }, select: { id: true, name: true } })).map((l) => [l.id, l.name]))
    const leads = await this.prisma.lead.findMany({ where: { id: { in: members.map((m) => m.leadId!) } }, select: { id: true, clientSellerId: true, tags: true } })
    for (const m of members) {
      const l = leads.find((x) => x.id === m.leadId)
      if (!l) continue
      const tags = mergeTags(l.tags, leadTags(lists.get(m.listId) ?? ''))
      const seller = m.sellerId && !l.clientSellerId ? m.sellerId : null
      if (!tags && !seller) continue
      await this.prisma.lead.update({ where: { id: l.id }, data: { ...(tags ? { tags } : {}), ...(seller ? { clientSellerId: seller } : {}) } })
      if (tags) l.tags = tags
      if (seller) l.clientSellerId = seller
    }
  }

  /** Anexo do envio: foto e vídeo até 16 MB vão como mídia; maiores e os outros arquivos, como documento. */
  private async attachment(tenantId: string, id: string, fileName: string | null) {
    const f = await this.files.read(id).catch(() => null)
    if (!f || f.asset.tenantId !== tenantId || !['email-image', ATTACHMENT_KIND].includes(f.asset.kind)) return null
    const ext = f.asset.path.split('.').pop() ?? 'bin'
    const small = f.content.length <= INLINE_MEDIA_MAX_BYTES
    const kind: 'image' | 'video' | 'document' = small && f.asset.mime.startsWith('image/') ? 'image' : small && f.asset.mime.startsWith('video/') ? 'video' : 'document'
    return { content: f.content, fileName: fileName ?? `${kind === 'image' ? 'imagem' : kind === 'video' ? 'video' : 'arquivo'}.${ext}`, mime: f.asset.mime, kind }
  }

  /**
   * Acompanhamento (a cada 10 minutos): mensagens de reativação enviadas pelos fluxos, quem respondeu depois do
   * primeiro envio, a pré-venda (do chat ou aberta aqui para quem respondeu) e a venda.
   */
  async sync() {
    const members = await this.prisma.reactivationMember.findMany({ where: { leadId: { not: null } } })
    await this.fixLeads(members)
    const origins = new Map<string, string>()
    for (const m of members) {
      const convs = await this.prisma.whatsappConversation.findMany({ where: { tenantId: m.tenantId, leadId: m.leadId! }, select: { id: true, status: true, noReplyNeeded: true } })
      if (!convs.length) continue
      const ids = convs.map((c) => c.id)
      // Envios dos fluxos (automação) depois que o cliente entrou na lista também contam como reativação.
      const out = await this.prisma.whatsappMessage.aggregate({ where: { conversationId: { in: ids }, fromMe: true, sentAt: { gte: m.createdAt }, OR: [{ sentByName: { startsWith: 'Automação' } }, { sentByName: { startsWith: 'Reativação' } }] }, _min: { sentAt: true }, _max: { sentAt: true } })
      const first = m.firstSentAt ?? out._min.sentAt ?? null
      const last = out._max.sentAt && (!m.lastSentAt || out._max.sentAt > m.lastSentAt) ? out._max.sentAt : m.lastSentAt
      if (!first) continue
      // Resposta de verdade: a primeira mensagem do cliente depois do envio que não é resposta automática dele nem
      // figurinha. Sem pré-venda ainda, confere de novo (corrige quem foi contado pela resposta automática).
      // Conversa arquivada ou marcada "não precisa responder" no chat sem ninguém responder: a mensagem dele também não
      // conta (quem atende viu que não era resposta de verdade).
      let respondedAt = m.recordId ? m.respondedAt : null
      let replyNote = m.recordId ? m.replyNote : null
      if (!respondedAt) {
        const [ours, replies] = await Promise.all([
          this.prisma.whatsappMessage.findMany({ where: { conversationId: { in: ids }, fromMe: true, sentAt: { gte: first } }, orderBy: { sentAt: 'asc' }, select: { conversationId: true, sentAt: true, sentByName: true }, take: 200 }),
          this.prisma.whatsappMessage.findMany({ where: { conversationId: { in: ids }, fromMe: false, internal: false, deletedAt: null, type: { not: 'figurinha' }, sentAt: { gt: first } }, orderBy: { sentAt: 'asc' }, select: { conversationId: true, sentAt: true, text: true }, take: 30 }),
        ])
        const automatic = (o: { sentByName: string | null }) => /^(Automação|Reativação)/.test(o.sentByName ?? '')
        for (const r of replies) {
          if (isOptOut(r.text)) {
            if (!m.optOutAt) {
              await this.prisma.reactivationMember.update({ where: { id: m.id }, data: { optOutAt: r.sentAt } })
              await this.prisma.reactivationSendItem.updateMany({ where: { memberId: m.id, status: 'PENDENTE' }, data: { status: 'PULADO', error: 'O cliente pediu para não receber mais (respondeu SAIR).' } })
            }
            replyNote = 'Pediu para não receber mais (respondeu SAIR)'
            break
          }
          const before = ours.filter((o) => o.sentAt <= r.sentAt).at(-1)?.sentAt ?? first
          if (isAutoReply(r.text, (r.sentAt.getTime() - before.getTime()) / 1000)) {
            replyNote ??= 'Só resposta automática do WhatsApp do cliente'
            continue
          }
          const conv = convs.find((c) => c.id === r.conversationId)
          const answered = ours.some((o) => o.conversationId === r.conversationId && o.sentAt > r.sentAt && !automatic(o))
          if (conv && !answered && (conv.status === 'ARQUIVADA' || conv.noReplyNeeded)) {
            replyNote = conv.status === 'ARQUIVADA' ? 'Conversa arquivada no chat sem responder' : 'Marcada no chat como "não precisa responder"'
            continue
          }
          respondedAt = r.sentAt
          replyNote = null
          break
        }
      }
      let recordId = m.recordId
      if (!recordId && respondedAt) {
        const rec = await this.prisma.serviceRecord.findFirst({ where: { tenantId: m.tenantId, leadId: m.leadId!, kind: 'PRE_VENDAS', deletedAt: null, createdAt: { gte: new Date(first.getTime() - 3_600_000) } }, orderBy: { createdAt: 'asc' }, select: { id: true } })
        recordId = rec?.id ?? (Date.now() - respondedAt.getTime() > RECORD_GRACE_MS ? await this.openRecord(m, origins) : null)
      }
      if (first !== m.firstSentAt || last !== m.lastSentAt || respondedAt?.getTime() !== m.respondedAt?.getTime() || recordId !== m.recordId || replyNote !== m.replyNote) {
        await this.prisma.reactivationMember.update({ where: { id: m.id }, data: { firstSentAt: first, lastSentAt: last, respondedAt, recordId, replyNote } })
      }
    }
  }

  /** Pré-venda de quem respondeu (origem "Reativação de clientes", com o vendedor da planilha). */
  private async openRecord(m: Member, origins: Map<string, string>) {
    const lead = await this.prisma.lead.findUnique({ where: { id: m.leadId! }, select: { name: true, phone: true, email: true, state: true, city: true, ownerId: true, unitId: true } })
    if (!lead) return null
    let origin = origins.get(m.tenantId)
    if (!origin) {
      origin =
        (await this.prisma.lookupItem.findFirst({ where: { tenantId: m.tenantId, type: 'ORIGEM', name: { equals: ORIGIN, mode: 'insensitive' } }, select: { id: true } }))?.id ??
        (await this.prisma.lookupItem.create({ data: { tenantId: m.tenantId, type: 'ORIGEM', name: ORIGIN }, select: { id: true } })).id
      origins.set(m.tenantId, origin)
    }
    const sellerId = m.sellerId ?? lead.ownerId
    const seller = sellerId ? await this.prisma.seller.findFirst({ where: { id: sellerId, tenantId: m.tenantId }, select: { id: true, unitId: true } }) : null
    const list = await this.prisma.reactivationList.findUnique({ where: { id: m.listId }, select: { name: true } })
    const days = daysSince(m.lastSaleAt)
    const rec = await this.prisma.serviceRecord.create({
      data: {
        tenantId: m.tenantId,
        kind: 'PRE_VENDAS',
        leadId: m.leadId,
        leadAt: new Date(),
        name: (lead.name ?? m.name).slice(0, 160),
        phone: lead.phone ?? m.phone,
        email: lead.email,
        state: lead.state ?? m.state,
        city: lead.city,
        sellerId: seller?.id ?? null,
        unitId: seller?.unitId ?? lead.unitId ?? null,
        originId: origin,
        notes: [`Respondeu à reativação de clientes (lista "${list?.name ?? ''}").`, `Código do cliente: ${m.code}.`, days !== null ? `Estava há ${days} dias sem comprar.` : null].filter(Boolean).join('\n').slice(0, 5000),
      } as Prisma.ServiceRecordUncheckedCreateInput,
      select: { id: true },
    })
    return rec.id
  }
}
