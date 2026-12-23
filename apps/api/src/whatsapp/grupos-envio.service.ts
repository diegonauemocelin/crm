import { randomInt } from 'node:crypto'
import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common'
import { AuditService } from '../audit/audit.service'
import type { RequestCtx } from '../common/decorators'
import { can } from '../common/permissions'
import type { AuthUser } from '../common/types'
import { FilesService } from '../files/files.service'
import { Prisma } from '../generated/prisma/client'
import { PrismaService } from '../prisma/prisma.service'
import { ChatService } from './chat.service'
import { MEDIA_MAX_BYTES } from './mensagens'
import { detectOutgoing, safeFileName, uploadName } from './envio'
import { type BroadcastFile, cleanGap, cleanGroups, FILES_MAX, GAP_DEFAULT, type GroupTarget, messageParts, nextRun, type ScheduleInput, scheduleRuns, sendErrorText, staggered, TEXT_MAX } from './grupos-envio'

const TICK_MS = 60_000
/** Tentativas de um grupo quando o número está desconectado ou no limite (uma por minuto). */
const MAX_ATTEMPTS = 30
const MODULE = 'whatsapp_grupos'

export interface BroadcastInput extends ScheduleInput {
  name?: string
  numberId?: string
  text?: string
  fileIds?: string[]
  groups?: unknown
  gapMin?: number
  gapMax?: number
}

/**
 * Marketing › Grupos do WhatsApp: material programado (texto, imagem, vídeo, PDF, áudio) para grupos de um número,
 * agora, numa data ou repetindo. A cada minuto: abre as rodadas que chegaram (um envio por grupo, com intervalo
 * sorteado entre eles) e manda os envios cuja hora chegou, um por vez. Postagens com "também no WhatsApp" viram um
 * envio daqui quando a postagem sai.
 */
