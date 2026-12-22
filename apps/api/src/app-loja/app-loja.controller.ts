import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, UploadedFile, UseInterceptors } from '@nestjs/common'
import { FileInterceptor } from '@nestjs/platform-express'
import { ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger'
import { Throttle } from '@nestjs/throttler'
import { Type } from 'class-transformer'
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateIf, ValidateNested } from 'class-validator'
import { CurrentUser, ReqContext, type RequestCtx } from '../common/decorators'
import type { AuthUser } from '../common/types'
import { BODY_MAX, DATA_KEY_MAX, DATA_MAX, DATA_VALUE_MAX, NAME_MAX, TITLE_MAX, TTL_MAX } from './app-loja'
import { AppLojaService } from './app-loja.service'

class ConfigDto {
  @ApiProperty() @IsBoolean() enabled!: boolean
  @ApiProperty() @IsString() @MaxLength(60) projectId!: string
  @ApiProperty() @IsString() @MaxLength(900) topic!: string
  @ApiProperty() @IsString() @MaxLength(1000) condition!: string
  @ApiProperty({ enum: ['ga4', 'propria'] }) @IsIn(['ga4', 'propria']) credential!: 'ga4' | 'propria'
  @ApiProperty() @IsString() @MaxLength(30) ga4PropertyId!: string
  @ApiProperty() @IsString() @MaxLength(100) channelId!: string
  /** Conteúdo do arquivo .json da conta de serviço (só quando trocar a chave). */
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(20_000) keyFile?: string
}

class DataPairDto {
  @ApiProperty() @IsString() @MaxLength(DATA_KEY_MAX) key!: string
  @ApiProperty() @IsString() @MaxLength(DATA_VALUE_MAX) value!: string
}

class CampaignDto {
  @ApiProperty() @IsString() @MaxLength(NAME_MAX) name!: string
  @ApiProperty() @IsString() @MaxLength(TITLE_MAX) title!: string
  @ApiProperty() @IsString() @MaxLength(BODY_MAX) body!: string
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() imageFileId?: string | null
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(1000) imageUrl?: string | null
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(100) channelId?: string | null
  @ApiProperty() @IsBoolean() sound!: boolean
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @Type(() => Number) @IsInt() @Min(0) @Max(TTL_MAX) ttlSeconds?: number | null
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(50) analyticsLabel?: string | null
  @ApiPropertyOptional({ type: [DataPairDto] }) @IsOptional() @IsArray() @ArrayMaxSize(DATA_MAX + 5) @ValidateNested({ each: true }) @Type(() => DataPairDto) data?: DataPairDto[]
}

class ScheduleDto {
  @ApiProperty({ example: '2026-12-24' }) @Matches(/^\d{4}-\d{2}-\d{2}$/) date!: string
  @ApiProperty({ example: '10:30' }) @Matches(/^\d{2}:\d{2}$/) time!: string
}

/** Marketing › App da loja: números do app (GA4) e notificações pelo Firebase (por tópico). */
@ApiTags('App da loja')
@Controller('marketing/app-loja')
export class AppLojaController {
  constructor(private readonly app: AppLojaService) {}

  @Get()
  view(@CurrentUser() user: AuthUser) {
    return this.app.view(user)
  }

  @Put('configuracao')
  save(@CurrentUser() user: AuthUser, @Body() dto: ConfigDto, @ReqContext() ctx: RequestCtx) {
    return this.app.saveConfig(user, dto, ctx)
  }

  @Post('testar')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  test(@CurrentUser() user: AuthUser, @ReqContext() ctx: RequestCtx) {
    return this.app.test(user, ctx)
  }

  @Get('numeros')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  numbers(@CurrentUser() user: AuthUser, @Query('de') from?: string, @Query('ate') to?: string) {
    return this.app.numbers(user, from, to)
  }

  @Get('campanhas')
  list(@CurrentUser() user: AuthUser) {
    return this.app.list(user)
  }

  @Get('campanhas/:id')
  get(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.app.get(user, id)
  }

  @Post('campanhas')
  create(@CurrentUser() user: AuthUser, @Body() dto: CampaignDto, @ReqContext() ctx: RequestCtx) {
    return this.app.create(user, dto, ctx)
  }

  @Put('campanhas/:id')
  update(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CampaignDto, @ReqContext() ctx: RequestCtx) {
    return this.app.update(user, id, dto, ctx)
  }

  @Post('campanhas/:id/enviar')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  send(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ReqContext() ctx: RequestCtx) {
    return this.app.sendNow(user, id, ctx)
  }

  @Post('campanhas/:id/agendar')
  @HttpCode(200)
  schedule(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ScheduleDto, @ReqContext() ctx: RequestCtx) {
    return this.app.schedule(user, id, dto.date, dto.time, ctx)
  }

  @Post('campanhas/:id/cancelar')
  @HttpCode(200)
  cancel(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ReqContext() ctx: RequestCtx) {
    return this.app.cancel(user, id, ctx)
  }

  @Post('campanhas/:id/duplicar')
  @HttpCode(200)
  duplicate(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ReqContext() ctx: RequestCtx) {
    return this.app.duplicate(user, id, ctx)
  }

  @Delete('campanhas/:id')
  @HttpCode(200)
  remove(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ReqContext() ctx: RequestCtx) {
    return this.app.remove(user, id, ctx)
  }

  @Post('imagens')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 1024 * 1024 } }))
  upload(@CurrentUser() user: AuthUser, @UploadedFile() file: Express.Multer.File | undefined, @ReqContext() ctx: RequestCtx) {
    return this.app.uploadImage(user, file, ctx)
  }
}
