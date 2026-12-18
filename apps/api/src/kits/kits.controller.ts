import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Put, Query, Res } from '@nestjs/common'
import { ApiTags } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import { ArrayMaxSize, IsArray, IsIn, IsInt, IsNumber, IsOptional, IsString, IsUUID, Max, MaxLength, Min, ValidateNested } from 'class-validator'
import type { Response } from 'express'
import { CurrentUser, ReqContext, type RequestCtx } from '../common/decorators'
import type { AuthUser } from '../common/types'
import { KitsPublishService } from './kits-publish.service'
import { KitsService } from './kits.service'

class KitItemDto {
  @IsString() @MaxLength(80) code!: string
  @Type(() => Number) @IsInt() @Min(1) @Max(999) quantity!: number
}

class KitCreateDto {
  @IsString() @MaxLength(160) name!: string
  @IsArray() @ArrayMaxSize(30) @ValidateNested({ each: true }) @Type(() => KitItemDto) items!: KitItemDto[]
  @IsOptional() @IsNumber() @Min(0) @Max(90) discountPct?: number | null
  @IsOptional() @IsArray() @IsIn(['MAGAZORD', 'SHOPIFY'], { each: true }) stores?: string[]
}

class KitUpdateDto {
  @IsOptional() @IsString() @MaxLength(160) name?: string
  @IsOptional() @IsArray() @ArrayMaxSize(30) @ValidateNested({ each: true }) @Type(() => KitItemDto) items?: KitItemDto[]
  @IsOptional() @IsNumber() @Min(0) @Max(90) discountPct?: number | null
  @IsOptional() @IsArray() @IsIn(['MAGAZORD', 'SHOPIFY'], { each: true }) stores?: string[]
  @IsOptional() @IsString() @MaxLength(160) title?: string | null
  @IsOptional() @IsString() @MaxLength(8000) description?: string | null
  @IsOptional() @IsString() @MaxLength(160) titleEs?: string | null
  @IsOptional() @IsString() @MaxLength(8000) descriptionEs?: string | null
  @IsOptional() @IsIn(['SUGERIDO', 'APROVADO', 'DESCARTADO']) status?: 'SUGERIDO' | 'APROVADO' | 'DESCARTADO'
}

class BulkDto {
  @IsArray() @ArrayMaxSize(500) @IsUUID('all', { each: true }) ids!: string[]
  @IsIn(['APROVADO', 'DESCARTADO']) status!: 'APROVADO' | 'DESCARTADO'
  @IsOptional() @IsArray() @IsIn(['MAGAZORD', 'SHOPIFY'], { each: true }) stores?: string[]
}

class ListQuery {
  @IsOptional() @IsIn(['SUGERIDO', 'APROVADO', 'DESCARTADO']) status?: string
  @IsOptional() @IsIn(['COMPRADOS_JUNTOS', 'FILTROS', 'MANUTENCAO', 'REVISAO_MOTOR', 'REPARO_BOMBA', 'MANUAL']) kind?: string
  @IsOptional() @IsString() @MaxLength(60) brand?: string
  @IsOptional() @IsString() @MaxLength(100) search?: string
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(10_000) page?: number
}

class TierDto {
  @Type(() => Number) @IsInt() @Min(2) @Max(50) minItems!: number
  @Type(() => Number) @IsNumber() @Min(0) @Max(90) pct!: number
}
class TiersDto {
  @IsArray() @ArrayMaxSize(20) @ValidateNested({ each: true }) @Type(() => TierDto) tiers!: TierDto[]
}

class PublishConfigDto {
  @IsOptional() @Type(() => Number) @IsInt() marcaId?: number | null
  @IsOptional() @IsArray() @ArrayMaxSize(10) categoriaIds?: number[]
  @IsOptional() @Type(() => Number) @IsInt() derivacaoId?: number | null
  @IsOptional() @Type(() => Number) @IsInt() derivacaoItemId?: number | null
  @IsOptional() @IsString() @MaxLength(60) derivacaoValor?: string
  @IsOptional() @Type(() => Number) @IsInt() tabelaPrecoId?: number | null
  @IsOptional() ativo?: boolean
  @IsOptional() @IsString() @MaxLength(10) codePrefix?: string
  @IsOptional() auto?: boolean
}

