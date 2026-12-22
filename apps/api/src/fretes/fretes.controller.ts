import { BadRequestException, Body, ForbiddenException, Controller, Delete, Get, Headers, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, Res, UploadedFile, UploadedFiles, UseInterceptors } from '@nestjs/common'
import { SCHEDULE_PERIODS, SCHEDULE_STATUSES, type SchedulePeriod, type ScheduleStatus } from './coletas'
import { can } from '../common/permissions'
import { FileInterceptor, FilesInterceptor } from '@nestjs/platform-express'
import { ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger'
import { Throttle } from '@nestjs/throttler'
import { Type } from 'class-transformer'
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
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
import { CurrentUser, Public, ReqContext, type RequestCtx } from '../common/decorators'
import type { AuthUser } from '../common/types'
import { ICMS_MODES } from './catalogo'
import { checkFormula } from './formula'
import { CotacaoService } from './cotacao.service'
import { IMPORT_MAX_BYTES, ImportacaoService, readSheets } from './importacao.service'
import { PainelService } from './painel.service'
import { TabelasService } from './tabelas.service'
import { TransportadorasService } from './transportadoras.service'
import { IntegracoesService } from './integracoes.service'
import { CteService } from './cte.service'
import { MagazordService } from '../integracoes/magazord.service'
import { parseFreightOptions } from '../assistente/frete'
import { CARRIER_LIST } from './filtro-transportadoras'

const DATE = /^\d{4}-\d{2}-\d{2}$/
const nullable = ValidateIf((_, v) => v !== null)

class ContactDto {
  @IsString() @Length(1, 120) name!: string
  @IsOptional() @nullable @IsString() @MaxLength(80) role?: string | null
  @IsOptional() @nullable @IsString() @MaxLength(40) phone?: string | null
  @IsOptional() @nullable @IsString() @MaxLength(160) email?: string | null
}

class CarrierDto {
  @ApiProperty() @IsString() @Length(11, 18) cnpj!: string
  @ApiProperty() @IsString() @Length(2, 160) legalName!: string
  @ApiPropertyOptional() @IsOptional() @nullable @IsString() @MaxLength(120) name?: string | null
  @ApiPropertyOptional() @IsOptional() @nullable @IsString() @MaxLength(120) quoteName?: string | null
  @IsOptional() @nullable @IsString() @MaxLength(10) zip?: string | null
  @IsOptional() @nullable @IsString() @MaxLength(240) address?: string | null
  @IsOptional() @nullable @IsString() @MaxLength(120) city?: string | null
  @IsOptional() @nullable @IsString() @MaxLength(2) state?: string | null
  @IsOptional() @nullable @IsString() @MaxLength(40) phone?: string | null
  @IsOptional() @nullable @IsEmail({}, { message: 'E-mail inválido.' }) @MaxLength(160) email?: string | null
  @IsOptional() @IsArray() @ArrayMaxSize(30) @ValidateNested({ each: true }) @Type(() => ContactDto) contacts?: ContactDto[]
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsString({ each: true }) modes?: string[]
  @IsOptional() @IsArray() @ArrayMaxSize(50) @IsUUID('all', { each: true }) unitIds?: string[]
  @IsOptional() @IsBoolean() useReceiverAsRecipient?: boolean
  @IsOptional() @IsObject() externalCodes?: Record<string, string>
  @IsOptional() @nullable @IsString() @MaxLength(4000) notes?: string | null
  @IsOptional() @IsBoolean() active?: boolean
  /** Coletas (validadas no serviço): [{ unitId, days, cutoff, pickup, minutes, note }]. */
  @IsOptional() @IsArray() @ArrayMaxSize(40) pickups?: unknown[]
  @IsOptional() @IsIn(['TRANSPORTADORA', 'PRESTADOR']) kind?: string
  @IsOptional() @IsIn(['COLETA', 'DESPACHO']) pickupMode?: string
  /** Só vem coletar quando a expedição agenda. */
  @IsOptional() @IsBoolean() pickupBySchedule?: boolean
  @IsOptional() @IsBoolean() pickupCountsRequired?: boolean
  @IsOptional() @nullable @IsNumber() @Min(0) @Max(100000) dropOffCost?: number | null
  @IsOptional() @nullable @IsUUID() dropOffProviderId?: string | null
  @IsOptional() @IsBoolean() reconcile?: boolean
  @IsOptional() @IsBoolean() quote?: boolean
  @IsOptional() @IsBoolean() redispatch?: boolean
  @IsOptional() @IsBoolean() pickup?: boolean
}

class MelhorEnvioDto {
  @IsOptional() @IsBoolean() enabled?: boolean
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(4000) token?: string | null
  @IsOptional() @IsString() @MaxLength(120) email?: string
  @IsOptional() @IsBoolean() sandbox?: boolean
  @IsOptional() @IsArray() @ArrayMaxSize(100) @IsInt({ each: true }) services?: number[]
}

class CorreiosProductDto {
  @IsString() @MaxLength(10) code!: string
  @IsString() @MaxLength(40) name!: string
}

class CorreiosDto {
  @IsOptional() @IsBoolean() enabled?: boolean
  @IsOptional() @IsString() @MaxLength(60) user?: string
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(200) accessCode?: string | null
  @IsOptional() @IsString() @MaxLength(20) postCard?: string
  @IsOptional() @IsArray() @ArrayMaxSize(10) @ValidateNested({ each: true }) @Type(() => CorreiosProductDto) products?: CorreiosProductDto[]
}

class BraspressUnitDto {
  @IsUUID() unitId!: string
  @IsOptional() @IsString() @MaxLength(60) user?: string
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(200) password?: string | null
  @IsOptional() @IsBoolean() remove?: boolean
}

class AlfaUnitDto {
  @IsUUID() unitId!: string
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(120) key?: string | null
  @IsOptional() @IsBoolean() remove?: boolean
}

class AlfaDto {
  @IsOptional() @ValidateNested() @Type(() => AlfaUnitDto) unit?: AlfaUnitDto
  @IsOptional() @IsBoolean() enabled?: boolean
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(120) key?: string | null
}

class BraspressDto {
  @IsOptional() @ValidateNested() @Type(() => BraspressUnitDto) unit?: BraspressUnitDto
  @IsOptional() @IsBoolean() enabled?: boolean
  @IsOptional() @IsString() @MaxLength(60) user?: string
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(200) password?: string | null
  @IsOptional() @IsIn(['R', 'A']) modal?: 'R' | 'A'
}

class JadlogModalityDto {
  @IsInt() @Min(0) @Max(9999) code!: number
  @IsString() @MaxLength(40) name!: string
}

class JadlogDto {
  @IsOptional() @IsBoolean() enabled?: boolean
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(500) token?: string | null
  @IsOptional() @IsString() @MaxLength(20) cnpj?: string
  @IsOptional() @IsString() @MaxLength(10) account?: string
  @IsOptional() @IsString() @MaxLength(5) contract?: string
  @IsOptional() @IsArray() @ArrayMaxSize(3) @ValidateNested({ each: true }) @Type(() => JadlogModalityDto) modalities?: JadlogModalityDto[]
  @IsOptional() @IsIn(['D', 'R']) delivery?: 'D' | 'R'
  @IsOptional() @IsNumber() @Min(0) @Max(1000) cubageFactor?: number
}

class RodonavesDto {
  @IsOptional() @IsBoolean() enabled?: boolean
  @IsOptional() @IsString() @MaxLength(80) user?: string
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(200) password?: string | null
  @IsOptional() @IsString() @MaxLength(20) cnpj?: string
  @IsOptional() @IsString() @MaxLength(80) contactName?: string
  @IsOptional() @IsString() @MaxLength(30) contactPhone?: string
}

class CheckedTableDto {
  @IsUUID() tableId!: string
  @IsOptional() @nullable @IsString() @MaxLength(300) note?: string | null
  @IsOptional() @IsBoolean() remove?: boolean
}

class AzulDto {
  @IsOptional() @IsBoolean() enabled?: boolean
  @IsOptional() @IsString() @MaxLength(120) email?: string
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(200) password?: string | null
  @IsOptional() @IsBoolean() sandbox?: boolean
  @IsOptional() @IsBoolean() pickup?: boolean
  @IsOptional() @IsArray() @IsString({ each: true }) @MaxLength(20, { each: true }) services?: string[]
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(1000) cubageFactor?: number
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(10000) displacementFee?: number
}

class DhlDto {
  @IsOptional() @IsBoolean() enabled?: boolean
  @IsOptional() @IsString() @MaxLength(120) apiKey?: string
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(200) apiSecret?: string | null
  @IsOptional() @IsString() @MaxLength(20) accountNumber?: string
  @IsOptional() @IsBoolean() sandbox?: boolean
  @IsOptional() @IsIn(['NACIONAL', 'INTERNACIONAL', 'AMBOS']) scope?: 'NACIONAL' | 'INTERNACIONAL' | 'AMBOS'
}

class SswDto {
  @IsOptional() @IsInt() @Min(0) @Max(10) index?: number
  @IsOptional() @IsBoolean() remove?: boolean
  @IsOptional() @IsBoolean() enabled?: boolean
  @IsOptional() @IsString() @MaxLength(60) name?: string
  @IsOptional() @IsString() @MaxLength(10) domain?: string
  @IsOptional() @IsString() @MaxLength(60) login?: string
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(200) password?: string | null
  @IsOptional() @IsString() @MaxLength(20) cnpj?: string
  @IsOptional() @IsNumber() @Min(1) @Max(99999) goods?: number
}

class BoxesDto {
  /** Lista completa das caixas (validada e limpa no serviço: cleanBoxes). */
  @IsArray() @ArrayMaxSize(50) list!: unknown[]
}

class MagazordFreightItemDto {
  @IsString() @Length(1, 80) sku!: string
  @IsInt() @Min(1) @Max(10_000) quantity!: number
}

class MagazordFreightDto {
  @Matches(/^\d{5}-?\d{3}$/) cep!: string
  /** Valor da NF: dividido entre as unidades como preço de cada uma (a loja usa no seguro/ad valorem). */
  @IsNumber() @Min(0) @Max(100_000_000) cargoValue!: number
  @IsArray() @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => MagazordFreightItemDto) items!: MagazordFreightItemDto[]
}

