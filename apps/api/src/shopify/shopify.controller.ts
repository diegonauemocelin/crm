import { BadRequestException, Body, Controller, Get, HttpCode, Post, Put, Query } from '@nestjs/common'
import { ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger'
import { Throttle } from '@nestjs/throttler'
import { Type } from 'class-transformer'
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsNumber, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator'
import { AuditService } from '../audit/audit.service'
import { encrypt } from '../common/crypto'
import { CurrentUser, ReqContext, type RequestCtx, RequirePermission } from '../common/decorators'
import type { AuthUser } from '../common/types'
import { cleanShop, type ShopifySettings } from './shopify'
import { ShopifyService } from './shopify.service'

class ShopifyDto {
  @ApiProperty() @IsBoolean() enabled!: boolean
  @ApiProperty() @IsString() @MaxLength(200) shop!: string
  @ApiProperty() @IsString() @MaxLength(200) clientId!: string
  @ApiPropertyOptional({ description: 'Vazio mantém o atual' }) @IsOptional() @IsString() @MaxLength(300) clientSecret?: string
  @ApiPropertyOptional({ description: 'Vazio mantém o atual' }) @IsOptional() @IsString() @MaxLength(300) token?: string
  @ApiPropertyOptional() @IsOptional() @IsBoolean() clearToken?: boolean
  @ApiProperty() @IsIn(['NAO_ENVIAR', 'REGRA']) priceMode!: 'NAO_ENVIAR' | 'REGRA'
  @ApiProperty() @Type(() => Number) @IsNumber() @Min(0) @Max(1000) exchangeRate!: number
  @ApiProperty() @Type(() => Number) @IsNumber() @Min(-90) @Max(1000) markupPct!: number
  @ApiProperty() @IsIn(['CENTAVOS', 'NOVENTA', 'INTEIRO']) rounding!: 'CENTAVOS' | 'NOVENTA' | 'INTEIRO'
  @ApiProperty() @IsArray() @ArrayMaxSize(100) @IsString({ each: true }) @MaxLength(80, { each: true }) brands!: string[]
  @ApiProperty() @IsBoolean() onlyInStock!: boolean
  @ApiProperty() @IsIn(['DRAFT', 'ACTIVE']) newStatus!: 'DRAFT' | 'ACTIVE'
  @ApiProperty() @IsString() @MaxLength(120) vendor!: string
  @ApiProperty() @Type(() => Number) @IsInt() @Min(15) @Max(1440) everyMin!: number
  @ApiProperty() @IsString() @MaxLength(120) locationId!: string
  @ApiPropertyOptional() @IsOptional() @IsIn(['PTAX', 'MANUAL']) rateSource?: 'PTAX' | 'MANUAL'
  @ApiPropertyOptional() @IsOptional() @IsIn(['gemini', 'claude']) aiProvider?: 'gemini' | 'claude'
  @ApiPropertyOptional() @IsOptional() @IsBoolean() aiEnabled?: boolean
  @ApiPropertyOptional() @IsOptional() @IsIn(['pt', 'es', 'en']) language?: 'pt' | 'es' | 'en'
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) categoryId?: string
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) categoryName?: string
  @ApiPropertyOptional() @IsOptional() @IsBoolean() collections?: boolean
}

class CategoryQueryDto {
  @IsString() @MaxLength(80) busca!: string
}

class PurgeDto {
  @ApiProperty() @IsString() @MaxLength(20) confirm!: string
}

function view(s: ShopifySettings) {
  const { clientSecretEnc, tokenEnc, ...rest } = s
  return { ...rest, hasSecret: !!clientSecretEnc, hasToken: !!tokenEnc }
}

