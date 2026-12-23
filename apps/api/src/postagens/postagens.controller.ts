import { mkdirSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { diskStorage } from 'multer'
import { env } from '../config/env'
import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common'
import { FileInterceptor } from '@nestjs/platform-express'
import { ApiPropertyOptional, ApiTags } from '@nestjs/swagger'
import { SkipThrottle, Throttle } from '@nestjs/throttler'
import { Type } from 'class-transformer'
import { ArrayMaxSize, IsArray, IsIn, IsInt, IsISO8601, IsObject, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateIf, ValidateNested } from 'class-validator'
import type { Response } from 'express'
import { CurrentUser, Public, ReqContext, type RequestCtx } from '../common/decorators'
import type { AuthUser } from '../common/types'
import { FORMATS, NETWORKS, PLAN_MATERIALS, VIDEO_MAX_BYTES } from './postagens'
import { TenantService } from '../prisma/prisma.module'
import { PostagensService } from './postagens.service'

class ListDto {
  @IsOptional() @IsISO8601() de?: string
  @IsOptional() @IsISO8601() ate?: string
  @IsOptional() @IsIn(['RASCUNHO', 'EM_APROVACAO', 'APROVADO', 'PUBLICANDO', 'PUBLICADO', 'ERRO']) situacao?: string
}

class PostDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) title?: string
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2500) caption?: string
  @ApiPropertyOptional() @IsOptional() @IsArray() @ArrayMaxSize(30) @IsString({ each: true }) @MaxLength(40, { each: true }) accountIds?: string[]
  @ApiPropertyOptional() @IsOptional() @IsIn(FORMATS) format?: string
  @ApiPropertyOptional() @IsOptional() @IsArray() @ArrayMaxSize(10) @IsUUID('all', { each: true }) mediaIds?: string[]
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((o: PostDto) => o.scheduledAt !== null) @IsISO8601() scheduledAt?: string | null
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((o: PostDto) => o.briefing !== null) @IsString() @MaxLength(6000) briefing?: string | null
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((o: PostDto) => o.assigneeId !== null) @IsUUID() assigneeId?: string | null
  /** Também enviar pelo WhatsApp: { numberId, groups: [{ jid, name }] } (null tira). */
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((o: PostDto) => o.whatsapp !== null) @IsObject() whatsapp?: { numberId?: string; groups?: unknown } | null
}

class RepeatPostDto {
  @IsOptional() @IsArray() @ArrayMaxSize(60) @Matches(/^\d{4}-\d{2}-\d{2}$/, { each: true }) dates?: string[]
  @IsOptional() @IsArray() @ArrayMaxSize(7) @IsInt({ each: true }) @Min(0, { each: true }) @Max(6, { each: true }) weekdays?: number[]
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) until?: string
  @IsOptional() @Matches(/^([01]\d|2[0-3]):[0-5]\d$/) time?: string
}

class IgAppDto {
  @Matches(/^\d{5,25}$/) appId!: string
  @IsOptional() @IsString() @MaxLength(200) secret?: string
}

class IgCallbackDto {
  @IsString() @MaxLength(2000) code!: string
  @IsString() @MaxLength(200) state!: string
}

class NoteDto {
  @IsOptional() @IsString() @MaxLength(500) nota?: string
}

class MediaListDto {
  @IsOptional() @IsIn(['imagem', 'video']) tipo?: string
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(500) pagina?: number
}

class MediaUploadDto {
  @IsOptional() @IsString() @MaxLength(120) name?: string
  @IsOptional() @IsIn(['upload', 'arte', 'catalogo', 'ia', 'video']) source?: string
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(10000) width?: number
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(10000) height?: number
}

class CaptionDto {
  @IsOptional() @IsString() @MaxLength(500) topic?: string
  @IsOptional() @IsIn(['instagram', 'facebook', 'ambos']) network?: string
  @IsOptional() @IsIn(FORMATS) format?: string
  @IsOptional() @IsUUID() productId?: string
  @IsOptional() @IsString() @MaxLength(2500) current?: string
  @IsOptional() @IsString() @MaxLength(400) instruction?: string
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsString({ each: true }) @MaxLength(60, { each: true }) keywords?: string[]
}

class CaptionCheckDto {
  @IsString() @MaxLength(5000) caption!: string
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsString({ each: true }) @MaxLength(60, { each: true }) keywords?: string[]
}

