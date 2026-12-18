import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query, Res, UploadedFiles, UseInterceptors } from '@nestjs/common'
import { FilesInterceptor } from '@nestjs/platform-express'
import { ApiTags } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsNumber, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator'
import type { Response } from 'express'
import { CurrentUser, ReqContext, type RequestCtx } from '../common/decorators'
import type { AuthUser } from '../common/types'
import { EtiquetasService } from './etiquetas.service'

class LabelListQuery {
  @IsOptional() @IsIn(['RASCUNHO', 'PREPOSTADO', 'ETIQUETA', 'CANCELADA', 'ERRO']) situacao?: string
  @IsOptional() @IsString() @MaxLength(60) busca?: string
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(10_000) pagina?: number
}

class LabelUpdateDto {
  @IsArray() @ArrayMaxSize(500) @IsUUID('all', { each: true }) ids!: string[]
  @IsOptional() @IsString() @MaxLength(10) service?: string | null
  @IsOptional() @IsNumber() @Min(0.001) @Max(30) weightKg?: number | null
  @IsOptional() @IsInt() @Min(1) @Max(200) lengthCm?: number | null
  @IsOptional() @IsInt() @Min(1) @Max(200) widthCm?: number | null
  @IsOptional() @IsInt() @Min(1) @Max(200) heightCm?: number | null
  @IsOptional() @IsBoolean() useDelivery?: boolean
}

class LabelIdsDto {
  @IsArray() @ArrayMaxSize(100) @IsUUID('all', { each: true }) ids!: string[]
}

/** Etiquetas dos Correios (pré-postagem do contrato) pelo XML da NF-e. */
@ApiTags('Fretes')
@Controller('fretes/etiquetas')
export class EtiquetasController {
  constructor(private readonly labels: EtiquetasService) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Query() q: LabelListQuery) {
    return this.labels.list(user, { status: q.situacao, search: q.busca, page: q.pagina })
  }

  @Post('xml')
  @UseInterceptors(FilesInterceptor('arquivos', 200, { limits: { fileSize: 20 * 1024 * 1024 } }))
  importXml(@CurrentUser() user: AuthUser, @UploadedFiles() files: Express.Multer.File[] = [], @ReqContext() ctx: RequestCtx) {
    return this.labels.importXml(user, files, ctx)
  }

  @Patch()
  update(@CurrentUser() user: AuthUser, @Body() d: LabelUpdateDto) {
    return this.labels.update(user, d.ids, d)
  }

  @Post('gerar')
  generate(@CurrentUser() user: AuthUser, @Body() d: LabelIdsDto, @ReqContext() ctx: RequestCtx) {
    return this.labels.generate(user, d.ids, ctx)
  }

  @Get(':id/pdf')
  async pdf(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const f = await this.labels.pdf(user, id)
    res.setHeader('Content-Type', 'application/pdf')
    res.setHeader('Content-Disposition', `inline; filename="${f.fileName}"`)
    res.send(f.content)
  }

  @Delete(':id')
  cancel(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ReqContext() ctx: RequestCtx) {
    return this.labels.cancel(user, id, ctx)
  }
}
