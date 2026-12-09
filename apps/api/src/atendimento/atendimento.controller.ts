import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, Res } from '@nestjs/common'
import { ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger'
import { Throttle } from '@nestjs/throttler'
import { Type } from 'class-transformer'
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEmail,
  IsIn,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator'
import type { Response } from 'express'
import { CurrentUser, ReqContext, type RequestCtx, RequirePermission } from '../common/decorators'
import { can } from '../common/permissions'
import type { AuthUser } from '../common/types'
import { ServiceKind } from '../generated/prisma/enums'
import { SettingsService } from '../settings/settings.service'
import { AuditService } from '../audit/audit.service'
import { UFS, UF_LIST } from './br'
import { CadastrosService, LOOKUP_TYPES } from './cadastros.service'
import { ImportService } from './import.service'
import { cleanContactCheck, cleanDigest, cleanForwardMessage, cleanNextDay, type ForwardMessage, cleanReactivation, type Reactivation } from './regras'
import { callHoursOf, DEFAULT_ATENDIMENTO, ServiceRecordsService, type RecordFilters } from './service-records.service'

const KINDS = ['PRE_VENDAS', 'POS_VENDAS'] as const
const SALE = ['SIM', 'NAO', 'NEGOCIACAO'] as const
const RETURN = ['SIM', 'NAO', 'PENDENTE'] as const
const FOLLOW = ['PENDENTE', 'CONTATADO', 'ANALISANDO', 'RESOLVIDO', 'VOLTOU_AO_VENDEDOR'] as const

class DiscardDto {
  @IsString() @MaxLength(80) reason!: string
  @IsOptional() @IsString() @MaxLength(200) note?: string
}

class FiltersDto implements RecordFilters {
  @IsIn(KINDS) kind!: ServiceKind
  @IsOptional() @IsString() @MaxLength(120) search?: string
  @IsOptional() @Matches(/^([0-9a-f-]{36}|none)$/) sellerId?: string
  @IsOptional() @Matches(/^([0-9a-f-]{36}|none)$/) unitId?: string
  @IsOptional() @Matches(/^([0-9a-f-]{36}|none)$/) originId?: string
  @IsOptional() @Matches(/^([0-9a-f-]{36}|none)$/) customerTypeId?: string
  @IsOptional() @IsIn([...UF_LIST, 'EX']) state?: string
  @IsOptional() @IsIn(['Norte', 'Nordeste', 'Centro-Oeste', 'Sudeste', 'Sul']) region?: string
  @IsOptional() @IsUUID() brandId?: string
  @IsOptional() @IsUUID() partTypeId?: string
  /** Um ou vários motivos de perda (ids separados por vírgula). */
  @IsOptional() @Matches(/^[0-9a-f-]{36}(,[0-9a-f-]{36}){0,49}$/i) lostReasonId?: string
  @IsOptional() @IsIn(['true', 'false']) forwarded?: 'true' | 'false'
  @IsOptional() @IsIn(RETURN) returnStatus?: (typeof RETURN)[number]
  @IsOptional() @IsIn(SALE) saleStatus?: (typeof SALE)[number]
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) from?: string
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) to?: string
  @IsOptional() @IsIn(['true']) overdue?: 'true'
  @IsOptional() @IsIn(['true']) waiting?: 'true'
  @IsOptional() @IsIn(FOLLOW) followStatus?: (typeof FOLLOW)[number]
  @IsOptional() @IsIn(['true']) followOverdue?: 'true'
  @IsOptional() @IsIn(['true']) postSaleReturned?: 'true'
  @IsOptional() @IsIn(['true']) callDue?: 'true'
  @IsOptional() @IsIn(['ads', 'nao']) adsVia?: 'ads' | 'nao'
}

class ListDto extends FiltersDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page = 1
  @IsOptional() @Type(() => Number) @IsInt() @Min(10) @Max(200) pageSize = 50
  @IsOptional() @IsIn(['leadAt', 'name', 'saleValue', 'createdAt', 'updatedAt']) sort = 'leadAt'
  @IsOptional() @IsIn(['asc', 'desc']) dir: 'asc' | 'desc' = 'desc'
}

