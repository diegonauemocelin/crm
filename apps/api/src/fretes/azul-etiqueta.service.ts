// Etiqueta de envio da Azul Cargo: a partir da cotação, com o XML da NF-e, emite a minuta (AWB) pela API Integração
// Fácil, cobrando na forma de pagamento configurada (conta corrente = PX), e guarda os dados das etiquetas (uma por
// volume) para imprimir. Funções puras em azul-etiqueta.ts.

import { BadRequestException, Body, Controller, Get, HttpCode, Injectable, NotFoundException, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common'
import { ApiTags } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import { ArrayMaxSize, ArrayMinSize, IsArray, IsInt, IsNumber, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateNested } from 'class-validator'
import { AuditService } from '../audit/audit.service'
import { CurrentUser, ReqContext, type RequestCtx } from '../common/decorators'
import type { AuthUser } from '../common/types'
import type { Prisma } from '../generated/prisma/client'
import { PrismaService } from '../prisma/prisma.service'
import { assertCan } from './acesso'
import { addBusinessDays, type AzulVolume, azulAwbBody, azulLabels, azulNfe, fillVolumeWeights, parseAzulAwb, parseAzulUnits, partyProblems, withoutToken } from './azul-etiqueta'
import { azulError } from './integracoes'
import { IntegracoesService } from './integracoes.service'

const EMIT_PATH = '/api/EmissaoAWB/Enviar'

@Injectable()
export class AzulEtiquetaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly online: IntegracoesService,
  ) {}

  private async ready(tenantId: string) {
    const c = await this.online.azulSettings(tenantId)
    if (!c) throw new BadRequestException('Ligue a Azul Cargo em Logística e Fretes › Filiais e integrações › Cotação online (e-mail e senha da API).')
    return c
  }

  private async unitOf(user: AuthUser, unitId: string) {
    const u = await this.prisma.unit.findFirst({ where: { id: unitId, tenantId: user.tenantId }, select: { id: true, name: true, cnpj: true, zip: true, city: true, state: true } })
    if (!u) throw new NotFoundException('Filial não encontrada.')
    return u
  }

  /** Uma consulta de unidades da Azul (por CEP, ou por cidade e estado). */
  private async unitsBy(tenantId: string, q: { cep?: string; city?: string; uf?: string }) {
    const c = await this.ready(tenantId)
    const r = await this.online.azulPost(tenantId, c, '/api/Unidades/LocalizarUnidades', (Token) => ({ Token, Pais: q.uf ? 'Brasil' : '', SiglaEstado: q.uf ?? '', Cidade: q.city ?? '', Cep: (q.cep ?? '').replace(/\D/g, '') }))
    if (r.status === 203 || r.status === 204) return []
    if (r.status !== 200) throw new BadRequestException(`Unidades da Azul: ${azulError(r.body) ?? `HTTP ${r.status}`}`)
    return parseAzulUnits(r.body)
  }

  /** Lojas/bases da Azul perto do CEP; sem nenhuma (cidade sem loja), as da cidade e depois as do estado. */
  private async azulUnits(tenantId: string, cep: string, city?: string | null, uf?: string | null) {
    const byCep = cep ? await this.unitsBy(tenantId, { cep }) : []
    if (byCep.length) return byCep
    if (city && uf) {
      const byCity = await this.unitsBy(tenantId, { city, uf })
      if (byCity.length) return byCity
    }
    return uf ? this.unitsBy(tenantId, { uf }) : []
  }

  /** Lê o XML e sugere as bases de origem (pela filial) e de destino (pelo CEP do cliente). */
  async prepare(user: AuthUser, d: { unitId: string; xml: string }) {
    assertCan(user, 'fretes_cotacao', 'create')
    const c = await this.ready(user.tenantId)
    const unit = await this.unitOf(user, d.unitId)
    let nfe
    try {
      nfe = azulNfe(d.xml)
    } catch (e) {
      throw new BadRequestException((e as Error).message)
    }
    const problems = [...partyProblems(nfe.emit, 'Emitente'), ...partyProblems(nfe.dest, 'Destinatário')]
    const warnings: string[] = []
    const unitCnpj = (unit.cnpj ?? '').replace(/\D/g, '')
    if (unitCnpj && nfe.emit.doc !== unitCnpj) warnings.push(`A NF-e foi emitida pelo CNPJ ${nfe.emit.doc}, diferente do CNPJ da filial ${unit.name}.`)
    const before = await this.prisma.freightAzulAwb.findMany({ where: { tenantId: user.tenantId, nfeKey: nfe.key }, select: { awb: true, env: true, createdAt: true } })
    for (const b of before) warnings.push(`Já existe a minuta ${b.awb} (${b.env === 'HOMOLOGACAO' ? 'homologação' : 'produção'}) para esta NF-e, de ${b.createdAt.toLocaleDateString('pt-BR')}.`)
    const [origins, dests] = await Promise.all([this.azulUnits(user.tenantId, unit.zip ?? nfe.emit.zip, unit.city ?? nfe.emit.city, unit.state ?? nfe.emit.uf).catch((e: unknown) => (warnings.push((e as Error).message), [])), this.azulUnits(user.tenantId, nfe.dest.zip, nfe.dest.city, nfe.dest.uf).catch((e: unknown) => (warnings.push((e as Error).message), []))])
    return {
      homologation: c.sandbox,
      payment: c.emission.payment,
      nfe: { key: nfe.key, number: nfe.number, series: nfe.series, issuedAt: nfe.issuedAt, value: nfe.value, emit: nfe.emit, dest: nfe.dest },
      problems,
      warnings,
      origins,
      dests,
      originBase: c.emission.originBases[unit.id] ?? origins[0]?.base ?? '',
      destBase: dests[0]?.base ?? '',
    }
  }

  /** Emite a minuta na Azul e guarda as etiquetas. */
  async emit(
    user: AuthUser,
    d: { unitId: string; quoteId?: string; xml: string; service: string; originBase: string; destBase: string; volumes: AzulVolume[]; orderNumber?: string; note?: string; deadlineDays?: number },
    ctx: RequestCtx,
  ) {
    assertCan(user, 'fretes_cotacao', 'create')
    const c = await this.ready(user.tenantId)
    const unit = await this.unitOf(user, d.unitId)
    let nfe
    try {
      nfe = azulNfe(d.xml)
    } catch (e) {
      throw new BadRequestException((e as Error).message)
    }
    const problems = [...partyProblems(nfe.emit, 'Emitente'), ...partyProblems(nfe.dest, 'Destinatário')]
    if (problems.length) throw new BadRequestException(`Faltam dados na NF-e para a Azul: ${problems.join(', ')}.`)
    // Cotação só com o peso total (volumes sem peso): divide o peso da cotação, ou o peso bruto da nota, entre os volumes.
    const quoteWeight = d.quoteId ? (await this.prisma.freightQuote.findFirst({ where: { id: d.quoteId, tenantId: user.tenantId }, select: { realWeight: true } }))?.realWeight : null
    d = { ...d, volumes: fillVolumeWeights(d.volumes.filter((v) => v.quantity > 0), quoteWeight !== null && quoteWeight !== undefined ? Number(quoteWeight) : nfe.grossWeight) }
    if (!d.volumes.length || d.volumes.some((v) => !(v.weight > 0))) throw new BadRequestException('Os volumes estão sem peso e a cotação e a nota não têm o peso total. Informe o peso na cotação.')
    if (c.emission.payment === 'PX' && !(c.emission.account || unit.cnpj)) throw new BadRequestException('Informe o CNPJ da conta corrente da Azul na integração (ou cadastre o CNPJ da filial).')
    const input = { nfe, payer: nfe.emit, service: d.service, originBase: d.originBase, destBase: d.destBase, volumes: d.volumes, pickup: c.pickup, orderNumber: d.orderNumber ?? null, note: d.note ?? null, cfg: { ...c.emission, account: c.emission.account || (unit.cnpj ?? '').replace(/\D/g, '') } }
    const request = withoutToken(azulAwbBody({ ...input, token: '' }))
    const r = await this.online.azulPost(user.tenantId, c, EMIT_PATH, (token) => azulAwbBody({ ...input, token }), 60_000)
    const awb = r.status === 200 ? parseAzulAwb(r.body) : null
    if (!awb) {
      const why = azulError(r.body) ?? `HTTP ${r.status}`
      await this.audit.byUser(user, ctx, 'frete.azul.minuta_recusada', 'freight_azul_awb', nfe.key, { nfe: nfe.number, motivo: why, homologacao: c.sandbox })
      // Recurso de emissão não liberado na conta (o da cotação é outro): explica o que pedir à Azul.
      const hint = /funcionalidade requisitada|ativar recurso/i.test(why) ? ' Peça à Azul para liberar a Emissão de AWB (minuta) pela API no Integração Fácil (Toolkit) para este CNPJ, com cobrança em conta corrente (e-mail api.toolkit@voeazul.com.br). Depois de liberado, emita de novo.' : ''
      throw new BadRequestException(`A Azul recusou a minuta: ${why}${hint}`)
    }
    const now = new Date()
    const labels = azulLabels({
      awb,
      service: d.service,
      originBase: d.originBase,
      destBase: d.destBase,
      volumes: d.volumes,
      handling: c.emission.handling,
      nfe,
      orderNumber: d.orderNumber ?? null,
      issuedAt: now.toISOString().slice(0, 10),
      deliveryBy: d.deadlineDays ? addBusinessDays(now, d.deadlineDays) : null,
      homologation: c.sandbox,
    })
    const rec = await this.prisma.freightAzulAwb.create({
      data: {
        tenantId: user.tenantId,
        unitId: unit.id,
        quoteId: d.quoteId ?? null,
        awb,
        env: c.sandbox ? 'HOMOLOGACAO' : 'PRODUCAO',
        service: d.service,
        originBase: d.originBase,
        destBase: d.destBase,
        nfeKey: nfe.key,
        nfeNumber: nfe.number,
        destName: nfe.dest.name,
        volumes: labels.length,
        labels: labels as unknown as Prisma.InputJsonValue,
        request: request as unknown as Prisma.InputJsonValue,
        response: (r.body ?? null) as Prisma.InputJsonValue,
        createdByName: user.name.slice(0, 120),
      },
    })
    await this.audit.byUser(user, ctx, 'frete.azul.minuta_emitida', 'freight_azul_awb', rec.id, { awb, nfe: nfe.number, servico: d.service, volumes: labels.length, pagamento: c.emission.payment, homologacao: c.sandbox })
    return rec
  }

  async list(user: AuthUser, search?: string) {
    assertCan(user, 'fretes_cotacao', 'view')
    const s = (search ?? '').trim().slice(0, 60)
    return this.prisma.freightAzulAwb.findMany({
      where: { tenantId: user.tenantId, ...(s ? { OR: [{ awb: { contains: s } }, { nfeNumber: { contains: s } }, { destName: { contains: s, mode: 'insensitive' } }] } : {}) },
      orderBy: { createdAt: 'desc' },
      take: 100,
      select: { id: true, awb: true, env: true, service: true, originBase: true, destBase: true, nfeNumber: true, destName: true, volumes: true, createdByName: true, createdAt: true },
    })
  }

  async get(user: AuthUser, id: string) {
    assertCan(user, 'fretes_cotacao', 'view')
    const r = await this.prisma.freightAzulAwb.findFirst({ where: { id, tenantId: user.tenantId } })
    if (!r) throw new NotFoundException('Minuta não encontrada.')
    return r
  }
}

