import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common'
import { ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger'
import { Throttle } from '@nestjs/throttler'
import { Type } from 'class-transformer'
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsObject, IsOptional, IsString, IsUUID, Length, Max, MaxLength, Min, ValidateIf } from 'class-validator'
import { CurrentUser, ReqContext, type RequestCtx } from '../common/decorators'
import type { AuthUser } from '../common/types'
import { AutomacoesService } from './automacoes.service'

class CreateDto {
  @ApiProperty() @IsString() @Length(2, 120) name!: string
}

/** Gatilho e passos são conferidos em detalhe por src/automacoes/fluxo.ts (cleanTrigger/cleanSteps). */
class AutomationDto {
  @ApiProperty() @IsString() @Length(2, 120) name!: string
  @ApiPropertyOptional() @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(500) description?: string | null
  @ApiProperty() @IsObject() trigger!: Record<string, unknown>
  @ApiProperty() @IsArray() steps!: unknown[]
  @ApiProperty() @IsIn(['nunca', 'apos_terminar']) reentry!: 'nunca' | 'apos_terminar'
  @ApiProperty() @IsBoolean() exitOnPurchase!: boolean
  @ApiPropertyOptional() @IsOptional() @IsBoolean() exitOnReply?: boolean
  /** Cupom criado à mão na Magazord ({cupom}); o CRM não cria cupons. */
  @ApiPropertyOptional() @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(40) coupon?: string | null
  /** Desconto em % ({desconto}). */
  @ApiPropertyOptional() @IsOptional() @ValidateIf((_, v) => v !== null) @Type(() => Number) @IsInt() @Min(1) @Max(90) discount?: number | null
}

class ActiveDto {
  @ApiProperty() @IsBoolean() active!: boolean
}

class EnrollDto {
  @ApiProperty() @IsUUID() segmentId!: string
}

class GapDto {
  @Type(() => Number) @IsInt() @Min(1) @Max(60) min!: number
  @Type(() => Number) @IsInt() @Min(1) @Max(120) max!: number
  /** Horas mínimas entre dois WhatsApps automáticos para o mesmo cliente, somando todos os fluxos (0 = sem limite). */
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(720) porCliente?: number
  /** Regras próprias por número: [{ numberId, min, max }] em segundos (validadas no serviço). */
  @IsOptional() @IsArray() @ArrayMaxSize(50) numeros?: unknown[]
}

@ApiTags('Automações')
@Controller('automacoes')
export class AutomacoesController {
  constructor(private readonly automacoes: AutomacoesService) {}

  @Get()
  list(@CurrentUser() user: AuthUser) {
    return this.automacoes.list(user)
  }

  @Post()
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateDto, @ReqContext() ctx: RequestCtx) {
    return this.automacoes.create(user, dto.name, ctx)
  }

  /** Cria o fluxo do modelo pronto (desligado, para conferir os textos e ligar). */
  @Post('modelo/:modelo')
  fromPreset(@CurrentUser() user: AuthUser, @Param('modelo') modelo: string, @ReqContext() ctx: RequestCtx) {
    return this.automacoes.fromPreset(user, modelo, ctx)
  }

  /** Intervalo aleatório (min–max minutos) entre as mensagens automáticas de WhatsApp de um mesmo número. */
  @Get('whatsapp-intervalo')
  gap(@CurrentUser() user: AuthUser) {
    return this.automacoes.gapView(user)
  }

  @Put('whatsapp-intervalo')
  saveGap(@CurrentUser() user: AuthUser, @Body() dto: GapDto, @ReqContext() ctx: RequestCtx) {
    return this.automacoes.saveGap(user, dto, ctx)
  }

  @Get('opcoes')
  options(@CurrentUser() user: AuthUser) {
    return this.automacoes.options(user)
  }

  @Get('lead/:leadId')
  forLead(@CurrentUser() user: AuthUser, @Param('leadId', ParseUUIDPipe) leadId: string) {
    return this.automacoes.forLead(user, leadId)
  }

  @Get(':id')
  get(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.automacoes.get(user, id)
  }

  @Put(':id')
  save(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AutomationDto, @ReqContext() ctx: RequestCtx) {
    return this.automacoes.save(user, id, dto, ctx)
  }

  @Post(':id/situacao')
  @HttpCode(200)
  active(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ActiveDto, @ReqContext() ctx: RequestCtx) {
    return this.automacoes.setActive(user, id, dto.active, ctx)
  }

  @Post(':id/duplicar')
  duplicate(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ReqContext() ctx: RequestCtx) {
    return this.automacoes.duplicate(user, id, ctx)
  }

  @Delete(':id')
  @HttpCode(200)
  async remove(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ReqContext() ctx: RequestCtx) {
    await this.automacoes.remove(user, id, ctx)
    return { ok: true }
  }

  @Post(':id/inscrever')
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  enroll(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: EnrollDto, @ReqContext() ctx: RequestCtx) {
    return this.automacoes.enrollSegment(user, id, dto.segmentId, ctx)
  }

  @Get(':id/relatorio')
  report(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.automacoes.report(user, id)
  }

  @Get(':id/execucoes/:runId')
  logs(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('runId', ParseUUIDPipe) runId: string) {
    return this.automacoes.runLogs(user, id, runId)
  }

  @Post(':id/execucoes/:runId/remover')
  @HttpCode(200)
  removeRun(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('runId', ParseUUIDPipe) runId: string, @ReqContext() ctx: RequestCtx) {
    return this.automacoes.removeRun(user, id, runId, ctx)
  }
}
