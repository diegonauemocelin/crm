import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common'
import { ApiTags } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import { IsBoolean, IsIn, IsInt, IsNumber, IsOptional, IsString, IsUUID, Max, MaxLength, Min, ValidateIf } from 'class-validator'
import { CurrentUser, ReqContext, type RequestCtx } from '../common/decorators'
import type { AuthUser } from '../common/types'
import { FrotaService } from './frota.service'

class MachineDto {
  @IsString() @MaxLength(60) brand!: string
  @IsString() @MaxLength(80) model!: string
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(60) serial?: string | null
  @IsOptional() @ValidateIf((_, v) => v !== null) @Type(() => Number) @IsInt() year?: number | null
  @IsOptional() @ValidateIf((_, v) => v !== null) @Type(() => Number) @IsNumber() hoursPerDay?: number | null
  @IsOptional() @ValidateIf((_, v) => v !== null) @Type(() => Number) @IsInt() @Min(0) @Max(500_000) hourMeter?: number | null
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(500) notes?: string | null
}

class ReminderDto {
  @IsString() @MaxLength(120) item!: string
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(60) sku?: string | null
  @IsOptional() @ValidateIf((_, v) => v !== null) @Type(() => Number) @IsInt() intervalHours?: number | null
  @IsOptional() @ValidateIf((_, v) => v !== null) @Type(() => Number) @IsInt() intervalDays?: number | null
  @IsOptional() @IsString() @MaxLength(40) lastDoneAt?: string
  @IsOptional() @IsBoolean() active?: boolean
}

class DoneDto {
  @IsOptional() @IsString() @MaxLength(40) date?: string
}

class SendDto {
  @IsUUID() numberId!: string
  @IsOptional() @IsString() @MaxLength(1500) text?: string
}

class RecompraConfigDto {
  @IsOptional() @IsBoolean() enabled?: boolean
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() numberId?: string | null
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(60) daysBefore?: number
  @IsOptional() @IsString() @MaxLength(1000) template?: string
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(120) gapMin?: number
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(120) gapMax?: number
}

class DueQuery {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(365) days?: number
  @IsOptional() @IsIn(['ATRASADO', 'PROXIMO', 'EM_DIA', 'NAO_ENVIADO']) status?: string
  @IsOptional() @IsString() @MaxLength(80) search?: string
}

/** Frota do cliente (máquinas e lembretes) e os avisos de recompra (Pós-Vendas). */
@ApiTags('frota')
@Controller('frota')
export class FrotaController {
  constructor(private readonly frota: FrotaService) {}

  @Get('conversa/:id')
  ofConversation(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.frota.ofConversation(user, id)
  }

  @Post('conversa/:id/maquinas')
  createFromConversation(@CurrentUser() user: AuthUser, @ReqContext() ctx: RequestCtx, @Param('id', ParseUUIDPipe) id: string, @Body() dto: MachineDto) {
    return this.frota.createFromConversation(user, ctx, id, { ...dto })
  }

  @Get('marcas')
  brands(@CurrentUser() user: AuthUser) {
    return this.frota.brands(user)
  }

  /** Cliente de revenda (tipo de cliente do último atendimento): a tela esconde a frota. */
  @Get('leads/:leadId/revenda')
  reseller(@CurrentUser() user: AuthUser, @Param('leadId', ParseUUIDPipe) leadId: string) {
    return this.frota.reseller(user, leadId)
  }

  @Get('leads/:leadId/maquinas')
  list(@CurrentUser() user: AuthUser, @Param('leadId', ParseUUIDPipe) leadId: string) {
    return this.frota.list(user, leadId)
  }

  @Post('leads/:leadId/maquinas')
  create(@CurrentUser() user: AuthUser, @ReqContext() ctx: RequestCtx, @Param('leadId', ParseUUIDPipe) leadId: string, @Body() dto: MachineDto) {
    return this.frota.create(user, ctx, leadId, { ...dto })
  }

  @Put('maquinas/:id')
  update(@CurrentUser() user: AuthUser, @ReqContext() ctx: RequestCtx, @Param('id', ParseUUIDPipe) id: string, @Body() dto: MachineDto) {
    return this.frota.update(user, ctx, id, { ...dto })
  }

  @Delete('maquinas/:id')
  remove(@CurrentUser() user: AuthUser, @ReqContext() ctx: RequestCtx, @Param('id', ParseUUIDPipe) id: string) {
    return this.frota.remove(user, ctx, id)
  }

  @Post('maquinas/:id/lembretes')
  addReminder(@CurrentUser() user: AuthUser, @ReqContext() ctx: RequestCtx, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReminderDto) {
    return this.frota.addReminder(user, ctx, id, { ...dto })
  }

  @Put('lembretes/:id')
  updateReminder(@CurrentUser() user: AuthUser, @ReqContext() ctx: RequestCtx, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReminderDto) {
    return this.frota.updateReminder(user, ctx, id, { ...dto })
  }

  @Post('lembretes/:id/feito')
  done(@CurrentUser() user: AuthUser, @ReqContext() ctx: RequestCtx, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DoneDto) {
    return this.frota.done(user, ctx, id, dto.date)
  }

  @Delete('lembretes/:id')
  removeReminder(@CurrentUser() user: AuthUser, @ReqContext() ctx: RequestCtx, @Param('id', ParseUUIDPipe) id: string) {
    return this.frota.removeReminder(user, ctx, id)
  }

  @Get('recompra')
  due(@CurrentUser() user: AuthUser, @Query() q: DueQuery) {
    return this.frota.due(user, q)
  }

  @Get('recompra/numeros')
  numbers(@CurrentUser() user: AuthUser) {
    return this.frota.numbers(user)
  }

  @Get('recompra/config')
  getConfig(@CurrentUser() user: AuthUser) {
    return this.frota.getConfig(user)
  }

  @Put('recompra/config')
  saveConfig(@CurrentUser() user: AuthUser, @ReqContext() ctx: RequestCtx, @Body() dto: RecompraConfigDto) {
    return this.frota.saveConfig(user, ctx, dto)
  }

  @Get('recompra/:id/mensagem')
  preview(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.frota.preview(user, id)
  }

  @Post('recompra/:id/enviar')
  send(@CurrentUser() user: AuthUser, @ReqContext() ctx: RequestCtx, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SendDto) {
    return this.frota.send(user, ctx, id, dto)
  }
}
