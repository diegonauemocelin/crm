import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Res, UploadedFile, UseInterceptors } from '@nestjs/common'
import { FileInterceptor } from '@nestjs/platform-express'
import { ApiPropertyOptional, ApiTags } from '@nestjs/swagger'
import { SkipThrottle, Throttle } from '@nestjs/throttler'
import { Type } from 'class-transformer'
import { IsArray, IsInt, IsNumber, IsObject, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateIf, ValidateNested } from 'class-validator'
import type { Response } from 'express'
import { CurrentUser, Public, ReqContext, type RequestCtx } from '../common/decorators'
import type { AuthUser } from '../common/types'
import { MlTarifarioService } from './ml-tarifario.service'

class ServicesDto {
  @IsOptional() @IsString() @MaxLength(60) BARATA?: string
  @IsOptional() @IsString() @MaxLength(60) RAPIDA?: string
}

class MlTariffConfigDto {
  @ApiPropertyOptional() @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() unitId?: string | null
  @ApiPropertyOptional() @IsOptional() @IsArray() @IsUUID('all', { each: true }) carrierIds?: string[]
  /** CEPs por região: { "SC-INT": ["89201090", ...] }. */
  @ApiPropertyOptional() @IsOptional() @IsObject() ceps?: Record<string, string[]>
  @ApiPropertyOptional() @IsOptional() @ValidateIf((_, v) => v !== null) @IsInt() @Min(1) @Max(1000) cubage?: number | null
  @ApiPropertyOptional() @IsOptional() @ValidateNested() @Type(() => ServicesDto) services?: ServicesDto
}

class SimulateDto {
  @Matches(/^\d{5}-?\d{3}$/) cep!: string
  @Type(() => Number) @IsNumber() @Min(0.01) @Max(100_000) weightKg!: number
  @Type(() => Number) @IsNumber() @Min(1) @Max(1000) length!: number
  @Type(() => Number) @IsNumber() @Min(1) @Max(1000) width!: number
  @Type(() => Number) @IsNumber() @Min(1) @Max(1000) height!: number
  @Type(() => Number) @IsNumber() @Min(0.01) @Max(100_000_000) value!: number
}

/**
 * Tarifário do Mercado Envios 1 gerado pelas tabelas de frete: configuração, geração, planilha, envio ao Mercado Livre,
 * situação do envio e simulação. O aviso do Mercado Livre (callback) é público, com o segredo da empresa no endereço.
 */
@ApiTags('Fretes')
@Controller('fretes/ml-tarifario')
export class MlTarifarioController {
  constructor(private readonly svc: MlTarifarioService) {}

  @Get()
  view(@CurrentUser() user: AuthUser) {
    return this.svc.view(user)
  }

  @Put('config')
  save(@CurrentUser() user: AuthUser, @Body() dto: MlTariffConfigDto, @ReqContext() ctx: RequestCtx) {
    return this.svc.saveConfig(user, dto, ctx)
  }

  @Post('gerar')
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  generate(@CurrentUser() user: AuthUser, @ReqContext() ctx: RequestCtx) {
    return this.svc.generate(user, ctx)
  }

  @Post('modelo')
  @HttpCode(200)
  @UseInterceptors(FileInterceptor('arquivo', { limits: { fileSize: 8 * 1024 * 1024 } }))
  template(@CurrentUser() user: AuthUser, @UploadedFile() file: Express.Multer.File | undefined, @ReqContext() ctx: RequestCtx) {
    return this.svc.uploadTemplate(user, file, ctx)
  }

  @Get('planilha/:modo')
  async download(@CurrentUser() user: AuthUser, @Param('modo') modo: string, @Res() res: Response) {
    const f = await this.svc.download(user, MlTarifarioService.modeOf(modo))
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Content-Disposition', `attachment; filename="${f.name}"`)
    res.send(f.content)
  }

  @Post('enviar/:modo')
  @HttpCode(200)
  @Throttle({ default: { limit: 6, ttl: 60_000 } })
  send(@CurrentUser() user: AuthUser, @Param('modo') modo: string, @ReqContext() ctx: RequestCtx) {
    return this.svc.send(user, MlTarifarioService.modeOf(modo), ctx)
  }

  @Post('situacao/:recurso')
  @HttpCode(200)
  refresh(@CurrentUser() user: AuthUser, @Param('recurso', ParseUUIDPipe) recurso: string) {
    return this.svc.refresh(user, recurso)
  }

  @Post('simular')
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  simulate(@CurrentUser() user: AuthUser, @Body() dto: SimulateDto) {
    return this.svc.simulate(user, dto)
  }
}

/** Aviso do Mercado Livre quando o tarifário é processado (publicado ou com erro): webhook, sem sessão nem CSRF; o segredo da empresa vai no endereço. */
@ApiTags('Fretes')
@Controller('webhooks/ml-tarifario')
export class MlTarifarioWebhookController {
  constructor(private readonly svc: MlTarifarioService) {}

  @Public()
  @SkipThrottle()
  @Post(':tenant/:token')
  @HttpCode(200)
  notify(@Param('tenant', ParseUUIDPipe) tenant: string, @Param('token') token: string, @Body() body: unknown) {
    if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return { ok: false }
    return this.svc.notify(tenant, token, body)
  }
}
