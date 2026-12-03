import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common'
import { ApiTags } from '@nestjs/swagger'
import { Throttle } from '@nestjs/throttler'
import { Transform } from 'class-transformer'
import { IsBoolean, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength, ValidateIf } from 'class-validator'
import { CurrentUser, ReqContext, type RequestCtx, RequirePermission } from '../common/decorators'
import type { AuthUser } from '../common/types'
import { EcommerceConcorrentesService } from './ecommerce-concorrentes.service'

class SiteDto {
  @IsString() @MinLength(4) @MaxLength(300) site!: string
}

class LinksDto {
  @IsString() @MinLength(8) @MaxLength(40_000) links!: string
}

const bool = ({ value }: { value: unknown }) => value === true || value === 'true' || value === '1'

class ItemsQueryDto {
  @IsOptional() @IsString() @MaxLength(80) busca?: string
  @IsOptional() @IsUUID() loja?: string
  @IsOptional() @Transform(bool) @IsBoolean() acompanhados?: boolean
  @IsOptional() @Transform(bool) @IsBoolean() comparados?: boolean
  @IsOptional() @Transform(bool) @IsBoolean() estoque?: boolean
  @IsOptional() @Transform(({ value }) => Number(value)) @IsInt() @Min(1) @Max(500) pagina?: number
}

class FollowDto {
  @IsBoolean() ativo!: boolean
}

class LinkSkuDto {
  @ValidateIf((_, v) => v !== null && v !== '') @IsString() @MaxLength(80) sku!: string | null
}

/** Loja Virtual › Concorrentes: sites de outras lojas e o preço dos produtos deles pelo código de referência. */
@ApiTags('E-commerce')
@Controller('ecommerce/concorrentes')
export class EcommerceConcorrentesController {
  constructor(private readonly svc: EcommerceConcorrentesService) {}

  @Get()
  @RequirePermission('concorrentes_ecommerce', 'view')
  view(@CurrentUser() user: AuthUser) {
    return this.svc.view(user.tenantId)
  }

  @Post()
  @HttpCode(200)
  @RequirePermission('concorrentes_ecommerce', 'edit')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  add(@CurrentUser() user: AuthUser, @Body() dto: SiteDto, @ReqContext() ctx: RequestCtx) {
    return this.svc.add(user, dto.site, ctx)
  }

  @Get('produtos')
  @RequirePermission('concorrentes_ecommerce', 'view')
  items(@CurrentUser() user: AuthUser, @Query() q: ItemsQueryDto) {
    return this.svc.items(user.tenantId, q)
  }

  /** Links de produtos colados (um por linha): ficam acompanhados. */
  @Post('produtos')
  @HttpCode(200)
  @RequirePermission('concorrentes_ecommerce', 'edit')
  @Throttle({ default: { limit: 6, ttl: 60_000 } })
  addLinks(@CurrentUser() user: AuthUser, @Body() dto: LinksDto) {
    return this.svc.addLinks(user, dto.links)
  }

  @Put('produtos/:id/acompanhar')
  @RequirePermission('concorrentes_ecommerce', 'edit')
  follow(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: FollowDto) {
    return this.svc.follow(user.tenantId, id, dto.ativo)
  }

  @Put('produtos/:id/ligar')
  @RequirePermission('concorrentes_ecommerce', 'edit')
  link(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: LinkSkuDto) {
    return this.svc.link(user.tenantId, id, dto.sku?.trim() || null)
  }

  @Post(':id/atualizar')
  @HttpCode(200)
  @RequirePermission('concorrentes_ecommerce', 'edit')
  @Throttle({ default: { limit: 6, ttl: 60_000 } })
  refresh(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ReqContext() ctx: RequestCtx) {
    return this.svc.refresh(user, id, ctx)
  }

  @Delete(':id')
  @RequirePermission('concorrentes_ecommerce', 'delete')
  remove(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ReqContext() ctx: RequestCtx) {
    return this.svc.remove(user, id, ctx)
  }
}