class JtDto {
  @IsOptional() @IsBoolean() enabled?: boolean
  @IsOptional() @IsIn(['PRODUCAO', 'TESTE']) env?: 'PRODUCAO' | 'TESTE'
  @IsOptional() @IsString() @MaxLength(30) apiAccount?: string
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(200) privateKey?: string | null
  @IsOptional() @IsString() @MaxLength(30) customerCode?: string
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(100) password?: string | null
  @IsOptional() @IsArray() @ArrayMaxSize(4) @IsString({ each: true }) types?: string[]
  @IsOptional() @IsIn(['01', '02']) serviceType?: '01' | '02'
}

class CampaignsDto {
  /** Lista completa das campanhas (validada e limpa no serviço: cleanCampaigns). */
  @IsArray() @ArrayMaxSize(100) list!: unknown[]
}

class RedispatchesDto {
  /** Endereços do Centro Logístico (de onde sai o redespacho) e as opções do 1º trecho (validados no serviço: cleanRedispatches). */
  @IsOptional() @IsArray() @ArrayMaxSize(30) hubs?: unknown[]
  @IsArray() @ArrayMaxSize(100) list!: unknown[]
}

class IntegrationsDto {
  @IsOptional() @IsObject() @ValidateNested() @Type(() => BraspressDto) braspress?: BraspressDto
  @IsOptional() @IsObject() @ValidateNested() @Type(() => JadlogDto) jadlog?: JadlogDto
  @IsOptional() @IsObject() @ValidateNested() @Type(() => JtDto) jt?: JtDto
  @IsOptional() @IsObject() @ValidateNested() @Type(() => RodonavesDto) rodonaves?: RodonavesDto
  @IsOptional() @IsObject() @ValidateNested() @Type(() => AzulDto) azul?: AzulDto
  @IsOptional() @IsObject() @ValidateNested() @Type(() => DhlDto) dhl?: DhlDto
  @IsOptional() @IsObject() @ValidateNested() @Type(() => SswDto) ssw?: SswDto
  @IsOptional() @IsObject() @ValidateNested() @Type(() => MelhorEnvioDto) melhorEnvio?: MelhorEnvioDto
  @IsOptional() @IsObject() @ValidateNested() @Type(() => CorreiosDto) correios?: CorreiosDto
  @IsOptional() @IsObject() @ValidateNested() @Type(() => AlfaDto) alfa?: AlfaDto
}

class BulkCarrierActiveDto {
  @IsArray() @ArrayMaxSize(1000) @IsUUID('all', { each: true }) ids!: string[]
  @IsBoolean() active!: boolean
}

class BulkStatusDto {
  @IsArray() @ArrayMaxSize(500) @IsUUID('all', { each: true }) ids!: string[]
  @IsIn(['ATIVA', 'INATIVA']) status!: string
}

class BulkIdsDto {
  @IsArray() @ArrayMaxSize(500) @IsUUID('all', { each: true }) ids!: string[]
}

class BulkGoodsDto {
  @IsArray() @ArrayMaxSize(500) @IsUUID('all', { each: true }) ids!: string[]
  @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) @MaxLength(60, { each: true }) goodsTypes!: string[]
}