class AzulPrepareDto {
  @IsUUID() unitId!: string
  @IsString() @MaxLength(1_500_000) xml!: string
}

class AzulVolumeDto {
  @Type(() => Number) @IsInt() @Min(1) @Max(999) quantity!: number
  @Type(() => Number) @IsNumber() @Min(0) @Max(5000) weight!: number
  @Type(() => Number) @IsNumber() @Min(0) @Max(500) length!: number
  @Type(() => Number) @IsNumber() @Min(0) @Max(500) width!: number
  @Type(() => Number) @IsNumber() @Min(0) @Max(500) height!: number
}

class AzulEmitDto {
  @IsUUID() unitId!: string
  @IsOptional() @IsUUID() quoteId?: string
  @IsString() @MaxLength(1_500_000) xml!: string
  @Matches(/^[A-Z_]{3,20}$/) service!: string
  @Matches(/^[A-Z0-9]{2,10}$/) originBase!: string
  @Matches(/^[A-Z0-9]{2,10}$/) destBase!: string
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => AzulVolumeDto) volumes!: AzulVolumeDto[]
  @IsOptional() @IsString() @MaxLength(40) orderNumber?: string
  @IsOptional() @IsString() @MaxLength(200) note?: string
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(60) deadlineDays?: number
}

@ApiTags('fretes')
@Controller('fretes/azul')
export class AzulEtiquetaController {
  constructor(private readonly svc: AzulEtiquetaService) {}

  @Post('preparar')
  @HttpCode(200)
  prepare(@CurrentUser() user: AuthUser, @Body() d: AzulPrepareDto) {
    return this.svc.prepare(user, d)
  }

  @Post('emitir')
  @HttpCode(200)
  emit(@CurrentUser() user: AuthUser, @Body() d: AzulEmitDto, @ReqContext() ctx: RequestCtx) {
    return this.svc.emit(user, d, ctx)
  }

  @Get('minutas')
  list(@CurrentUser() user: AuthUser, @Query('busca') busca?: string) {
    return this.svc.list(user, busca)
  }

  @Get('minutas/:id')
  get(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.get(user, id)
  }
}
