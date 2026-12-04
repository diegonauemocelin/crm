import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common'
import { SOCIAL_ICONS, type SocialNetwork, type SocialStyle } from './icones'
import { EmailAiService } from './ia.service'
import { EmailDashboardService } from './painel.service'
import { FileInterceptor } from '@nestjs/platform-express'
import { ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger'
import { SkipThrottle, Throttle } from '@nestjs/throttler'
import { Type } from 'class-transformer'
import { IsArray, IsBoolean, IsDateString, IsEmail, IsIn, IsInt, IsObject, IsOptional, IsString, IsUUID, Length, Matches, Max, MaxLength, Min, ValidateIf, ValidateNested } from 'class-validator'
import type { Response } from 'express'
import { CurrentUser, Public, ReqContext, type RequestCtx } from '../common/decorators'
import type { AuthUser } from '../common/types'
import { UF_LIST } from '../atendimento/br'
import type { LeadFilters } from '../leads/leads.service'
import { EMAIL_IMAGE_LIMIT, IMAGE_UPLOAD_LIMIT } from '../files/files.service'
import { EmailService, PIXEL } from './email.service'
import { EmailPlanService } from './plano-ia.service'
import { EMAIL_GOALS } from './plano-ia'

const STAGES = ['LEAD', 'QUALIFICADO', 'OPORTUNIDADE', 'CLIENTE'] as const
const UUID_OR_NONE = /^([0-9a-f-]{36}|none)$/

/** Mesmos filtros da base de leads (validados do mesmo jeito). */
class SegmentFiltersDto implements LeadFilters {
  @IsOptional() @IsString() @MaxLength(120) search?: string
  @IsOptional() @IsIn(STAGES) stage?: (typeof STAGES)[number]
  @IsOptional() @IsIn(['A', 'B', 'C', 'D', 'none']) grade?: string
  @IsOptional() @IsString() @MaxLength(60) tag?: string
  @IsOptional() @IsIn(UF_LIST) state?: string
  @IsOptional() @IsString() @Length(36, 36) ownerId?: string
  @IsOptional() @IsString() @Length(36, 36) unitId?: string
  @IsOptional() @IsString() @Length(36, 36) originId?: string
  @IsOptional() @IsIn(['true', 'false']) hasPhone?: 'true' | 'false'
  @IsOptional() @IsString() @MaxLength(10) from?: string
  @IsOptional() @IsString() @MaxLength(10) to?: string
  @IsOptional() @IsIn(['NORTE', 'NORDESTE', 'CENTRO_OESTE', 'SUDESTE', 'SUL', 'INTERNACIONAL']) region?: 'NORTE' | 'NORDESTE' | 'CENTRO_OESTE' | 'SUDESTE' | 'SUL' | 'INTERNACIONAL'
  @IsOptional() @IsIn(['SIM', 'NAO', 'NEGOCIACAO']) serviceResult?: 'SIM' | 'NAO' | 'NEGOCIACAO'
  @IsOptional() @IsIn(['PRE_VENDAS', 'POS_VENDAS']) serviceKind?: 'PRE_VENDAS' | 'POS_VENDAS'
  @IsOptional() @IsUUID() lostReasonId?: string
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) serviceFrom?: string
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) serviceTo?: string
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(730) serviceDays?: number
  @IsOptional() @IsString() @MaxLength(60) machineBrand?: string
  @IsOptional() @IsString() @MaxLength(80) machineModel?: string
}

class SegmentDto {
  @ApiProperty() @IsString() @Length(2, 80) name!: string
  @ApiProperty() @ValidateNested() @Type(() => SegmentFiltersDto) filters!: SegmentFiltersDto
}

class DuplicateDto {
  /** Destino da cópia: campanha ou modelo de fluxo; vazio = o mesmo do original. */
  @ApiPropertyOptional() @IsOptional() @IsIn(['CAMPANHA', 'MODELO']) kind?: 'CAMPANHA' | 'MODELO'
}