class BulkValidityDto {
  @IsArray() @ArrayMaxSize(500) @IsUUID('all', { each: true }) ids!: string[]
  @Matches(/^\d{4}-\d{2}-\d{2}$/) validFrom!: string
  @IsOptional() @nullable @Matches(/^\d{4}-\d{2}-\d{2}$/) validTo?: string | null
}

class TableDto {
  @ApiProperty() @IsUUID() carrierId!: string
  @ApiProperty() @IsString() @Length(2, 160) name!: string
  @IsOptional() @nullable @IsString() @MaxLength(120) quoteName?: string | null
  @IsOptional() @IsString() kind?: string
  @IsOptional() @IsString() status?: string
  @IsOptional() @IsString() modal?: string
  @ApiProperty() @Matches(DATE, { message: 'Vigência inicial inválida.' }) validFrom!: string
  @ApiProperty() @Matches(DATE, { message: 'Vigência final inválida.' }) validTo!: string
  @IsOptional() @IsArray() @ArrayMaxSize(50) @IsUUID('all', { each: true }) unitIds?: string[]
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) goodsTypes?: string[]
  @IsOptional() @IsString() personType?: string
  @IsOptional() @IsString() usage?: string
  @IsOptional() @IsBoolean() redispatch?: boolean
  @IsOptional() @nullable @IsNumber() weightMin?: number | null
  @IsOptional() @nullable @IsNumber() weightMax?: number | null
  @IsOptional() @IsBoolean() weightPerVolume?: boolean
  @IsOptional() @nullable @IsNumber() valueMin?: number | null
  @IsOptional() @nullable @IsNumber() valueMax?: number | null
  @IsOptional() @IsString() loadType?: string
  @IsOptional() @nullable @IsInt() dispatchDays?: number | null
  @IsOptional() @nullable @IsString() @MaxLength(40) serviceCode?: string | null
  @IsOptional() @nullable @IsString() @MaxLength(80) partner?: string | null
  @IsOptional() @nullable @IsString() @MaxLength(4000) notes?: string | null
}

class ComponentDto {
  @IsString() @Length(1, 30) code!: string
  @IsString() @Length(1, 80) name!: string
  @IsString() @Length(1, 500) formula!: string
  @IsOptional() @nullable @IsString() @MaxLength(500) condition?: string | null
  @IsBoolean() inTax!: boolean
  @IsOptional() @nullable @IsString() @MaxLength(200) cteName?: string | null
  @IsInt() @Min(0) @Max(100_000) order!: number
  @IsBoolean() active!: boolean
  @IsOptional() @nullable @IsString() @MaxLength(300) description?: string | null
}

class SettingsDto {
  @IsOptional() @IsIn(ICMS_MODES) icmsMode?: (typeof ICMS_MODES)[number]
  @IsOptional() @nullable @IsNumber() icmsRate?: number | null
  @IsOptional() @nullable @IsNumber() icmsRateIntra?: number | null
  @IsOptional() @IsNumber() cubageFactor?: number
  @IsOptional() @IsBoolean() useCubage?: boolean
  @IsOptional() @nullable @IsNumber() cubageExemptM3?: number | null
  /** Reforma tributária: AUTO = o CRM soma a CBS e o IBS a partir de 2027; INCLUSO = a tabela já tem os tributos novos. */
  @IsOptional() @IsIn(['AUTO', 'INCLUSO']) reformMode?: 'AUTO' | 'INCLUSO'
}

class VersionDto {
  @IsOptional() @IsArray() @ArrayMaxSize(60) @ValidateNested({ each: true }) @Type(() => ComponentDto) components?: ComponentDto[]
  @IsOptional() @ValidateNested() @Type(() => SettingsDto) settings?: SettingsDto
  @IsOptional() @nullable @IsString() @MaxLength(300) note?: string | null
}

class CtesFromDto {
  @IsOptional() @nullable @Matches(/^\d{4}-\d{2}-\d{2}$/) desde?: string | null
}

class NewVersionDto {
  @IsOptional() @IsUUID() fromVersionId?: string
  @IsOptional() @IsBoolean() withRules?: boolean
  @IsOptional() @IsString() @MaxLength(300) note?: string
}

class RuleDto {
  @IsOptional() @nullable @IsString() @MaxLength(10) cepStart?: string | null
  @IsOptional() @nullable @IsString() @MaxLength(10) cepEnd?: string | null
  @IsOptional() @nullable @IsString() @MaxLength(2) uf?: string | null
  @IsOptional() @nullable @IsString() @MaxLength(120) city?: string | null
  @IsOptional() @nullable @IsNumber() weightMin?: number | null
  @IsOptional() @nullable @IsNumber() weightMax?: number | null
  @IsOptional() @nullable @IsInt() deadlineDays?: number | null
  @IsOptional() @IsBoolean() restricted?: boolean
  @IsOptional() @IsObject() values?: Record<string, number>
  @IsOptional() @nullable @IsString() @MaxLength(300) note?: string | null
}

class TableListDto {
  @IsOptional() @IsString() @MaxLength(100) busca?: string
  @IsOptional() @Matches(CARRIER_LIST) transportadora?: string
  @IsOptional() @IsString() situacao?: string
  @IsOptional() @IsIn(['VIGENTE', 'VENCIDA', 'A_VENCER']) vigencia?: string
  @IsOptional() @IsUUID() filial?: string
}

class PageDto {
  @IsOptional() @IsString() @MaxLength(100) busca?: string
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100_000) pagina?: number
}

class MapDto {
  @IsInt() @Min(0) column!: number
  @IsString() @MaxLength(60) field!: string
  @IsOptional() @nullable @IsNumber() weightMin?: number | null
  @IsOptional() @nullable @IsNumber() weightMax?: number | null
  /** 0,001 (R$/ton → R$/kg) ou 100 (% guardado como fração no Excel). */
  @IsOptional() @nullable @IsNumber() @Min(0.000001) @Max(1000) scale?: number | null
}

class ImportDto {
  @IsInt() @Min(0) @Max(200) sheet!: number
  @IsInt() @Min(1) headerRow!: number
  @IsArray() @ArrayMaxSize(300) @ValidateNested({ each: true }) @Type(() => MapDto) mapping!: MapDto[]
  @IsOptional() @nullable @IsString() @MaxLength(300) note?: string | null
  /** Vigência informada na importação (a da transportadora): atualiza a tabela. */
  @IsOptional() @Matches(DATE, { message: 'Vigência inicial inválida.' }) validFrom?: string
  @IsOptional() @Matches(DATE, { message: 'Vigência final inválida.' }) validTo?: string
}

class SuggestDto {
  @IsInt() @Min(0) @Max(200) sheet!: number
  @IsInt() @Min(0) headerRow!: number
}