class RecordDto {
  @ApiPropertyOptional({ enum: KINDS }) @IsOptional() @IsIn(KINDS) kind?: ServiceKind
  @ApiPropertyOptional() @IsOptional() @IsDateString() leadAt?: string
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 160) name?: string
  @ApiPropertyOptional() @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(40) customerCode?: string | null
  @ApiPropertyOptional() @IsOptional() @ValidateIf((_, v) => v !== null && v !== '') @IsString() @MaxLength(40) phone?: string | null
  @ApiPropertyOptional() @IsOptional() @ValidateIf((_, v) => v !== null && v !== '') @IsEmail({}, { message: 'E-mail inválido.' }) email?: string | null
  @ApiPropertyOptional() @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() sellerId?: string | null
  @ApiPropertyOptional() @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() unitId?: string | null
  @ApiPropertyOptional() @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() originId?: string | null
  @ApiPropertyOptional() @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() customerTypeId?: string | null
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(2, 40) country?: string
  @ApiPropertyOptional() @IsOptional() @ValidateIf((_, v) => v !== null) @IsIn(UF_LIST) state?: string | null
  @ApiPropertyOptional() @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(80) city?: string | null
  @ApiPropertyOptional() @IsOptional() @IsArray() @ArrayMaxSize(20) @IsUUID('all', { each: true }) brandIds?: string[]
  @ApiPropertyOptional() @IsOptional() @IsArray() @ArrayMaxSize(20) @IsUUID('all', { each: true }) partTypeIds?: string[]
  @ApiPropertyOptional() @IsOptional() @IsBoolean() forwarded?: boolean
  @ApiPropertyOptional({ enum: RETURN }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsIn(RETURN) returnStatus?: (typeof RETURN)[number] | null
  @ApiPropertyOptional({ enum: SALE }) @IsOptional() @IsIn(SALE) saleStatus?: (typeof SALE)[number]
  @ApiPropertyOptional() @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() lostReasonId?: string | null
  @ApiPropertyOptional() @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(40) invoiceNumber?: string | null
  @ApiPropertyOptional() @IsOptional() @ValidateIf((_, v) => v !== null) @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(100_000_000) saleValue?: number | null
  @ApiPropertyOptional() @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(5000) notes?: string | null
  @ApiPropertyOptional({ enum: FOLLOW }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsIn(FOLLOW) followStatus?: (typeof FOLLOW)[number] | null
  @ApiPropertyOptional() @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(2000) followNote?: string | null
  @ApiPropertyOptional({ description: 'Em negociação: até quando chamar o cliente' }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsDateString() callDueAt?: string | null
}

class CreateRecordDto extends RecordDto {
  @ApiProperty({ enum: KINDS }) @IsIn(KINDS) declare kind: ServiceKind
  @ApiProperty() @IsString() @Length(1, 160) declare name: string
}

class MoveDto {
  @ApiProperty() @IsArray() @ArrayMaxSize(5000) @IsUUID('all', { each: true }) ids!: string[]
  @ApiProperty({ enum: KINDS }) @IsIn(KINDS) kind!: ServiceKind
}

class CloseDto {
  @ApiProperty() @IsArray() @ArrayMaxSize(5000) @IsUUID('all', { each: true }) ids!: string[]
}

class ImportDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) url?: string
  @ApiPropertyOptional({ description: 'Conteúdo CSV (alternativa ao link)' }) @IsOptional() @IsString() @MaxLength(2 * 1024 * 1024) csv?: string
  @ApiProperty({ enum: KINDS }) @IsIn(KINDS) kind!: ServiceKind
  @ApiProperty() @IsBoolean() dryRun!: boolean
}

class ClearDto {
  @ApiProperty({ description: 'Apagar também os Pós-Vendas' }) @IsBoolean() includePostSale!: boolean
  @ApiProperty() @IsString() @Length(1, 128) password!: string
  @ApiProperty({ description: 'Frase de confirmação' }) @IsString() @MaxLength(60) confirmation!: string
}