class EmailPlanDto {
  @Matches(/^\d{4}-\d{2}-\d{2}$/) from!: string
  @Matches(/^\d{4}-\d{2}-\d{2}$/) to!: string
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(7) perWeek?: number
  @IsOptional() @IsString() @MaxLength(800) themes?: string
  @IsOptional() @IsArray() @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, { each: true }) times?: string[]
}

class EmailPlanItemDto {
  @Matches(/^\d{4}-\d{2}-\d{2}$/) date!: string
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/) time!: string
  @IsIn(EMAIL_GOALS) goal!: string
  @IsString() @MaxLength(200) subject!: string
  @IsString() @MaxLength(200) preheader!: string
  @IsString() @MaxLength(200) headline!: string
  @IsString() @MaxLength(2000) body!: string
  @IsString() @MaxLength(60) cta!: string
  @IsArray() @IsString({ each: true }) @MaxLength(60, { each: true }) skus!: string[]
  @IsString() @MaxLength(300) audience!: string
  @IsString() @MaxLength(400) reason!: string
}

class EmailRedoDto {
  @ValidateNested() @Type(() => EmailPlanItemDto) item!: EmailPlanItemDto
  @IsOptional() @IsString() @MaxLength(800) instruction?: string
}

class EmailDraftsDto {
  @IsArray() @ValidateNested({ each: true }) @Type(() => EmailPlanItemDto) items!: EmailPlanItemDto[]
}

class CampaignDto {
  @ApiProperty() @IsString() @Length(2, 120) name!: string
  @ApiProperty() @IsString() @MaxLength(200) subject!: string
  @ApiPropertyOptional() @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(200) preheader?: string | null
  @ApiPropertyOptional() @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(80) fromName?: string | null
  @ApiPropertyOptional() @IsOptional() @ValidateIf((_, v) => v !== null && v !== '') @IsEmail() replyTo?: string | null
  @ApiProperty() @IsArray() blocks!: unknown[]
  @ApiPropertyOptional({ description: 'Cupom ({cupom} no texto), criado na Magazord' }) @IsOptional() @ValidateIf((_, v) => v !== null && v !== '') @Matches(/^[A-Za-z0-9_-]{2,40}$/, { message: 'Cupom: use de 2 a 40 letras, números, hífen ou sublinhado (o mesmo código da Magazord).' }) coupon?: string | null
  @ApiPropertyOptional() @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() segmentId?: string | null
  @ApiPropertyOptional({ description: 'Só na criação' }) @IsOptional() @IsIn(['CAMPANHA', 'MODELO']) kind?: 'CAMPANHA' | 'MODELO'
}

class PreviewDto {
  @ApiProperty() @IsString() @MaxLength(200) subject!: string
  @ApiPropertyOptional() @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(40) coupon?: string | null
  @ApiPropertyOptional() @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(200) preheader?: string | null
  @ApiProperty() @IsArray() blocks!: unknown[]
}

class TestDto {
  @ApiProperty() @IsEmail({}, { message: 'E-mail inválido.' }) to!: string
}

class StartDto {
  @ApiPropertyOptional({ description: 'Vazio = enviar agora' }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsDateString() scheduledAt?: string | null
}

class StatusDto {
  @ApiProperty() @IsIn(['pausar', 'retomar', 'cancelar', 'desagendar']) action!: 'pausar' | 'retomar' | 'cancelar' | 'desagendar'
}

class RescheduleDto {
  @ApiProperty({ description: 'Nova data e hora do envio' }) @IsDateString() scheduledAt!: string
}

class AiConfigDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) apiKey?: string
  @ApiPropertyOptional({ enum: ['rapido', 'caprichado'] }) @IsOptional() @IsIn(['rapido', 'caprichado']) model?: string
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) about?: string
  @ApiPropertyOptional() @IsOptional() @IsBoolean() removeKey?: boolean
}

