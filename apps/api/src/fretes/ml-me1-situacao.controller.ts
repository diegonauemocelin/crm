import { Body, Controller, Get, HttpCode, Post, Put } from '@nestjs/common'
import { ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger'
import { Throttle } from '@nestjs/throttler'
import { IsBoolean, IsIn, IsOptional, IsString, Matches, MaxLength } from 'class-validator'
import { AuditService } from '../audit/audit.service'
import { CurrentUser, ReqContext, type RequestCtx, RequirePermission } from '../common/decorators'
import type { AuthUser } from '../common/types'
import { MlMe1SituacaoService } from './ml-me1-situacao.service'

class MlMe1SituacaoDto {
  @ApiProperty() @IsBoolean() enabled!: boolean
  @ApiProperty({ description: 'Uma linha por transportadora: "Nome = https://...{rastreio}" ({rastreio}, {nf} ou {chave})' }) @IsString() @MaxLength(8000) links!: string
}

class MlMe1SituacaoTestDto {
  @ApiProperty({ description: 'Número do pedido do Mercado Livre (2000...) ou código do pedido da Magazord' }) @IsString() @Matches(/^[\w.-]{1,40}$/, { message: 'Número do pedido inválido.' }) order!: string
  @ApiProperty({ enum: ['shipped', 'delivered'] }) @IsIn(['shipped', 'delivered']) target!: 'shipped' | 'delivered'
  @ApiPropertyOptional({ description: 'Obrigatório para "delivered" (definitivo no Mercado Livre)' }) @IsOptional() @IsBoolean() confirmDelivered?: boolean
}

/** Configurações › Marketplaces › Conexões: situação no Mercado Livre pelo rastreio dos Fretes (Mercado Envios 1). */
@ApiTags('Marketplaces')
@Controller('marketplaces/mercado-livre/situacao-envio')
export class MlMe1SituacaoController {
  constructor(
    private readonly svc: MlMe1SituacaoService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  @RequirePermission('marketplaces', 'view')
  async get(@CurrentUser() user: AuthUser) {
    const [config, latest] = await Promise.all([this.svc.config(user.tenantId), this.svc.latest(user.tenantId)])
    return { ...config, latest }
  }

  @Put()
  @RequirePermission('marketplaces', 'edit')
  async save(@CurrentUser() user: AuthUser, @Body() dto: MlMe1SituacaoDto, @ReqContext() ctx: RequestCtx) {
    const saved = await this.svc.save(user.tenantId, { enabled: dto.enabled, links: dto.links })
    await this.audit.byUser(user, ctx, 'settings.ml_me1_situacao_updated', 'settings', 'ml_me1_situacao', { ativo: saved.enabled, links: saved.links.length })
    return { ...saved, latest: await this.svc.latest(user.tenantId) }
  }

  /** Testar em 1 pedido: avisa de verdade o Mercado Livre e devolve o envio achado, o corpo enviado e a resposta. */
  @Post('testar')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @RequirePermission('marketplaces', 'edit')
  async test(@CurrentUser() user: AuthUser, @Body() dto: MlMe1SituacaoTestDto, @ReqContext() ctx: RequestCtx) {
    const r = await this.svc.test(user.tenantId, dto.order, dto.target, !!dto.confirmDelivered)
    await this.audit.byUser(user, ctx, 'settings.ml_me1_situacao_test', 'settings', 'ml_me1_situacao', { pedido: dto.order, situacao: dto.target, enviado: r.sent, http: r.steps.map((s) => s.responseStatus).join(',') || null })
    return r
  }
}