class LookupDto {
  @ApiProperty() @IsString() @Length(1, 80) name!: string
}

class LookupUpdateDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 80) name?: string
  @ApiPropertyOptional() @IsOptional() @IsBoolean() active?: boolean
}

class SellerDto {
  @ApiProperty() @IsString() @Length(2, 80) name!: string
  @ApiPropertyOptional() @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() unitId?: string | null
  @ApiPropertyOptional() @IsOptional() @ValidateIf((_, v) => v !== null && v !== '') @IsEmail() email?: string | null
  @ApiPropertyOptional() @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(30) phone?: string | null
  @ApiPropertyOptional({ enum: ['M', 'F'] }) @IsOptional() @ValidateIf((_, v) => v !== null && v !== '') @IsIn(['M', 'F']) gender?: 'M' | 'F' | null
  @ApiPropertyOptional() @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() userId?: string | null
  @ApiPropertyOptional() @IsOptional() @IsBoolean() active?: boolean
}

class UnitDto {
  @ApiProperty() @IsString() @Length(2, 80) name!: string
  @ApiPropertyOptional() @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(80) city?: string | null
  @ApiPropertyOptional() @IsOptional() @ValidateIf((_, v) => v !== null) @IsIn(UF_LIST) state?: string | null
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isHeadquarters?: boolean
  @ApiPropertyOptional() @IsOptional() @IsBoolean() active?: boolean
}

class MergeDto {
  @ApiProperty() @IsUUID() targetId!: string
}

class NextDayMessageDto {
  @ApiProperty() @IsBoolean() enabled!: boolean
  @ApiProperty({ example: '09:00' }) @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, { message: 'Horário inválido (use HH:MM).' }) time!: string
  @ApiProperty() @IsString() @Length(1, 1000) text!: string
  @ApiPropertyOptional() @ValidateIf((_, v) => v !== null) @IsUUID() numberId!: string | null
  @ApiPropertyOptional() @IsOptional() @IsBoolean() onlyForwarded?: boolean
  @ApiPropertyOptional() @IsOptional() @IsArray() @ArrayMaxSize(50) @IsUUID('all', { each: true }) numberIds?: string[]
  @ApiPropertyOptional() @IsOptional() @IsBoolean() withoutChat?: boolean
  @ApiPropertyOptional({ minimum: 1, maximum: 120 }) @IsOptional() @IsInt() @Min(1) @Max(120) gapMin?: number
  @ApiPropertyOptional({ minimum: 1, maximum: 120 }) @IsOptional() @IsInt() @Min(1) @Max(120) gapMax?: number
  @ApiPropertyOptional({ enum: ['NEGOCIACAO', 'SIM', 'NAO'], isArray: true }) @IsOptional() @IsArray() @IsIn(['NEGOCIACAO', 'SIM', 'NAO'], { each: true }) saleStatuses?: ('NEGOCIACAO' | 'SIM' | 'NAO')[]
}

class SellerDigestDto extends NextDayMessageDto {
  @ApiProperty() @IsBoolean() split!: boolean
  @ApiProperty({ description: 'true = todos os vendedores; false = só os de sellerIds' }) @IsBoolean() allSellers!: boolean
  @ApiProperty() @IsArray() @ArrayMaxSize(500) @IsUUID('all', { each: true }) sellerIds!: string[]
}

class ForwardMessageDto {
  @ApiProperty() @IsBoolean() enabled!: boolean
  @ApiProperty({ description: 'Minutos depois do repasse (horário comercial; 0 = na hora)', minimum: 0, maximum: 10080 }) @IsInt() @Min(0) @Max(10080) delayMinutes!: number
  @ApiProperty() @IsString() @Length(1, 1000) text!: string
  @ApiProperty() @IsArray() @ArrayMaxSize(50) @IsUUID('all', { each: true }) numberIds!: string[]
  @ApiPropertyOptional() @IsOptional() @IsBoolean() withoutChat?: boolean
  @ApiPropertyOptional() @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() numberId?: string | null
  @ApiPropertyOptional({ minimum: 1, maximum: 120 }) @IsOptional() @IsInt() @Min(1) @Max(120) gapMin?: number
  @ApiPropertyOptional({ minimum: 1, maximum: 120 }) @IsOptional() @IsInt() @Min(1) @Max(120) gapMax?: number
  /** Quando foi ligada (só leitura: o servidor mantém o valor gravado). */
  @ApiPropertyOptional() @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() since?: string | null
}