class AiGenerateDto {
  @ApiProperty() @IsIn(['escrever', 'melhorar', 'encurtar', 'persuasivo', 'corrigir', 'assunto', 'preheader']) action!: 'escrever' | 'melhorar' | 'encurtar' | 'persuasivo' | 'corrigir' | 'assunto' | 'preheader'
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(30_000) html?: string
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(6000) text?: string
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000) topic?: string
}

class SettingsDto {
  @ApiProperty() @IsString() @MaxLength(80) fromName!: string
  @ApiProperty() @ValidateIf((_, v) => v !== '') @IsEmail() replyTo!: string
  @ApiProperty() @IsString() @MaxLength(500) footerText!: string
  @ApiProperty() @Type(() => Number) @IsInt() @Min(5) @Max(1000) ratePerMinute!: number
  /** Endereços conferidos no serviço (só o domínio de cada rede). */
  @ApiPropertyOptional() @IsOptional() @IsObject() social?: Record<string, string>
  @ApiPropertyOptional() @IsOptional() @IsBoolean() socialInFooter?: boolean
}

class ProductQueryDto {
  @IsOptional() @IsString() @MaxLength(120) q?: string
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(500) page = 1
}

class DashQuery {
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) de?: string
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) ate?: string
  @IsOptional() @IsIn(['todos', 'campanhas', 'automacoes']) origem?: 'todos' | 'campanhas' | 'automacoes'
  @IsOptional() @Type(() => Number) @IsInt() @IsIn([1, 3, 7, 14, 30]) janela?: number
}

class CountDto {
  @ApiProperty() @IsObject() @ValidateNested() @Type(() => SegmentFiltersDto) filters!: SegmentFiltersDto
}

@ApiTags('E-mail marketing')
@Controller('email')
export class EmailController {
  constructor(
    private readonly email: EmailService,
    private readonly ai: EmailAiService,
    private readonly dash: EmailDashboardService,
    private readonly plan: EmailPlanService,
  ) {}

  /** Dashboard: funil, vendas de quem clicou, campanhas, fluxos e saúde da base. */
  @Get('dashboard')
  dashboard(@CurrentUser() user: AuthUser, @Query() q: DashQuery) {
    return this.dash.dashboard(user, { from: q.de, to: q.ate, source: q.origem, window: q.janela })
  }

  // ---------- Assistente de texto (Gemini) ----------

  @Get('ia')
  aiConfig(@CurrentUser() user: AuthUser) {
    return this.ai.view(user)
  }

  @Put('ia')
  aiSave(@CurrentUser() user: AuthUser, @Body() dto: AiConfigDto, @ReqContext() ctx: RequestCtx) {
    return this.ai.save(user, dto, ctx)
  }

  @Post('ia/testar')
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  aiTest(@CurrentUser() user: AuthUser) {
    return this.ai.test(user)
  }

  @Get('ia/plano/dados')
  planSignals(@CurrentUser() user: AuthUser) {
    return this.plan.signals(user)
  }

  @Post('ia/plano')
  @HttpCode(200)
  @Throttle({ default: { limit: 6, ttl: 60_000 } })
  planEmails(@CurrentUser() user: AuthUser, @Body() dto: EmailPlanDto) {
    return this.plan.plan(user, dto)
  }

  @Post('ia/plano/refazer')
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  planRedo(@CurrentUser() user: AuthUser, @Body() dto: EmailRedoDto) {
    return this.plan.redo(user, dto as never)
  }

  @Post('ia/plano/rascunhos')
  @HttpCode(200)
  planDrafts(@CurrentUser() user: AuthUser, @Body() dto: EmailDraftsDto, @ReqContext() ctx: RequestCtx) {
    return this.plan.createDrafts(user, dto as never, ctx)
  }

  @Post('ia/gerar')
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  aiGenerate(@CurrentUser() user: AuthUser, @Body() dto: AiGenerateDto) {
    return this.ai.generate(user, dto)
  }

  @Get('cores')
  colors(@CurrentUser() user: AuthUser) {
    return this.email.usedColors(user)
  }