class VolumeDto {
  @IsInt() @Min(0) @Max(10_000) quantity!: number
  @IsNumber() @Min(0) weight!: number
  @IsNumber() @Min(0) length!: number
  @IsNumber() @Min(0) width!: number
  @IsNumber() @Min(0) height!: number
  /** Produto ou caixa do volume (só para mostrar no histórico). */
  @IsOptional() @IsString() @MaxLength(120) label?: string
}

class BoxSuggestDto {
  @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => VolumeDto) items!: VolumeDto[]
}

class ErpDocumentDto {
  @IsIn(['ORCAMENTO', 'PRE_NOTA']) tipo!: 'ORCAMENTO' | 'PRE_NOTA'
  @IsString() @Matches(/^\s*\d{1,12}\s*$/, { message: 'Informe o número do documento (só dígitos).' }) numero!: string
}

class QuoteDto {
  @ApiProperty() @IsUUID() unitId!: string
  @IsOptional() @nullable @IsString() @MaxLength(10) originZip?: string | null
  @ApiProperty() @IsString() @Length(5, 10) destZip!: string
  @IsOptional() @nullable @IsString() @MaxLength(120) destCity?: string | null
  @IsOptional() @nullable @IsString() @MaxLength(2) destUf?: string | null
  @ApiProperty({ enum: ['PF', 'PJ'] }) @IsIn(['PF', 'PJ']) personType!: 'PF' | 'PJ'
  @IsOptional() @nullable @IsString() @MaxLength(160) customerName?: string | null
  @IsOptional() @nullable @IsString() @MaxLength(20) customerDoc?: string | null
  @ApiProperty() @IsNumber() @Min(0) cargoValue!: number
  @IsOptional() @nullable @IsNumber() @Min(0) totalValue?: number | null
  @IsOptional() @nullable @IsNumber() @Min(0) weight?: number | null
  @IsOptional() @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => VolumeDto) volumes?: VolumeDto[]
  @IsOptional() @nullable @IsString() @MaxLength(60) goodsType?: string | null
  @IsOptional() @nullable @Matches(DATE) quoteDate?: string | null
  @IsOptional() @nullable @IsString() @MaxLength(80) reference?: string | null
  @IsOptional() @nullable @IsIn(['ORCAMENTO', 'PRE_NOTA']) erpDocType?: 'ORCAMENTO' | 'PRE_NOTA' | null
  @IsOptional() @nullable @IsString() @MaxLength(30) erpDocNumber?: string | null
  @IsOptional() @nullable @IsUUID('all') erpActionId?: string | null
  @IsOptional() @nullable @IsString() @MaxLength(2000) notes?: string | null
  @IsOptional() @IsBoolean() allowExpired?: boolean
  @IsOptional() @nullable @IsString() @MaxLength(500) expiredReason?: string | null
  @IsOptional() @IsBoolean() noInvoice?: boolean
  @ApiPropertyOptional({ enum: ['VENDA', 'COMPRA', 'TRANSFERENCIA'] }) @IsOptional() @IsIn(['VENDA', 'COMPRA', 'TRANSFERENCIA']) operation?: 'VENDA' | 'COMPRA' | 'TRANSFERENCIA'
  @IsOptional() @IsBoolean() redispatch?: boolean
  @IsOptional() @IsIn(['FILIAL', 'CENTRO']) redispatchFrom?: 'FILIAL' | 'CENTRO'
  @IsOptional() @nullable @IsString() @Matches(/^[A-Za-z0-9-]{1,60}$/) redispatchHubId?: string | null
  @IsOptional() @nullable @IsUUID() sellerId?: string | null
}

class InternationalQuoteDto {
  @ApiProperty() @IsUUID() unitId!: string
  @ApiProperty() @IsString() @Matches(/^[A-Za-z]{2}$/, { message: 'Código do país inválido (2 letras, ex.: AR).' }) countryCode!: string
  @IsOptional() @IsString() @MaxLength(20) postalCode?: string
  @ApiProperty() @IsString() @Length(1, 80) cityName!: string
  @ApiProperty() @IsNumber() @Min(0.001) @Max(5000) weight!: number
  @IsOptional() @nullable @IsNumber() @Min(0) @Max(1000) length?: number | null
  @IsOptional() @nullable @IsNumber() @Min(0) @Max(1000) width?: number | null
  @IsOptional() @nullable @IsNumber() @Min(0) @Max(1000) height?: number | null
  @IsOptional() @nullable @IsNumber() @Min(0) cargoValue?: number | null
}

class SimulateDto extends QuoteDto {
  @IsUUID() tableId!: string
  @IsUUID() versionId!: string
  @IsOptional() @IsUUID() declare unitId: string
}

class QuoteListDto extends PageDto {
  @IsOptional() @IsUUID() filial?: string
  @IsOptional() @IsUUID() vendedor?: string
  @IsOptional() @IsIn(['VENDA', 'COMPRA', 'TRANSFERENCIA']) tipo?: 'VENDA' | 'COMPRA' | 'TRANSFERENCIA'
  @IsOptional() @Matches(CARRIER_LIST) transportadora?: string
  @IsOptional() @IsIn(['CALCULADA', 'SELECIONADA', 'CANCELADA']) situacao?: string
  @IsOptional() @Matches(DATE) de?: string
  @IsOptional() @Matches(DATE) ate?: string
}

class SelectDto {
  @IsUUID() tableId!: string
  @IsOptional() @nullable @IsString() @MaxLength(500) note?: string | null
}

class FormulaDto {
  @IsString() @MaxLength(600) formula!: string
}

class UnitDto {
  @IsOptional() @nullable @IsString() @MaxLength(18) cnpj?: string | null
  @IsOptional() @nullable @IsString() @MaxLength(160) legalName?: string | null
  @IsOptional() @nullable @IsString() @MaxLength(10) zip?: string | null
  @IsOptional() @nullable @IsString() @MaxLength(240) address?: string | null
  @IsOptional() @nullable @IsString() @MaxLength(120) city?: string | null
  @IsOptional() @nullable @IsString() @MaxLength(2) state?: string | null
}

class IcmsDto {
  @IsObject() internas!: Record<string, number | null>
}

class DashboardDto {
  @IsOptional() @Matches(DATE) de?: string
  @IsOptional() @Matches(DATE) ate?: string
  @IsOptional() @IsUUID() filial?: string
  @IsOptional() @Matches(CARRIER_LIST) transportadora?: string
  /** CIF: a empresa é a tomadora do frete; FOB: outro é o tomador. */
  @IsOptional() @IsIn(['CIF', 'FOB']) frete?: 'CIF' | 'FOB'
}

