import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Put, Query, UploadedFile, UseInterceptors } from '@nestjs/common'
import { FileInterceptor } from '@nestjs/platform-express'
import { ApiTags } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import { ArrayMaxSize, IsArray, IsBoolean, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min, ValidateNested } from 'class-validator'
import { CurrentUser, ReqContext, type RequestCtx } from '../common/decorators'
import type { AuthUser } from '../common/types'
import { ComprasService } from './compras.service'

class SupplierDto {
  @IsString() @MaxLength(160) name!: string
  @IsOptional() @IsString() @MaxLength(30) document?: string | null
  @IsOptional() @IsString() @MaxLength(120) contactName?: string | null
  @IsOptional() @IsString() @MaxLength(30) phone?: string | null
  @IsOptional() @IsString() @MaxLength(160) email?: string | null
  @IsOptional() @IsString() @MaxLength(120) city?: string | null
  @IsOptional() @IsString() @MaxLength(1000) notes?: string | null
  @IsOptional() @IsBoolean() active?: boolean
}

class ImportDto {
  @IsUUID() supplierId!: string
  @Type(() => Number) @IsInt() @Min(0) @Max(200) headerRow!: number
  @IsString() @MaxLength(2000) map!: string
  @IsOptional() @IsString() @MaxLength(5) replace?: string
}

class ItemsQuery {
  @IsOptional() @IsUUID() supplierId?: string
  @IsOptional() @IsString() @MaxLength(100) search?: string
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(10_000) page?: number
}

class SearchQuery {
  @IsString() @MaxLength(100) q!: string
}

class QuoteLineDto {
  @IsUUID() itemId!: string
  @Type(() => Number) @IsInt() @Min(1) @Max(100_000) qty!: number
}

class QuoteDto {
  @IsUUID() supplierId!: string
  @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => QuoteLineDto) lines!: QuoteLineDto[]
  @IsOptional() @IsString() @MaxLength(500) note?: string | null
}

class QuotesQuery {
  @IsOptional() @IsUUID() supplierId?: string
}

/** Compras: fornecedores, tabelas de peças, busca para cotar e cotação pelo WhatsApp Web. */
@ApiTags('Compras')
@Controller('compras')
export class ComprasController {
  constructor(private readonly svc: ComprasService) {}

  @Get('fornecedores')
  suppliers(@CurrentUser() user: AuthUser) {
    return this.svc.suppliers(user)
  }

  @Post('fornecedores')
  createSupplier(@CurrentUser() user: AuthUser, @Body() dto: SupplierDto, @ReqContext() ctx: RequestCtx) {
    return this.svc.createSupplier(user, dto, ctx)
  }

  @Put('fornecedores/:id')
  updateSupplier(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SupplierDto, @ReqContext() ctx: RequestCtx) {
    return this.svc.updateSupplier(user, id, dto, ctx)
  }

  @Delete('fornecedores/:id')
  removeSupplier(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ReqContext() ctx: RequestCtx) {
    return this.svc.removeSupplier(user, id, ctx)
  }

  @Post('importar/previa')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 100 * 1024 * 1024 } }))
  preview(@CurrentUser() user: AuthUser, @UploadedFile() file: Express.Multer.File | undefined) {
    return this.svc.preview(user, file)
  }

  @Post('importar')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 100 * 1024 * 1024 } }))
  importTable(@CurrentUser() user: AuthUser, @Body() dto: ImportDto, @UploadedFile() file: Express.Multer.File | undefined, @ReqContext() ctx: RequestCtx) {
    return this.svc.importTable(user, dto, file, ctx)
  }

  @Get('importacoes')
  imports(@CurrentUser() user: AuthUser) {
    return this.svc.imports(user)
  }

  @Get('pecas')
  items(@CurrentUser() user: AuthUser, @Query() q: ItemsQuery) {
    return this.svc.items(user, q)
  }

  @Get('busca')
  search(@CurrentUser() user: AuthUser, @Query() q: SearchQuery) {
    return this.svc.search(user, q.q)
  }

  @Post('cotacoes')
  quote(@CurrentUser() user: AuthUser, @Body() dto: QuoteDto, @ReqContext() ctx: RequestCtx) {
    return this.svc.quote(user, dto, ctx)
  }

  @Get('cotacoes')
  quotes(@CurrentUser() user: AuthUser, @Query() q: QuotesQuery) {
    return this.svc.quotes(user, q.supplierId)
  }
}
