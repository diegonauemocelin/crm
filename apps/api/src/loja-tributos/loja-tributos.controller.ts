import { Body, Controller, ForbiddenException, Get, Put, Res } from '@nestjs/common'
import { ApiTags } from '@nestjs/swagger'
import { SkipThrottle } from '@nestjs/throttler'
import { IsBoolean, IsNumber, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator'
import type { Response } from 'express'
import { AuditService } from '../audit/audit.service'
import { CurrentUser, Public, ReqContext, type RequestCtx } from '../common/decorators'
import { can } from '../common/permissions'
import type { AuthUser } from '../common/types'
import { TenantService } from '../prisma/prisma.module'
import { SettingsService } from '../settings/settings.service'
import { cleanTributos, splitTaxes, TRIBUTOS_KEY, tributosLive, tributosScript } from './tributos'

class TributosDto {
  @IsOptional() @IsBoolean() ativo?: boolean
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) inicio?: string
  @IsOptional() @IsNumber() @Min(0) @Max(50) cbs?: number
  @IsOptional() @IsNumber() @Min(0) @Max(50) ibs?: number
  @IsOptional() @IsNumber() @Min(0) @Max(50) icms?: number
  @IsOptional() @IsString() @MaxLength(600) texto?: string
  @IsOptional() @IsString() @MaxLength(120) aviso?: string
}

/**
 * Transparência dos tributos na loja virtual (Magazord): configuração no CRM e o arquivo que o script colado na loja
 * carrega (público). O arquivo só liga na data de início, pela data do CRM.
 */
@ApiTags('Loja virtual')
@Controller('loja')
export class LojaTributosController {
  constructor(
    private readonly settings: SettingsService,
    private readonly tenants: TenantService,
    private readonly audit: AuditService,
  ) {}

  private async cfg(tenantId: string) {
    return cleanTributos(await this.settings.get<Record<string, unknown>>(tenantId, TRIBUTOS_KEY, {}))
  }

  @Get('tributos')
  async get(@CurrentUser() user: AuthUser) {
    if (!can(user.permissions, user.role.isSystem, 'catalogo', 'view')) throw new ForbiddenException('Você não tem permissão para a loja virtual.')
    const c = await this.cfg(user.tenantId)
    return { config: c, live: tributosLive(c, new Date()), exemplo: { preco: 1000, ...splitTaxes(1000, c.cbs, c.ibs, c.icms) } }
  }

  @Put('tributos')
  async save(@CurrentUser() user: AuthUser, @Body() d: TributosDto, @ReqContext() ctx: RequestCtx) {
    if (!can(user.permissions, user.role.isSystem, 'catalogo', 'edit')) throw new ForbiddenException('Você não tem permissão para alterar a loja virtual.')
    const c = cleanTributos({ ...(await this.cfg(user.tenantId)), ...d })
    await this.settings.set(user.tenantId, TRIBUTOS_KEY, c as unknown as object)
    await this.audit.byUser(user, ctx, 'loja.tributos.alterados', 'settings', TRIBUTOS_KEY, { ...c })
    return { config: c, live: tributosLive(c, new Date()), exemplo: { preco: 1000, ...splitTaxes(1000, c.cbs, c.ibs, c.icms) } }
  }

  /** Arquivo carregado pela loja (script colado na Magazord). Cache curto: na virada da data liga em até 5 minutos. */
  @Public()
  @SkipThrottle()
  @Get('tributos.js')
  async script(@Res({ passthrough: true }) res: Response) {
    const c = await this.cfg(await this.tenants.defaultId())
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8')
    res.setHeader('Cache-Control', 'public, max-age=300')
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin')
    return tributosScript(c, tributosLive(c, new Date()))
  }
}
