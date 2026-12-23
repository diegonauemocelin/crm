import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Put, UploadedFile, UseInterceptors } from '@nestjs/common'
import { FileInterceptor } from '@nestjs/platform-express'
import { ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import { ArrayMaxSize, IsArray, IsIn, IsInt, IsObject, IsOptional, IsString, IsUUID, Max, MaxLength, Min, ValidateNested } from 'class-validator'
import { CurrentUser, ReqContext, type RequestCtx } from '../common/decorators'
import type { AuthUser } from '../common/types'
import { FILES_MAX, GROUPS_MAX, RUNS_MAX, TEXT_MAX } from './grupos-envio'
import { GruposEnvioService } from './grupos-envio.service'
import { MEDIA_MAX_BYTES } from './mensagens'

class GroupDto {
  @ApiProperty() @IsString() @MaxLength(60) jid!: string
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsString() @MaxLength(120) name?: string | null
}

class BroadcastDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) name?: string
  @ApiProperty() @IsUUID() numberId!: string
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(TEXT_MAX) text?: string
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @ArrayMaxSize(FILES_MAX) @IsUUID('all', { each: true }) fileIds?: string[]
  /** Nome de cada arquivo enviado agora (fileId → nome). */
  @ApiPropertyOptional() @IsOptional() @IsObject() fileNames?: Record<string, string>
  @ApiProperty({ type: [GroupDto] }) @IsArray() @ArrayMaxSize(GROUPS_MAX) @ValidateNested({ each: true }) @Type(() => GroupDto) groups!: GroupDto[]
  @ApiProperty({ enum: ['AGORA', 'UMA_VEZ', 'REPETIR'] }) @IsIn(['AGORA', 'UMA_VEZ', 'REPETIR']) mode!: string
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsString() @MaxLength(20) at?: string | null
  @ApiPropertyOptional({ type: [Number] }) @IsOptional() @IsArray() @ArrayMaxSize(7) @IsInt({ each: true }) @Min(0, { each: true }) @Max(6, { each: true }) weekdays?: number[]
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsString() @MaxLength(10) until?: string | null
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @ArrayMaxSize(RUNS_MAX) @IsString({ each: true }) @MaxLength(10, { each: true }) dates?: string[]
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsString() @MaxLength(5) time?: string | null
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(60) gapMin?: number
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(60) gapMax?: number
}

class StatusDto {
  @ApiProperty({ enum: ['pausar', 'continuar', 'cancelar'] }) @IsIn(['pausar', 'continuar', 'cancelar']) action!: 'pausar' | 'continuar' | 'cancelar'
}

/** Marketing › Grupos do WhatsApp: material programado para grupos de um número. */
@ApiTags('whatsapp-grupos')
@Controller('whatsapp-grupos')
export class GruposEnvioController {
  constructor(private readonly service: GruposEnvioService) {}

  @Get('numeros')
  numbers(@CurrentUser() user: AuthUser) {
    return this.service.numbers(user)
  }

  @Get('numeros/:id/grupos')
  groups(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.groups(user, id)
  }

  @Post('arquivos')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MEDIA_MAX_BYTES, files: 1 } }))
  upload(@CurrentUser() user: AuthUser, @UploadedFile() file: Express.Multer.File | undefined) {
    return this.service.upload(user, file)
  }

  @Get()
  list(@CurrentUser() user: AuthUser) {
    return this.service.list(user)
  }

  @Get(':id')
  get(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.get(user, id)
  }

  @Post()
  create(@CurrentUser() user: AuthUser, @Body() dto: BroadcastDto, @ReqContext() ctx: RequestCtx) {
    return this.service.create(user, dto, ctx)
  }

  @Put(':id')
  update(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: BroadcastDto, @ReqContext() ctx: RequestCtx) {
    return this.service.update(user, id, dto, ctx)
  }

  @Post(':id/situacao')
  status(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: StatusDto, @ReqContext() ctx: RequestCtx) {
    return this.service.setStatus(user, id, dto.action, ctx)
  }

  @Delete(':id')
  remove(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ReqContext() ctx: RequestCtx) {
    return this.service.remove(user, id, ctx)
  }
}