@Injectable()
export class GruposEnvioService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger('GruposWhatsApp')
  private timer: NodeJS.Timeout | null = null
  private running = false

  constructor(
    private readonly prisma: PrismaService,
    private readonly chat: ChatService,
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

  private assertCan(user: AuthUser, action: 'view' | 'create' | 'edit' | 'delete') {
    if (!can(user.permissions, user.role.isSystem, MODULE, action)) throw new ForbiddenException('Você não tem permissão para esta ação.')
  }

  /** Números que a pessoa pode usar (os do chat dela, só os de atendimento). */
  async numbers(user: AuthUser) {
    this.assertCan(user, 'view')
    return this.chat.sendableNumbers(user)
  }

  private async number(user: AuthUser, numberId: string | undefined) {
    const list = await this.chat.sendableNumbers(user)
    const n = list.find((x) => x.id === numberId)
    if (!n) throw new BadRequestException('Escolha um número de WhatsApp que você usa.')
    return n
  }

  /** Grupos de que o número participa (no WhatsApp) e os que já têm conversa no CRM. */
  async groups(user: AuthUser, numberId: string) {
    this.assertCan(user, 'view')
    const n = await this.number(user, numberId)
    const full = await this.prisma.whatsappNumber.findUniqueOrThrow({ where: { id: n.id } })
    const client = this.chat.clientOf()
    let live: { jid: string; name: string | null; size: number | null; adminsOnly: boolean }[] = []
    let warning: string | null = null
    if (!client) warning = 'O WhatsApp não está ativo no servidor: mostrando os grupos que já têm conversa no CRM.'
    else if (full.status !== 'CONECTADO') warning = `O número ${full.name} está desconectado: mostrando os grupos que já têm conversa no CRM.`
    else live = await client.groups(full.instanceName).catch((e: Error) => ((warning = `Não deu para buscar os grupos no WhatsApp (${e.message.slice(0, 120)}): mostrando os que já têm conversa no CRM.`), []))
    const known = await this.prisma.whatsappConversation.findMany({ where: { numberId: n.id, category: 'GRUPO' }, select: { jid: true, name: true }, take: 2000 })
    const map = new Map(live.map((g) => [g.jid, g]))
    for (const k of known) {
      const g = map.get(k.jid)
      if (g && !g.name) g.name = k.name
      // Sem a lista do WhatsApp (desconectado), os do CRM entram como estão.
      if (!g && !live.length) map.set(k.jid, { jid: k.jid, name: k.name, size: null, adminsOnly: false })
    }
    const list = [...map.values()].sort((a, b) => (a.name ?? '~').localeCompare(b.name ?? '~', 'pt-BR'))
    return { groups: list, warning }
  }

  /** Arquivo do material (até 64 MB): guarda e devolve para a tela. */
  async upload(user: AuthUser, file: Express.Multer.File | undefined) {
    this.assertCan(user, 'create')
    if (!file?.buffer?.length) throw new BadRequestException('Escolha um arquivo.')
    if (file.size > MEDIA_MAX_BYTES) throw new BadRequestException('Arquivo maior que 64 MB. Para arquivos maiores, envie um link (ex.: Google Drive).')
    const kind = detectOutgoing(file.buffer, file.originalname ?? '')
    if (!kind) throw new BadRequestException('Tipo de arquivo não aceito. Envie foto (JPG, PNG, WEBP), vídeo MP4, áudio (OGG, MP3, M4A), PDF, Word, Excel, CSV, TXT ou XML.')
    const asset = await this.files.saveBuffer(user.tenantId, 'whatsapp_grupos', file.buffer, kind.mime, kind.ext)
    return { fileId: asset.id, fileName: safeFileName(uploadName(file.originalname ?? ''), kind.ext), mime: kind.mime, size: file.size }
  }

  private async cleanFiles(tenantId: string, raw: unknown, names: Map<string, string>): Promise<BroadcastFile[]> {
    const ids = [...new Set((Array.isArray(raw) ? raw : []).filter((x): x is string => typeof x === 'string' && /^[0-9a-f-]{36}$/i.test(x)))].slice(0, FILES_MAX)
    if (!ids.length) return []
    const assets = await this.prisma.fileAsset.findMany({ where: { id: { in: ids }, tenantId }, select: { id: true, mime: true } })
    return ids.flatMap((id) => {
      const a = assets.find((x) => x.id === id)
      return a ? [{ fileId: a.id, fileName: names.get(id) ?? 'arquivo', mime: a.mime }] : []
    })
  }

  async list(user: AuthUser) {
    this.assertCan(user, 'view')
    const rows = await this.prisma.whatsappBroadcast.findMany({ where: { tenantId: user.tenantId }, orderBy: { createdAt: 'desc' }, take: 200, include: { sends: { select: { status: true } } } })
    const numbers = await this.prisma.whatsappNumber.findMany({ where: { tenantId: user.tenantId, id: { in: [...new Set(rows.map((r) => r.numberId))] } }, select: { id: true, name: true } })
    return rows.map(({ sends, ...r }) => ({
      ...this.shape(r),
      numberName: numbers.find((n) => n.id === r.numberId)?.name ?? 'Número excluído',
      counts: { aguardando: sends.filter((s) => s.status === 'AGUARDANDO').length, enviado: sends.filter((s) => s.status === 'ENVIADO').length, falhou: sends.filter((s) => s.status === 'FALHOU').length },
    }))
  }

  private shape(r: Prisma.WhatsappBroadcastGetPayload<object>) {
    return { id: r.id, name: r.name, numberId: r.numberId, text: r.text, files: r.files as unknown as BroadcastFile[], groups: r.groups as unknown as GroupTarget[], runs: r.runs, nextRunAt: r.nextRunAt, gapMin: r.gapMin, gapMax: r.gapMax, status: r.status, postId: r.postId, createdByName: r.createdByName, createdAt: r.createdAt }
  }

  private async load(user: AuthUser, id: string) {
    const r = await this.prisma.whatsappBroadcast.findFirst({ where: { id, tenantId: user.tenantId } })
    if (!r) throw new NotFoundException('Envio não encontrado.')
    return r
  }

  /** Detalhe: o programado e cada envio por grupo (aguardando, enviado ou com o motivo da falha). */
  async get(user: AuthUser, id: string) {
    this.assertCan(user, 'view')
    const r = await this.load(user, id)
    const sends = await this.prisma.whatsappBroadcastSend.findMany({ where: { broadcastId: id }, orderBy: [{ runAt: 'desc' }, { dueAt: 'asc' }], take: 1000 })
    return { ...this.shape(r), sends: sends.map((s) => ({ id: s.id, runAt: s.runAt, jid: s.jid, name: s.name, status: s.status, dueAt: s.dueAt, sentAt: s.sentAt, error: s.error })) }
  }

  private async build(user: AuthUser, d: BroadcastInput, names: Map<string, string>) {
    const n = await this.number(user, d.numberId)
    const groups = cleanGroups(d.groups)
    if (!groups.length) throw new BadRequestException('Escolha pelo menos um grupo.')
    const text = (d.text ?? '').replace(/\r\n/g, '\n').trim()
    if (text.length > TEXT_MAX) throw new BadRequestException(`Texto com ${text.length} caracteres: o máximo é ${TEXT_MAX}.`)
    const files = await this.cleanFiles(user.tenantId, d.fileIds, names)
    if (!text && !files.length) throw new BadRequestException('Escreva o texto ou anexe o material.')
    const runs = scheduleRuns(d, new Date())
    if ('error' in runs) throw new BadRequestException(runs.error)
    const gap = cleanGap(d.gapMin, d.gapMax)
    const name = (d.name ?? '').trim().slice(0, 120) || text.split('\n')[0]!.slice(0, 60) || files[0]?.fileName || 'Envio para grupos'
    return { numberId: n.id, name, text, files: files as unknown as Prisma.InputJsonValue, groups: groups as unknown as Prisma.InputJsonValue, runs, nextRunAt: runs[0]!, gapMin: gap.min, gapMax: gap.max }
  }

  async create(user: AuthUser, d: BroadcastInput & { fileNames?: Record<string, string> }, ctx: RequestCtx) {
    this.assertCan(user, 'create')
    const data = await this.build(user, d, new Map(Object.entries(d.fileNames ?? {}).map(([k, v]) => [k, String(v).slice(0, 120)])))
    const r = await this.prisma.whatsappBroadcast.create({ data: { tenantId: user.tenantId, ...data, status: 'ATIVO', createdById: user.id, createdByName: user.name.slice(0, 120) } })
    await this.audit.byUser(user, ctx, 'whatsapp_grupos.criado', MODULE, r.id, { nome: r.name, grupos: (r.groups as unknown[]).length, envios: r.runs.length })
    if (data.runs[0]!.getTime() <= Date.now() + 60_000) void this.tick()
    return this.shape(r)
  }

  /** Muda o programado: vale para as próximas rodadas (a que já começou segue com o que tinha). */
  async update(user: AuthUser, id: string, d: BroadcastInput & { fileNames?: Record<string, string> }, ctx: RequestCtx) {
    this.assertCan(user, 'edit')
    const p = await this.load(user, id)
    if (p.status === 'CANCELADO' || p.status === 'CONCLUIDO') throw new BadRequestException('Este envio já terminou. Crie um novo (ou duplique).')
    const old = new Map((p.files as unknown as BroadcastFile[]).map((f) => [f.fileId, f.fileName]))
    const data = await this.build(user, d, new Map([...old, ...Object.entries(d.fileNames ?? {}).map(([k, v]) => [k, String(v).slice(0, 120)] as [string, string])]))
    const r = await this.prisma.whatsappBroadcast.update({ where: { id }, data })
    await this.audit.byUser(user, ctx, 'whatsapp_grupos.alterado', MODULE, id, { nome: r.name })
    return this.shape(r)
  }

  /** Pausar segura os envios que faltam; continuar solta (os atrasados saem a partir de agora, com o intervalo). */
  async setStatus(user: AuthUser, id: string, action: 'pausar' | 'continuar' | 'cancelar', ctx: RequestCtx) {
    this.assertCan(user, 'edit')
    const p = await this.load(user, id)
    if (p.status === 'CANCELADO' || p.status === 'CONCLUIDO') throw new BadRequestException('Este envio já terminou.')
    if (action === 'pausar') await this.prisma.whatsappBroadcast.update({ where: { id }, data: { status: 'PAUSADO' } })
    if (action === 'cancelar') {
      await this.prisma.whatsappBroadcastSend.updateMany({ where: { broadcastId: id, status: 'AGUARDANDO' }, data: { status: 'CANCELADO' } })
      await this.prisma.whatsappBroadcast.update({ where: { id }, data: { status: 'CANCELADO', nextRunAt: null } })
    }
    if (action === 'continuar') {
      const waiting = await this.prisma.whatsappBroadcastSend.findMany({ where: { broadcastId: id, status: 'AGUARDANDO' }, orderBy: { dueAt: 'asc' }, select: { id: true } })
      const times = staggered(new Date(), waiting.length, { min: p.gapMin, max: p.gapMax }, () => randomInt(0, 1_000_000) / 1_000_000)
      for (const [i, s] of waiting.entries()) await this.prisma.whatsappBroadcastSend.update({ where: { id: s.id }, data: { dueAt: times[i]! } })
      await this.prisma.whatsappBroadcast.update({ where: { id }, data: { status: 'ATIVO' } })
    }
    await this.audit.byUser(user, ctx, `whatsapp_grupos.${action}`, MODULE, id, { nome: p.name })
    return { ok: true }
  }

  async remove(user: AuthUser, id: string, ctx: RequestCtx) {
    this.assertCan(user, 'delete')
    const p = await this.load(user, id)
    await this.prisma.whatsappBroadcast.delete({ where: { id } })
    await this.audit.byUser(user, ctx, 'whatsapp_grupos.excluido', MODULE, id, { nome: p.name })
    return { ok: true }
  }

  // ---------- Envio ----------

  async tick(now = new Date()) {
    if (this.running) return
    this.running = true
    try {
      await this.fromPosts(now)
      await this.openRuns(now)
      await this.sendDue(now)
      await this.finish()
    } catch (err) {
      this.logger.warn(`Envio para grupos: ${(err as Error).message}`)
    } finally {
      this.running = false
    }
  }

  /** Rodadas cuja hora chegou: um envio por grupo, o primeiro na hora e os demais com o intervalo sorteado. */
  private async openRuns(now: Date) {
    const due = await this.prisma.whatsappBroadcast.findMany({ where: { status: 'ATIVO', nextRunAt: { lte: now } }, take: 50 })
    for (const b of due) {
      const runAt = b.nextRunAt!
      const next = nextRun(b.runs, runAt)
      // Marca a próxima antes de criar os envios: com o servidor reiniciando no meio, a rodada não sai duas vezes.
      const claimed = await this.prisma.whatsappBroadcast.updateMany({ where: { id: b.id, nextRunAt: runAt }, data: { nextRunAt: next } })
      if (!claimed.count) continue
      const groups = b.groups as unknown as GroupTarget[]
      const times = staggered(now, groups.length, { min: b.gapMin, max: b.gapMax }, () => randomInt(0, 1_000_000) / 1_000_000)
      await this.prisma.whatsappBroadcastSend.createMany({ data: groups.map((g, i) => ({ tenantId: b.tenantId, broadcastId: b.id, runAt, jid: g.jid, name: g.name, dueAt: times[i]! })) })
    }
  }

  /** Um envio por número por minuto (o intervalo entre grupos já está no horário de cada um). */
  private async sendDue(now: Date) {
    const due = await this.prisma.whatsappBroadcastSend.findMany({ where: { status: 'AGUARDANDO', dueAt: { lte: now }, broadcast: { status: 'ATIVO' } }, orderBy: { dueAt: 'asc' }, take: 50, include: { broadcast: true } })
    const usedNumbers = new Set<string>()
    for (const s of due) {
      const b = s.broadcast
      if (usedNumbers.has(b.numberId)) continue
      usedNumbers.add(b.numberId)
      const n = await this.prisma.whatsappNumber.findUnique({ where: { id: b.numberId } })
      try {
        if (!n || n.deletedAt) throw new Error('O número foi excluído.')
        const parts = messageParts(b.text, b.files as unknown as BroadcastFile[])
        const loaded = []
        for (const p of parts) loaded.push({ text: p.text, file: p.file ? { content: (await this.files.read(p.file.fileId)).content, fileName: p.file.fileName } : undefined })
        const r = await this.chat.sendToGroup(n, { jid: s.jid, name: s.name }, loaded, `Envio programado · ${b.name}`.slice(0, 120))
        if (!r) {
          await this.retry(s.id, s.attempts, 'O número está no limite de envios (proteção contra bloqueio).')
          continue
        }
        await this.prisma.whatsappBroadcastSend.update({ where: { id: s.id }, data: { status: 'ENVIADO', sentAt: new Date(), error: null, attempts: { increment: 1 } } })
      } catch (err) {
        const msg = (err as Error).message
        // Desconectado ou WhatsApp fora do ar: tenta de novo no minuto seguinte (até 30 vezes); o resto é falha do grupo.
        if (/desconectado|não está ativo/.test(msg)) await this.retry(s.id, s.attempts, msg)
        else await this.prisma.whatsappBroadcastSend.update({ where: { id: s.id }, data: { status: 'FALHOU', error: sendErrorText(msg), attempts: { increment: 1 } } })
      }
    }
  }

  private async retry(id: string, attempts: number, reason: string) {
    if (attempts + 1 >= MAX_ATTEMPTS) await this.prisma.whatsappBroadcastSend.update({ where: { id }, data: { status: 'FALHOU', error: `${reason} Não saiu depois de ${MAX_ATTEMPTS} tentativas.`.slice(0, 300), attempts: { increment: 1 } } })
    else await this.prisma.whatsappBroadcastSend.update({ where: { id }, data: { attempts: { increment: 1 }, error: reason.slice(0, 300), dueAt: new Date(Date.now() + 60_000) } })
  }

  /** Sem rodada pela frente e nada aguardando: concluído. */
  private async finish() {
    const open = await this.prisma.whatsappBroadcast.findMany({ where: { status: 'ATIVO', nextRunAt: null }, select: { id: true }, take: 100 })
    for (const b of open) {
      const waiting = await this.prisma.whatsappBroadcastSend.count({ where: { broadcastId: b.id, status: 'AGUARDANDO' } })
      if (!waiting) await this.prisma.whatsappBroadcast.updateMany({ where: { id: b.id, status: 'ATIVO', nextRunAt: null }, data: { status: 'CONCLUIDO' } })
    }
  }

  /**
   * Postagem com "também no WhatsApp" que já saiu (publicada ou com erro na Meta): vira um envio para os grupos
   * escolhidos, com as mídias e a legenda da postagem, na hora.
   */
  private async fromPosts(now: Date) {
    const posts = await this.prisma.socialPost.findMany({ where: { whatsapp: { not: Prisma.DbNull }, whatsappSendId: null, status: { in: ['PUBLICADO', 'ERRO'] }, approvedAt: { not: null } }, take: 20 })
    for (const p of posts) {
      const w = (p.whatsapp ?? {}) as { numberId?: string; groups?: unknown }
      const groups = cleanGroups(w.groups)
      const media = await this.prisma.socialMedia.findMany({ where: { tenantId: p.tenantId, id: { in: p.mediaIds } }, select: { id: true, fileId: true, mime: true, name: true } })
      const files: BroadcastFile[] = p.mediaIds.flatMap((id) => {
        const m = media.find((x) => x.id === id)
        return m ? [{ fileId: m.fileId, fileName: m.name || 'midia', mime: m.mime }] : []
      })
      const n = w.numberId ? await this.prisma.whatsappNumber.findFirst({ where: { id: w.numberId, tenantId: p.tenantId, deletedAt: null } }) : null
      const ok = !!n && groups.length > 0 && (files.length > 0 || !!p.caption.trim())
      const b = await this.prisma.whatsappBroadcast.create({
        data: {
          tenantId: p.tenantId,
          numberId: n?.id ?? w.numberId ?? p.tenantId,
          name: `Postagem: ${p.title}`.slice(0, 120),
          text: p.caption,
          files: files as unknown as Prisma.InputJsonValue,
          groups: groups as unknown as Prisma.InputJsonValue,
          runs: [now],
          nextRunAt: ok ? now : null,
          gapMin: GAP_DEFAULT.min,
          gapMax: GAP_DEFAULT.max,
          status: ok ? 'ATIVO' : 'CANCELADO',
          postId: p.id,
          createdById: p.approvedById,
          createdByName: p.approvedByName ?? p.createdByName,
        },
      })
      await this.prisma.socialPost.update({ where: { id: p.id }, data: { whatsappSendId: b.id } })
      if (!ok) this.logger.warn(`Postagem "${p.title}": envio pelo WhatsApp não programado (número excluído, sem grupos ou sem material).`)
    }
  }
}