function sendFile(res: Response, fileName: string, mime: string, content: Buffer | string) {
  const safe = fileName.replace(/[^\w.\- ]+/g, '_').slice(0, 120) || 'arquivo'
  res.setHeader('Content-Type', mime)
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Content-Disposition', `attachment; filename="${safe}"; filename*=UTF-8''${encodeURIComponent(fileName)}`)
  res.send(content)
}

/** Módulo de fretes: contexto, filiais, painel, transportadoras, tabelas, importação e cotações. Permissões em cada serviço. */
class CitiesSiteDto {
  @IsOptional() @ValidateIf((_, v) => v !== null && v !== '') @IsString() @MaxLength(500) url?: string | null
}

class OnlyListedDto {
  @IsBoolean() ativo!: boolean
}

class ScheduleDto {
  @IsUUID() transportadora!: string
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() filial?: string | null
  /** HOJE, AMANHA ou AAAA-MM-DD. */
  @IsString() @MaxLength(10) dia!: string
  @IsIn(SCHEDULE_PERIODS) periodo!: SchedulePeriod
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(200) observacao?: string | null
}

class ScheduleStatusDto {
  @IsIn(SCHEDULE_STATUSES) situacao!: ScheduleStatus
  /** No "Coletou": volumes e notas entregues (obrigatórios quando a transportadora pede). */
  @IsOptional() @nullable @IsInt() @Min(0) @Max(100_000) volumes?: number | null
  @IsOptional() @nullable @IsInt() @Min(0) @Max(100_000) notas?: number | null
}

class FixedArrivalDto {
  @IsUUID() transportadora!: string
  @IsOptional() @nullable @IsUUID() filial?: string | null
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/) horario!: string
}

@ApiTags('Fretes')
@Controller('fretes')
export class FretesController {
  constructor(
    private readonly painel: PainelService,
    private readonly carriers: TransportadorasService,
    private readonly tables: TabelasService,
    private readonly imports: ImportacaoService,
    private readonly quotes: CotacaoService,
    private readonly online: IntegracoesService,
    private readonly ctes: CteService,
    private readonly magazord: MagazordService,
  ) {}

  @Get('contexto')
  context(@CurrentUser() user: AuthUser) {
    return this.painel.context(user)
  }

  @Get('painel')
  dashboard(@CurrentUser() user: AuthUser, @Query() q: DashboardDto) {
    return this.painel.dashboard(user, { from: q.de, to: q.ate, unitId: q.filial, carrierId: q.transportadora })
  }

  @Get('painel/decisao')
  decision(@CurrentUser() user: AuthUser, @Query() q: DashboardDto) {
    return this.painel.decision(user, { from: q.de, to: q.ate, unitId: q.filial, carrierId: q.transportadora, pays: q.frete })
  }

  @Patch('filiais/:id')
  updateUnit(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UnitDto, @ReqContext() ctx: RequestCtx) {
    return this.painel.updateUnit(user, id, dto, ctx)
  }

  @Post('perfis/padrao')
  @HttpCode(200)
  seedRoles(@CurrentUser() user: AuthUser, @ReqContext() ctx: RequestCtx) {
    return this.painel.seedRoles(user, ctx)
  }

  @Post('filiais/padrao')
  @HttpCode(200)
  seedUnits(@CurrentUser() user: AuthUser, @ReqContext() ctx: RequestCtx) {
    return this.painel.seedUsaparts(user, ctx)
  }

  /**
   * Conferência com a loja: a mesma cotação simulada na Magazord (transportadoras integradas lá, ex.: Azul Cargo
   * e-commerce), pelo peso e medidas do cadastro de cada SKU. Só consulta; não cria pedido.
   */
  @Post('magazord-frete')
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  async magazordFreight(@CurrentUser() user: AuthUser, @Body() d: MagazordFreightDto) {
    if (!can(user.permissions, user.role.isSystem, 'fretes_cotacao', 'create')) throw new ForbiddenException('Você não tem permissão para esta ação.')
    const units = d.items.reduce((s, i) => s + i.quantity, 0)
    if (!units) throw new BadRequestException('Inclua os produtos (SKU) na cotação.')
    const price = Math.round((d.cargoValue / units) * 100) / 100
    try {
      const raw = await this.magazord.simulateFreight(user.tenantId, d.cep, d.items.map((i) => ({ sku: i.sku.trim(), quantity: i.quantity, price })))
      return { options: parseFreightOptions(raw).sort((a, b) => a.price - b.price) }
    } catch (e) {
      throw new BadRequestException((e as Error).message)
    }
  }

  /** Peso e medidas do produto pelo SKU (cadastro da Magazord), para a cotação. */
  @Get('produto-sku')
  productBySku(@CurrentUser() user: AuthUser, @Query('sku') sku: string) {
    return this.quotes.productBySku(user, typeof sku === 'string' ? sku : '')
  }

  @Get('caixas')
  boxes(@CurrentUser() user: AuthUser) {
    if (!(['fretes_cotacao', 'fretes_tabelas'] as const).some((m) => can(user.permissions, user.role.isSystem, m, 'view'))) throw new ForbiddenException('Você não tem permissão para esta ação.')
    return this.quotes.boxes(user.tenantId)
  }

  @Put('caixas')
  saveBoxes(@CurrentUser() user: AuthUser, @Body() dto: BoxesDto, @ReqContext() ctx: RequestCtx) {
    return this.quotes.saveBoxes(user, dto.list, ctx)
  }

  @Post('caixas/sugerir')
  @HttpCode(200)
  suggestBox(@CurrentUser() user: AuthUser, @Body() dto: BoxSuggestDto) {
    return this.quotes.suggestBox(user, dto.items)
  }

  /** Print do orçamento: começa a leitura (IA + Magazord + internet) e devolve o id para acompanhar (nada é salvo). */
  @Post('cotacao/pecas-ia')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @UseInterceptors(FileInterceptor('imagem', { limits: { fileSize: 8 * 1024 * 1024 } }))
  partsFromImage(@CurrentUser() user: AuthUser, @UploadedFile() file: Express.Multer.File | undefined, @Body('ia') ia?: string) {
    return this.quotes.partsFromImage(user, file, ia === 'gemini' ? 'gemini' : 'claude')
  }

  /** Andamento da leitura do print (a leitura roda em segundo plano para não estourar o tempo do proxy). */
  @Get('cotacao/pecas-ia/:id')
  partsJob(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.quotes.partsJob(user, id)
  }

  /** Selo interno "tabela conferida": tabela conferida com a transportadora e liberada conforme o contrato. */
  @Get('tabelas-conferidas')
  checkedTables(@CurrentUser() user: AuthUser) {
    return this.quotes.checkedTables(user)
  }