/** Kits e Combos: sugestões, montagem, aprovação, desconto progressivo, compre junto, listas e cadastro nas lojas. */
@ApiTags('Kits e Combos')
@Controller('kits')
export class KitsController {
  constructor(
    private readonly kits: KitsService,
    private readonly publish: KitsPublishService,
  ) {}

  @Get('resumo')
  overview(@CurrentUser() user: AuthUser) {
    return this.kits.overview(user)
  }

  @Post('analisar')
  analyze(@CurrentUser() user: AuthUser) {
    return this.kits.startAnalysis(user)
  }

  @Get('analise')
  analysis(@CurrentUser() user: AuthUser) {
    return this.kits.analysisState(user)
  }

  @Get('catalogo')
  catalog(@CurrentUser() user: AuthUser, @Query('q') q = '') {
    return this.kits.catalogSearch(user, String(q))
  }

  @Get('compre-junto')
  complements(@CurrentUser() user: AuthUser, @Query('codigo') code = '') {
    return this.kits.complementsOf(user, String(code).slice(0, 80))
  }

  @Get('descontos')
  async tiers(@CurrentUser() user: AuthUser) {
    this.kits.assertCan(user, 'view')
    return this.kits.tiers(user.tenantId)
  }

  @Put('descontos')
  saveTiers(@CurrentUser() user: AuthUser, @Body() d: TiersDto, @ReqContext() ctx: RequestCtx) {
    return this.kits.saveTiers(user, d.tiers, ctx)
  }

  @Get('listas/:tipo')
  async exportList(@CurrentUser() user: AuthUser, @Param('tipo') tipo: string, @Res() res: Response) {
    const f = await this.kits.exportList(user, tipo === 'compre-junto' ? 'compre-junto' : 'kits')
    res.setHeader('Content-Type', 'text/csv; charset=utf-8')
    res.setHeader('Content-Disposition', `attachment; filename="${f.fileName}"`)
    res.send(f.content)
  }

  @Get('publicacao')
  panel(@CurrentUser() user: AuthUser) {
    return this.publish.panel(user)
  }

  @Put('publicacao/config')
  savePublishConfig(@CurrentUser() user: AuthUser, @Body() d: PublishConfigDto, @ReqContext() ctx: RequestCtx) {
    return this.publish.saveConfig(user, d, ctx)
  }

  @Get('publicacao/magazord')
  magazordOptions(@CurrentUser() user: AuthUser, @Query('marca') marca?: string, @Query('categoria') categoria?: string) {
    return this.publish.magazordOptions(user, { marca: marca?.slice(0, 60), categoria: categoria?.slice(0, 60) })
  }

  @Post('publicacao/cadastrar')
  publishAll(@CurrentUser() user: AuthUser, @ReqContext() ctx: RequestCtx) {
    return this.publish.publishNow(user, null, ctx)
  }

  @Post('lote')
  bulk(@CurrentUser() user: AuthUser, @Body() d: BulkDto, @ReqContext() ctx: RequestCtx) {
    return this.kits.bulk(user, d.ids, d.status, d.stores, ctx)
  }

  @Get()
  list(@CurrentUser() user: AuthUser, @Query() q: ListQuery) {
    return this.kits.list(user, q)
  }

  @Post()
  create(@CurrentUser() user: AuthUser, @Body() d: KitCreateDto, @ReqContext() ctx: RequestCtx) {
    return this.kits.create(user, d, ctx)
  }

  @Get(':id')
  get(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.kits.get(user, id)
  }

  @Patch(':id')
  update(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() d: KitUpdateDto, @ReqContext() ctx: RequestCtx) {
    return this.kits.update(user, id, d, ctx)
  }

  @Delete(':id')
  remove(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ReqContext() ctx: RequestCtx) {
    return this.kits.remove(user, id, ctx)
  }

  @Post(':id/capa')
  cover(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.kits.buildCover(user, id)
  }

  @Post(':id/textos')
  texts(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.publish.writeTexts(user, id)
  }

  @Post(':id/cadastrar')
  publishOne(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ReqContext() ctx: RequestCtx) {
    return this.publish.publishNow(user, id, ctx)
  }
}