class ReelsDto {
  @IsOptional() @IsString() @MaxLength(500) topic?: string
  @IsOptional() @IsUUID() productId?: string
  @IsOptional() @IsInt() @Min(7) @Max(90) seconds?: number
  @IsOptional() @IsString() @MaxLength(400) instruction?: string
}

class ReelsLineDto {
  @IsString() @MaxLength(300) text!: string
  @IsOptional() @IsString() @MaxLength(80) screen?: string
}

class ReelsCheckDto {
  @IsArray() @ArrayMaxSize(6) @IsString({ each: true }) @MaxLength(200, { each: true }) hooks!: string[]
  @IsArray() @ArrayMaxSize(20) @ValidateNested({ each: true }) @Type(() => ReelsLineDto) lines!: ReelsLineDto[]
  @IsOptional() @IsInt() @Min(7) @Max(90) seconds?: number
}

class PlanDto {
  @Matches(/^\d{4}-\d{2}-\d{2}$/) from!: string
  @Matches(/^\d{4}-\d{2}-\d{2}$/) to!: string
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(14) perWeek?: number
  @IsOptional() @IsString() @MaxLength(800) themes?: string
  @IsOptional() @IsArray() @ArrayMaxSize(30) @IsString({ each: true }) @MaxLength(40, { each: true }) accountIds?: string[]
  @IsOptional() @IsArray() @IsIn(PLAN_MATERIALS, { each: true }) formats?: string[]
  @IsOptional() @IsArray() @ArrayMaxSize(6) @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, { each: true }) times?: string[]
}

class DraftItemDto {
  @Matches(/^\d{4}-\d{2}-\d{2}$/) date!: string
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/) time!: string
  @IsIn(FORMATS) format!: string
  @IsString() @MaxLength(120) title!: string
  @IsString() @MaxLength(2500) caption!: string
  @IsOptional() @IsString() @MaxLength(900) imageIdea?: string
  @IsOptional() @IsString() @MaxLength(6000) briefing?: string
}

class RedoItemDto {
  @Matches(/^\d{4}-\d{2}-\d{2}$/) date!: string
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/) time!: string
  @IsOptional() @IsIn(FORMATS) format?: string
  @IsOptional() @IsIn(PLAN_MATERIALS) material?: string
  @IsOptional() @IsString() @MaxLength(120) title?: string
  @IsOptional() @IsString() @MaxLength(2500) caption?: string
  @IsOptional() @IsString() @MaxLength(6000) briefing?: string
}

class RedoDto {
  @ValidateNested() @Type(() => RedoItemDto) item!: RedoItemDto
  @IsOptional() @IsString() @MaxLength(800) instruction?: string
  @IsOptional() @IsArray() @ArrayMaxSize(30) @IsString({ each: true }) @MaxLength(40, { each: true }) accountIds?: string[]
}

class DraftsDto {
  @IsArray() @ArrayMaxSize(40) @ValidateNested({ each: true }) @Type(() => DraftItemDto) items!: DraftItemDto[]
  @IsArray() @ArrayMaxSize(30) @IsString({ each: true }) @MaxLength(40, { each: true }) accountIds!: string[]
  @IsOptional() @ValidateIf((o: DraftsDto) => o.assigneeId !== null) @IsUUID() assigneeId?: string | null
  @IsOptional() @IsIn(['RASCUNHO', 'APROVACAO', 'APROVADO']) mode?: 'RASCUNHO' | 'APROVACAO' | 'APROVADO'
}

class AccountDto {
  @IsOptional() @IsString() @MaxLength(40) id?: string
  @IsIn(NETWORKS) network!: string
  @Matches(/^\d{5,25}$/) externalId!: string
  @IsString() @MaxLength(80) name!: string
  @IsOptional() @IsString() @MaxLength(40) group?: string
}

class AccountsDto {
  @IsArray() @ArrayMaxSize(30) @ValidateNested({ each: true }) @Type(() => AccountDto) accounts!: AccountDto[]
}

class ImageDto {
  @IsString() @MaxLength(600) idea!: string
  @IsOptional() @IsIn(FORMATS) format?: string
}

const sendFile = (res: Response, f: { mime: string; content: Buffer }, cache: string) => {
  res.setHeader('Content-Type', f.mime)
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox")
  res.setHeader('Cache-Control', cache)
  res.send(f.content)
}