  @Put('tabelas-conferidas')
  setCheckedTable(@CurrentUser() user: AuthUser, @Body() dto: CheckedTableDto, @ReqContext() ctx: RequestCtx) {
    return this.quotes.setCheckedTable(user, dto, ctx)
  }

  @Get('redespachos')
  redispatches(@CurrentUser() user: AuthUser) {
    if (!(['fretes_cotacao', 'fretes_tabelas'] as const).some((m) => can(user.permissions, user.role.isSystem, m, 'view'))) throw new ForbiddenException('Você não tem permissão para esta ação.')
    return this.quotes.redispatchView(user.tenantId)
  }

  @Put('redespachos')
  saveRedispatches(@CurrentUser() user: AuthUser, @Body() dto: RedispatchesDto, @ReqContext() ctx: RequestCtx) {
    return this.quotes.saveRedispatches(user, { hubs: dto.hubs ?? [], list: dto.list }, ctx)
  }

  @Get('campanhas')
  campaigns(@CurrentUser() user: AuthUser) {
    if (!(['fretes_cotacao', 'fretes_tabelas'] as const).some((m) => can(user.permissions, user.role.isSystem, m, 'view'))) throw new ForbiddenException('Você não tem permissão para esta ação.')
    return this.quotes.campaigns(user.tenantId)
  }

  @Put('campanhas')
  async saveCampaigns(@CurrentUser() user: AuthUser, @Body() dto: CampaignsDto, @ReqContext() ctx: RequestCtx) {
    const before = await this.quotes.campaigns(user.tenantId)
    const list = await this.quotes.saveCampaigns(user, dto.list, ctx)
    // Acordos com transportadoras (ACORDO_CTE) mudaram: concilia de novo os CT-es das transportadoras envolvidas.
    const sig = (l: typeof list) => JSON.stringify(l.filter((c) => c.mode === 'ACORDO_CTE'))
    if (sig(before) !== sig(list)) {
      const touched = [...before, ...list].filter((c) => c.mode === 'ACORDO_CTE')
      const all = touched.some((c) => !c.carrierIds.length)
      const ids = all ? (await this.carriers.ids(user.tenantId)) : touched.flatMap((c) => c.carrierIds)
      void this.ctes.reconcileAgreements(user, ids)
    }
    return list
  }

  @Get('icms')
  icms(@CurrentUser() user: AuthUser) {
    // Alíquotas internas: de quem trabalha com cotação, tabelas ou filiais.
    if (!(['fretes_cotacao', 'fretes_tabelas', 'fretes_filiais'] as const).some((m) => can(user.permissions, user.role.isSystem, m, 'view'))) throw new ForbiddenException('Você não tem permissão para esta ação.')
    return this.quotes.icmsRates(user.tenantId)
  }

  @Put('icms')
  saveIcms(@CurrentUser() user: AuthUser, @Body() dto: IcmsDto, @ReqContext() ctx: RequestCtx) {
    return this.quotes.saveIcmsRates(user, dto.internas, ctx)
  }

  @Post('icms/cte')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @UseInterceptors(FilesInterceptor('arquivos', 200, { limits: { fileSize: 2 * 1024 * 1024 } }))
  learnIcms(@CurrentUser() user: AuthUser, @UploadedFiles() files: Express.Multer.File[], @ReqContext() ctx: RequestCtx) {
    return this.quotes.learnIcmsFromCtes(user, files ?? [], ctx)
  }

  @Get('cidades/busca')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  cityCoverage(@CurrentUser() user: AuthUser, @Query('cidade') city?: string, @Query('uf') uf?: string, @Query('cep') cep?: string) {
    return this.quotes.cityCoverage(user, { city, uf, cep })
  }

  @Get('cep/:cep')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  cep(@Param('cep') cep: string) {
    return this.quotes.cep(cep)
  }

  @Post('formula/validar')
  @HttpCode(200)
  checkFormula(@Body() dto: FormulaDto) {
    return checkFormula(dto.formula)
  }

  // ─────────── Transportadoras ───────────

  @Get('transportadoras')
  listCarriers(@CurrentUser() user: AuthUser, @Query('busca') search?: string, @Query('situacao') status?: string) {
    return this.carriers.list(user, { search: search?.slice(0, 100), status: status === 'active' || status === 'inactive' ? status : undefined })
  }

  @Get('transportadoras/:id')
  getCarrier(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.carriers.get(user, id)
  }

  @Post('transportadoras')
  createCarrier(@CurrentUser() user: AuthUser, @Body() dto: CarrierDto, @ReqContext() ctx: RequestCtx) {
    return this.carriers.create(user, dto, ctx)
  }

  @Post('transportadoras/situacao')
  @HttpCode(200)
  bulkCarrierActive(@CurrentUser() user: AuthUser, @Body() dto: BulkCarrierActiveDto, @ReqContext() ctx: RequestCtx) {
    return this.carriers.bulkActive(user, dto, ctx)
  }

  @Put('transportadoras/:id')
  updateCarrier(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CarrierDto, @ReqContext() ctx: RequestCtx) {
    return this.carriers.update(user, id, dto, ctx)
  }

  // ─────────── Coletas agendadas (expedição) ───────────

  @Get('coletas/agendadas')
  schedules(@CurrentUser() user: AuthUser, @Query('filial') filial?: string) {
    return this.carriers.schedules(user, filial && /^[0-9a-f-]{36}$/i.test(filial) ? filial : null)
  }

  @Post('coletas/agendadas')
  @HttpCode(200)
  addSchedule(@CurrentUser() user: AuthUser, @Body() dto: ScheduleDto, @ReqContext() ctx: RequestCtx) {
    return this.carriers.addSchedule(user, { carrierId: dto.transportadora, unitId: dto.filial ?? null, when: dto.dia, period: dto.periodo, note: dto.observacao ?? null }, ctx)
  }

  @Patch('coletas/agendadas/:id')
  setSchedule(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ScheduleStatusDto, @ReqContext() ctx: RequestCtx) {
    return this.carriers.setScheduleStatus(user, id, dto.situacao, ctx, { volumes: dto.volumes, invoices: dto.notas })
  }

  @Post('coletas/chegou')
  @HttpCode(200)
  fixedArrival(@CurrentUser() user: AuthUser, @Body() dto: FixedArrivalDto, @ReqContext() ctx: RequestCtx) {
    return this.carriers.markFixedArrival(user, { carrierId: dto.transportadora, unitId: dto.filial ?? null, slot: dto.horario }, ctx)
  }

  @Get('painel-tv')
  pickupBoard(@CurrentUser() user: AuthUser, @Query('filial') filial?: string) {
    return this.carriers.pickupBoard(user, filial && /^[0-9a-f-]{36}$/i.test(filial) ? filial : null)
  }