class ReactivationStepDto {
  @ApiProperty() @IsBoolean() enabled!: boolean
  @ApiProperty({ minimum: 1, maximum: 1095, description: 'Dias depois do resultado' }) @IsInt() @Min(1) @Max(1095) days!: number
  @ApiProperty() @IsString() @Length(1, 1000) text!: string
  /** Texto por tipo de cliente (id do tipo -> texto); vazio usa o texto padrão. Limpo no serviço (cleanByType). */
  @ApiPropertyOptional({ description: 'Texto por tipo de cliente' }) @IsOptional() @IsObject() byType?: Record<string, string>
}

class ReactivationDto {
  @ApiProperty() @IsBoolean() enabled!: boolean
  @ApiProperty() @ValidateIf((_, v) => v !== null) @IsUUID() numberId!: string | null
  @ApiPropertyOptional({ minimum: 1, maximum: 120 }) @IsOptional() @IsInt() @Min(1) @Max(120) gapMin?: number
  @ApiPropertyOptional({ minimum: 1, maximum: 120 }) @IsOptional() @IsInt() @Min(1) @Max(120) gapMax?: number
  /** Quando foi ligada (só leitura: o servidor mantém o valor gravado). */
  @ApiPropertyOptional() @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() since?: string | null
  @ApiProperty({ type: [ReactivationStepDto], description: 'Sem venda' }) @IsArray() @ArrayMaxSize(3) @ValidateNested({ each: true }) @Type(() => ReactivationStepDto) lost!: ReactivationStepDto[]
  @ApiProperty({ type: [ReactivationStepDto], description: 'Comprou (recompra)' }) @IsArray() @ArrayMaxSize(3) @ValidateNested({ each: true }) @Type(() => ReactivationStepDto) sold!: ReactivationStepDto[]
}

class AlertSettingsDto {
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1) @Max(720) alertHours!: number
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(1440) newRecordMinutes?: number
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(720) postSaleHours?: number
  @ApiPropertyOptional() @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() postSaleOwnerId?: string | null
  @ApiPropertyOptional({ description: 'unidade -> vendedor responsável pelo pós-venda' }) @IsOptional() @IsObject() postSaleOwnerByUnit?: Record<string, string>
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(720) callHours?: number
  @ApiPropertyOptional({ type: NextDayMessageDto }) @IsOptional() @ValidateNested() @Type(() => NextDayMessageDto) nextDayMessage?: NextDayMessageDto
  @ApiPropertyOptional({ type: SellerDigestDto }) @IsOptional() @ValidateNested() @Type(() => SellerDigestDto) sellerDigest?: SellerDigestDto
  @ApiPropertyOptional({ type: ForwardMessageDto }) @IsOptional() @ValidateNested() @Type(() => ForwardMessageDto) forwardMessage?: ForwardMessageDto
  @ApiPropertyOptional({ type: ForwardMessageDto, description: 'Pergunta se o vendedor já entrou em contato' }) @IsOptional() @ValidateNested() @Type(() => ForwardMessageDto) contactCheck?: ForwardMessageDto
  @ApiPropertyOptional({ type: ReactivationDto, description: 'Chamar o cliente de novo depois que a pré-venda fechou' }) @IsOptional() @ValidateNested() @Type(() => ReactivationDto) reactivation?: ReactivationDto
  @ApiPropertyOptional({ description: 'Motivos de perda que não geram pós-venda (e finalizam o chat)' }) @IsOptional() @IsArray() @ArrayMaxSize(100) @IsUUID('all', { each: true }) noPostSaleReasonIds?: string[]
}

class DigestDto {
  @Matches(/^\d{4}-\d{2}-\d{2}$/) data!: string
}