  @Get('configuracoes')
  async config(@CurrentUser() user: AuthUser) {
    this.email.assertCan(user, 'view')
    return this.email.configView(user.tenantId)
  }

  @Post('configuracoes/logo')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: IMAGE_UPLOAD_LIMIT } }))
  uploadLogo(@CurrentUser() user: AuthUser, @UploadedFile() file: Express.Multer.File | undefined, @ReqContext() ctx: RequestCtx) {
    return this.email.uploadLogo(user, file, ctx)
  }

  @Post('configuracoes/logo/remover')
  @HttpCode(200)
  removeLogo(@CurrentUser() user: AuthUser, @ReqContext() ctx: RequestCtx) {
    return this.email.removeLogo(user, ctx)
  }

  @Get('imagens')
  images(@CurrentUser() user: AuthUser) {
    return this.email.listImages(user)
  }

  @Post('imagens')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: EMAIL_IMAGE_LIMIT } }))
  uploadImage(@CurrentUser() user: AuthUser, @UploadedFile() file: Express.Multer.File | undefined, @ReqContext() ctx: RequestCtx) {
    return this.email.uploadImage(user, file, ctx)
  }

  @Delete('imagens/:id')
  @HttpCode(200)
  async removeImage(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ReqContext() ctx: RequestCtx) {
    await this.email.removeImage(user, id, ctx)
    return { ok: true }
  }

  @Get('produtos')
  products(@CurrentUser() user: AuthUser, @Query() q: ProductQueryDto) {
    return this.email.searchProducts(user, q.q ?? '', q.page)
  }

  @Post('produtos/atualizar')
  @HttpCode(200)
  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  refreshProducts(@CurrentUser() user: AuthUser, @ReqContext() ctx: RequestCtx) {
    return this.email.refreshProducts(user, ctx)
  }

  @Get('whatsapp')
  whatsapp(@CurrentUser() user: AuthUser) {
    return this.email.whatsappNumbers(user)
  }

  @Put('configuracoes')
  saveConfig(@CurrentUser() user: AuthUser, @Body() dto: SettingsDto, @ReqContext() ctx: RequestCtx) {
    return this.email.saveConfig(user, dto, ctx)
  }

  @Post('publico/contar')
  @HttpCode(200)
  count(@CurrentUser() user: AuthUser, @Body() dto: CountDto) {
    return this.email.audienceCount(user, dto.filters)
  }

  @Get('segmentos')
  segments(@CurrentUser() user: AuthUser) {
    return this.email.listSegments(user)
  }

  @Post('segmentos')
  createSegment(@CurrentUser() user: AuthUser, @Body() dto: SegmentDto, @ReqContext() ctx: RequestCtx) {
    return this.email.saveSegment(user, null, dto, ctx)
  }

  /** Cria os segmentos por região do Brasil e Internacional (os que faltarem). */
  @Post('segmentos/regioes')
  @HttpCode(200)
  regionSegments(@CurrentUser() user: AuthUser, @ReqContext() ctx: RequestCtx) {
    return this.email.createRegionSegments(user, ctx)
  }

  @Put('segmentos/:id')
  updateSegment(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SegmentDto, @ReqContext() ctx: RequestCtx) {
    return this.email.saveSegment(user, id, dto, ctx)
  }

  @Delete('segmentos/:id')
  @HttpCode(200)
  async removeSegment(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ReqContext() ctx: RequestCtx) {
    await this.email.removeSegment(user, id, ctx)
    return { ok: true }
  }

  @Get('campanhas')
  campaigns(@CurrentUser() user: AuthUser, @Query('tipo') tipo?: string) {
    return this.email.listCampaigns(user, tipo === 'MODELO' ? 'MODELO' : 'CAMPANHA')
  }

  @Post('campanhas')
  create(@CurrentUser() user: AuthUser, @Body() dto: CampaignDto, @ReqContext() ctx: RequestCtx) {
    return this.email.save(user, null, dto, ctx)
  }

  @Post('previa')
  @HttpCode(200)
  preview(@CurrentUser() user: AuthUser, @Body() dto: PreviewDto) {
    return this.email.preview(user, dto)
  }

  @Get('campanhas/:id')
  get(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.email.get(user, id)
  }

  @Put('campanhas/:id')
  update(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CampaignDto, @ReqContext() ctx: RequestCtx) {
    return this.email.save(user, id, dto, ctx)
  }

  @Delete('campanhas/:id')
  @HttpCode(200)
  async remove(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ReqContext() ctx: RequestCtx) {
    await this.email.remove(user, id, ctx)
    return { ok: true }
  }

  @Post('campanhas/:id/duplicar')
  duplicate(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DuplicateDto, @ReqContext() ctx: RequestCtx) {
    return this.email.duplicate(user, id, ctx, dto.kind)
  }

  @Post('campanhas/:id/teste')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  test(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: TestDto, @ReqContext() ctx: RequestCtx) {
    return this.email.sendTest(user, id, dto.to, ctx)
  }

  @Post('campanhas/:id/enviar')
  @HttpCode(200)
  start(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: StartDto, @ReqContext() ctx: RequestCtx) {
    return this.email.start(user, id, dto.scheduledAt ? new Date(dto.scheduledAt) : null, ctx)
  }

  /** Muda a data e a hora de uma campanha agendada (o público fixado continua o mesmo). */
  @Post('campanhas/:id/reagendar')
  @HttpCode(200)
  reschedule(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RescheduleDto, @ReqContext() ctx: RequestCtx) {
    return this.email.reschedule(user, id, new Date(dto.scheduledAt), ctx)
  }

  @Post('campanhas/:id/situacao')
  @HttpCode(200)
  status(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: StatusDto, @ReqContext() ctx: RequestCtx) {
    return this.email.setStatus(user, id, dto.action, ctx)
  }

  /** Volta para a fila os não entregues por recusa temporária do servidor (4xx). */
  @Post('campanhas/:id/reenviar-temporarios')
  @HttpCode(200)
  retryTemporary(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ReqContext() ctx: RequestCtx) {
    return this.email.retryTemporary(user, id, ctx)
  }

  @Get('campanhas/:id/relatorio')
  report(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.email.report(user, id)
  }
}