/** Arquivo do disco em partes (Range): vídeo grande não passa pela memória e o player e a Meta podem pedir pedaços. */
const sendDisk = (res: Response, f: { mime: string; path: string }, cache: string) => {
  res.sendFile(f.path, { acceptRanges: true, cacheControl: false, lastModified: false, dotfiles: 'allow', headers: { 'Content-Type': f.mime, 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox", 'Cache-Control': cache } }, (err) => {
    if (err && !res.headersSent) res.status(404).end()
  })
}

/** Upload das mídias direto para o disco (vídeo de até 300 MB). */
const mediaUpload = diskStorage({
  destination: (_req, _file, cb) => {
    const dir = resolve(env.uploadDir, '_tmp')
    mkdirSync(dir, { recursive: true })
    cb(null, dir)
  },
  filename: (_req, _file, cb) => cb(null, `${randomUUID()}.part`),
})

@ApiTags('Postagens')
@Controller('postagens')
export class PostagensController {
  constructor(private readonly svc: PostagensService) {}

  @Get('config')
  config(@CurrentUser() user: AuthUser) {
    return this.svc.config(user)
  }

  @Post('testar')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  test(@CurrentUser() user: AuthUser) {
    return this.svc.test(user)
  }

  // Contas de publicação
  @Put('contas')
  saveAccounts(@CurrentUser() user: AuthUser, @Body() dto: AccountsDto, @ReqContext() ctx: RequestCtx) {
    return this.svc.saveAccounts(user, dto.accounts, ctx)
  }

  @Post('contas/buscar')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  discover(@CurrentUser() user: AuthUser) {
    return this.svc.discoverAccounts(user)
  }

  @Put('instagram/app')
  saveIgApp(@CurrentUser() user: AuthUser, @Body() dto: IgAppDto, @ReqContext() ctx: RequestCtx) {
    return this.svc.saveIgApp(user, dto.appId, dto.secret, ctx)
  }

  @Post('instagram/conectar')
  @HttpCode(200)
  startInstagram(@CurrentUser() user: AuthUser) {
    return this.svc.startInstagram(user)
  }

  @Post('instagram/retorno')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  completeInstagram(@CurrentUser() user: AuthUser, @Body() dto: IgCallbackDto, @ReqContext() ctx: RequestCtx) {
    return this.svc.completeInstagram(user, dto.code, dto.state, ctx)
  }

  @Get('metricas')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  metrics(@CurrentUser() user: AuthUser, @Query('atualizar') atualizar?: string) {
    return this.svc.metrics(user, atualizar === '1')
  }

  // Biblioteca
  @Get('midias')
  media(@CurrentUser() user: AuthUser, @Query() q: MediaListDto) {
    return this.svc.media(user, { kind: q.tipo, page: q.pagina })
  }

  @Post('midias')
  @HttpCode(200)
  @Throttle({ default: { limit: 40, ttl: 60_000 } })
  @UseInterceptors(FileInterceptor('file', { storage: mediaUpload, limits: { fileSize: VIDEO_MAX_BYTES, files: 1 } }))
  addMedia(@CurrentUser() user: AuthUser, @UploadedFile() file: Express.Multer.File | undefined, @Body() dto: MediaUploadDto) {
    return this.svc.addMedia(user, file, dto)
  }

  @Get('midias/:id/arquivo')
  async mediaFile(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    sendDisk(res, await this.svc.mediaFile(user, id), 'private, max-age=86400')
  }

  @Delete('midias/:id')
  removeMedia(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ReqContext() ctx: RequestCtx) {
    return this.svc.removeMedia(user, id, ctx)
  }

  @Get('produtos')
  products(@CurrentUser() user: AuthUser, @Query('busca') busca?: string) {
    return this.svc.products(user, busca?.slice(0, 100))
  }

  @Get('produtos/:id/imagem')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  async productImage(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    sendFile(res, await this.svc.productImage(user, id), 'private, max-age=3600')
  }

  // IA
  @Post('ia/legenda')
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  aiCaption(@CurrentUser() user: AuthUser, @Body() dto: CaptionDto) {
    return this.svc.aiCaption(user, dto)
  }

  @Post('ia/reels')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  aiReels(@CurrentUser() user: AuthUser, @Body() dto: ReelsDto) {
    return this.svc.aiReels(user, dto)
  }

  /** Prévia do feed e conferência da legenda (sem IA, a cada mudança do texto). */
  @Post('legenda/conferir')
  @HttpCode(200)
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  checkCaption(@CurrentUser() user: AuthUser, @Body() dto: CaptionCheckDto) {
    return this.svc.checkCaption(user, dto)
  }

  /** Nota das aberturas e tempo das falas do roteiro (sem IA, depois de editar). */
  @Post('reels/conferir')
  @HttpCode(200)
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  checkReels(@CurrentUser() user: AuthUser, @Body() dto: ReelsCheckDto) {
    return this.svc.checkReels(user, dto)
  }

  @Post('ia/calendario')
  @HttpCode(200)
  @Throttle({ default: { limit: 6, ttl: 60_000 } })
  aiPlan(@CurrentUser() user: AuthUser, @Body() dto: PlanDto) {
    return this.svc.aiPlan(user, dto as never)
  }

  @Post('ia/refazer')
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  aiRedo(@CurrentUser() user: AuthUser, @Body() dto: RedoDto) {
    return this.svc.aiRedo(user, dto as never)
  }

  @Post('ia/rascunhos')
  @HttpCode(200)
  createDrafts(@CurrentUser() user: AuthUser, @Body() dto: DraftsDto, @ReqContext() ctx: RequestCtx) {
    return this.svc.createDrafts(user, dto, ctx)
  }

  @Post('ia/imagem')
  @HttpCode(200)
  @Throttle({ default: { limit: 6, ttl: 60_000 } })
  aiImage(@CurrentUser() user: AuthUser, @Body() dto: ImageDto) {
    return this.svc.aiImage(user, dto)
  }

  // Postagens
  @Get('responsaveis')
  assignees(@CurrentUser() user: AuthUser) {
    return this.svc.assignees(user)
  }

  @Get()
  list(@CurrentUser() user: AuthUser, @Query() q: ListDto) {
    return this.svc.list(user, { from: q.de, to: q.ate, status: q.situacao })
  }

  @Post()
  @HttpCode(200)
  create(@CurrentUser() user: AuthUser, @Body() dto: PostDto, @ReqContext() ctx: RequestCtx) {
    return this.svc.create(user, dto, ctx)
  }

  @Get(':id')
  get(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.get(user, id)
  }

  @Put(':id')
  update(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: PostDto, @ReqContext() ctx: RequestCtx) {
    return this.svc.update(user, id, dto, ctx)
  }

  @Delete(':id')
  remove(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ReqContext() ctx: RequestCtx) {
    return this.svc.remove(user, id, ctx)
  }

  @Post(':id/enviar-aprovacao')
  @HttpCode(200)
  submit(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ReqContext() ctx: RequestCtx) {
    return this.svc.submit(user, id, ctx)
  }

  @Post(':id/aprovar')
  @HttpCode(200)
  approve(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ReqContext() ctx: RequestCtx) {
    return this.svc.approve(user, id, ctx)
  }

  @Post(':id/devolver')
  @HttpCode(200)
  reject(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: NoteDto, @ReqContext() ctx: RequestCtx) {
    return this.svc.reject(user, id, dto.nota ?? '', ctx)
  }

  @Post(':id/repetir')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  repeat(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RepeatPostDto, @ReqContext() ctx: RequestCtx) {
    return this.svc.repeat(user, id, dto, ctx)
  }

  @Post(':id/publicar')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  publishNow(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ReqContext() ctx: RequestCtx) {
    return this.svc.publishNow(user, id, ctx)
  }
}

class SignedRequestDto {
  @IsString() @MaxLength(5000) signed_request!: string
}

/** Mídias das postagens para a Meta baixar na hora de publicar (endereço com o código da postagem). */
@Controller('public/postagens')
export class PublicPostagensController {
  constructor(
    private readonly svc: PostagensService,
    private readonly tenants: TenantService,
  ) {}

  /** Chamado pela Meta quando a pessoa remove o app no Instagram (URL de retorno de desautorização). */
  @Public()
  @Post('instagram/desautorizar')
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  async igDeauthorize(@Body() dto: SignedRequestDto) {
    return this.svc.igRevoked(await this.tenants.defaultId(), dto.signed_request, 'desautorizar')
  }

  /** Chamado pela Meta quando a pessoa pede a exclusão dos dados (URL de solicitação de exclusão de dados). */
  @Public()
  @Post('instagram/exclusao')
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  async igDataDeletion(@Body() dto: SignedRequestDto) {
    return this.svc.igRevoked(await this.tenants.defaultId(), dto.signed_request, 'exclusao')
  }

  @Public()
  @SkipThrottle()
  @Get(':token/:media')
  async file(@Param('token') token: string, @Param('media', ParseUUIDPipe) media: string, @Res() res: Response) {
    if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return void res.status(404).end()
    sendDisk(res, await this.svc.publicMedia(token, media), 'public, max-age=3600')
  }
}