@ApiTags('Shopify')
@Controller('integracoes/shopify')
export class ShopifyController {
  constructor(
    private readonly shopify: ShopifyService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  @RequirePermission('configuracoes', 'view')
  async get(@CurrentUser() user: AuthUser) {
    const [s, state, overview] = await Promise.all([this.shopify.config(user.tenantId), this.shopify.state(user.tenantId), this.shopify.overview(user.tenantId)])
    return { ...view(s), state, overview }
  }

  @Put()
  @RequirePermission('configuracoes', 'edit')
  async save(@CurrentUser() user: AuthUser, @Body() dto: ShopifyDto, @ReqContext() ctx: RequestCtx) {
    const shop = dto.shop.trim() ? cleanShop(dto.shop) : ''
    if (shop === null) throw new BadRequestException('Endereço da loja inválido. Use o endereço do Shopify, ex.: usaparts.myshopify.com')
    const current = await this.shopify.config(user.tenantId)
    const { clientSecret, token, clearToken, ...rest } = dto
    const next: ShopifySettings = {
      ...current,
      ...rest,
      shop,
      clientId: dto.clientId.trim(),
      brands: [...new Set(dto.brands.map((b) => b.trim()).filter(Boolean))],
      vendor: dto.vendor.trim(),
      locationId: dto.locationId.trim(),
      rateSource: dto.rateSource ?? current.rateSource,
      aiEnabled: dto.aiEnabled ?? current.aiEnabled,
      aiProvider: dto.aiProvider ?? current.aiProvider,
      language: dto.language ?? current.language,
      categoryId: dto.categoryId === undefined ? current.categoryId : dto.categoryId.trim(),
      categoryName: dto.categoryName === undefined ? current.categoryName : dto.categoryName.trim(),
      collections: dto.collections ?? current.collections,
      exchangeRateAt: dto.exchangeRate !== current.exchangeRate ? new Date().toISOString() : current.exchangeRateAt,
      clientSecretEnc: clientSecret?.trim() ? encrypt(clientSecret.trim()) : current.clientSecretEnc,
      tokenEnc: clearToken ? null : token?.trim() ? encrypt(token.trim()) : current.tokenEnc,
    }
    if (next.enabled && (!next.shop || (!next.tokenEnc && (!next.clientId || !next.clientSecretEnc)))) {
      throw new BadRequestException('Para ligar, informe o endereço da loja e o Client ID e o Client secret do app (ou o token de um app antigo).')
    }
    // Câmbio automático: o número vem do Banco Central (o que veio da tela não vale).
    if (next.rateSource === 'PTAX') {
      next.exchangeRate = current.rateSource === 'PTAX' ? current.exchangeRate : 0
      next.exchangeRateAt = current.rateSource === 'PTAX' ? current.exchangeRateAt : null
      const p = await this.shopify.ptax().catch(() => null)
      if (p) Object.assign(next, { exchangeRate: p.rate, exchangeRateAt: p.at })
      else if (!(next.exchangeRate > 0)) throw new BadRequestException('O Banco Central não respondeu agora. Tente salvar de novo em alguns minutos ou use o câmbio informado à mão.')
    }
    if (next.priceMode === 'REGRA' && !(next.exchangeRate > 0)) throw new BadRequestException('Para enviar preços, informe o câmbio (reais por dólar).')
    await this.shopify.save(user.tenantId, next)
    await this.audit.byUser(user, ctx, 'settings.shopify_updated', 'settings', 'shopify', {
      ativo: next.enabled,
      loja: next.shop,
      preco: next.priceMode,
      cambio: next.exchangeRate,
      margem: next.markupPct,
      marcas: next.brands.length,
      novoComo: next.newStatus,
      segredoAlterado: !!clientSecret,
      tokenAlterado: !!token || !!clearToken,
    })
    return { ...view(next), state: await this.shopify.state(user.tenantId), overview: await this.shopify.overview(user.tenantId) }
  }

  /** Prévia dos preços em dólar com a regra salva (para revisar antes de ligar ou depois de mudar o câmbio). */
  @Get('precos')
  @RequirePermission('configuracoes', 'view')
  prices(@CurrentUser() user: AuthUser) {
    return this.shopify.pricePreview(user.tenantId)
  }

  /** Apaga todos os produtos do Shopify para recadastrar pela Magazord (pede a palavra APAGAR). */
  @Post('apagar-tudo')
  @HttpCode(200)
  @Throttle({ default: { limit: 2, ttl: 60_000 } })
  @RequirePermission('configuracoes', 'delete')
  async purge(@CurrentUser() user: AuthUser, @Body() dto: PurgeDto, @ReqContext() ctx: RequestCtx) {
    if (dto.confirm !== 'APAGAR') throw new BadRequestException('Digite APAGAR para confirmar.')
    await this.audit.byUser(user, ctx, 'shopify.purge_requested', 'settings', 'shopify')
    try {
      await this.shopify.purge(user.tenantId)
    } catch (err) {
      throw new BadRequestException((err as Error).message)
    }
    return { ok: true }
  }

  /** Categorias da taxonomia do Shopify (ex.: "heavy machinery"). */
  @Get('categorias')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @RequirePermission('configuracoes', 'edit')
  async categories(@CurrentUser() user: AuthUser, @Query() q: CategoryQueryDto) {
    try {
      return await this.shopify.searchCategories(user.tenantId, q.busca.trim())
    } catch (err) {
      throw new BadRequestException((err as Error).message)
    }
  }

  /** Último fechamento PTAX (venda) do Banco Central, para o botão "Buscar PTAX". */
  @Get('ptax')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @RequirePermission('configuracoes', 'view')
  async ptax() {
    try {
      return await this.shopify.ptax(true)
    } catch (err) {
      throw new BadRequestException((err as Error).message)
    }
  }

  @Post('testar')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @RequirePermission('configuracoes', 'edit')
  async test(@CurrentUser() user: AuthUser) {
    try {
      return { ok: true, ...(await this.shopify.test(user.tenantId)) }
    } catch (err) {
      return { ok: false, error: (err as Error).message }
    }
  }

  @Post('sincronizar')
  @HttpCode(200)
  @Throttle({ default: { limit: 6, ttl: 60_000 } })
  @RequirePermission('configuracoes', 'edit')
  async sync(@CurrentUser() user: AuthUser, @ReqContext() ctx: RequestCtx) {
    const s = await this.shopify.config(user.tenantId)
    if (!s.enabled) throw new BadRequestException('Ligue a integração antes de sincronizar.')
    await this.audit.byUser(user, ctx, 'shopify.sync_requested', 'settings', 'shopify')
    void this.shopify.sync(user.tenantId).catch(() => undefined)
    return { ok: true }
  }
}