/** Abertura (pixel) e clique dos e-mails enviados. Sem login: o token assinado identifica o destinatário. */
@ApiTags('Público')
@Controller('public/e')
export class EmailTrackingController {
  constructor(private readonly email: EmailService) {}

  @Public()
  @SkipThrottle()
  @Get('a/:token')
  async open(@Param('token') token: string, @Res() res: Response) {
    await this.email.open(token).catch(() => undefined)
    res.setHeader('Content-Type', 'image/gif')
    res.setHeader('Cache-Control', 'no-store, private')
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin')
    res.end(PIXEL)
  }

  /** Ícones das redes sociais (PNG) usados nos e-mails: públicos, abertos pelos programas de e-mail. */
  @Public()
  @SkipThrottle()
  @Get('icones/:file')
  icon(@Param('file') file: string, @Res() res: Response) {
    const m = /^(facebook|instagram|youtube|tiktok)-(cor|cinza)\.png$/.exec(file)
    if (!m) {
      res.status(404).end()
      return
    }
    res.setHeader('Content-Type', 'image/png')
    res.setHeader('Cache-Control', 'public, max-age=2592000, immutable')
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin')
    res.end(Buffer.from(SOCIAL_ICONS[m[1] as SocialNetwork][m[2] as SocialStyle], 'base64'))
  }

  @Public()
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @Get('l/:token/:i')
  async click(@Param('token') token: string, @Param('i') i: string, @Res() res: Response, @Query() _q: Record<string, string>) {
    const url = await this.email.click(token, Number(i)).catch(() => null)
    if (!url) {
      res.status(404).type('text/plain').send('Link inválido ou expirado.')
      return
    }
    res.redirect(302, url)
  }
}