  @Get('transportadoras/:id/taxas')
  fees(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Query('documento') doc?: string) {
    return this.carriers.fees(user, id, doc?.slice(0, 20))
  }

  @Post('transportadoras/:id/taxas')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  // Um arquivo com as abas TDA, TDE, TDC e TVD ou vários (um por taxa), todos no campo "arquivo".
  @UseInterceptors(FilesInterceptor('arquivo', 8, { limits: { fileSize: IMPORT_MAX_BYTES } }))
  importFees(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @UploadedFiles() files: Express.Multer.File[] | undefined, @ReqContext() ctx: RequestCtx) {
    return this.carriers.importFees(user, id, files, ctx)
  }

  @Delete('transportadoras/:id/taxas')
  clearFees(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ReqContext() ctx: RequestCtx) {
    return this.carriers.clearFees(user, id, ctx)
  }

  @Get('transportadoras/:id/regioes')
  regions(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.carriers.regions(user, id)
  }

  @Put('transportadoras/:id/regioes/site')
  setCitiesSite(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CitiesSiteDto, @ReqContext() ctx: RequestCtx) {
    return this.carriers.setSite(user, id, dto.url ?? null, ctx)
  }

  /** Só cotar as cidades da lista de cidades atendidas (fora dela a tabela não entra na cotação). */
  @Put('transportadoras/:id/regioes/so-atendidas')
  setOnlyListed(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: OnlyListedDto, @ReqContext() ctx: RequestCtx) {
    return this.carriers.setOnlyListed(user, id, dto.ativo, ctx)
  }

  @Post('transportadoras/:id/regioes/site/atualizar')
  @HttpCode(200)
  @Throttle({ default: { limit: 6, ttl: 60_000 } })
  syncCitiesSite(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ReqContext() ctx: RequestCtx) {
    return this.carriers.syncSiteNow(user, id, ctx)
  }

  @Get('transportadoras/:id/regioes/cidades')
  regionCities(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Query('busca') busca?: string, @Query('pagina') pagina?: string) {
    return this.carriers.regionCities(user, id, { search: busca?.slice(0, 80), page: Number(pagina) || 1 })
  }

  @Post('transportadoras/:id/regioes')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @UseInterceptors(FileInterceptor('arquivo', { limits: { fileSize: IMPORT_MAX_BYTES } }))
  importRegions(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @UploadedFile() file: Express.Multer.File | undefined, @ReqContext() ctx: RequestCtx) {
    return this.carriers.importRegions(user, id, file, ctx)
  }

  @Delete('transportadoras/:id/regioes')
  clearRegions(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ReqContext() ctx: RequestCtx) {
    return this.carriers.clearRegions(user, id, ctx)
  }

  // ─────────── Tabelas ───────────

  @Get('tabelas')
  listTables(@CurrentUser() user: AuthUser, @Query() q: TableListDto) {
    return this.tables.list(user, { search: q.busca, carrierId: q.transportadora, status: q.situacao, validity: q.vigencia, unitId: q.filial })
  }

  @Get('tabelas/:id')
  getTable(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.tables.get(user, id)
  }

  @Post('tabelas')
  createTable(@CurrentUser() user: AuthUser, @Body() dto: TableDto, @ReqContext() ctx: RequestCtx) {
    return this.tables.create(user, dto, ctx)
  }

  /** Pede à Tcar o orçamento ou a pré-nota (chega no próximo contato da Tcar). */
  @Post('erp/documento')
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  erpRequest(@CurrentUser() user: AuthUser, @Body() dto: ErpDocumentDto) {
    return this.quotes.erpRequest(user, dto.tipo, dto.numero)
  }

  @Get('erp/documento/:id')
  erpResult(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.quotes.erpResult(user, id)
  }

  @Get('integracoes')
  integrations(@CurrentUser() user: AuthUser) {
    return this.online.view(user)
  }

  @Put('integracoes')
  saveIntegrations(@CurrentUser() user: AuthUser, @Body() dto: IntegrationsDto, @ReqContext() ctx: RequestCtx) {
    return this.online.save(user, dto, ctx)
  }

  @Get('integracoes/melhor-envio/servicos')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  melhorEnvioServices(@CurrentUser() user: AuthUser) {
    return this.online.melhorEnvioServices(user)
  }

  @Post('tabelas/mercadoria')
  @HttpCode(200)
  bulkGoods(@CurrentUser() user: AuthUser, @Body() dto: BulkGoodsDto, @ReqContext() ctx: RequestCtx) {
    return this.tables.bulkGoods(user, dto, ctx)
  }

  @Post('tabelas/vigencia')
  @HttpCode(200)
  bulkValidity(@CurrentUser() user: AuthUser, @Body() dto: BulkValidityDto, @ReqContext() ctx: RequestCtx) {
    return this.tables.bulkValidity(user, dto, ctx)
  }

  @Post('tabelas/situacao')
  @HttpCode(200)
  bulkTableStatus(@CurrentUser() user: AuthUser, @Body() dto: BulkStatusDto, @ReqContext() ctx: RequestCtx) {
    return this.tables.bulkStatus(user, dto, ctx)
  }

  @Post('tabelas/excluir')
  @HttpCode(200)
  bulkTableRemove(@CurrentUser() user: AuthUser, @Body() dto: BulkIdsDto, @ReqContext() ctx: RequestCtx) {
    return this.tables.bulkRemove(user, dto, ctx)
  }

  @Put('tabelas/:id')
  updateTable(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: TableDto, @ReqContext() ctx: RequestCtx) {
    return this.tables.update(user, id, dto, ctx)
  }

  @Delete('tabelas/:id')
  removeTable(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ReqContext() ctx: RequestCtx) {
    return this.tables.remove(user, id, ctx)
  }

  @Get('tabelas/:id/versoes/:vid')
  version(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('vid', ParseUUIDPipe) vid: string) {
    return this.tables.version(user, id, vid)
  }

  @Post('tabelas/:id/versoes')
  newVersion(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: NewVersionDto, @ReqContext() ctx: RequestCtx) {
    return this.tables.newVersion(user, id, dto.fromVersionId, ctx, { withRules: dto.withRules, note: dto.note })
  }

  @Patch('tabelas/:id/versoes/:vid')
  updateVersion(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('vid', ParseUUIDPipe) vid: string, @Body() dto: VersionDto, @ReqContext() ctx: RequestCtx) {
    return this.tables.updateVersion(user, id, vid, dto, ctx)
  }

  @Post('tabelas/:id/versoes/:vid/publicar')
  @HttpCode(200)
  publish(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('vid', ParseUUIDPipe) vid: string, @ReqContext() ctx: RequestCtx) {
    return this.tables.publish(user, id, vid, ctx)
  }