function csvCell(v: unknown) {
  const s = v === null || v === undefined ? '' : String(v)
  // Prefixo contra injeção de fórmula no Excel (=, +, -, @).
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s
  return /[;"\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

const fmtDate = (d: Date | null) => (d ? new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo' }).format(d) : '')
const fmtMoney = (n: unknown) => (n === null || n === undefined ? '' : Number(n).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }))
const LABEL = { SIM: 'Sim', NAO: 'Não', PENDENTE: 'Pendente', NEGOCIACAO: 'Em negociação' } as Record<string, string>


class InvoiceQueryDto {
  @IsIn(['PRE_VENDAS', 'POS_VENDAS']) tipo!: 'PRE_VENDAS' | 'POS_VENDAS'
  @Matches(/^[\d./ -]{1,20}$/) numero!: string
  @IsOptional() @IsUUID() unidade?: string
}

@ApiTags('Atendimentos (Pré/Pós-Vendas)')
@Controller('atendimentos')
export class AtendimentoController {
  constructor(
    private readonly records: ServiceRecordsService,
    private readonly imports: ImportService,
  ) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Query() q: ListDto) {
    const { page, pageSize, sort, dir, ...filters } = q
    return this.records.list(user, filters, page, pageSize, sort, dir)
  }

  @Get('dashboard')
  dashboard(@CurrentUser() user: AuthUser, @Query() q: FiltersDto) {
    return this.records.dashboard(user, q)
  }

  @Get('alertas')
  alerts(@CurrentUser() user: AuthUser) {
    return this.records.alerts(user)
  }

  /** Resumo do dia por vendedor: clientes repassados a cada um, para copiar ou conferir o envio automático. */
  @Get('resumo-vendedores')
  sellerDigest(@CurrentUser() user: AuthUser, @Query() q: DigestDto) {
    return this.records.sellerDigest(user, q.data)
  }

  @Get('exportar')
  async export(@CurrentUser() user: AuthUser, @Query() q: FiltersDto, @Res() res: Response) {
    const { rows, names } = await this.records.exportRows(user, q)
    const n = (id: string | null) => (id ? (names.get(id) ?? '') : '')
    const header = [
      'Data do lead', 'Nome', 'Código do cliente', 'Telefone', 'E-mail', 'Unidade', 'Vendedor', 'Origem', 'Tipo de cliente', 'País', 'Estado', 'Cidade',
      'Marca da máquina', 'Tipo de peça', 'Repassou ao vendedor', 'Vendedor retornou', 'Venda realizada', 'Motivo da perda', 'Nota fiscal', 'Valor da venda', 'Observações', 'Google Ads (campanha)', 'Página de entrada (LP / site)', 'Entrou por (formulário / botão)',
    ]
    const lines = rows.map((r) =>
      [
        fmtDate(r.leadAt), r.name, r.customerCode, r.phone, r.email, n(r.unitId), n(r.sellerId), n(r.originId), n(r.customerTypeId), r.country,
        r.state ? UFS[r.state as keyof typeof UFS]?.name ?? r.state : '', r.city, r.brandIds.map(n).join(', '), r.partTypeIds.map(n).join(', '),
        r.forwarded ? 'Sim' : 'Não', r.returnStatus ? LABEL[r.returnStatus] : '', LABEL[r.saleStatus], n(r.lostReasonId), r.invoiceNumber, fmtMoney(r.saleValue), r.notes, r.adsLabel, r.entryPage, r.entryChannel,
      ]
        .map(csvCell)
        .join(';'),
    )
    const name = `${q.kind === 'PRE_VENDAS' ? 'pre-vendas' : 'pos-vendas'}-${new Date().toISOString().slice(0, 10)}.csv`
    res.setHeader('Content-Type', 'text/csv; charset=utf-8')
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`)
    // BOM: o Excel em português abre com acentos corretos e separa as colunas pelo ";".
    res.send('﻿' + [header.join(';'), ...lines].join('\r\n'))
  }

  /** Limpeza para recomeçar do zero com a importação da planilha (só administrador). */
  @Get('limpeza')
  clearPreview(@CurrentUser() user: AuthUser) {
    return this.imports.clearPreview(user)
  }

  @Post('limpeza')
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  clearAll(@CurrentUser() user: AuthUser, @Body() dto: ClearDto, @ReqContext() ctx: RequestCtx) {
    return this.imports.clearAll(user, dto, ctx)
  }

  /** NF-e importada (XML) pelo número: valor e peças, para o atendimento com venda. */
  @Get('nota')
  invoice(@CurrentUser() user: AuthUser, @Query() q: InvoiceQueryDto) {
    return this.records.invoicePreview(user, q.tipo, q.numero, q.unidade ?? null)
  }

  @Get(':id/pecas')
  purchases(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.records.purchases(user, id)
  }

  @Get(':id')
  get(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.records.get(user, id)
  }

  /** Conversa do WhatsApp com o cliente, só leitura. */
  @Get(':id/conversa')
  conversation(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.records.conversation(user, id)
  }

  @Get(':id/historico')
  history(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.records.history(user, id)
  }

  @Post()
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateRecordDto, @ReqContext() ctx: RequestCtx) {
    return this.records.create(user, dto, ctx)
  }

  @Patch(':id')
  update(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RecordDto, @ReqContext() ctx: RequestCtx) {
    return this.records.update(user, id, dto, ctx)
  }

  @Post(':id/chamei')
  @HttpCode(200)
  markCalled(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ReqContext() ctx: RequestCtx) {
    return this.records.markCalled(user, id, ctx)
  }

  @Post(':id/descartar')
  @HttpCode(200)
  discard(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: DiscardDto, @ReqContext() ctx: RequestCtx) {
    return this.records.discard(user, id, body.reason, body.note, ctx)
  }

  @Delete(':id')
  @HttpCode(200)
  async remove(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ReqContext() ctx: RequestCtx) {
    await this.records.remove(user, id, ctx)
    return { ok: true }
  }

  @Post('mover')
  @HttpCode(200)
  move(@CurrentUser() user: AuthUser, @Body() dto: MoveDto, @ReqContext() ctx: RequestCtx) {
    return this.records.move(user, dto.ids, dto.kind, ctx)
  }

  /** Fecha em massa: pré-venda encerrada ou pós-venda resolvido, com o chat do cliente finalizado. */
  @Post('fechar')
  @HttpCode(200)
  close(@CurrentUser() user: AuthUser, @Body() dto: CloseDto, @ReqContext() ctx: RequestCtx) {
    return this.records.close(user, dto.ids, ctx)
  }

  @Post('importar')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  import(@CurrentUser() user: AuthUser, @Body() dto: ImportDto, @ReqContext() ctx: RequestCtx) {
    return this.imports.run(user, { url: dto.url, csv: dto.csv }, dto.kind, dto.dryRun, ctx)
  }
}

@ApiTags('Cadastros de atendimento')
@Controller('cadastros')
export class CadastrosController {
  constructor(
    private readonly cadastros: CadastrosService,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
    private readonly records: ServiceRecordsService,
  ) {}

  /** Listas para formulários e filtros: liberado para quem usa Pré ou Pós-Vendas (ou gerencia os cadastros). */
  @Get('opcoes')
  options(@CurrentUser() user: AuthUser) {
    const allowed = ['pre_vendas', 'pos_vendas', 'cadastros', 'whatsapp'].some((m) => can(user.permissions, user.role.isSystem, m, 'view'))
    if (!allowed) throw new ForbiddenException('Você não tem permissão para esta ação.')
    return this.cadastros.options(user.tenantId)
  }

  @Get('unidades')
  @RequirePermission('cadastros', 'view')
  units(@CurrentUser() user: AuthUser) {
    return this.cadastros.listUnits(user.tenantId)
  }

  @Post('unidades')
  @RequirePermission('cadastros', 'create')
  createUnit(@CurrentUser() user: AuthUser, @Body() dto: UnitDto, @ReqContext() ctx: RequestCtx) {
    return this.cadastros.saveUnit(user, null, dto, ctx)
  }

  @Put('unidades/:id')
  @RequirePermission('cadastros', 'edit')
  updateUnit(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UnitDto, @ReqContext() ctx: RequestCtx) {
    return this.cadastros.saveUnit(user, id, dto, ctx)
  }

  @Get('vendedores')
  @RequirePermission('cadastros', 'view')
  sellers(@CurrentUser() user: AuthUser) {
    return this.cadastros.listSellers(user.tenantId)
  }

  @Post('vendedores')
  @RequirePermission('cadastros', 'create')
  createSeller(@CurrentUser() user: AuthUser, @Body() dto: SellerDto, @ReqContext() ctx: RequestCtx) {
    return this.cadastros.saveSeller(user, null, dto, ctx)
  }

  @Put('vendedores/:id')
  @RequirePermission('cadastros', 'edit')
  updateSeller(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SellerDto, @ReqContext() ctx: RequestCtx) {
    return this.cadastros.saveSeller(user, id, dto, ctx)
  }

  @Post('vendedores/:id/mesclar')
  @HttpCode(200)
  @RequirePermission('cadastros', 'edit')
  merge(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: MergeDto, @ReqContext() ctx: RequestCtx) {
    return this.cadastros.mergeSellers(user, id, dto.targetId, ctx)
  }

  @Get('alertas')
  @RequirePermission('cadastros', 'view')
  async alertSettings(@CurrentUser() user: AuthUser) {
    const s = await this.settings.get(user.tenantId, 'atendimento', DEFAULT_ATENDIMENTO)
    return { ...s, callHours: callHoursOf(s), nextDayMessage: cleanNextDay(s.nextDayMessage), sellerDigest: cleanDigest(s.sellerDigest), forwardMessage: cleanForwardMessage(s.forwardMessage), contactCheck: cleanContactCheck(s.contactCheck), reactivation: cleanReactivation(s.reactivation), noPostSaleReasonIds: await this.records.noPostSaleReasons(user.tenantId, s) }
  }

  /** Números de WhatsApp para escolher quem envia a mensagem do dia seguinte. */
  @Get('alertas/numeros')
  @RequirePermission('cadastros', 'view')
  whatsappNumbers(@CurrentUser() user: AuthUser) {
    return this.cadastros.whatsappNumbers(user.tenantId)
  }

  @Put('alertas')
  @RequirePermission('cadastros', 'edit')
  async saveAlertSettings(@CurrentUser() user: AuthUser, @Body() dto: AlertSettingsDto, @ReqContext() ctx: RequestCtx) {
    const current = await this.settings.get(user.tenantId, 'atendimento', DEFAULT_ATENDIMENTO)
    const byUnit = dto.postSaleOwnerByUnit ?? current.postSaleOwnerByUnit
    const ids = [dto.postSaleOwnerId, ...Object.values(byUnit)].filter((x): x is string => !!x)
    const uuid = /^[0-9a-f-]{36}$/
    if (Object.entries(byUnit).some(([k, v]) => !uuid.test(k) || !uuid.test(v))) throw new BadRequestException('Responsável por unidade inválido.')
    if (ids.length && (await this.cadastros.countSellers(user.tenantId, ids)) !== new Set(ids).size) throw new BadRequestException('Responsável pelo pós-venda inválido.')
    const nextDay = dto.nextDayMessage ? cleanNextDay(dto.nextDayMessage) : cleanNextDay(current.nextDayMessage)
    const digest = dto.sellerDigest ? cleanDigest(dto.sellerDigest) : cleanDigest(current.sellerDigest)
    const numberIds = (await this.cadastros.whatsappNumbers(user.tenantId)).map((n) => n.id)
    const repasse = (clean: (raw: Partial<ForwardMessage> | null | undefined) => ForwardMessage, saved: ForwardMessage | undefined, sent: ForwardMessageDto | undefined, what: string) => {
      const before = clean(saved)
      const m = sent ? clean({ ...sent, since: before.since }) : before
      // Ligada agora: vale para os repasses daqui em diante (os antigos não recebem de uma vez).
      if (m.enabled && (!before.enabled || !m.since)) m.since = new Date().toISOString()
      if (m.enabled && !m.numberIds.length) throw new BadRequestException(`Escolha ao menos um número de WhatsApp para ${what}.`)
      return m
    }
    const forward = repasse(cleanForwardMessage, current.forwardMessage, dto.forwardMessage, 'a mensagem do repasse')
    const check = repasse(cleanContactCheck, current.contactCheck, dto.contactCheck, 'a pergunta se o vendedor já entrou em contato')
    const reactivation = this.reactivation(current.reactivation, dto.reactivation)
    if ([nextDay.numberId, digest.numberId, reactivation.numberId, forward.numberId, ...forward.numberIds, check.numberId, ...check.numberIds].some((id) => id && !numberIds.includes(id))) throw new BadRequestException('Número de WhatsApp inválido.')
    const reasons = dto.noPostSaleReasonIds ?? current.noPostSaleReasonIds
    if (reasons?.length && (await this.records.countLostReasons(user.tenantId, reasons)) !== new Set(reasons).size) throw new BadRequestException('Motivo de perda inválido.')
    if (digest.sellerIds.length && (await this.cadastros.countSellers(user.tenantId, digest.sellerIds)) !== digest.sellerIds.length) throw new BadRequestException('Vendedor inválido no resumo do dia.')
    const next = {
      ...current,
      alertHours: dto.alertHours,
      newRecordMinutes: dto.newRecordMinutes ?? current.newRecordMinutes ?? 10,
      postSaleHours: dto.postSaleHours ?? current.postSaleHours,
      postSaleOwnerId: dto.postSaleOwnerId !== undefined ? dto.postSaleOwnerId : current.postSaleOwnerId,
      postSaleOwnerByUnit: byUnit,
      callHours: dto.callHours ?? callHoursOf(current),
      nextDayMessage: nextDay,
      sellerDigest: digest,
      forwardMessage: forward,
      contactCheck: check,
      reactivation,
      ...(reasons ? { noPostSaleReasonIds: [...new Set(reasons)] } : {}),
    }
    const saved = await this.settings.set(user.tenantId, 'atendimento', next)
    await this.audit.byUser(user, ctx, 'settings.atendimento_updated', 'settings', 'atendimento', { ...next })
    return saved
  }

  private reactivation(saved: Reactivation | undefined, sent: ReactivationDto | undefined) {
    const before = cleanReactivation(saved)
    const m = sent ? cleanReactivation({ ...sent, since: before.since }) : before
    // Ligada agora: só as mensagens que vencem daqui em diante (a base antiga não recebe tudo de uma vez).
    if (m.enabled && (!before.enabled || !m.since)) m.since = new Date().toISOString()
    if (m.enabled && !m.numberId) throw new BadRequestException('Escolha o número de WhatsApp para chamar o cliente de novo.')
    if (m.enabled && ![...m.lost, ...m.sold].some((s) => s.enabled)) throw new BadRequestException('Ligue ao menos uma mensagem para chamar o cliente de novo.')
    return m
  }

  @Get('listas/:tipo')
  @RequirePermission('cadastros', 'view')
  lookups(@CurrentUser() user: AuthUser, @Param('tipo') tipo: string) {
    return this.cadastros.listLookups(user.tenantId, this.type(tipo))
  }

  @Post('listas/:tipo')
  @RequirePermission('cadastros', 'create')
  createLookup(@CurrentUser() user: AuthUser, @Param('tipo') tipo: string, @Body() dto: LookupDto, @ReqContext() ctx: RequestCtx) {
    return this.cadastros.createLookup(user, this.type(tipo), dto.name, ctx)
  }

  @Patch('listas/item/:id')
  @RequirePermission('cadastros', 'edit')
  updateLookup(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: LookupUpdateDto, @ReqContext() ctx: RequestCtx) {
    return this.cadastros.updateLookup(user, id, dto, ctx)
  }

  private type(tipo: string) {
    const t = tipo.toUpperCase().replace(/-/g, '_')
    if (!LOOKUP_TYPES.includes(t as (typeof LOOKUP_TYPES)[number])) throw new ForbiddenException('Lista inválida.')
    return t as (typeof LOOKUP_TYPES)[number]
  }
}
