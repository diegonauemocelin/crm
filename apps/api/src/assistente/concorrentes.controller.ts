import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common'
import { ApiTags } from '@nestjs/swagger'
import { Throttle } from '@nestjs/throttler'
import { Transform } from 'class-transformer'
import { IsBoolean, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength } from 'class-validator'
import { CurrentUser, RequirePermission } from '../common/decorators'
import type { AuthUser } from '../common/types'
import { ConcorrentesService } from './concorrentes.service'

class AddCompetitorDto {
  @IsString() @MinLength(3) @MaxLength(1000) link!: string
}

class LinkDto {
  @IsString() @MinLength(3) @MaxLength(1000) concorrente!: string
  @IsString() @MinLength(3) @MaxLength(1000) meu!: string
}

class PasteItemsDto {
  @IsString() @MinLength(3) @MaxLength(60_000) links!: string
}

class ItemsQueryDto {
  @IsOptional() @IsString() @MaxLength(80) busca?: string
  @IsOptional() @IsUUID() loja?: string
  @IsOptional() @Transform(({ value }) => value === true || value === 'true' || value === '1') @IsBoolean() acompanhados?: boolean
  @IsOptional() @Transform(({ value }) => Number(value)) @IsInt() @Min(1) @Max(500) pagina?: number
}

class FollowDto {
  @IsBoolean() ativo!: boolean
}

/** Marketplaces › Concorrentes: lojas do Mercado Livre e a comparação de preço pelo código de referência. */
@ApiTags('Marketplaces')
@Controller('marketplaces/concorrentes')
export class ConcorrentesController {
  constructor(private readonly svc: ConcorrentesService) {}

  @Get()
  @RequirePermission('marketplaces', 'view')
  view(@CurrentUser() user: AuthUser) {
    return this.svc.view(user.tenantId)
  }

  @Post()
  @HttpCode(200)
  @RequirePermission('marketplaces', 'edit')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  add(@CurrentUser() user: AuthUser, @Body() dto: AddCompetitorDto) {
    return this.svc.add(user, dto.link)
  }

  /** Anúncios dos concorrentes (lidos ou colados), com busca por código de referência, nome ou MLB. */
  @Get('anuncios')
  @RequirePermission('marketplaces', 'view')
  items(@CurrentUser() user: AuthUser, @Query() q: ItemsQueryDto) {
    return this.svc.listItems(user.tenantId, q)
  }

  /** Cola vários links de anúncios do concorrente (um por linha): ficam acompanhados. */
  @Post('anuncios')
  @HttpCode(200)
  @RequirePermission('marketplaces', 'edit')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  addItems(@CurrentUser() user: AuthUser, @Body() dto: PasteItemsDto) {
    return this.svc.addItems(user, dto.links)
  }

  @Put('anuncios/:id/acompanhar')
  @RequirePermission('marketplaces', 'edit')
  follow(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: FollowDto) {
    return this.svc.follow(user.tenantId, id, dto.ativo)
  }

  /** Liga à mão um anúncio do concorrente a um anúncio da loja (mesma peça, outro código). */
  @Post('vincular')
  @HttpCode(200)
  @RequirePermission('marketplaces', 'edit')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  link(@CurrentUser() user: AuthUser, @Body() dto: LinkDto) {
    return this.svc.link(user, dto.concorrente, dto.meu)
  }

  @Delete('vinculo/:itemId')
  @RequirePermission('marketplaces', 'edit')
  unlink(@CurrentUser() user: AuthUser, @Param('itemId') itemId: string) {
    return this.svc.unlink(user.tenantId, itemId.slice(0, 30))
  }

  @Post(':id/atualizar')
  @HttpCode(200)
  @RequirePermission('marketplaces', 'edit')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  refresh(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.refresh(user.tenantId, id)
  }

  @Delete(':id')
  @RequirePermission('marketplaces', 'edit')
  remove(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.remove(user.tenantId, id)
  }
}