  @Post('tabelas/:id/versoes/:vid/ctes-desde')
  @HttpCode(200)
  ctesFrom(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('vid', ParseUUIDPipe) vid: string, @Body() dto: CtesFromDto, @ReqContext() ctx: RequestCtx) {
    return this.tables.setCtesFrom(user, id, vid, dto.desde ?? null, ctx)
  }

  @Post('tabelas/:id/versoes/:vid/descartar')
  @HttpCode(200)
  discard(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('vid', ParseUUIDPipe) vid: string, @ReqContext() ctx: RequestCtx) {
    return this.tables.discard(user, id, vid, ctx)
  }

  @Get('tabelas/:id/versoes/:vid/regras')
  rules(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('vid', ParseUUIDPipe) vid: string, @Query() q: PageDto) {
    return this.tables.rules(user, id, vid, { search: q.busca, page: q.pagina })
  }

  @Get('tabelas/:id/versoes/:vid/regras.csv')
  async exportRules(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('vid', ParseUUIDPipe) vid: string, @ReqContext() ctx: RequestCtx, @Res() res: Response) {
    const f = await this.tables.exportRules(user, id, vid, ctx)
    sendFile(res, f.fileName, 'text/csv; charset=utf-8', f.content)
  }

  @Post('tabelas/:id/versoes/:vid/regras')
  createRule(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('vid', ParseUUIDPipe) vid: string, @Body() dto: RuleDto, @ReqContext() ctx: RequestCtx) {
    return this.tables.createRule(user, id, vid, dto, ctx)
  }

  @Put('tabelas/:id/versoes/:vid/regras/:rid')
  updateRule(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('vid', ParseUUIDPipe) vid: string, @Param('rid', ParseUUIDPipe) rid: string, @Body() dto: RuleDto, @ReqContext() ctx: RequestCtx) {
    return this.tables.updateRule(user, id, vid, rid, dto, ctx)
  }

  @Delete('tabelas/:id/versoes/:vid/regras/:rid')
  deleteRule(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('vid', ParseUUIDPipe) vid: string, @Param('rid', ParseUUIDPipe) rid: string, @ReqContext() ctx: RequestCtx) {
    return this.tables.deleteRule(user, id, vid, rid, ctx)
  }

  // ─────────── Importação ───────────

  @Get('tabelas/:id/importacoes')
  listImports(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.imports.list(user, id)
  }

  @Post('tabelas/:id/importacoes')
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @UseInterceptors(FileInterceptor('arquivo', { limits: { fileSize: IMPORT_MAX_BYTES } }))
  analyze(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @UploadedFile() file: Express.Multer.File | undefined, @ReqContext() ctx: RequestCtx) {
    return this.imports.analyze(user, id, file, ctx)
  }

  @Post('importacoes/:id/sugerir')
  @HttpCode(200)
  suggest(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SuggestDto) {
    return this.imports.suggest(user, id, dto.sheet, dto.headerRow)
  }

  @Post('importacoes/:id/validar')
  @HttpCode(200)
  validate(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ImportDto) {
    return this.imports.validate(user, id, dto)
  }

  @Post('importacoes/:id/confirmar')
  @HttpCode(200)
  confirm(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ImportDto, @ReqContext() ctx: RequestCtx) {
    return this.imports.confirm(user, id, dto, ctx)
  }

  @Post('importacoes/:id/cancelar')
  @HttpCode(200)
  cancelImport(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ReqContext() ctx: RequestCtx) {
    return this.imports.cancel(user, id, ctx)
  }

  @Get('importacoes/:id')
  importReport(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.imports.report(user, id)
  }

  @Get('importacoes/:id/arquivo')
  async original(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const f = await this.imports.original(user, id)
    sendFile(res, f.fileName, f.mime, f.content)
  }

  // ─────────── Cotações ───────────

  @Post('cotacoes')
  @HttpCode(200)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  quote(@CurrentUser() user: AuthUser, @Body() dto: QuoteDto, @ReqContext() ctx: RequestCtx) {
    return this.quotes.quote(user, dto, ctx)
  }

  @Get('cotacao/internacional')
  internationalStatus(@CurrentUser() user: AuthUser) {
    return this.quotes.internationalStatus(user)
  }

  @Post('cotacao/internacional')
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  internationalQuote(@CurrentUser() user: AuthUser, @Body() dto: InternationalQuoteDto) {
    return this.quotes.international(user, dto)
  }

  @Post('cotacoes/lote/:unitId')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @UseInterceptors(FileInterceptor('arquivo', { limits: { fileSize: IMPORT_MAX_BYTES } }))
  async quoteBatch(@CurrentUser() user: AuthUser, @Param('unitId', ParseUUIDPipe) unitId: string, @UploadedFile() file: Express.Multer.File | undefined, @ReqContext() ctx: RequestCtx) {
    if (!file?.buffer?.length) throw new BadRequestException('Envie a planilha de destinos (.xlsx ou .csv).')
    const sheets = await readSheets(file.buffer, file.originalname)
    return this.quotes.batch(user, unitId, sheets[0]?.rows ?? [], ctx)
  }

  @Post('simular')
  @HttpCode(200)
  simulate(@CurrentUser() user: AuthUser, @Body() dto: SimulateDto) {
    return this.quotes.simulate(user, dto)
  }

  @Get('cotacoes')
  listQuotes(@CurrentUser() user: AuthUser, @Query() q: QuoteListDto) {
    return this.quotes.list(user, { unitId: q.filial, carrierId: q.transportadora, status: q.situacao, from: q.de, to: q.ate, search: q.busca, page: q.pagina, sellerId: q.vendedor, operation: q.tipo })
  }

  @Get('cotacoes/vendedores')
  quoteSellers(@CurrentUser() user: AuthUser) {
    return this.quotes.quoteSellers(user)
  }

  @Get('cotacoes/:id')
  getQuote(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.quotes.get(user, id)
  }

  @Get('cotacoes/:id/reproduzir')
  reproduce(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.quotes.reproduce(user, id)
  }

  @Post('cotacoes/:id/escolher')
  @HttpCode(200)
  select(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SelectDto, @ReqContext() ctx: RequestCtx) {
    return this.quotes.select(user, id, dto, ctx)
  }

  @Post('cotacoes/cancelar')
  @HttpCode(200)
  bulkCancelQuotes(@CurrentUser() user: AuthUser, @Body() dto: BulkIdsDto, @ReqContext() ctx: RequestCtx) {
    return this.quotes.bulkCancel(user, dto.ids, ctx)
  }

  @Post('cotacoes/:id/cancelar')
  @HttpCode(200)
  cancelQuote(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ReqContext() ctx: RequestCtx) {
    return this.quotes.cancel(user, id, ctx)
  }
}
