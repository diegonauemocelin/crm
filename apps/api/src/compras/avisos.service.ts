import { Body, Controller, ForbiddenException, Get, Injectable, Post, Put, Query } from '@nestjs/common'
import { ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger'
import { IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator'
import { PerdasService } from '../atendimento/perdas.service'
import { LOSS_CATEGORY_LABEL } from '../atendimento/perdas'
import { can } from '../common/permissions'
import { CurrentUser } from '../common/decorators'
import type { AuthUser } from '../common/types'
import { PrismaService } from '../prisma/prisma.service'
import { SettingsService } from '../settings/settings.service'
import { cleanRupture, DEFAULT_RUPTURE, isHidden, type Resolved, type RuptureConfig, ruptures } from './avisos'

const KEY = 'compras_avisos'
interface Stored {
  rupture?: Partial<RuptureConfig>
  resolved?: Record<string, Resolved>
}

/**
 * Compras › Avisos: produtos em ruptura (vendas da Magazord, todos os canais, inclusive Mercado Livre e site) com a
 * quantidade sugerida, e as pré-vendas perdidas por falta de estoque, preço ou prazo no mês.
 */
@Injectable()
export class ComprasAvisosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly perdas: PerdasService,
  ) {}

  private assertCan(user: AuthUser, action: 'view' | 'edit') {
    if (!can(user.permissions, user.role.isSystem, 'compras', action)) throw new ForbiddenException('Você não tem permissão para o sistema de Compras.')
  }

  private stored(tenantId: string) {
    return this.settings.get<Stored>(tenantId, KEY, {})
  }

  async list(user: AuthUser, month?: string, showResolved = false) {
    this.assertCan(user, 'view')
    const s = await this.stored(user.tenantId)
    const cfg = cleanRupture(s.rupture)
    const resolved = s.resolved ?? {}
    const since = new Date(Date.now() - cfg.windowDays * 86_400_000)
    // Vendas pagas na janela, por SKU e canal (pedidos da Magazord: site, Mercado Livre e outros marketplaces).
    const items = await this.prisma.ecommerceOrderItem.findMany({
      where: { tenantId: user.tenantId, sku: { not: null }, order: { orderedAt: { gte: since }, statusGroup: 'pago' } },
      select: { sku: true, quantity: true, order: { select: { channel: true } } },
    })
    const sold = new Map<string, { qty: number; channels: Record<string, number> }>()
    for (const i of items) {
      const k = i.sku!.trim()
      const cur = sold.get(k) ?? { qty: 0, channels: {} }
      cur.qty += i.quantity
      const ch = i.order.channel || 'Site'
      cur.channels[ch] = (cur.channels[ch] ?? 0) + i.quantity
      sold.set(k, cur)
    }
    const products = sold.size ? await this.prisma.storeProduct.findMany({ where: { tenantId: user.tenantId, active: true, stock: { not: null }, code: { in: [...sold.keys()] } }, select: { code: true, name: true, stock: true } }) : []
    const rup = ruptures(
      products.map((p) => ({ sku: p.code, name: p.name, stock: p.stock ?? 0, sold: sold.get(p.code)?.qty ?? 0, channels: sold.get(p.code)?.channels ?? {} })),
      cfg,
    ).map((r) => ({ ...r, key: `RUPTURA:${r.sku}`, coverDays: Number.isFinite(r.coverDays) ? r.coverDays : null, resolved: resolved[`RUPTURA:${r.sku}`] ?? null }))
    const losses = await this.perdas.purchaseGroups(user.tenantId, month)
    const lossGroups = losses.groups.map((g) => ({ ...g, key: `PERDA:${losses.month}:${g.key}`, label: LOSS_CATEGORY_LABEL[g.category], resolved: resolved[`PERDA:${losses.month}:${g.key}`] ?? null }))
    const visible = <T extends { resolved: Resolved | null }>(l: T[]) => (showResolved ? l : l.filter((x) => !isHidden(x.resolved ?? undefined)))
    return { config: cfg, month: losses.month, ruptures: visible(rup).slice(0, 300), losses: visible(lossGroups), hidden: rup.length + lossGroups.length - visible(rup).length - visible(lossGroups).length }
  }

  async resolve(user: AuthUser, key: string, undo = false) {
    this.assertCan(user, 'edit')
    const s = await this.stored(user.tenantId)
    const resolved = { ...(s.resolved ?? {}) }
    if (undo) delete resolved[key]
    else resolved[key] = { by: user.name.slice(0, 80), at: new Date().toISOString() }
    // Guarda só os recentes (os antigos já voltaram a aparecer).
    const recent = Object.fromEntries(Object.entries(resolved).filter(([, r]) => isHidden(r)).slice(-2000))
    await this.settings.set<Stored>(user.tenantId, KEY, { ...s, resolved: recent })
    return { ok: true }
  }

  async saveConfig(user: AuthUser, d: Partial<RuptureConfig>) {
    this.assertCan(user, 'edit')
    const s = await this.stored(user.tenantId)
    const rupture = cleanRupture({ ...DEFAULT_RUPTURE, ...s.rupture, ...d })
    await this.settings.set<Stored>(user.tenantId, KEY, { ...s, rupture })
    return rupture
  }
}

class ResolveDto {
  @ApiProperty() @IsString() @MaxLength(400) key!: string
  @ApiPropertyOptional() @IsOptional() undo?: boolean
}

class RuptureDto {
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(7) @Max(180) windowDays?: number
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(1000) minSold?: number
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(180) alertDays?: number
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(365) targetDays?: number
}

class ListDto {
  @ApiPropertyOptional() @IsOptional() @Matches(/^\d{4}-\d{2}$/) mes?: string
  @ApiPropertyOptional() @IsOptional() @IsString() resolvidos?: string
}

@ApiTags('Compras')
@Controller('compras/avisos')
export class ComprasAvisosController {
  constructor(private readonly svc: ComprasAvisosService) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Query() q: ListDto) {
    return this.svc.list(user, q.mes, q.resolvidos === 'true')
  }

  @Post('resolver')
  resolve(@CurrentUser() user: AuthUser, @Body() dto: ResolveDto) {
    return this.svc.resolve(user, dto.key, dto.undo === true)
  }

  @Put('ruptura')
  config(@CurrentUser() user: AuthUser, @Body() dto: RuptureDto) {
    return this.svc.saveConfig(user, dto)
  }
}
