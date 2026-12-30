import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common'
import { ApiPropertyOptional, ApiTags } from '@nestjs/swagger'
import { IsBoolean, IsIn, IsOptional } from 'class-validator'
import { CurrentUser, ReqContext, type RequestCtx } from '../common/decorators'
import type { AuthUser } from '../common/types'
import { SeoAutoService } from './seo-automatico.service'

class AutoConfigDto {
  @ApiPropertyOptional({ enum: ['enviar', 'revisar'] }) @IsOptional() @IsIn(['enviar', 'revisar']) mode?: string
  @ApiPropertyOptional() @IsOptional() @IsBoolean() searchKeywords?: boolean
  @ApiPropertyOptional() @IsOptional() @IsBoolean() resend?: boolean
  @ApiPropertyOptional() @IsOptional() @IsBoolean() includeNew?: boolean
}

class AutoStartDto {
  @ApiPropertyOptional() @IsOptional() @IsBoolean() redo?: boolean
  @ApiPropertyOptional({ enum: ['enviar', 'revisar'] }) @IsOptional() @IsIn(['enviar', 'revisar']) mode?: string
}

/** SEO automático: aplicar em todos os produtos (só meta-description e descrição resumida) e conferência diária. */
@ApiTags('SEO do e-commerce')
@Controller('seo-ecommerce/automatico')
export class SeoAutoController {
  constructor(private readonly auto: SeoAutoService) {}

  @Get()
  view(@CurrentUser() user: AuthUser) {
    return this.auto.view(user)
  }

  @Put('config')
  save(@CurrentUser() user: AuthUser, @Body() dto: AutoConfigDto, @ReqContext() ctx: RequestCtx) {
    return this.auto.saveConfig(user, { ...dto }, ctx)
  }

  @Get('previa')
  preview(@CurrentUser() user: AuthUser, @Query('refazer') redo?: string) {
    return this.auto.preview(user, redo === '1' || redo === 'true')
  }

  @Post('aplicar')
  @HttpCode(200)
  start(@CurrentUser() user: AuthUser, @Body() dto: AutoStartDto, @ReqContext() ctx: RequestCtx) {
    return this.auto.start(user, dto, ctx)
  }

  @Post('parar')
  @HttpCode(200)
  stop(@CurrentUser() user: AuthUser, @ReqContext() ctx: RequestCtx) {
    return this.auto.stop(user, ctx)
  }

  @Post('continuar')
  @HttpCode(200)
  resume(@CurrentUser() user: AuthUser) {
    return this.auto.resume(user)
  }

  @Post('conferir')
  @HttpCode(200)
  check(@CurrentUser() user: AuthUser, @ReqContext() ctx: RequestCtx) {
    return this.auto.checkNow(user, ctx)
  }

  @Post('alterados/:id/reenviar')
  @HttpCode(200)
  resend(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ReqContext() ctx: RequestCtx) {
    return this.auto.resend(user, id, ctx)
  }

  @Post('alterados/:id/aceitar')
  @HttpCode(200)
  accept(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ReqContext() ctx: RequestCtx) {
    return this.auto.accept(user, id, ctx)
  }
}
