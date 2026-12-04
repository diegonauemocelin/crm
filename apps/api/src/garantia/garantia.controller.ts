import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Put, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common'
import { FileInterceptor } from '@nestjs/platform-express'
import { ApiTags } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsNumber, IsObject, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateIf } from 'class-validator'
import type { Response } from 'express'
import { CurrentUser, ReqContext, type RequestCtx } from '../common/decorators'
import type { AuthUser } from '../common/types'
import { KINDS, OUTCOMES, REASONS, STAGES } from './garantia'
import { GarantiaService } from './garantia.service'

class ClaimDto {
  @IsOptional() @IsIn(KINDS) kind?: string
  @IsOptional() @IsIn(REASONS) reason?: string
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(60) orderCode?: string | null
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(60) invoiceNumber?: string | null
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(60) sku?: string | null
  @IsOptional() @IsString() @MaxLength(160) partName?: string
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(60) partBrand?: string | null
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(120) supplier?: string | null
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(160) machine?: string | null
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(10_000) quantity?: number
  @IsOptional() @IsString() @MaxLength(3000) defect?: string
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(10) zip?: string | null
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(3000) notes?: string | null
  @IsOptional() @IsBoolean() notify?: boolean
  @IsOptional() @ValidateIf((_, v) => v !== null && v !== '') @Type(() => Number) @IsNumber() @Min(0) freightValue?: number | null
  @IsOptional() @ValidateIf((_, v) => v !== null && v !== '') @Type(() => Number) @IsNumber() @Min(0) refundValue?: number | null
}

class CreateClaimDto extends ClaimDto {
  @IsOptional() @IsUUID() conversationId?: string
  @IsOptional() @IsString() @MaxLength(160) customerName?: string
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsUUID('all', { each: true }) photoMessageIds?: string[]
}

class MoveDto {
  @IsIn(STAGES) stage!: string
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsIn(OUTCOMES) outcome?: string | null
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(2000) note?: string | null
  @IsOptional() @IsBoolean() notify?: boolean
}

class NoteDto {
  @IsString() @MaxLength(2000) text!: string
}

class ConfigDto {
  @IsOptional() @IsBoolean() notify?: boolean
  @IsOptional() @IsObject() notices?: Record<string, string>
}

class ListQuery {
  @IsOptional() @IsIn(STAGES) stage?: string
  @IsOptional() @IsIn(KINDS) kind?: string
  @IsOptional() @IsString() @MaxLength(80) search?: string
  @IsOptional() @IsIn(['true', 'false']) open?: string
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(10_000) page?: number
}

class ReportQuery {
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) from?: string
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) to?: string
}

/** Garantia e devoluções (permissão "garantia"). */
@ApiTags('garantia')
@Controller('garantia')
export class GarantiaController {
  constructor(private readonly garantia: GarantiaService) {}

  @Get('config')
  getConfig(@CurrentUser() user: AuthUser) {
    return this.garantia.getConfig(user)
  }

  @Put('config')
  saveConfig(@CurrentUser() user: AuthUser, @ReqContext() ctx: RequestCtx, @Body() dto: ConfigDto) {
    return this.garantia.saveConfig(user, ctx, dto as never)
  }

  @Get('relatorio')
  report(@CurrentUser() user: AuthUser, @Query() q: ReportQuery) {
    return this.garantia.report(user, q)
  }

  @Get('conversa/:id')
  fromConversation(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.garantia.fromConversation(user, id)
  }

  @Get()
  list(@CurrentUser() user: AuthUser, @Query() q: ListQuery) {
    return this.garantia.list(user, q)
  }

  @Post()
  create(@CurrentUser() user: AuthUser, @ReqContext() ctx: RequestCtx, @Body() dto: CreateClaimDto) {
    return this.garantia.create(user, ctx, { ...dto })
  }

  @Get(':id')
  get(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.garantia.get(user, id)
  }

  @Put(':id')
  update(@CurrentUser() user: AuthUser, @ReqContext() ctx: RequestCtx, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ClaimDto) {
    return this.garantia.update(user, ctx, id, { ...dto })
  }

  @Post(':id/etapa')
  move(@CurrentUser() user: AuthUser, @ReqContext() ctx: RequestCtx, @Param('id', ParseUUIDPipe) id: string, @Body() dto: MoveDto) {
    return this.garantia.move(user, ctx, id, dto)
  }

  @Post(':id/nota')
  note(@CurrentUser() user: AuthUser, @ReqContext() ctx: RequestCtx, @Param('id', ParseUUIDPipe) id: string, @Body() dto: NoteDto) {
    return this.garantia.note(user, ctx, id, dto.text)
  }

  @Post(':id/avisar')
  resend(@CurrentUser() user: AuthUser, @ReqContext() ctx: RequestCtx, @Param('id', ParseUUIDPipe) id: string) {
    return this.garantia.resend(user, ctx, id)
  }

  @Delete(':id')
  remove(@CurrentUser() user: AuthUser, @ReqContext() ctx: RequestCtx, @Param('id', ParseUUIDPipe) id: string) {
    return this.garantia.remove(user, ctx, id)
  }

  @Post(':id/fotos')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024, files: 1 } }))
  addPhoto(@CurrentUser() user: AuthUser, @ReqContext() ctx: RequestCtx, @Param('id', ParseUUIDPipe) id: string, @UploadedFile() file: Express.Multer.File | undefined) {
    return this.garantia.addPhoto(user, ctx, id, file)
  }

  @Delete(':id/fotos/:fileId')
  removePhoto(@CurrentUser() user: AuthUser, @ReqContext() ctx: RequestCtx, @Param('id', ParseUUIDPipe) id: string, @Param('fileId', ParseUUIDPipe) fileId: string) {
    return this.garantia.removePhoto(user, ctx, id, fileId)
  }

  @Get(':id/fotos/:fileId')
  async photo(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('fileId', ParseUUIDPipe) fileId: string, @Res() res: Response) {
    const p = await this.garantia.photo(user, id, fileId)
    res.setHeader('Content-Type', p.mime)
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox")
    res.setHeader('Content-Disposition', 'inline')
    res.setHeader('Cache-Control', 'private, max-age=3600')
    res.send(p.content)
  }
}
