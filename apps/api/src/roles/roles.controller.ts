import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common'
import { ApiProperty, ApiTags } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsOptional, IsString, Length, MaxLength, ValidateNested, IsObject, IsUUID, Matches } from 'class-validator'
import { CurrentUser, ReqContext, type RequestCtx, RequirePermission } from '../common/decorators'
import { MODULE_KEYS, MODULES, type ModuleKey, type Scope } from '../common/permissions'
import type { AuthUser } from '../common/types'
import { RolesService } from './roles.service'

class PermissionDto {
  @ApiProperty({ enum: MODULE_KEYS }) @IsIn(MODULE_KEYS as unknown as string[]) module!: ModuleKey
  @ApiProperty() @IsBoolean() view!: boolean
  @ApiProperty() @IsBoolean() create!: boolean
  @ApiProperty() @IsBoolean() edit!: boolean
  @ApiProperty() @IsBoolean() delete!: boolean
  @ApiProperty() @IsBoolean() export!: boolean
  @ApiProperty({ enum: ['OWN', 'UNIT', 'ALL'] }) @IsIn(['OWN', 'UNIT', 'ALL']) scope!: Scope
}

class RoleDto {
  @ApiProperty() @IsString() @Length(2, 60) name!: string
  @ApiProperty({ required: false }) @IsOptional() @IsString() @MaxLength(300) description?: string
  @ApiProperty() @IsBoolean() require2fa!: boolean
  @ApiProperty({ required: false, description: 'Horário de acesso: { enabled, days[0..6] = { from, to } | null }' }) @IsOptional() @IsObject() loginHours?: Record<string, unknown> | null
  @ApiProperty({ required: false, description: 'Números de WhatsApp que o perfil monitora (vazio = todos)' }) @IsOptional() @IsArray() @ArrayMaxSize(100) @IsUUID('all', { each: true }) monitorNumberIds?: string[]
  @ApiProperty({ required: false, description: 'Telas do menu que o perfil não vê (endereços, ex.: /fretes/conciliacao)' }) @IsOptional() @IsArray() @ArrayMaxSize(300) @IsString({ each: true }) @Matches(/^\/[a-z0-9/?=_-]{0,80}$/, { each: true }) hiddenScreens?: string[]
  @ApiProperty({ required: false, enum: ['VENDA', 'COMPRA', 'AMBOS'], description: 'Cotação de frete: de venda, de compra ou as duas' }) @IsOptional() @IsIn(['VENDA', 'COMPRA', 'AMBOS']) freightQuoteMode?: 'VENDA' | 'COMPRA' | 'AMBOS'
  @ApiProperty() @IsBoolean() active!: boolean
  @ApiProperty({ type: [PermissionDto] })
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => PermissionDto)
  permissions!: PermissionDto[]
}

@ApiTags('Perfis de acesso')
@Controller('roles')
export class RolesController {
  constructor(private readonly roles: RolesService) {}

  @Get('modules')
  @RequirePermission('perfis', 'view')
  modules() {
    return MODULES
  }

  @Get()
  @RequirePermission('perfis', 'view')
  list(@CurrentUser() user: AuthUser) {
    return this.roles.list(user.tenantId)
  }

  /** Números de WhatsApp para escolher quais o perfil monitora. */
  @Get('numeros-whatsapp')
  @RequirePermission('perfis', 'view')
  numbers(@CurrentUser() user: AuthUser) {
    return this.roles.whatsappNumbers(user.tenantId)
  }

  /** Lista enxuta para o seletor de perfil no cadastro de usuários. */
  @Get('options')
  @RequirePermission('usuarios', 'view')
  async options(@CurrentUser() user: AuthUser) {
    const roles = await this.roles.list(user.tenantId)
    return roles.filter((r) => r.active).map((r) => ({ id: r.id, name: r.name }))
  }

  @Get(':id')
  @RequirePermission('perfis', 'view')
  get(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.roles.get(user.tenantId, id)
  }

  @Post()
  @RequirePermission('perfis', 'create')
  create(@CurrentUser() user: AuthUser, @Body() dto: RoleDto, @ReqContext() ctx: RequestCtx) {
    return this.roles.create(user, dto, ctx)
  }

  @Put(':id')
  @RequirePermission('perfis', 'edit')
  update(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RoleDto, @ReqContext() ctx: RequestCtx) {
    return this.roles.update(user, id, dto, ctx)
  }

  @Delete(':id')
  @HttpCode(200)
  @RequirePermission('perfis', 'delete')
  async remove(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ReqContext() ctx: RequestCtx) {
    await this.roles.remove(user, id, ctx)
    return { ok: true }
  }
}
