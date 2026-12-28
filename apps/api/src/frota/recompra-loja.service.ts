import { randomInt } from 'node:crypto'
import { BadRequestException, Body, Controller, ForbiddenException, Get, Injectable, Logger, NotFoundException, type OnApplicationBootstrap, type OnModuleDestroy, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common'
import { ApiPropertyOptional, ApiTags } from '@nestjs/swagger'
import { IsArray, IsBoolean, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min, ValidateIf } from 'class-validator'
import { AuditService } from '../audit/audit.service'
import { CurrentUser, ReqContext, type RequestCtx } from '../common/decorators'
import { can } from '../common/permissions'
import type { AuthUser } from '../common/types'
import { PrismaService } from '../prisma/prisma.service'
import { sendWindowOpen } from '../prospeccao/envio'
import { SettingsService } from '../settings/settings.service'
import { ChatService } from '../whatsapp/chat.service'
import { isOpen } from '../whatsapp/envio'
import { cleanRecompraLoja, dueReminders, isMarketplace, learnCycles, lineOf, type Purchase, RECOMPRA_LOJA_DEFAULTS, type RecompraLojaConfig, repurchaseMessage } from './recompra-loja'

const KEY = 'recompra_loja'
const LABEL = 'Aviso de recompra (loja)'
const TICK_MS = 60_000
/** Recalcula os avisos (pedidos novos) a cada hora. */
const REFRESH_MS = 3_600_000

/**
 * Pós-Vendas › Recompra (loja): pelo histórico de compras da loja virtual (Magazord, sem marketplaces), aprende o ciclo
 * de troca de cada linha e avisa o cliente pelo WhatsApp quando chega a época, um por vez, com intervalo sorteado.
 */
@Injectable()
export class RecompraLojaService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger('RecompraLoja')
  private timer: NodeJS.Timeout | null = null
  private running = false
  private readonly refreshed = new Map<string, number>()
  private readonly nextAt = new Map<string, number>()

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly chat: ChatService,
    private readonly audit: AuditService,
  ) {}

  onApplicationBootstrap() {
    this.timer = setInterval(() => void this.tick(), TICK_MS)
    this.timer.unref()
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer)
  }

  private assertCan(user: AuthUser, action: 'view' | 'edit') {
    if (!can(user.permissions, user.role.isSystem, 'pos_vendas', action)) throw new ForbiddenException('Você não tem permissão para o Pós-Vendas.')
  }

  async config(tenantId: string) {
    return cleanRecompraLoja(await this.settings.get<Partial<RecompraLojaConfig>>(tenantId, KEY, RECOMPRA_LOJA_DEFAULTS))
  }

  /** Compras da loja (pedidos pagos, com lead, fora dos marketplaces) dos últimos 2 anos, por linha. */
  private async purchases(tenantId: string, cfg: RecompraLojaConfig): Promise<Purchase[]> {
    const orders = await this.prisma.ecommerceOrder.findMany({
      where: { tenantId, statusGroup: 'pago', leadId: { not: null }, orderedAt: { gte: new Date(Date.now() - 730 * 86_400_000) } },
      select: { id: true, leadId: true, orderedAt: true, channel: true, items: { select: { name: true } } },
      take: 50_000,
    })
    const out: Purchase[] = []
    for (const o of orders) {
      if (isMarketplace(o.channel)) continue
      const seen = new Set<string>()
      for (const it of o.items) {
        const line = lineOf(it.name, cfg.lines)
        if (!line || seen.has(line)) continue
        seen.add(line)
        out.push({ leadId: o.leadId!, line, at: o.orderedAt, orderId: o.id, item: it.name })
      }
    }
    return out
  }

  /** Recalcula os ciclos e grava os avisos que venceram (um por compra). */
  async refresh(tenantId: string) {
    const cfg = await this.config(tenantId)
    const buys = await this.purchases(tenantId, cfg)
    const cycles = learnCycles(buys, cfg.lines)
    const due = dueReminders(buys, cycles, cfg.daysBefore)
    if (due.length) await this.prisma.repurchaseNotice.createMany({ data: due.map((d) => ({ tenantId, leadId: d.leadId, line: d.line, orderId: d.orderId, lastAt: d.lastAt, item: d.item.slice(0, 200), dueAt: d.dueAt })), skipDuplicates: true })
    // Comprou a mesma linha de novo depois: o aviso da compra anterior não sai mais.
    const latest = new Map<string, string>()
    for (const b of [...buys].sort((a, c) => a.at.getTime() - c.at.getTime())) latest.set(`${b.leadId}|${b.line}`, b.orderId)
    const pending = await this.prisma.repurchaseNotice.findMany({ where: { tenantId, status: 'PENDENTE' }, select: { id: true, leadId: true, line: true, orderId: true } })
    const stale = pending.filter((p) => latest.get(`${p.leadId}|${p.line}`) && latest.get(`${p.leadId}|${p.line}`) !== p.orderId).map((p) => p.id)
    if (stale.length) await this.prisma.repurchaseNotice.updateMany({ where: { id: { in: stale } }, data: { status: 'IGNORADO', error: 'O cliente comprou de novo.' } })
    this.refreshed.set(tenantId, Date.now())
    return { cycles, purchases: buys.length }
  }

  async overview(user: AuthUser) {
    this.assertCan(user, 'view')
    const cfg = await this.config(user.tenantId)
    const { cycles, purchases } = await this.refresh(user.tenantId)
    const rows = await this.prisma.repurchaseNotice.findMany({ where: { tenantId: user.tenantId }, orderBy: [{ status: 'desc' }, { dueAt: 'asc' }], take: 500 })
    const leads = await this.prisma.lead.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.leadId))] } }, select: { id: true, name: true, phone: true } })
    const lineLabel = new Map(cfg.lines.map((l) => [l.key, l.label]))
    return {
      config: cfg,
      cycles,
      purchases,
      notices: rows.map((r) => {
        const l = leads.find((x) => x.id === r.leadId)
        return { id: r.id, leadId: r.leadId, name: l?.name ?? null, phone: l?.phone ?? null, line: lineLabel.get(r.line) ?? r.line, item: r.item, lastAt: r.lastAt, dueAt: r.dueAt, status: r.status, sentAt: r.sentAt, error: r.error }
      }),
    }
  }

  async saveConfig(user: AuthUser, ctx: RequestCtx, raw: Partial<RecompraLojaConfig>) {
    this.assertCan(user, 'edit')
    const cfg = cleanRecompraLoja(raw, await this.config(user.tenantId))
    if (cfg.enabled && !cfg.numberId) throw new BadRequestException('Escolha o número de WhatsApp que envia os avisos.')
    if (cfg.numberId && !(await this.prisma.whatsappNumber.count({ where: { id: cfg.numberId, tenantId: user.tenantId, deletedAt: null } }))) throw new BadRequestException('Número de WhatsApp inválido.')
    await this.settings.set(user.tenantId, KEY, cfg)
    await this.audit.byUser(user, ctx, 'recompra_loja.config', 'settings', KEY, { automatico: cfg.enabled, diasAntes: cfg.daysBefore, linhas: cfg.lines.length })
    return cfg
  }

  async ignore(user: AuthUser, id: string) {
    this.assertCan(user, 'edit')
    const r = await this.prisma.repurchaseNotice.updateMany({ where: { id, tenantId: user.tenantId, status: { in: ['PENDENTE', 'FALHOU'] } }, data: { status: 'IGNORADO' } })
    if (!r.count) throw new NotFoundException('Aviso não encontrado (ou já enviado).')
    return { ok: true }
  }

  async tick(now = new Date()) {
    if (this.running) return
    this.running = true
    try {
      const rows = await this.prisma.tenantSetting.findMany({ where: { key: KEY }, select: { tenantId: true } })
      for (const { tenantId } of rows) await this.sendDue(tenantId, now).catch((e: unknown) => this.logger.warn(`Recompra (loja) ${tenantId}: ${(e as Error).message}`))
    } finally {
      this.running = false
    }
  }

  /** Um aviso por rodada, no horário comercial, com o intervalo sorteado entre um envio e outro. */
  private async sendDue(tenantId: string, now: Date) {
    const cfg = await this.config(tenantId)
    if (!cfg.enabled || !cfg.numberId) return
    if (Date.now() - (this.refreshed.get(tenantId) ?? 0) > REFRESH_MS) await this.refresh(tenantId)
    const hours = (await this.chat.rules(tenantId)).businessHours
    if (!sendWindowOpen(hours.enabled, isOpen(hours, now), now)) return
    if (now.getTime() < (this.nextAt.get(tenantId) ?? 0)) return
    const n = await this.prisma.whatsappNumber.findFirst({ where: { id: cfg.numberId, tenantId, deletedAt: null } })
    if (n?.status !== 'CONECTADO') return
    const r = await this.prisma.repurchaseNotice.findFirst({ where: { tenantId, status: 'PENDENTE', dueAt: { lte: new Date(now.getTime() + cfg.daysBefore * 86_400_000) } }, orderBy: { dueAt: 'asc' } })
    if (!r) return
    const lead = await this.prisma.lead.findFirst({ where: { id: r.leadId, tenantId, deletedAt: null, anonymizedAt: null }, select: { id: true, name: true, phone: true } })
    if (!lead?.phone) {
      await this.prisma.repurchaseNotice.update({ where: { id: r.id }, data: { status: 'FALHOU', error: 'Cliente sem WhatsApp no cadastro.' } })
      return
    }
    const company = (await this.settings.branding(tenantId).catch(() => null))?.shortName || 'nossa loja'
    const claimed = await this.prisma.repurchaseNotice.updateMany({ where: { id: r.id, status: 'PENDENTE' }, data: { status: 'ENVIADO', sentAt: now, numberId: n.id } })
    if (!claimed.count) return
    try {
      const sent = await this.chat.sendAutomatic(n, lead.phone, repurchaseMessage(cfg.template, { name: lead.name, company, lastAt: r.lastAt, item: r.item }), LABEL, { leadId: lead.id, recordId: null, name: lead.name })
      if (!sent) {
        await this.prisma.repurchaseNotice.update({ where: { id: r.id }, data: { status: 'PENDENTE', sentAt: null } })
        this.nextAt.set(tenantId, now.getTime() + 2 * 60_000)
        return
      }
      await this.prisma.leadEvent.create({ data: { tenantId, leadId: lead.id, type: 'recompra', title: `Aviso de recompra enviado: ${r.item}` } }).catch(() => undefined)
    } catch (e) {
      await this.prisma.repurchaseNotice.update({ where: { id: r.id }, data: { status: 'FALHOU', error: (e as Error).message.slice(0, 300) } })
    }
    const gap = (cfg.gapMin + (cfg.gapMax - cfg.gapMin) * (randomInt(0, 1_000_000) / 1_000_000)) * 60_000
    this.nextAt.set(tenantId, now.getTime() + gap)
  }
}

class LineDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(30) key?: string
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(60) label?: string
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @IsString({ each: true }) @MaxLength(40, { each: true }) keywords?: string[]
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsInt() @Min(7) @Max(730) defaultDays?: number | null
}

class ConfigDto {
  @ApiPropertyOptional() @IsOptional() @IsBoolean() enabled?: boolean
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() numberId?: string | null
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(60) daysBefore?: number
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000) template?: string
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(120) gapMin?: number
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(120) gapMax?: number
  @ApiPropertyOptional({ type: [LineDto] }) @IsOptional() @IsArray() lines?: LineDto[]
}

@ApiTags('Pós-Vendas')
@Controller('recompra-loja')
export class RecompraLojaController {
  constructor(private readonly svc: RecompraLojaService) {}

  @Get()
  overview(@CurrentUser() user: AuthUser) {
    return this.svc.overview(user)
  }

  @Put('config')
  save(@CurrentUser() user: AuthUser, @Body() dto: ConfigDto, @ReqContext() ctx: RequestCtx) {
    return this.svc.saveConfig(user, ctx, dto as Partial<RecompraLojaConfig>)
  }

  @Post(':id/ignorar')
  ignore(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.ignore(user, id)
  }
}
