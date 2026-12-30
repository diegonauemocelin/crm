import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common'
import { ApiPropertyOptional, ApiTags } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, MaxLength, Min } from 'class-validator'
import { CurrentUser, ReqContext, type RequestCtx } from '../common/decorators'
import type { AuthUser } from '../common/types'
import { DescricaoBlocosService } from './descricao-blocos.service'

class BlocosListQuery {
  @ApiPropertyOptional() @IsOptional() @IsIn(['PREVIA', 'GRAVADA', 'FORA_DO_PADRAO', 'DESFEITA', 'ERRO']) status?: string
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) busca?: string
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) pagina?: number
}

class BlocosGenerateDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) busca?: string
  @ApiPropertyOptional() @IsOptional() @IsBoolean() incluirGravadas?: boolean
}

class BlocosIdsDto {
  @ApiPropertyOptional() @IsOptional() @IsArray() @ArrayMaxSize(5000) @IsUUID('all', { each: true }) ids?: string[]
  @ApiPropertyOptional() @IsOptional() @IsBoolean() todos?: boolean
}

class BlocosConfigDto {
  @ApiPropertyOptional() @IsOptional() @IsBoolean() aplicarEmNovos?: boolean
  @ApiPropertyOptional() @IsOptional() @IsBoolean() regravarForaDoPadrao?: boolean
}

/** SEO do e-commerce › Descrição em blocos: prévia, aprovação, gravação na Magazord, desfazer e conferência diária. */
@ApiTags('SEO do e-commerce')
@Controller('seo-ecommerce/descricao-blocos')
export class DescricaoBlocosController {
  constructor(private readonly blocos: DescricaoBlocosService) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Query() q: BlocosListQuery) {
    return this.blocos.list(user, { status: q.status, search: q.busca, page: q.pagina })
  }

  @Post('gerar')
  @HttpCode(200)
  generate(@CurrentUser() user: AuthUser, @Body() dto: BlocosGenerateDto) {
    return this.blocos.generate(user, { search: dto.busca, redoWritten: dto.incluirGravadas })
  }

  @Post('aprovar')
  @HttpCode(200)
  approve(@CurrentUser() user: AuthUser, @Body() dto: BlocosIdsDto, @ReqContext() ctx: RequestCtx) {
    return this.blocos.approve(user, { ids: dto.ids, all: dto.todos }, ctx)
  }

  @Post('desfazer')
  @HttpCode(200)
  undo(@CurrentUser() user: AuthUser, @Body() dto: BlocosIdsDto, @ReqContext() ctx: RequestCtx) {
    return this.blocos.undo(user, { ids: dto.ids, all: dto.todos }, ctx)
  }

  @Post('conferir')
  @HttpCode(200)
  check(@CurrentUser() user: AuthUser) {
    return this.blocos.checkNow(user)
  }

  @Post('parar')
  @HttpCode(200)
  stop(@CurrentUser() user: AuthUser) {
    return this.blocos.stop(user)
  }

  @Put('config')
  config(@CurrentUser() user: AuthUser, @Body() dto: BlocosConfigDto, @ReqContext() ctx: RequestCtx) {
    return this.blocos.saveConfig(user, { autoNew: dto.aplicarEmNovos, regravarForaDoPadrao: dto.regravarForaDoPadrao }, ctx)
  }

  @Get(':id')
  get(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.blocos.get(user, id)
  }
}
