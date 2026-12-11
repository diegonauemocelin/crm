import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common'
import { FileInterceptor } from '@nestjs/platform-express'
import type { Response } from 'express'
import { ApiTags } from '@nestjs/swagger'
import { Throttle } from '@nestjs/throttler'
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsISO8601, IsOptional, IsString, IsUUID, MaxLength, Max, Min, ValidateIf } from 'class-validator'
import { CurrentUser, ReqContext, type RequestCtx } from '../common/decorators'
import type { AuthUser } from '../common/types'
import { ReativacaoService } from './reativacao.service'

const KINDS = ['CONSUMIDOR', 'REVENDA', 'OUTRO']
const STATUSES = ['SEM_TELEFONE', 'NAO_ENVIADO', 'ENVIADO', 'RESPONDEU', 'PRE_VENDA', 'PERDEU', 'VENDEU']

class ImportDto {
  @IsOptional() @IsUUID() listId?: string
  @IsOptional() @IsString() @MaxLength(80) name?: string
  @IsOptional() @IsIn(KINDS) kind?: string
}

class ListDto {
  @IsOptional() @IsString() @MaxLength(80) name?: string
  @IsOptional() @IsIn(KINDS) kind?: string
}

class MembersQuery {
  @IsOptional() @IsUUID() lista?: string
  @IsOptional() @IsIn(STATUSES) situacao?: string
  @IsOptional() @IsString() @MaxLength(120) vendedor?: string
  @IsOptional() @IsString() @MaxLength(100) busca?: string
}

class LimitsDto {
  @IsInt() @Min(1) @Max(100) porDia!: number
  @IsInt() @Min(2) @Max(60) min!: number
  @IsInt() @Min(2) @Max(120) max!: number
}

class PhoneDto {
  @IsString() @MaxLength(40) phone!: string
}

class SendDto {
  @IsString() @MaxLength(1000) text!: string
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() imageId?: string | null
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(120) fileName?: string | null
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() numberId?: string | null
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsISO8601() startAt?: string | null
  @IsOptional() @IsBoolean() optOutLine?: boolean
  @IsOptional() @IsArray() @ArrayMaxSize(7) @IsIn(STATUSES, { each: true }) statuses?: string[]
  @IsOptional() @IsArray() @ArrayMaxSize(5000) @IsUUID('all', { each: true }) memberIds?: string[]
}

class FlowDto {
  @IsUUID() automationId!: string
  @IsOptional() @IsArray() @ArrayMaxSize(7) @IsIn(STATUSES, { each: true }) statuses?: string[]
}

/** Reativação de clientes adormecidos: listas, envio pelo WhatsApp do vendedor, fluxos e painel. */
@ApiTags('Reativação de clientes')
@Controller('reativacao')
export class ReativacaoController {
  constructor(private readonly svc: ReativacaoService) {}

  @Get()
  overview(@CurrentUser() user: AuthUser) {
    return this.svc.overview(user)
  }

  @Get('limites')
  limits(@CurrentUser() user: AuthUser) {
    return this.svc.limits(user.tenantId)
  }

  @Put('limites')
  saveLimits(@CurrentUser() user: AuthUser, @Body() dto: LimitsDto, @ReqContext() ctx: RequestCtx) {
    return this.svc.saveLimits(user, dto, ctx)
  }

  @Get('clientes')
  members(@CurrentUser() user: AuthUser, @Query() q: MembersQuery) {
    return this.svc.members(user, { listId: q.lista, status: q.situacao, seller: q.vendedor, search: q.busca })
  }

  @Post('importar')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }))
  importSheet(@CurrentUser() user: AuthUser, @Body() dto: ImportDto, @UploadedFile() file: Express.Multer.File | undefined, @ReqContext() ctx: RequestCtx) {
    return this.svc.importSheet(user, dto, file, ctx)
  }

  @Patch('listas/:id')
  renameList(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ListDto) {
    return this.svc.renameList(user, id, dto)
  }

  @Delete('listas/:id')
  @HttpCode(200)
  deleteList(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ReqContext() ctx: RequestCtx) {
    return this.svc.deleteList(user, id, ctx)
  }

  @Put('clientes/:id/telefone')
  setPhone(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: PhoneDto) {
    return this.svc.setPhone(user, id, dto.phone)
  }

  @Get('listas/:id/envios')
  sends(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.sends(user, id)
  }

  @Post('anexo')
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 64 * 1024 * 1024 } }))
  uploadAttachment(@CurrentUser() user: AuthUser, @UploadedFile() file: Express.Multer.File | undefined) {
    return this.svc.uploadAttachment(user, file)
  }

  @Get('listas/:id/exportar')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  async exportList(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ReqContext() ctx: RequestCtx, @Res() res: Response) {
    const f = await this.svc.exportList(user, id, ctx)
    res.setHeader('Content-Type', 'text/csv; charset=utf-8')
    res.setHeader('Content-Disposition', `attachment; filename="${f.fileName}"`)
    res.send(f.content)
  }

  @Post('listas/:id/envios')
  createSend(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SendDto, @ReqContext() ctx: RequestCtx) {
    return this.svc.createSend(user, id, dto, ctx)
  }

  @Get('envios/:id')
  sendItems(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.sendItems(user, id)
  }

  @Post('envios/:id/pausar')
  @HttpCode(200)
  pause(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ReqContext() ctx: RequestCtx) {
    return this.svc.setSendStatus(user, id, 'PAUSADO', ctx)
  }

  @Post('envios/:id/retomar')
  @HttpCode(200)
  resume(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ReqContext() ctx: RequestCtx) {
    return this.svc.setSendStatus(user, id, 'FILA', ctx)
  }

  @Post('envios/:id/cancelar')
  @HttpCode(200)
  cancel(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ReqContext() ctx: RequestCtx) {
    return this.svc.setSendStatus(user, id, 'CANCELADO', ctx)
  }

  @Post('listas/:id/fluxo')
  @HttpCode(200)
  enrollFlow(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: FlowDto, @ReqContext() ctx: RequestCtx) {
    return this.svc.enrollFlow(user, id, dto.automationId, dto.statuses, ctx)
  }
}
