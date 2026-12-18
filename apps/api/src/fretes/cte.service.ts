import { BadRequestException, Injectable, Logger, NotFoundException, type OnApplicationBootstrap } from '@nestjs/common'
import { gunzipSync } from 'node:zlib'
import { unzipSync, zipSync } from 'fflate'
import { AuditService } from '../audit/audit.service'
import type { RequestCtx } from '../common/decorators'
import type { AuthUser } from '../common/types'
import { FilesService } from '../files/files.service'
import { Prisma } from '../generated/prisma/client'
import { PrismaService } from '../prisma/prisma.service'
import { SettingsService } from '../settings/settings.service'
import { cleanText } from '../sugestoes/sugestoes'
import { allowedUnits, assertCan } from './acesso'
import { normalizeCep } from './cep'
import { azulExpected, isDisplacement, packageOf } from './integracoes'
import { type ExpectedRef, payerRoute, reconcile, type Tolerance } from './conciliacao'
import { autoAdjustCampaign, SURCHARGE_AUTO_DAYS, SURCHARGE_MIN, suggestSurcharges, surchargeCampaignName } from './acrescimo'
import { CAMPAIGNS_KEY } from './campanhas'
import { type DiagCte, diagnose } from './diagnostico'
import { CTE_AI_PROMPT, cteAiInput, cteXmlExtras, parseCteAi } from './cte-ia'
import { GEMINI_MODELS, SECRET_KEY } from '../assistente/constantes'
import { geminiErrors, geminiKeyError, geminiModelsFor } from '../mercado/gemini-modelos'
import { decrypt } from '../common/crypto'
import { CotacaoService, DROP_OFF_CODE, dropOffOf, type QuoteResult } from './cotacao.service'
import { IntegracoesService } from './integracoes.service'
import { confrontNfeCte, DEFAULT_NFE_TOLERANCE } from './confronto'
import { type ReformTotals, reformCharged } from '../fiscal/reforma'
import { autoCarrierFromCte, companyRoles, cteUnitFilter, type CteData, internalRateFrom, parseCteCancel, parseCteXml, type RateLearning } from './cte'
import { money } from './formula'
import { agreementFor, agreementLabel, reconcileByAgreement } from './regras-nota'
import { CTE_SHEET_HEADER, cteSheetRow, nfNumberOf } from './cte-planilha'
import { toXlsx } from '../marketing/arquivos'
import { carrierIdsOf, emitterCnpjsOf, expandCarrierFilter } from './filtro-transportadoras'

/** Papéis em que a carga sai da empresa (venda, saída da filial). */
const SHIPPER_ROLES = ['REMETENTE', 'EXPEDIDOR']
const EXPORT_MAX = 20_000

export type CteFilters = {
  /** Cancelados depois de recebidos e ainda não conferidos no ERP. */
  cancelPending?: boolean
  /** Situação fiscal: AUTORIZADOS (sem os cancelados) ou CANCELADOS. */
  fiscal?: 'AUTORIZADOS' | 'CANCELADOS'
  unitId?: string; carrierId?: string; recStatus?: string; decision?: string; from?: string; to?: string; search?: string; page?: number; pending?: boolean; kind?: 'VENDA' | 'COMPRA'; uf?: string; order?: 'divergencia'; pays?: 'CIF' | 'FOB'; divergences?: string[]; sellers?: string[] }

export const REC_KEY = 'fretes.conciliacao'
export interface RecSettings {
  /** Tolerância em reais e em % do esperado (vale a maior). */
  valor: number
  percentual: number
  /** Por transportadora (id): substitui a geral. */
  porTransportadora: Record<string, { valor: number; percentual: number }>
  /** Alerta de pedido despachado sem CT-e depois de N dias. */
  diasSemCte: number
  /** Alerta de fatura vencendo em N dias. */
  diasFatura: number
  /** Confronto NF-e × CT-e: folga de peso (% e kg, vale a maior) e de valor da carga (R$). */
  nfePesoPercentual: number
  nfePesoKg: number
  nfeValor: number
}
export const DEFAULT_REC: RecSettings = { valor: 1, percentual: 1, porTransportadora: {}, diasSemCte: 5, diasFatura: 5, nfePesoPercentual: DEFAULT_NFE_TOLERANCE.pesoPercentual, nfePesoKg: DEFAULT_NFE_TOLERANCE.pesoKg, nfeValor: DEFAULT_NFE_TOLERANCE.valor }

const AUTO_SURCHARGE_KEY = 'fretes.acrescimo_auto'
const PAGE = 30
const MAX_FILES = 500
const n = (d: Prisma.Decimal | null | undefined) => (d === null || d === undefined ? null : Number(d))

/** CT-e: importação dos XMLs, vínculo com transportadora, filial e pedido, conciliação e decisão (aprovar ou contestar). */
/** Divergências do filtro da lista de CT-e: os tipos da conciliação e o CT-e acima do frete das notas. */
export const CTE_DIVERGENCES = ['DIVERGENCIA_VALOR', 'COBRADO_A_MENOR', 'DIVERGENCIA_PESO', 'TAXA_NAO_PREVISTA', 'TAXA_DUPLICADA', 'CTE_ACIMA_NOTA'] as const

@Injectable()
export class CteService implements OnApplicationBootstrap {
  private readonly logger = new Logger(CteService.name)

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly files: FilesService,
    private readonly settings: SettingsService,
    private readonly quotes: CotacaoService,
    private readonly online: IntegracoesService,
  ) {}

  /** Ao subir: cadastra as transportadoras dos CT-es antigos que ainda estão sem cadastro (uma vez por CNPJ). */
  onApplicationBootstrap() {
    // Campanhas de acréscimo automáticas: confere a cada hora; ajusta uma vez por dia, a partir das 6h.
    const auto = setInterval(() => void this.autoSurcharges().catch((e: unknown) => this.logger.warn(`Acréscimo automático: ${(e as Error).message}`)), 60 * 60_000)
    auto.unref()
    const t = setTimeout(() => {
      void (async () => {
        // Nome fantasia que veio sem letras no CT-e (ex.: "********"): passa a ser a razão social.
        const bad = await this.prisma.freightCarrier.findMany({ where: { autoCreated: true }, select: { id: true, name: true, legalName: true } })
        for (const c of bad) if (!/[A-Za-zÀ-ÿ]{2}/.test(c.name) && c.legalName) await this.prisma.freightCarrier.update({ where: { id: c.id }, data: { name: c.legalName.slice(0, 120) } })
        const tenants = await this.prisma.freightCte.findMany({ where: { carrierId: null, emitCnpj: { not: null } }, distinct: ['tenantId'], select: { tenantId: true } })
        for (const { tenantId } of tenants) {
          const made = await this.backfillCarriers(tenantId).catch((e: unknown) => {
            this.logger.warn(`Transportadoras dos CT-es antigos não cadastradas: ${(e as Error).message}`)
            return 0
          })
          if (made) this.logger.log(`${made} transportadora(s) cadastrada(s) pelos CT-es já importados.`)
        }
        const filled = await this.backfillSenders().catch((e: unknown) => {
          this.logger.warn(`Remetente dos CT-es antigos: ${(e as Error).message}`)
          return 0
        })
        if (filled) this.logger.log(`Remetente preenchido em ${filled} CT-e(s) já importados (pelo XML guardado).`)
      })()
    }, 60_000)
    t.unref()
  }

  /** CT-es importados antes do campo: lê o nome do remetente no XML guardado ("" quando o XML não tem). */
  private async backfillSenders() {
    let done = 0
    for (;;) {
      const rows = await this.prisma.freightCte.findMany({ where: { senderName: null }, select: { id: true, fileId: true }, take: 200 })
      if (!rows.length) return done
      for (const r of rows) {
        let name = ''
        if (r.fileId) {
          try {
            const { content } = await this.files.read(r.fileId)
            name = cleanText(parseCteXml(content.toString('utf8'))?.senderName ?? '', 160)
          } catch {
            // arquivo sumido ou ilegível: fica sem nome
          }
        }
        await this.prisma.freightCte.update({ where: { id: r.id }, data: { senderName: name } })
        done++
      }
    }
  }

  /** Campanhas de frete (inclui os acordos com transportadoras, ACORDO_CTE). */
  campaigns(tenantId: string) {
    return this.quotes.campaigns(tenantId)
  }

  async recSettings(tenantId: string): Promise<RecSettings> {
    return { ...DEFAULT_REC, ...(await this.settings.get<RecSettings>(tenantId, REC_KEY, DEFAULT_REC)) }
  }

  /** Confronto NF-e × CT-e de vários CT-es de uma vez (notas importadas por XML em Logística e Fretes › Pedidos). */
  async confrontFor(tenantId: string, ctes: Prisma.FreightCteGetPayload<object>[]) {
    const keys = [...new Set(ctes.flatMap((c) => c.nfeKeys))]
    const [nfes, rec] = await Promise.all([keys.length ? this.prisma.freightNfe.findMany({ where: { tenantId, key: { in: keys } } }) : [], this.recSettings(tenantId)])
    const side = nfes.map((x) => ({ key: x.key, number: x.number, value: n(x.value), grossWeight: n(x.grossWeight), volumes: x.volumes, destUf: x.destUf, destCity: x.destCity, carrierCnpj: x.carrierCnpj, freightMode: x.freightMode, emitCnpj: x.emitCnpj, destCnpj: x.destCnpj, freightValue: n(x.freightValue) }))
    const tol = { pesoPercentual: rec.nfePesoPercentual, pesoKg: rec.nfePesoKg, valor: rec.nfeValor }
    return new Map(
      ctes.map((c) => [
        c.id,
        confrontNfeCte({ nfeKeys: c.nfeKeys, total: n(c.total), cargoValue: n(c.cargoValue), weight: n(c.weight), volumes: c.volumes, ufFim: c.ufFim, cityFim: c.cityFim, emitCnpj: c.emitCnpj, tomadorDoc: c.tomadorDoc }, side.filter((x) => c.nfeKeys.includes(x.key)), tol),
      ]),
    )
  }

  async saveRecSettings(user: AuthUser, d: Partial<RecSettings>, ctx: RequestCtx) {
    assertCan(user, 'fretes_cte', 'edit')
    if (allowedUnits(user, 'fretes_cte')) throw new BadRequestException('Só quem tem acesso a todas as filiais altera as tolerâncias.')
    const cur = await this.recSettings(user.tenantId)
    const next: RecSettings = { ...cur, ...d, porTransportadora: d.porTransportadora ?? cur.porTransportadora }
    for (const t of [next, ...Object.values(next.porTransportadora)]) {
      if (!(t.valor >= 0 && t.valor <= 10_000 && t.percentual >= 0 && t.percentual <= 100)) throw new BadRequestException('Tolerância inválida.')
    }
    if (!(next.diasSemCte >= 1 && next.diasSemCte <= 90 && next.diasFatura >= 0 && next.diasFatura <= 60)) throw new BadRequestException('Prazos de alerta inválidos.')
    if (!(next.nfePesoPercentual >= 0 && next.nfePesoPercentual <= 100 && next.nfePesoKg >= 0 && next.nfePesoKg <= 10_000 && next.nfeValor >= 0 && next.nfeValor <= 100_000)) throw new BadRequestException('Folga do confronto com a NF-e inválida.')
    await this.settings.set(user.tenantId, REC_KEY, next)
    await this.audit.byUser(user, ctx, 'frete.conciliacao.parametros', 'tenant_setting', REC_KEY, { antes: cur, depois: next })
    return next
  }

  /**
   * Acordos com transportadoras (campanhas ACORDO_CTE) mudaram: concilia de novo os CT-es dos últimos 180 dias dessas
   * transportadoras (em segundo plano). Decisão automática anterior é desfeita para valer a nova conciliação; decisão de
   * pessoa fica.
   */
  async reconcileAgreements(user: AuthUser, carrierIds: string[]) {
    const ids = [...new Set(carrierIds)]
    if (!ids.length) return
    try {
      const since = new Date(Date.now() - 180 * 86_400_000)
      const list = await this.prisma.freightCte.findMany({ where: { tenantId: user.tenantId, carrierId: { in: ids }, fiscalStatus: { not: 'CANCELADO' }, ignoredAt: null, OR: [{ issuedAt: { gte: since } }, { issuedAt: null, createdAt: { gte: since } }] }, select: { id: true, decision: true, decidedByName: true }, take: 20_000 })
      for (const c of list) {
        if (c.decision && c.decidedByName?.startsWith('Conciliação automática')) await this.prisma.freightCte.update({ where: { id: c.id }, data: { decision: null, approvedValue: null, decidedByName: null, decidedAt: null } })
        await this.reconcileOne(user, c.id).catch((e) => this.logger.warn(`Conciliar CT-e ${c.id} pela regra da nota: ${(e as Error).message}`))
      }
    } catch (e) {
      this.logger.error(`Reconciliação pelas regras da nota: ${(e as Error).message}`)
    }
  }

  /** Valor total das notas do CT-e (XMLs das NF-e importados); sem as notas, o valor da carga do CT-e. */
  private async notesTotal(c: { tenantId: string; nfeKeys: string[]; cargoValue: Prisma.Decimal | null }) {
    const nfes = c.nfeKeys.length ? await this.prisma.freightNfe.findMany({ where: { tenantId: c.tenantId, key: { in: c.nfeKeys } }, select: { number: true, value: true } }) : []
    const withValue = nfes.filter((x) => x.value !== null)
    if (withValue.length) {
      const total = Math.round(withValue.reduce((s, x) => s + Number(x.value), 0) * 100) / 100
      return { total, label: `NF ${withValue.map((x) => x.number).join(', ')} de R$ ${total.toFixed(2).replace('.', ',')}` }
    }
    const cargo = n(c.cargoValue)
    return cargo ? { total: cargo, label: `valor da carga no CT-e (XML da nota não importado) de R$ ${cargo.toFixed(2).replace('.', ',')}` } : null
  }

  private view(c: Prisma.FreightCteGetPayload<object>, extra: Record<string, unknown> = {}) {
    return {
      id: c.id,
      key: c.key,
      number: c.number,
      cancelledAt: c.cancelledAt,
      cancelAckAt: c.cancelAckAt,
      cancelAckBy: c.cancelAckBy,
      series: c.series,
      issuedAt: c.issuedAt,
      emitCnpj: c.emitCnpj,
      emitName: c.emitName,
      carrierId: c.carrierId,
      unitId: c.unitId,
      tomadorDoc: c.tomadorDoc,
      recipientDoc: c.recipientDoc,
      recipientName: c.recipientName,
      senderDoc: c.senderDoc,
      senderName: c.senderName || null,
      ufIni: c.ufIni,
      ufFim: c.ufFim,
      cityIni: c.cityIni,
      cityFim: c.cityFim,
      destZip: c.destZip,
      total: Number(c.total),
      cargoValue: n(c.cargoValue),
      weight: n(c.weight),
      volumes: c.volumes,
      components: c.components,
      icms: c.icms,
      nfeKeys: c.nfeKeys,
      fiscalStatus: c.fiscalStatus,
      companyRoles: c.companyRoles,
      source: c.source,
      protocol: c.protocol,
      protocolStatus: c.protocolStatus,
      shipmentId: c.shipmentId,
      recStatus: c.recStatus,
      recTypes: c.recTypes,
      recSource: c.recSource,
      expectedTotal: n(c.expectedTotal),
      difference: n(c.difference),
      recDetail: c.recDetail,
      recAt: c.recAt,
      aiAnalysis: c.aiAnalysis,
      aiAnalysisAt: c.aiAnalysisAt,
      decision: c.decision,
      approvedValue: n(c.approvedValue),
      decisionNote: c.decisionNote,
      decidedByName: c.decidedByName,
      decidedAt: c.decidedAt,
      contestStatus: c.contestStatus,
      creditValue: n(c.creditValue),
      contestNote: c.contestNote,
      ignoredAt: c.ignoredAt,
      ignoredBy: c.ignoredBy,
      invoiceId: c.invoiceId,
      importedByName: c.importedByName,
      createdAt: c.createdAt,
      ...extra,
    }
  }

  /** CT-es que a pessoa pode ver: os das filiais dela, pela filial de origem ou pela filial que é a tomadora (paga o frete). */
  private async scopeWhere(user: AuthUser): Promise<Prisma.FreightCteWhereInput> {
    const units = allowedUnits(user, 'fretes_cte')
    if (!units) return { tenantId: user.tenantId }
    const docs = (await this.prisma.unit.findMany({ where: { tenantId: user.tenantId, id: { in: units } }, select: { cnpj: true } })).map((u) => u.cnpj).filter((x): x is string => !!x)
    return { tenantId: user.tenantId, OR: [{ unitId: { in: units } }, ...(docs.length ? [{ tomadorDoc: { in: docs } }] : [])] }
  }

  /**
   * Filtro de filial: os CT-es em que a filial é a tomadora do serviço (paga o frete). CT-e com tomador de fora (cliente
   * ou fornecedor, FOB) fica com a filial de origem.
   */
  private async unitWhere(tenantId: string, unitId: string): Promise<Prisma.FreightCteWhereInput> {
    const units = await this.prisma.unit.findMany({ where: { tenantId }, select: { id: true, cnpj: true } })
    return cteUnitFilter(unitId, units)
  }

  private async find(user: AuthUser, id: string) {
    const c = await this.prisma.freightCte.findFirst({ where: { AND: [{ id }, await this.scopeWhere(user)] } })
    if (!c) throw new NotFoundException('CT-e não encontrado.')
    return c
  }

  /** Arquivos enviados: XMLs soltos, ou um .zip com XMLs (até 500). */
  private expand(files: Express.Multer.File[]) {
    const out: { name: string; text: string }[] = []
    for (const f of files) {
      let buf: Buffer = f.buffer
      if (buf[0] === 0x1f && buf[1] === 0x8b) buf = gunzipSync(buf, { maxOutputLength: 50 * 1024 * 1024 })
      if (buf[0] === 0x50 && buf[1] === 0x4b) {
        let entries: Record<string, Uint8Array>
        try {
          entries = unzipSync(buf, { filter: (e) => /\.xml$/i.test(e.name) && e.originalSize < 5 * 1024 * 1024 })
        } catch {
          throw new BadRequestException(`Não foi possível abrir o arquivo ${f.originalname}.`)
        }
        for (const [name, data] of Object.entries(entries)) out.push({ name: name.split('/').pop()!, text: Buffer.from(data).toString('utf8') })
      } else out.push({ name: f.originalname, text: buf.toString('utf8') })
      if (out.length > MAX_FILES) throw new BadRequestException(`Envie até ${MAX_FILES} XMLs por vez.`)
    }
    return out
  }

  /** Importa os XMLs: novos CT-es, eventos de cancelamento e repetidos (ignorados pela chave). Concilia na hora. */
  async importXml(user: AuthUser, files: Express.Multer.File[], ctx: RequestCtx) {
    assertCan(user, 'fretes_cte', 'create')
    if (!files?.length) throw new BadRequestException('Envie os XMLs dos CT-es (ou um .zip com eles).')
    return this.importDocs(user, this.expand(files), ctx, 'MANUAL')
  }

  /**
   * Importa XMLs já lidos (tela ou captura na SEFAZ): novos CT-es, eventos de cancelamento e repetidos (ignorados pela
   * chave). Concilia na hora. A captura automática usa um usuário de sistema da empresa.
   */
  async importDocs(user: AuthUser, docs: { name: string; text: string }[], ctx: RequestCtx, source: 'MANUAL' | 'SEFAZ') {
    const [carriers, units] = await Promise.all([
      this.prisma.freightCarrier.findMany({ where: { tenantId: user.tenantId }, select: { id: true, cnpj: true, autoCreated: true, unitIds: true } }),
      this.prisma.unit.findMany({ where: { tenantId: user.tenantId }, select: { id: true, cnpj: true, city: true, state: true, isHeadquarters: true, zip: true } }),
    ])
    const allowed = allowedUnits(user, 'fretes_cte')
    const result = { imported: 0, duplicated: 0, cancelled: 0, linked: 0, carriersCreated: 0, ignored: [] as { file: string; reason: string }[], ids: [] as string[] }
    const learnings: Extract<RateLearning, { ok: true }>[] = []
    for (const d of docs) {
      const cancel = parseCteCancel(d.text)
      if (cancel) {
        const c = await this.prisma.freightCte.findFirst({ where: { tenantId: user.tenantId, key: cancel.key } })
        if (!c) {
          // Guardado: quando o CT-e entrar (SEFAZ ou XML), já entra cancelado.
          await this.prisma.freightCteCancel.upsert({ where: { tenantId_key: { tenantId: user.tenantId, key: cancel.key } }, create: { tenantId: user.tenantId, key: cancel.key, protocol: cancel.protocol }, update: {} })
          result.ignored.push({ file: d.name, reason: 'Cancelamento de CT-e que ainda não foi importado: guardado, o CT-e entra cancelado quando chegar.' })
          continue
        }
        await this.prisma.freightCte.update({ where: { id: c.id }, data: { fiscalStatus: 'CANCELADO', recStatus: 'CANCELADO', cancelledAt: new Date() } })
        await this.audit.byUser(user, ctx, 'frete.cte.cancelado', 'freight_cte', c.id, { chave: c.key, protocolo: cancel.protocol })
        result.cancelled++
        continue
      }
      let cte: CteData
      try {
        cte = parseCteXml(d.text)
      } catch (e) {
        result.ignored.push({ file: d.name, reason: (e as Error).message })
        continue
      }
      if (!cte.key || cte.total === null) {
        result.ignored.push({ file: d.name, reason: 'CT-e sem chave ou sem valor da prestação.' })
        continue
      }
      if (await this.prisma.freightCte.count({ where: { tenantId: user.tenantId, key: cte.key } })) {
        result.duplicated++
        continue
      }
      // Transportadora pela raiz do CNPJ (a filial que emitiu pode ter outro CNPJ da mesma empresa).
      const root = cte.emitCnpj?.slice(0, 8)
      let carrier = carriers.find((c) => c.cnpj === cte.emitCnpj) ?? carriers.find((c) => root && c.cnpj.startsWith(root))
      // Filial da Usaparts: quem enviou, quem paga, ou a cidade de origem.
      // Várias filiais com o mesmo CNPJ ou na mesma cidade (ex.: Matriz e E-commerce em Maravilha): a carga sai da matriz
      // (ou da que tem CEP de expedição), não da filial que só fatura.
      const pick = (list: typeof units) => list.find((u) => u.isHeadquarters) ?? list.find((u) => u.zip) ?? list[0]
      const sameCity = (u: (typeof units)[number]) => !!u.city && !!cte.cityIni && u.city.localeCompare(cte.cityIni, 'pt-BR', { sensitivity: 'base' }) === 0 && (!u.state || u.state === cte.ufIni)
      const unit =
        pick(units.filter((u) => u.cnpj && u.cnpj === cte.senderDoc)) ??
        pick(units.filter((u) => u.cnpj && u.cnpj === cte.tomadorDoc)) ??
        pick(units.filter(sameCity))
      if (allowed && (!unit || !allowed.includes(unit.id))) {
        result.ignored.push({ file: d.name, reason: 'CT-e de filial que não está liberada para o seu usuário.' })
        continue
      }
      // Transportadora nova (nunca emitiu CT-e para a empresa): cadastra sozinha, desligada da cotação, coleta e conciliação.
      if (!carrier) {
        const made = await this.autoCarrier(user, cte, unit?.id ?? null, ctx)
        if (made) {
          carrier = made
          carriers.push(made)
          result.carriersCreated++
        }
      } else if (carrier.autoCreated && unit && carrier.unitIds.length && !carrier.unitIds.includes(unit.id)) {
        // Cadastrada pelo CT-e e agora emitiu para outra filial: passa a valer para ela também.
        carrier.unitIds = [...carrier.unitIds, unit.id]
        await this.prisma.freightCarrier.update({ where: { id: carrier.id }, data: { unitIds: carrier.unitIds } })
      }
      const shipment = cte.nfeKeys.length ? await this.prisma.freightShipment.findFirst({ where: { tenantId: user.tenantId, invoiceKey: { in: cte.nfeKeys }, status: { not: 'CANCELADO' } } }) : null
      const asset = await this.files.saveBuffer(user.tenantId, 'frete-cte', Buffer.from(d.text, 'utf8'), 'application/xml', 'xml')
      const created = await this.prisma.freightCte.create({
        data: {
          tenantId: user.tenantId,
          key: cte.key,
          number: cte.number,
          series: cte.series,
          issuedAt: cte.issuedAt ? new Date(cte.issuedAt) : null,
          emitCnpj: cte.emitCnpj,
          emitName: cleanText(cte.emitName, 160) || null,
          carrierId: carrier?.id ?? null,
          unitId: unit?.id ?? null,
          tomadorDoc: cte.tomadorDoc,
          senderDoc: cte.senderDoc,
          recipientDoc: cte.recipientDoc,
          recipientName: cleanText(cte.recipientName, 160) || null,
          senderName: cleanText(cte.senderName ?? '', 160),
          ufIni: cte.ufIni,
          ufFim: cte.ufFim,
          cityIni: cte.cityIni,
          cityFim: cte.cityFim,
          destZip: normalizeCep(cte.destZip),
          cfop: cte.cfop,
          total: cte.total,
          cargoValue: cte.cargoValue,
          weight: cte.weight,
          volumes: cte.volumes,
          components: cte.components as unknown as Prisma.InputJsonValue,
          icms: cte.icms as unknown as Prisma.InputJsonValue,
          ...(cte.reform ? { reform: cte.reform as unknown as Prisma.InputJsonValue } : {}),
          nfeKeys: cte.nfeKeys,
          protocol: cte.protocol,
          protocolStatus: cte.protocolStatus,
          shipmentId: shipment?.id ?? null,
          fileId: asset.id,
          companyRoles: companyRoles(cte, units.map((u) => u.cnpj)),
          source,
          importedByName: user.name.slice(0, 120),
        },
      })
      if (shipment) {
        result.linked++
        if (!['ENTREGUE', 'CONCILIADO', 'CANCELADO'].includes(shipment.status)) {
          await this.prisma.freightShipment.update({ where: { id: shipment.id }, data: { status: 'AGUARDANDO_CONCILIACAO' } })
          await this.prisma.freightShipmentEvent.create({ data: { shipmentId: shipment.id, status: 'AGUARDANDO_CONCILIACAO', note: `CT-e ${cte.number} recebido`, userName: user.name.slice(0, 120) } })
        }
      }
      const learned = internalRateFrom(cte)
      if (learned.ok) learnings.push(learned)
      await this.reconcileOne(user, created.id)
      const pendingCancel = await this.prisma.freightCteCancel.findUnique({ where: { tenantId_key: { tenantId: user.tenantId, key: cte.key } } })
      if (pendingCancel) {
        await this.prisma.freightCte.update({ where: { id: created.id }, data: { fiscalStatus: 'CANCELADO', recStatus: 'CANCELADO', cancelledAt: new Date() } })
        await this.prisma.freightCteCancel.delete({ where: { id: pendingCancel.id } })
        await this.audit.byUser(user, ctx, 'frete.cte.cancelado', 'freight_cte', created.id, { chave: cte.key, protocolo: pendingCancel.protocol })
        result.cancelled++
      }
      result.imported++
      result.ids.push(created.id)
    }
    // Alíquota interna de ICMS aprendida dos CT-es de frete dentro do mesmo estado.
    const icms = learnings.length ? await this.quotes.applyIcmsLearnings(user, learnings, ctx, true) : null
    await this.audit.byUser(user, ctx, 'frete.cte.importados', 'freight_cte', undefined, { origem: source, arquivos: docs.length, novos: result.imported, repetidos: result.duplicated, cancelados: result.cancelled, ignorados: result.ignored.length })
    return { ...result, ignored: result.ignored.slice(0, 100), icmsUpdated: icms?.updated ?? [] }
  }

  /** Cadastro automático da transportadora do CT-e (nome, CNPJ e filial), desligada da cotação, coleta e conciliação. */
  private async autoCarrier(user: AuthUser, cte: Pick<CteData, 'emitCnpj' | 'emitName' | 'emitFant' | 'emitCity' | 'emitUf' | 'number' | 'issuedAt'>, unitId: string | null, ctx: RequestCtx | null) {
    const d = autoCarrierFromCte(cte)
    if (!d) return null
    const c = await this.prisma.freightCarrier.upsert({
      where: { tenantId_cnpj: { tenantId: user.tenantId, cnpj: d.cnpj } },
      create: { tenantId: user.tenantId, ...d, unitIds: unitId ? [unitId] : [], quote: false, pickup: false, reconcile: false, autoCreated: true },
      update: {},
      select: { id: true, cnpj: true, autoCreated: true, unitIds: true, name: true },
    })
    const log = { tenantId: user.tenantId, action: 'frete.transportadora.cadastrada_pelo_cte', entity: 'freight_carrier', entityId: c.id, data: { nome: c.name, cnpj: d.cnpj, cte: cte.number ?? null } }
    await (ctx ? this.audit.byUser(user, ctx, log.action, log.entity, log.entityId, log.data) : this.audit.log(log)).catch(() => undefined)
    return c
  }

  /**
   * CT-es antigos sem transportadora cadastrada: cadastra as transportadoras deles (uma vez por CNPJ) e liga os CT-es.
   * Os que estavam pendentes só por falta da transportadora saem da fila (ela entra sem conciliar).
   */
  async backfillCarriers(tenantId: string) {
    const rows = await this.prisma.freightCte.findMany({
      where: { tenantId, carrierId: null, emitCnpj: { not: null } },
      orderBy: { issuedAt: 'desc' },
      select: { id: true, emitCnpj: true, emitName: true, number: true, issuedAt: true, unitId: true, fileId: true },
      take: 5000,
    })
    if (!rows.length) return 0
    const carriers = await this.prisma.freightCarrier.findMany({ where: { tenantId }, select: { id: true, cnpj: true, reconcile: true, name: true } })
    const system = { id: '00000000-0000-0000-0000-000000000000', tenantId, name: 'Sistema' } as AuthUser
    let created = 0
    const byCnpj = new Map<string, typeof rows>()
    for (const r of rows) byCnpj.set(r.emitCnpj!, [...(byCnpj.get(r.emitCnpj!) ?? []), r])
    for (const [cnpj, list] of byCnpj) {
      const root = cnpj.slice(0, 8)
      let carrier: { id: string; reconcile: boolean; name: string } | null = carriers.find((c) => c.cnpj === cnpj) ?? carriers.find((c) => c.cnpj.startsWith(root)) ?? null
      if (!carrier) {
        const first = list[0]!
        // Nome fantasia e cidade vêm do XML guardado, quando há.
        let extra: Partial<Pick<CteData, 'emitFant' | 'emitCity' | 'emitUf'>> = {}
        try {
          const xml = first.fileId ? (await this.files.read(first.fileId)).content.toString('utf8') : null
          if (xml) {
            const p = parseCteXml(xml)
            extra = { emitFant: p.emitFant, emitCity: p.emitCity, emitUf: p.emitUf }
          }
        } catch {
          extra = {}
        }
        const units = [...new Set(list.map((r) => r.unitId).filter((x): x is string => !!x))]
        const made = await this.autoCarrier(system, { emitCnpj: cnpj, emitName: first.emitName, number: first.number, issuedAt: first.issuedAt?.toISOString() ?? null, ...extra }, units[0] ?? null, null)
        if (!made) continue
        if (units.length > 1) await this.prisma.freightCarrier.update({ where: { id: made.id }, data: { unitIds: units } })
        carrier = { id: made.id, reconcile: false, name: made.name }
        carriers.push({ ...carrier, cnpj })
        created++
      }
      const ids = list.map((r) => r.id)
      await this.prisma.freightCte.updateMany({ where: { id: { in: ids } }, data: { carrierId: carrier.id } })
      if (!carrier.reconcile)
        await this.prisma.freightCte.updateMany({
          where: { id: { in: ids }, recStatus: { in: ['PENDENTE', 'SEM_REFERENCIA'] }, decision: null },
          data: { recStatus: 'FORA', recTypes: [], recSource: null, expectedTotal: null, difference: null, recDetail: { reason: `${carrier.name} está marcada para não conciliar CT-e (Logística e Fretes › Transportadoras).` } as Prisma.InputJsonValue, recAt: new Date() },
        })
    }
    return created
  }

  /** Concilia (ou reconcilia) um CT-e: referência = cotação do pedido, senão a tabela vigente na data do CT-e. */
  async reconcileOne(user: AuthUser, id: string) {
    const c = await this.prisma.freightCte.findUniqueOrThrow({ where: { id } })
    if (c.fiscalStatus === 'CANCELADO') return
    // Transportadora que não concilia (ex.: Mercado Livre Envios, frete cobrado pela plataforma): fica fora da conferência.
    const carrier = c.carrierId ? await this.prisma.freightCarrier.findUnique({ where: { id: c.carrierId }, select: { reconcile: true, name: true } }) : null
    if (carrier && !carrier.reconcile) {
      await this.prisma.freightCte.update({
        where: { id },
        data: { recStatus: 'FORA', recTypes: [], recSource: null, expectedTotal: null, difference: null, recDetail: { reason: `${carrier.name} está marcada para não conciliar CT-e (Logística e Fretes › Transportadoras).` } as Prisma.InputJsonValue, recAt: new Date() },
      })
      return
    }
    // CT-e de compra: a carga sai de outra cidade (fornecedor), não de uma filial. Quase sempre não segue a nossa tabela,
    // então não é conciliado (fica marcado como compra, fora da fila de conferência).
    if (c.cityIni && !c.shipmentId) {
      const units = await this.prisma.unit.findMany({ where: { tenantId: c.tenantId, city: { not: null } }, select: { city: true, state: true } })
      const fromUnit = units.some((u) => u.city!.localeCompare(c.cityIni!, 'pt-BR', { sensitivity: 'base' }) === 0 && (!u.state || !c.ufIni || u.state === c.ufIni))
      if (units.length && !fromUnit) {
        await this.prisma.freightCte.update({
          where: { id },
          data: { recStatus: 'COMPRA', recTypes: [], recSource: null, expectedTotal: null, difference: null, recDetail: { reason: `CT-e de compra: a origem (${c.cityIni}${c.ufIni ? `/${c.ufIni}` : ''}) não é cidade de uma filial, então não é conciliado com as tabelas de frete.` } as Prisma.InputJsonValue, recAt: new Date() },
        })
        return
      }
    }
    const settings = await this.recSettings(user.tenantId)
    const tol: Tolerance = c.carrierId && settings.porTransportadora[c.carrierId] ? { value: settings.porTransportadora[c.carrierId]!.valor, percent: settings.porTransportadora[c.carrierId]!.percentual } : { value: settings.valor, percent: settings.percentual }
    // Acordo com a transportadora (campanha ACORDO_CTE, ex.: 5% da NF): vale no lugar da cotação e da tabela.
    const base = c.carrierId ? await this.notesTotal(c) : null
    const rule = c.carrierId
      ? agreementFor(await this.quotes.campaigns(c.tenantId), { carrierId: c.carrierId, destUf: c.ufFim, destCity: c.cityFim, cargoValue: base?.total ?? 0, date: (c.issuedAt ?? c.createdAt).toISOString().slice(0, 10) }, 'CONCILIACAO')
      : null
    if (rule) {
      const shipmentOfRule = c.shipmentId ? await this.prisma.freightShipment.findUnique({ where: { id: c.shipmentId } }) : null
      if (!base && rule.agreementBase !== 'VALOR') {
        await this.prisma.freightCte.update({ where: { id }, data: { recStatus: 'SEM_REFERENCIA', recTypes: [], recSource: 'REGRA_NF', expectedTotal: null, difference: null, recDetail: { reason: `Acordo "${rule.name}" (${agreementLabel(rule)}): sem o valor das notas (importe o XML da NF-e) nem o valor da carga no CT-e.` } as Prisma.InputJsonValue, recAt: new Date() } })
        return
      }
      const r = reconcileByAgreement(rule, base?.total ?? 0, base?.label ?? '', Number(c.total), tol)
      await this.prisma.freightCte.update({
        where: { id },
        data: {
          recStatus: r.status,
          recTypes: r.types,
          recSource: 'REGRA_NF',
          expectedTotal: r.expectedTotal,
          difference: r.difference,
          recDetail: { ...r, reference: `Acordo "${rule.name}": ${agreementLabel(rule)}${base && rule.agreementBase !== 'VALOR' ? ` (${base.label})` : ''}`, agreement: { id: rule.id, name: rule.name, label: agreementLabel(rule), base: base?.total ?? null } } as unknown as Prisma.InputJsonValue,
          recAt: new Date(),
          ...(r.status === 'CONCILIADO' && !c.decision ? { decision: 'APROVADO', approvedValue: Number(c.total), decidedByName: 'Conciliação automática', decidedAt: new Date() } : {}),
        },
      })
      if (shipmentOfRule && r.status === 'CONCILIADO' && shipmentOfRule.status === 'AGUARDANDO_CONCILIACAO') {
        await this.prisma.freightShipment.update({ where: { id: shipmentOfRule.id }, data: { status: 'CONCILIADO' } })
        await this.prisma.freightShipmentEvent.create({ data: { shipmentId: shipmentOfRule.id, status: 'CONCILIADO', note: `CT-e ${c.number} conciliado (acordo: ${agreementLabel(rule)})`, userName: 'Conciliação automática' } })
      }
      return
    }
    let expected: (ExpectedRef & { label: string }) | null = null
    let source: string | null = null
    let tableReasons: { table: string; reason: string }[] | null = null
    const shipment = c.shipmentId ? await this.prisma.freightShipment.findUnique({ where: { id: c.shipmentId } }) : null
    const exp = shipment?.expected as unknown as (Partial<QuoteResult> & { quoteCode?: number }) | null
    if (exp && exp.total !== null && exp.total !== undefined) {
      // O despacho (prestador que leva até a transportadora) não está no CT-e: sai da comparação.
      expected = { total: Math.round((exp.total - dropOffOf(exp)) * 100) / 100, components: (exp.components ?? []).filter((c) => c.code !== DROP_OFF_CODE), icms: exp.icms ?? null, weight: exp.weights?.taxed ?? null, label: `Cotação nº ${exp.quoteCode} (${exp.tableName ?? ''} v${exp.versionNumber ?? ''})` }
      source = 'COTACAO'
    } else if (c.carrierId && c.unitId && c.destZip && c.weight) {
      // Recebido a pagar (a filial de destino paga): a transportadora cobra pelo contrato de quem paga, na rota até a
      // cidade de origem. Sem tabela da filial que paga, confere pela regra normal (tabela da filial de origem).
      const units = await this.prisma.unit.findMany({ where: { tenantId: c.tenantId }, select: { id: true, cnpj: true, city: true, state: true, zip: true, name: true } })
      const payer = payerRoute(c, units)
      const common = { carrierId: c.carrierId, personType: (c.recipientDoc?.length === 11 ? 'PF' : 'PJ') as 'PF' | 'PJ', recipientDoc: c.recipientDoc, cargoValue: n(c.cargoValue) ?? 0, weight: Number(c.weight), date: c.issuedAt ?? c.createdAt }
      const byPayer = payer
        ? await this.quotes.expectedByTable(user, { ...common, unitId: payer.payer.id, destZip: payer.destZip, destCity: payer.destCity, destUf: payer.destUf, originCity: c.cityFim, originUf: c.ufFim }).catch(() => null)
        : null
      const r =
        byPayer && 'total' in byPayer && byPayer.total !== null && byPayer.total !== undefined
          ? byPayer
          : await this.quotes.expectedByTable(user, { ...common, unitId: c.unitId, destZip: c.destZip, destCity: c.cityFim, destUf: c.ufFim, originCity: c.cityIni, originUf: c.ufIni })
      const paidBy = r === byPayer && payer ? ` · frete pago por ${payer.payer.name} (recebido a pagar): tabela de quem paga, rota ${payer.destCity}` : ''
      if (r && 'total' in r && r.total !== null && r.total !== undefined) {
        expected = { total: r.total, components: r.components, icms: r.icms, weight: r.weights?.taxed ?? null, label: `${r.tableName} v${r.versionNumber}, recalculada na data do CT-e${paidBy}` }
        source = 'TABELA'
      } else if (r && 'reasons' in r) tableReasons = r.noTables ? [] : r.reasons
    }
    // Transportadora cotada pela API (integração ligada) sem tabela no CRM, ou pedido cotado pela API: o frete é calculado
    // na hora pela própria transportadora; o CT-e fica conciliado e aprovado (decisão do usuário, 27/11/2026).
    const carrierName = c.carrierId ? (await this.prisma.freightCarrier.findUnique({ where: { id: c.carrierId }, select: { name: true, quoteName: true } })) : null
    // Azul (decisão de 15/12/2026): sem tabela nem cotação no pedido, recota o CT-e na API da Azul e soma a taxa de
    // deslocamento cadastrada quando o CT-e a cobra; a diferença aparece como em qualquer conferência.
    if (!expected && !exp?.online && c.unitId && c.destZip && c.weight) {
      const unit = await this.prisma.unit.findUnique({ where: { id: c.unitId }, select: { zip: true } })
      if (unit?.zip) {
        const rq = await this.online
          .azulRequote(c.tenantId, [carrierName?.name, carrierName?.quoteName, c.emitName], { from: unit.zip, to: c.destZip }, packageOf({ realWeight: Number(c.weight) }, n(c.cargoValue) ?? 0))
          .catch(() => null)
        if (rq) {
          const comps0 = (c.components as unknown as { name: string; value: number }[]) ?? []
          const ds = comps0.filter((x) => isDisplacement(x.name)).reduce((t, x) => t + (Number(x.value) || 0), 0)
          const ae = azulExpected(rq.quotes, Number(c.total), ds, rq.fee)
          if (ae) {
            expected = {
              total: ae.total,
              components: [],
              icms: null,
              weight: null,
              label: `Recotação na API da Azul (${ae.service}, preço de hoje: R$ ${ae.price.toFixed(2).replace('.', ',')}${ae.displacement ? ` + deslocamento R$ ${ae.displacement.toFixed(2).replace('.', ',')}` : ''})`,
            }
            source = 'API'
            const rr = reconcile(expected, { total: Number(c.total), components: [], icms: null, weight: null }, tol)
            await this.prisma.freightCte.update({
              where: { id },
              data: {
                recStatus: rr.status,
                recTypes: rr.types,
                recSource: source,
                expectedTotal: rr.expectedTotal,
                difference: rr.difference,
                recDetail: { ...rr, reference: expected.label } as unknown as Prisma.InputJsonValue,
                recAt: new Date(),
                ...(rr.status === 'CONCILIADO' && !c.decision ? { decision: 'APROVADO', approvedValue: Number(c.total), decidedByName: 'Conciliação automática (API Azul)', decidedAt: new Date() } : {}),
              },
            })
            if (shipment && rr.status === 'CONCILIADO' && shipment.status === 'AGUARDANDO_CONCILIACAO') {
              await this.prisma.freightShipment.update({ where: { id: shipment.id }, data: { status: 'CONCILIADO' } })
              await this.prisma.freightShipmentEvent.create({ data: { shipmentId: shipment.id, status: 'CONCILIADO', note: `CT-e ${c.number} conciliado (recotação na API da Azul)`, userName: 'Conciliação automática' } })
            }
            return
          }
        }
      }
    }
    const api = exp?.online ? exp.tableName || 'cotação online' : !expected ? await this.online.onlineFor(c.tenantId, carrierName?.name, carrierName?.quoteName, c.emitName).catch(() => null) : null
    if (api) {
      await this.prisma.freightCte.update({
        where: { id },
        data: {
          recStatus: 'CONCILIADO',
          recTypes: [],
          recSource: 'API',
          expectedTotal: Number(c.total),
          difference: 0,
          recDetail: { reason: `Frete cotado pela API (${api}): a transportadora calcula na hora e não há tabela no CRM para comparar. Conciliado pelo valor cobrado.`, reference: `Cotação pela API (${api})` } as Prisma.InputJsonValue,
          recAt: new Date(),
          ...(!c.decision ? { decision: 'APROVADO', approvedValue: Number(c.total), decidedByName: 'Conciliação automática (API)', decidedAt: new Date() } : {}),
        },
      })
      if (shipment && shipment.status === 'AGUARDANDO_CONCILIACAO') {
        await this.prisma.freightShipment.update({ where: { id: shipment.id }, data: { status: 'CONCILIADO' } })
        await this.prisma.freightShipmentEvent.create({ data: { shipmentId: shipment.id, status: 'CONCILIADO', note: `CT-e ${c.number} conciliado (cotação pela API)`, userName: 'Conciliação automática' } })
      }
      return
    }
    if (!expected) {
      const why = !c.carrierId ? 'Transportadora do CT-e não cadastrada (CNPJ do emitente).' : !c.unitId ? 'Filial de origem não identificada (cadastre o CNPJ das filiais).' : !c.weight || !c.destZip ? 'CT-e sem peso ou CEP de destino.' : tableReasons && !tableReasons.length ? 'A transportadora não tem tabela de frete cadastrada (fora rascunho) e não há pedido com cotação.' : 'Nenhuma tabela da transportadora calcula este frete na data do CT-e e não há pedido com cotação.'
      await this.prisma.freightCte.update({ where: { id }, data: { recStatus: 'SEM_REFERENCIA', recTypes: [], recSource: null, expectedTotal: null, difference: null, recDetail: { reason: why, tables: tableReasons ?? [] } as Prisma.InputJsonValue, recAt: new Date() } })
      return
    }
    let comps = (c.components as unknown as { name: string; value: number }[]) ?? []
    const icms = c.icms as unknown as { rate: number | null; value: number | null } | null
    // Reforma tributária: CT-e de 2027 em diante com CBS/IBS por fora do serviço (vTotDFe > vTPrest) entra com os
    // tributos como componentes cobrados, comparados com a CBS/IBS que a tabela calcula na data do CT-e.
    let chargedTotal = Number(c.total)
    const rf = reformCharged(c.reform as unknown as ReformTotals | null, chargedTotal, c.issuedAt)
    if (rf) {
      comps = [...comps, ...(rf.cbs ? [{ name: 'CBS', value: rf.cbs }] : []), ...(rf.ibs ? [{ name: 'IBS', value: rf.ibs }] : []), ...(rf.is ? [{ name: 'IS', value: rf.is }] : [])]
      chargedTotal = Math.round((chargedTotal + rf.extra) * 100) / 100
    }
    const r = reconcile(expected, { total: chargedTotal, components: comps, icms, weight: n(c.weight) }, tol)
    await this.prisma.freightCte.update({
      where: { id },
      data: {
        recStatus: r.status,
        recTypes: r.types,
        recSource: source,
        expectedTotal: r.expectedTotal,
        difference: r.difference,
        recDetail: { ...r, reference: expected.label } as unknown as Prisma.InputJsonValue,
        recAt: new Date(),
        // Conciliado sem divergência: aprovado automaticamente pelo valor cobrado.
        ...(r.status === 'CONCILIADO' && !c.decision ? { decision: 'APROVADO', approvedValue: Number(c.total), decidedByName: 'Conciliação automática', decidedAt: new Date() } : {}),
      },
    })
    if (shipment && r.status === 'CONCILIADO' && shipment.status === 'AGUARDANDO_CONCILIACAO') {
      await this.prisma.freightShipment.update({ where: { id: shipment.id }, data: { status: 'CONCILIADO' } })
      await this.prisma.freightShipmentEvent.create({ data: { shipmentId: shipment.id, status: 'CONCILIADO', note: `CT-e ${c.number} conciliado`, userName: 'Conciliação automática' } })
    }
  }

  async reprocess(user: AuthUser, id: string, ctx: RequestCtx) {
    assertCan(user, 'fretes_cte', 'edit')
    const c = await this.find(user, id)
    await this.reconcileOne(user, id)
    await this.audit.byUser(user, ctx, 'frete.cte.reconciliado', 'freight_cte', id, { chave: c.key })
    return this.get(user, id)
  }

  /** Concilia de novo todos os CT-es sem referência (depois de cadastrar ou corrigir tabelas). */
  async reprocessPending(user: AuthUser, ctx: RequestCtx) {
    assertCan(user, 'fretes_cte', 'edit')
    const rows = await this.prisma.freightCte.findMany({ where: { AND: [await this.scopeWhere(user), { recStatus: { in: ['SEM_REFERENCIA', 'DIVERGENTE'] }, decision: null, fiscalStatus: { not: 'CANCELADO' }, ignoredAt: null }] }, select: { id: true }, orderBy: { issuedAt: 'desc' }, take: 2000 })
    for (const r of rows) await this.reconcileOne(user, r.id)
    const still = await this.prisma.freightCte.count({ where: { id: { in: rows.map((r) => r.id) }, recStatus: { in: ['SEM_REFERENCIA', 'DIVERGENTE'] } } })
    await this.audit.byUser(user, ctx, 'frete.cte.reconciliados', 'freight_cte', undefined, { total: rows.length, semReferencia: still })
    return { total: rows.length, resolved: rows.length - still, still }
  }

  /** Liga o CT-e a um pedido escolhido à mão (quando a NF-e não estava no pedido) e reconcilia. */
  async link(user: AuthUser, id: string, shipmentId: string | null, ctx: RequestCtx) {
    assertCan(user, 'fretes_cte', 'edit')
    const c = await this.find(user, id)
    if (shipmentId && !(await this.prisma.freightShipment.count({ where: { id: shipmentId, tenantId: user.tenantId } }))) throw new BadRequestException('Pedido inválido.')
    await this.prisma.freightCte.update({ where: { id }, data: { shipmentId } })
    await this.reconcileOne(user, id)
    await this.audit.byUser(user, ctx, 'frete.cte.vinculado', 'freight_cte', id, { chave: c.key, pedido: shipmentId })
    return this.get(user, id)
  }

  /**
   * Decisão sobre o CT-e: aprovar o cobrado, aprovar só o cotado (contestando a diferença) ou contestar. Valor
   * aprovado e valor pago ficam separados do cobrado e do cotado.
   */
  async decide(user: AuthUser, id: string, d: { decision: 'APROVADO' | 'APROVADO_COTADO' | 'CONTESTADO'; note?: string | null; approvedValue?: number | null }, ctx: RequestCtx) {
    assertCan(user, 'fretes_cte', 'edit')
    const c = await this.find(user, id)
    if (c.fiscalStatus === 'CANCELADO') throw new BadRequestException('CT-e cancelado.')
    if (c.invoiceId && (await this.prisma.freightInvoice.count({ where: { id: c.invoiceId, status: { in: ['APROVADA', 'PAGA'] } } }))) throw new BadRequestException('CT-e de fatura aprovada ou paga: reabra a fatura para mudar a decisão.')
    const note = cleanText(d.note, 1000) || null
    if (d.decision !== 'APROVADO' && (!note || note.length < 5)) throw new BadRequestException('Explique o motivo (ex.: frete peso acima da tabela, TDE sem o cliente estar na lista).')
    let approvedValue: number | null
    if (d.decision === 'APROVADO') approvedValue = d.approvedValue ?? Number(c.total)
    else if (d.decision === 'APROVADO_COTADO') {
      if (c.expectedTotal === null) throw new BadRequestException('CT-e sem valor cotado para aprovar.')
      approvedValue = Number(c.expectedTotal)
    } else approvedValue = null
    if (approvedValue !== null && (approvedValue < 0 || approvedValue > Number(c.total) + 0.004)) throw new BadRequestException('Valor aprovado deve ficar entre zero e o valor cobrado.')
    const contested = d.decision !== 'APROVADO'
    await this.prisma.freightCte.update({
      where: { id },
      data: {
        decision: d.decision,
        approvedValue,
        decisionNote: note,
        decidedByName: user.name.slice(0, 120),
        decidedAt: new Date(),
        contestStatus: contested ? 'ABERTA' : null,
        creditValue: null,
        contestNote: null,
      },
    })
    await this.audit.byUser(user, ctx, 'frete.cte.decisao', 'freight_cte', id, { chave: c.key, decisao: d.decision, aprovado: approvedValue, cobrado: Number(c.total), cotado: n(c.expectedTotal), motivo: note })
    // Com a decisão tomada, o pedido sai da fila de conciliação.
    if (c.shipmentId) {
      const s = await this.prisma.freightShipment.findUnique({ where: { id: c.shipmentId }, select: { status: true } })
      if (s?.status === 'AGUARDANDO_CONCILIACAO') {
        await this.prisma.freightShipment.update({ where: { id: c.shipmentId }, data: { status: 'CONCILIADO' } })
        await this.prisma.freightShipmentEvent.create({ data: { shipmentId: c.shipmentId, status: 'CONCILIADO', note: `CT-e ${c.number}: ${d.decision === 'APROVADO' ? 'aprovado o cobrado' : d.decision === 'APROVADO_COTADO' ? 'aprovado o cotado, diferença contestada' : 'contestado'}`, userName: user.name.slice(0, 120) } })
      }
    }
    return this.get(user, id)
  }

  /** Resultado da contestação: aceita (com o crédito/abatimento obtido) ou recusada (paga o cobrado). */
  async contestResult(user: AuthUser, id: string, d: { result: 'ACEITA' | 'RECUSADA' | 'ENCERRADA'; creditValue?: number | null; note?: string | null }, ctx: RequestCtx) {
    assertCan(user, 'fretes_cte', 'edit')
    const c = await this.find(user, id)
    if (c.contestStatus !== 'ABERTA') throw new BadRequestException('Não há contestação aberta neste CT-e.')
    // Encerrar sem contar: finaliza a contestação e o CT-e sai dos painéis, relatórios, conciliação e economia.
    if (d.result === 'ENCERRADA') {
      await this.prisma.freightCte.update({ where: { id }, data: { contestStatus: 'ENCERRADA', creditValue: null, contestNote: cleanText(d.note, 1000) || null, ignoredAt: new Date(), ignoredBy: user.name.slice(0, 120) } })
      await this.audit.byUser(user, ctx, 'frete.cte.contestacao', 'freight_cte', id, { chave: c.key, resultado: 'ENCERRADA', foraDosPaineis: true })
      return this.get(user, id)
    }
    const total = Number(c.total)
    let credit: number | null = null
    let approved = total
    if (d.result === 'ACEITA') {
      credit = money(d.creditValue ?? total - (n(c.approvedValue) ?? n(c.expectedTotal) ?? total))
      if (!(credit > 0) || credit > total) throw new BadRequestException('Informe o crédito obtido (maior que zero e até o valor cobrado).')
      approved = money(total - credit)
    }
    await this.prisma.freightCte.update({ where: { id }, data: { contestStatus: d.result, creditValue: credit, approvedValue: approved, contestNote: cleanText(d.note, 1000) || null } })
    await this.audit.byUser(user, ctx, 'frete.cte.contestacao', 'freight_cte', id, { chave: c.key, resultado: d.result, credito: credit, aprovado: approved })
    return this.get(user, id)
  }

  /** Volta a contar nos painéis um CT-e encerrado sem contar (a contestação volta a ficar aberta). */
  async reopenIgnored(user: AuthUser, id: string, ctx: RequestCtx) {
    assertCan(user, 'fretes_cte', 'edit')
    const c = await this.find(user, id)
    if (!c.ignoredAt) throw new BadRequestException('Este CT-e já conta nos painéis.')
    await this.prisma.freightCte.update({ where: { id }, data: { ignoredAt: null, ignoredBy: null, contestStatus: c.contestStatus === 'ENCERRADA' ? 'ABERTA' : c.contestStatus } })
    await this.audit.byUser(user, ctx, 'frete.cte.contestacao', 'freight_cte', id, { chave: c.key, resultado: 'REABERTA' })
    return this.get(user, id)
  }

  /**
   * CT-es cobrados acima do frete destacado nas notas (todas as notas do CT-e importadas, todas CIF), além da folga do
   * confronto: frete que a empresa pagou e não repassou ao cliente. Os 20 mil mais recentes do período.
   */
  private async aboveNoteIds(tenantId: string, f: CteFilters) {
    const tol = (await this.recSettings(tenantId)).nfeValor
    const rows = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT c.id FROM freight_ctes c
      JOIN LATERAL (
        SELECT count(*) AS qty, sum(COALESCE(n."freightValue", 0)) AS frete, bool_and(n."freightMode" = '0') AS cif
        FROM freight_nfes n WHERE n."tenantId" = c."tenantId" AND n.key = ANY(c."nfeKeys")
      ) x ON true
      WHERE c."tenantId" = ${tenantId}::uuid AND cardinality(c."nfeKeys") > 0 AND x.qty = cardinality(c."nfeKeys") AND x.cif
        AND x.frete < c.total - ${tol}::numeric
        ${f.from ? Prisma.sql`AND c."issuedAt" >= ${new Date(`${f.from}T00:00:00-03:00`)}` : Prisma.empty}
        ${f.to ? Prisma.sql`AND c."issuedAt" < ${new Date(new Date(`${f.to}T00:00:00-03:00`).getTime() + 86_400_000)}` : Prisma.empty}
      ORDER BY c."issuedAt" DESC NULLS LAST
      LIMIT 20000`
    return rows.map((r) => r.id)
  }

  /**
   * Emitentes dos CT-es para o filtro de transportadora: as cadastradas (mesmo inativas) e os emitentes sem cadastro
   * (pelo CNPJ), com a quantidade de CT-es.
   */
  async emitters(user: AuthUser) {
    assertCan(user, 'fretes_cte', 'view')
    const rows = await this.prisma.freightCte.groupBy({ by: ['carrierId', 'emitCnpj'], where: { AND: [await this.scopeWhere(user)] }, _count: { _all: true }, _max: { emitName: true } })
    const carriers = await this.prisma.freightCarrier.findMany({ where: { tenantId: user.tenantId, id: { in: [...new Set(rows.map((r) => r.carrierId).filter((x): x is string => !!x))] } }, select: { id: true, name: true, active: true } })
    const out = new Map<string, { id: string; name: string; count: number; hint: string }>()
    const cnpjFmt = (c: string) => c.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5')
    for (const r of rows) {
      const c = r.carrierId ? carriers.find((x) => x.id === r.carrierId) : null
      const id = c ? c.id : r.emitCnpj ? `cnpj-${r.emitCnpj}` : null
      if (!id) continue
      const name = c ? `${c.name}${c.active ? '' : ' (inativa)'}` : `${r._max.emitName ?? r.emitCnpj} (sem cadastro)`
      // A busca do filtro acha também pelo nome que vem no CT-e e pelo CNPJ do emitente.
      const extra = [c && r._max.emitName && r._max.emitName.toLowerCase() !== c.name.toLowerCase() ? r._max.emitName : null, r.emitCnpj ? cnpjFmt(r.emitCnpj) : null].filter(Boolean)
      const cur = out.get(id)
      const hint = [...new Set([...(cur?.hint ? cur.hint.split(' · ') : []), ...(extra as string[])])].join(' · ')
      out.set(id, { id, name: cur?.name ?? name, count: (cur?.count ?? 0) + r._count._all, hint })
    }
    return [...out.values()].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
  }

  /** Vendedores das NF-es ligadas aos CT-es, para o filtro da lista (com quantas notas cada um tem). */
  async sellers(user: AuthUser) {
    assertCan(user, 'fretes_cte', 'view')
    const rows = await this.prisma.freightNfe.groupBy({ by: ['seller'], where: { tenantId: user.tenantId, seller: { not: null } }, _count: { _all: true } })
    return rows
      .filter((r): r is typeof r & { seller: string } => !!r.seller?.trim())
      .map((r) => ({ id: r.seller, name: r.seller, count: r._count._all }))
      .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
  }

  /** Filtros da lista de CT-e (os mesmos na tela e na planilha). */
  private async cteWhere(user: AuthUser, f: CteFilters) {
    // Filtro "todas menos estas" (!,id1,id2) vira a lista das escolhidas.
    f = { ...f, carrierId: await expandCarrierFilter(this.prisma, user.tenantId, f.carrierId) }
    const and: Prisma.FreightCteWhereInput[] = [await this.scopeWhere(user)]
    if (f.unitId) and.push(await this.unitWhere(user.tenantId, f.unitId))
    // Transportadoras escolhidas: as cadastradas (id) e os emitentes sem cadastro (CNPJ do emitente do CT-e).
    const carrierIds = carrierIdsOf(f.carrierId)
    const emitters = emitterCnpjsOf(f.carrierId)
    // Vendedor: o das NF-es do CT-e (dados adicionais da nota).
    if (f.sellers?.length) {
      const keys = await this.prisma.freightNfe.findMany({ where: { tenantId: user.tenantId, seller: { in: f.sellers } }, select: { key: true } })
      and.push({ nfeKeys: { hasSome: keys.length ? keys.map((k) => k.key) : ['-'] } })
    }
    if (carrierIds.length || emitters.length) and.push({ OR: [...(carrierIds.length ? [{ carrierId: { in: carrierIds } }] : []), ...(emitters.length ? [{ carrierId: null, emitCnpj: { in: emitters } }] : [])] })
    // Venda: a empresa manda a carga (remetente ou expedidora, saída da filial). Compra: só recebe ou paga o frete.
    // CIF: a empresa é a tomadora do CT-e (paga o frete). FOB: o tomador é outro (o cliente, o fornecedor).
    if (f.pays === 'CIF') and.push({ companyRoles: { has: 'TOMADOR' } })
    else if (f.pays === 'FOB') and.push({ NOT: { companyRoles: { has: 'TOMADOR' } } })
    if (f.kind === 'VENDA') and.push({ companyRoles: { hasSome: SHIPPER_ROLES } })
    else if (f.kind === 'COMPRA') and.push({ NOT: { companyRoles: { hasSome: SHIPPER_ROLES } } })
    // Estado do cliente (venda: destino) ou do fornecedor (compra: origem).
    if (f.uf) and.push({ OR: [{ companyRoles: { hasSome: SHIPPER_ROLES }, ufFim: f.uf }, { NOT: { companyRoles: { hasSome: SHIPPER_ROLES } }, ufIni: f.uf }] })
    // Contadores das abas: os mesmos filtros, sem a situação.
    const byRec: Prisma.FreightCteWhereInput | null = f.recStatus ? { recStatus: f.recStatus } : null
    if (byRec) and.push(byRec)
    // Divergências escolhidas (vale qualquer uma): os tipos da conciliação e o CT-e acima do frete cobrado nas notas CIF.
    const divs = (f.divergences ?? []).filter((d) => (CTE_DIVERGENCES as readonly string[]).includes(d))
    if (divs.length) {
      const types = divs.filter((d) => d !== 'CTE_ACIMA_NOTA')
      const or: Prisma.FreightCteWhereInput[] = types.length ? [{ recTypes: { hasSome: types } }] : []
      if (divs.includes('CTE_ACIMA_NOTA')) or.push({ id: { in: await this.aboveNoteIds(user.tenantId, f) } })
      and.push({ OR: or })
    }
    if (f.decision === 'SEM_DECISAO') and.push({ decision: null })
    else if (f.decision === 'CONTESTACAO_ABERTA') and.push({ contestStatus: 'ABERTA' })
    else if (f.decision) and.push({ decision: f.decision })
    if (f.fiscal === 'AUTORIZADOS') and.push({ fiscalStatus: { not: 'CANCELADO' } })
    else if (f.fiscal === 'CANCELADOS') and.push({ fiscalStatus: 'CANCELADO' })
    if (f.cancelPending) and.push({ fiscalStatus: 'CANCELADO', cancelledAt: { not: null }, cancelAckAt: null })
    if (f.pending) and.push({ OR: [{ recStatus: { in: ['DIVERGENTE', 'SEM_REFERENCIA'] }, decision: null }, { contestStatus: 'ABERTA' }] })
    if (f.from) and.push({ issuedAt: { gte: new Date(`${f.from}T00:00:00-03:00`) } })
    if (f.to) and.push({ issuedAt: { lt: new Date(new Date(`${f.to}T00:00:00-03:00`).getTime() + 86_400_000) } })
    const term = f.search?.trim()
    if (term) {
      const digits = term.replace(/\D/g, '')
      // Número da NF-e (até 9 dígitos, com ou sem a série "151749/1"): está dentro da chave da nota (posições 26 a 34).
      const nfNumber = /^\d{1,9}(\s*[/-]\s*\d{1,3})?$/.test(term) ? Number(term.split(/[/-]/)[0]) : null
      const byNf = nfNumber
        ? (
            await this.prisma.$queryRaw<{ id: string }[]>`
              SELECT c.id FROM freight_ctes c
              WHERE c."tenantId" = ${user.tenantId}::uuid
                AND EXISTS (SELECT 1 FROM unnest(c."nfeKeys") k WHERE k ~ '^[0-9]{44}$' AND substring(k, 26, 9)::bigint = ${nfNumber})
              LIMIT 500`
          ).map((r) => r.id)
        : []
      and.push({
        OR: [
          ...(byNf.length ? [{ id: { in: byNf } }] : []),
          { number: { contains: term } },
          { recipientName: { contains: term, mode: 'insensitive' } },
          { senderName: { contains: term, mode: 'insensitive' } },
          { cityFim: { contains: term, mode: 'insensitive' } },
          { cityIni: { contains: term, mode: 'insensitive' } },
          ...(digits.length === 44 ? [{ key: digits }, { nfeKeys: { has: digits } }] : []),
          // CNPJ/CPF (inteiro ou parte, com ou sem pontuação) do destinatário, remetente ou tomador.
          ...(digits.length >= 5 && digits.length < 44 ? [{ recipientDoc: { contains: digits } }, { senderDoc: { contains: digits } }, { tomadorDoc: { contains: digits } }] : []),
        ],
      })
    }
    return { and, byRec }
  }

  /** Planilha (.xlsx) dos CT-es com os mesmos filtros da tela, com a chave de acesso. Até 20 mil linhas. */
  async exportXlsx(user: AuthUser, f: CteFilters) {
    assertCan(user, 'fretes_cte', 'view')
    const { and } = await this.cteWhere(user, f)
    const rows = await this.prisma.freightCte.findMany({ where: { AND: and }, orderBy: f.order === 'divergencia' ? [{ difference: { sort: 'desc', nulls: 'last' } }, { issuedAt: 'desc' }] : [{ issuedAt: 'desc' }, { createdAt: 'desc' }], take: EXPORT_MAX })
    const carriers = await this.prisma.freightCarrier.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.carrierId).filter((x): x is string => !!x))] } }, select: { id: true, name: true } })
    const names = new Map(carriers.map((c) => [c.id, c.name]))
    // Valor das NF-es (e o frete destacado nelas), pelas notas lidas no CRM.
    const keys = [...new Set(rows.flatMap((r) => r.nfeKeys))]
    const nfes = new Map<string, { value: number | null; freight: number | null }>()
    for (let i = 0; i < keys.length; i += 5000) {
      for (const x of await this.prisma.freightNfe.findMany({ where: { tenantId: user.tenantId, key: { in: keys.slice(i, i + 5000) } }, select: { key: true, value: true, freightValue: true } })) nfes.set(x.key, { value: n(x.value), freight: n(x.freightValue) })
    }
    const sumOf = (ks: string[], f: 'value' | 'freight') => {
      const v = ks.map((k) => nfes.get(k)?.[f]).filter((x): x is number => x !== null && x !== undefined)
      return v.length ? Math.round(v.reduce((a, b) => a + b, 0) * 100) / 100 : null
    }
    const sheet = rows.map((r) =>
      cteSheetRow({
        ...r,
        nfeValue: sumOf(r.nfeKeys, 'value'),
        nfeFreight: sumOf(r.nfeKeys, 'freight'),
        carrierName: (r.carrierId && names.get(r.carrierId)) || null,
        weight: n(r.weight),
        cargoValue: n(r.cargoValue),
        total: Number(r.total),
        expectedTotal: n(r.expectedTotal),
        difference: n(r.difference),
        approvedValue: n(r.approvedValue),
      }),
    )
    const note = rows.length === EXPORT_MAX ? `Mostrando os ${EXPORT_MAX} CT-es mais recentes do filtro: use um período menor para ver todos.` : undefined
    return { content: Buffer.from(toXlsx([{ name: 'CT-e', header: CTE_SHEET_HEADER, rows: sheet, ...(note ? { note } : {}) }], 'CT-e')), count: rows.length }
  }

  async list(user: AuthUser, f: CteFilters) {
    assertCan(user, 'fretes_cte', 'view')
    const { and, byRec } = await this.cteWhere(user, f)
    const page = Math.max(1, f.page ?? 1)
    const where = { AND: and }
    // Totais: fora da conciliação e cancelados não entram (a não ser filtrando por eles).
    const sumWhere: Prisma.FreightCteWhereInput[] = [...and, { fiscalStatus: { not: 'CANCELADO' }, ignoredAt: null }, ...(f.recStatus === 'FORA' ? [] : [{ recStatus: { not: 'FORA' } }])]
    const [total, rows, sums, byStatus, over, under, withRef] = await Promise.all([
      this.prisma.freightCte.count({ where }),
      this.prisma.freightCte.findMany({ where, orderBy: f.order === 'divergencia' ? [{ difference: { sort: 'desc', nulls: 'last' } }, { issuedAt: 'desc' }] : [{ issuedAt: 'desc' }, { createdAt: 'desc' }], skip: (page - 1) * PAGE, take: PAGE }),
      // Fora da conciliação (transportadora que não concilia) não entra nos totais, a não ser filtrando por ela.
      this.prisma.freightCte.aggregate({ where: { AND: sumWhere }, _sum: { total: true, expectedTotal: true, difference: true, approvedValue: true, creditValue: true } }),
      this.prisma.freightCte.groupBy({ by: ['recStatus'], where: { AND: and.filter((x) => x !== byRec) }, _count: { _all: true } }),
      // Diferença separada: cobrado a mais (soma só o que passou do esperado) e a menos. Somar as duas juntas escondia o
      // que foi cobrado a mais (os CT-es abaixo do esperado descontavam).
      this.prisma.freightCte.aggregate({ where: { AND: [...sumWhere, { difference: { gt: 0 } }] }, _sum: { difference: true } }),
      this.prisma.freightCte.aggregate({ where: { AND: [...sumWhere, { difference: { lt: 0 } }] }, _sum: { difference: true } }),
      // Cobrado só nos CT-es que têm valor esperado (para comparar com o Esperado).
      this.prisma.freightCte.aggregate({ where: { AND: [...sumWhere, { expectedTotal: { not: null } }] }, _sum: { total: true } }),
    ])
    const carriers = await this.prisma.freightCarrier.findMany({ where: { id: { in: rows.map((r) => r.carrierId).filter((x): x is string => !!x) } }, select: { id: true, name: true } })
    const confront = await this.confrontFor(user.tenantId, rows)
    // Vendedor (dados adicionais da nota) e frete destacado na nota, para conferir tabela × CT-e × nota na mesma linha.
    const nfeKeys = [...new Set(rows.flatMap((r) => r.nfeKeys))]
    const nfes = nfeKeys.length ? await this.prisma.freightNfe.findMany({ where: { tenantId: user.tenantId, key: { in: nfeKeys } }, select: { key: true, seller: true, freightValue: true, value: true } }) : []
    const nfeOf = (r: (typeof rows)[number]) => {
      const found = nfes.filter((x) => r.nfeKeys.includes(x.key))
      const sellers = [...new Set(found.map((x) => x.seller).filter((x): x is string => !!x))]
      return {
        seller: sellers.join(', ') || null,
        nfeFreight: found.length ? Math.round(found.reduce((s, x) => s + (n(x.freightValue) ?? 0), 0) * 100) / 100 : null,
        // Número das NF-es do CT-e (pela chave) e o valor delas (das notas lidas no CRM).
        nfeNumbers: r.nfeKeys.map(nfNumberOf).filter(Boolean),
        nfeValue: found.some((x) => x.value !== null) ? Math.round(found.reduce((s, x) => s + (n(x.value) ?? 0), 0) * 100) / 100 : null,
      }
    }
    return {
      total,
      page,
      pageSize: PAGE,
      counts: Object.fromEntries(byStatus.map((b) => [b.recStatus, b._count._all])),
      sums: { charged: n(sums._sum.total) ?? 0, expected: n(sums._sum.expectedTotal) ?? 0, difference: n(sums._sum.difference) ?? 0, over: n(over._sum.difference) ?? 0, under: -(n(under._sum.difference) ?? 0), chargedWithRef: n(withRef._sum.total) ?? 0, approved: n(sums._sum.approvedValue) ?? 0, credit: n(sums._sum.creditValue) ?? 0 },
      items: rows.map((r) => {
        const cf = confront.get(r.id)
        return this.view(r, { carrierName: carriers.find((c) => c.id === r.carrierId)?.name ?? null, components: undefined, recDetail: undefined, nfeCheck: cf ? { status: cf.status, divergences: cf.divergences } : null, ...nfeOf(r) })
      }),
    }
  }

  /** Diagnóstico das tabelas: lê os CT-es conciliados do período e aponta o que ajustar no CRM e o que pedir à transportadora. */
  async diagnostico(user: AuthUser, f: { unitId?: string; days?: number; carrierId?: string }) {
    assertCan(user, 'fretes_cte', 'view')
    const { days, list } = await this.diagList(user, f)
    return { days, analyzed: list.length, carriers: diagnose(list) }
  }

  /**
   * Acréscimo provisório por transportadora: quanto cada uma cobra acima (ou abaixo) da tabela nos CT-es do período e o %
   * sugerido para uma campanha de Reajuste, até a transportadora mandar a tabela correta.
   */
  async acrescimos(user: AuthUser, f: { unitId?: string; days?: number; carrierId?: string }) {
    assertCan(user, 'fretes_cte', 'view')
    const { days, list } = await this.diagList(user, f)
    const rows = suggestSurcharges(list, await this.quotes.campaigns(user.tenantId))
    const need = rows.filter((r) => (r.suggestedPct ?? 0) > 0)
    return {
      days,
      analyzed: list.length,
      summary: { carriers: rows.length, needAdjust: need.length, alreadyCovered: need.filter((r) => (r.currentPct ?? 0) >= (r.suggestedPct ?? 0)).length, fewCtes: rows.filter((r) => r.suggestedPct === null).length },
      carriers: rows,
      min: SURCHARGE_MIN,
    }
  }

  /** Cria (ou atualiza, pelo nome) a campanha de Reajuste provisória da transportadora, ativa a partir de hoje. */
  async criarAcrescimo(user: AuthUser, d: { carrierId: string; pct: number; uf?: string | null; auto?: boolean }, ctx: RequestCtx) {
    assertCan(user, 'fretes_tabelas', 'edit')
    const carrier = await this.prisma.freightCarrier.findFirst({ where: { id: d.carrierId, tenantId: user.tenantId }, select: { id: true, name: true, quoteName: true } })
    if (!carrier) throw new NotFoundException('Transportadora não encontrada.')
    if (!(d.pct > 0 && d.pct <= 100)) throw new BadRequestException('Acréscimo de 0,5% a 100%.')
    const name = surchargeCampaignName(carrier.quoteName || carrier.name, d.uf)
    const list = await this.quotes.campaigns(user.tenantId)
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })
    const found = list.find((c) => c.name === name && c.mode === 'ACRESCIMO')
    const next = found
      ? list.map((c) => (c === found ? { ...c, value: d.pct, active: true, carrierIds: [carrier.id], ufs: d.uf ? [d.uf] : [], endsOn: null, autoAdjust: d.auto === true } : c))
      : [...list, { id: '', name, active: true, mode: 'ACRESCIMO' as const, value: d.pct, carrierIds: [carrier.id], ufs: d.uf ? [d.uf] : [], cities: [], minCargoValue: null, tableAbove: null, startsOn: today, endsOn: null, autoAdjust: d.auto === true }]
    await this.quotes.saveCampaigns(user, next, ctx)
    return { name, pct: d.pct, updated: !!found, auto: d.auto === true }
  }

  /**
   * Ajuste diário das campanhas de acréscimo marcadas "atualizar sozinho": recalcula o % pelos CT-es dos últimos 30 dias
   * (todas as filiais) e desliga a campanha quando a transportadora passa a cobrar perto da tabela.
   */
  async autoSurcharges(now = new Date()) {
    const today = now.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })
    const hour = Number(now.toLocaleString('en-US', { timeZone: 'America/Sao_Paulo', hour: 'numeric', hourCycle: 'h23' }))
    if (hour < 6) return
    const tenants = await this.prisma.tenantSetting.findMany({ where: { key: CAMPAIGNS_KEY }, select: { tenantId: true } })
    for (const { tenantId } of tenants) {
      const list = await this.quotes.campaigns(tenantId)
      if (!list.some((c) => c.autoAdjust && c.active && c.mode === 'ACRESCIMO' && c.carrierIds.length === 1)) continue
      const mark = await this.settings.get<{ day?: string }>(tenantId, AUTO_SURCHARGE_KEY, {})
      if (mark.day === today) continue
      await this.settings.set(tenantId, AUTO_SURCHARGE_KEY, { day: today })
      const sys = { id: '00000000-0000-0000-0000-000000000000', tenantId, email: 'acrescimo@sistema', name: 'Acréscimo automático', familyId: '', unitId: null, extraUnitIds: [], pending2faSetup: false, role: { id: '', name: 'Sistema', isSystem: true, require2fa: false }, permissions: {} } as unknown as AuthUser
      const { list: ctes } = await this.diagList(sys, { days: SURCHARGE_AUTO_DAYS })
      const notes: { campanha: string; mudanca: string }[] = []
      const next = list.map((c) => {
        if (!c.autoAdjust || !c.active || c.mode !== 'ACRESCIMO' || c.carrierIds.length !== 1) return c
        const uf = c.ufs.length === 1 ? c.ufs[0]! : null
        const row = suggestSurcharges(ctes.filter((x) => x.carrierId === c.carrierIds[0] && (!uf || x.ufFim === uf)))[0] ?? null
        const r = autoAdjustCampaign(c, row, today)
        if (r.changed && r.note) notes.push({ campanha: c.name, mudanca: r.note })
        return r.campaign
      })
      if (!notes.length) continue
      await this.settings.set(tenantId, CAMPAIGNS_KEY, next)
      await this.audit.log({ tenantId, userId: null, userEmail: null, action: 'frete.campanhas.acrescimo_automatico', entity: 'settings', entityId: CAMPAIGNS_KEY, data: { ajustes: notes } })
      this.logger.log(`Acréscimo automático (${tenantId}): ${notes.map((n) => `${n.campanha}: ${n.mudanca}`).join(' | ')}`)
    }
  }

  private async diagList(user: AuthUser, f: { unitId?: string; days?: number; carrierId?: string }) {
    // Filtro "todas menos estas" (!,id1,id2) vira a lista das escolhidas.
    f = { ...f, carrierId: await expandCarrierFilter(this.prisma, user.tenantId, f.carrierId) }
    const days = Math.min(365, Math.max(7, f.days ?? 90))
    const since = new Date(Date.now() - days * 86_400_000)
    const rows = await this.prisma.freightCte.findMany({
      where: {
        AND: [await this.scopeWhere(user), { issuedAt: { gte: since } }, { fiscalStatus: { not: 'CANCELADO' }, ignoredAt: null }, { recStatus: { in: ['CONCILIADO', 'DIVERGENTE', 'SEM_REFERENCIA'] } }, ...(f.unitId ? [{ unitId: f.unitId }] : []), ...(carrierIdsOf(f.carrierId).length ? [{ carrierId: { in: carrierIdsOf(f.carrierId) } }] : [])],
      },
      select: { id: true, number: true, carrierId: true, emitName: true, recStatus: true, recTypes: true, total: true, expectedTotal: true, difference: true, icms: true, cityFim: true, ufFim: true, recDetail: true, recSource: true },
      orderBy: { issuedAt: 'desc' },
      take: 20_000,
    })
    const carriers = await this.prisma.freightCarrier.findMany({ where: { tenantId: user.tenantId, id: { in: [...new Set(rows.map((r) => r.carrierId).filter((x): x is string => !!x))] } }, select: { id: true, name: true, quoteName: true } })
    const list: DiagCte[] = rows.map((r) => {
      const c = carriers.find((x) => x.id === r.carrierId)
      const icms = (r.icms ?? null) as { rate?: number | null; value?: number | null } | null
      return {
        id: r.id,
        number: r.number,
        carrierId: r.carrierId,
        carrierName: c ? c.quoteName || c.name : r.emitName || 'Transportadora não identificada',
        recStatus: r.recStatus,
        recTypes: r.recTypes,
        total: n(r.total) ?? 0,
        expectedTotal: n(r.expectedTotal),
        difference: n(r.difference),
        icms: icms ? { rate: icms.rate ?? null, value: icms.value ?? null } : null,
        cityFim: r.cityFim,
        ufFim: r.ufFim,
        recDetail: (r.recDetail ?? null) as DiagCte['recDetail'],
        recSource: r.recSource,
      }
    })
    return { days, list }
  }

  async get(user: AuthUser, id: string) {
    assertCan(user, 'fretes_cte', 'view')
    const c = await this.find(user, id)
    const [carrier, unit, shipment, invoice] = await Promise.all([
      c.carrierId ? this.prisma.freightCarrier.findUnique({ where: { id: c.carrierId }, select: { id: true, name: true } }) : null,
      c.unitId ? this.prisma.unit.findUnique({ where: { id: c.unitId }, select: { id: true, name: true } }) : null,
      c.shipmentId ? this.prisma.freightShipment.findUnique({ where: { id: c.shipmentId }, select: { id: true, code: true, orderNumber: true, invoiceNumber: true, status: true } }) : null,
      c.invoiceId ? this.prisma.freightInvoice.findUnique({ where: { id: c.invoiceId }, select: { id: true, number: true, status: true } }) : null,
    ])
    const confront = (await this.confrontFor(user.tenantId, [c])).get(c.id) ?? null
    return this.view(c, { carrierName: carrier?.name ?? null, unitName: unit?.name ?? null, shipment, invoice, nfeConfront: confront })
  }

  /**
   * Análise inteligente (Gemini, a chave gratuita já cadastrada no CRM): manda o CT-e (com observações e pesos do XML), a
   * conciliação e a tabela do destino (todas as faixas, componentes e parâmetros) e guarda a explicação no CT-e.
   */
  async aiAnalyze(user: AuthUser, id: string) {
    assertCan(user, 'fretes_cte', 'view')
    const c = await this.find(user, id)
    const apiKey = await this.geminiKey(user.tenantId)
    if (!apiKey) throw new BadRequestException('Cadastre a chave do Gemini (gratuita) em Marketplaces › Assistente ML › Configurações (ou no e-mail marketing) para usar a análise inteligente.')
    const xml = c.fileId ? (await this.files.read(c.fileId).catch(() => null))?.content.toString('utf8') ?? null : null
    // Referência: a cotação do pedido ou a tabela na data do CT-e (a mesma da conciliação), com as faixas do destino.
    const shipment = c.shipmentId ? await this.prisma.freightShipment.findUnique({ where: { id: c.shipmentId }, select: { code: true, expected: true } }) : null
    let ref: QuoteResult | null = null
    if (!shipment?.expected && c.carrierId && c.unitId && c.destZip && c.weight) {
      const common = { carrierId: c.carrierId, personType: (c.recipientDoc?.length === 11 ? 'PF' : 'PJ') as 'PF' | 'PJ', recipientDoc: c.recipientDoc, cargoValue: n(c.cargoValue) ?? 0, weight: Number(c.weight), date: c.issuedAt ?? c.createdAt }
      // Mesma regra da conciliação: recebido a pagar confere pela tabela da filial que paga.
      const payer = payerRoute(c, await this.prisma.unit.findMany({ where: { tenantId: c.tenantId }, select: { id: true, cnpj: true, city: true, state: true, zip: true } }))
      const byPayer = payer ? await this.quotes.expectedByTable(user, { ...common, unitId: payer.payer.id, destZip: payer.destZip, destCity: payer.destCity, destUf: payer.destUf, originCity: c.cityFim, originUf: c.ufFim }).catch(() => null) : null
      const r = byPayer && 'total' in byPayer && byPayer.total !== null ? byPayer : await this.quotes.expectedByTable(user, { ...common, unitId: c.unitId, destZip: c.destZip, destCity: c.cityFim, destUf: c.ufFim, originCity: c.cityIni, originUf: c.ufIni }).catch(() => null)
      if (r && 'total' in r) ref = r
    }
    const versionId = ref?.versionId ?? (shipment?.expected as { versionId?: string } | null)?.versionId ?? null
    const version = versionId ? await this.prisma.freightTableVersion.findUnique({ where: { id: versionId }, select: { number: true, components: true, settings: true, table: { select: { name: true, validFrom: true, validTo: true } } } }) : null
    const ruleId = ref?.rule?.id ?? (shipment?.expected as { rule?: { id?: string } } | null)?.rule?.id ?? null
    const rule = ruleId ? await this.prisma.freightRule.findUnique({ where: { id: ruleId } }) : null
    const sameDest = rule
      ? await this.prisma.freightRule.findMany({
          where: { versionId: rule.versionId, ...(rule.cepStart !== null ? { cepStart: rule.cepStart, cepEnd: rule.cepEnd } : rule.cityKey ? { cityKey: rule.cityKey, cepStart: null } : { uf: rule.uf, cityKey: null, cepStart: null }) },
          orderBy: { weightMin: 'asc' },
          take: 60,
          select: { weightMin: true, weightMax: true, values: true, note: true, deadlineDays: true },
        })
      : []
    const payload = {
      cte: { numero: c.number, serie: c.series, emissao: c.issuedAt, transportadora: c.emitName, origem: `${c.cityIni}/${c.ufIni}`, destino: `${c.cityFim}/${c.ufFim}`, cepDestino: c.destZip, destinatario: c.recipientName, valorCarga: n(c.cargoValue), pesoConsiderado: n(c.weight), volumes: c.volumes, total: Number(c.total), componentes: c.components, icms: c.icms, papelDaEmpresa: c.companyRoles, situacaoFiscal: c.fiscalStatus, ...(xml ? cteXmlExtras(xml) : {}) },
      conciliacao: { situacao: c.recStatus, tipos: c.recTypes, esperado: n(c.expectedTotal), diferenca: n(c.difference), detalhe: c.recDetail },
      referencia: shipment?.expected ? { tipo: 'COTACAO_DO_PEDIDO', pedido: shipment.code, cotacao: shipment.expected } : ref ? { tipo: 'TABELA_NA_DATA_DO_CTE', tabela: ref.tableName, versao: ref.versionNumber, regraUsada: ref.rule?.label ?? null, pesos: ref.weights, componentesCalculados: ref.components, icms: ref.icms, total: ref.total, avisos: ref.warnings } : null,
      tabela: version ? { nome: version.table.name, vigencia: [version.table.validFrom, version.table.validTo], versao: version.number, componentes: version.components, parametros: version.settings, faixasDoDestino: sameDest.map((r) => ({ pesoDe: n(r.weightMin), pesoAte: n(r.weightMax), valores: r.values, prazo: r.deadlineDays, observacao: r.note })) } : null,
    }
    const { text, model } = await this.gemini(apiKey, `${CTE_AI_PROMPT}\n\n${cteAiInput(payload)}`)
    const result = { ...parseCteAi(text), model, by: user.name }
    await this.prisma.freightCte.update({ where: { id }, data: { aiAnalysis: result as unknown as Prisma.InputJsonValue, aiAnalysisAt: new Date() } })
    return { aiAnalysis: result, aiAnalysisAt: new Date() }
  }

  /** Chave do Gemini: a do Assistente ML ou, se não houver, a do e-mail marketing (como no chat). */
  private async geminiKey(tenantId: string) {
    let enc = (await this.settings.get<{ enc?: string }>(tenantId, SECRET_KEY('gemini'), {})).enc
    if (!enc) enc = (await this.settings.get<{ apiKeyEnc?: string | null }>(tenantId, 'email_ia', {})).apiKeyEnc ?? undefined
    if (!enc) return null
    try {
      return decrypt(enc)
    } catch {
      return null
    }
  }

  /** Uma chamada ao Gemini (plano gratuito), tentando os modelos em ordem; resposta em JSON. */
  private async gemini(apiKey: string, prompt: string) {
    const errors: { model: string; message: string }[] = []
    for (const model of await geminiModelsFor(apiKey, GEMINI_MODELS)) {
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { temperature: 0.2, maxOutputTokens: 8192, responseMimeType: 'application/json' } }),
        signal: AbortSignal.timeout(2 * 60_000),
      }).catch((e: unknown) => {
        errors.push({ model, message: (e as Error).message })
        return null
      })
      if (!res) continue
      const data = (await res.json().catch(() => ({}))) as { error?: { message?: string }; candidates?: { content?: { parts?: { text?: string }[] } }[] }
      if (!res.ok) {
        const message = data.error?.message ?? `HTTP ${res.status}`
        if (geminiKeyError(res.status, message)) throw new BadRequestException(`O Gemini recusou a chave: ${message}`)
        errors.push({ model, message })
        continue
      }
      const text = (data.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? '').join('')
      if (text) return { text, model }
      errors.push({ model, message: 'resposta vazia' })
    }
    throw new BadRequestException(`O Gemini não respondeu: ${geminiErrors(errors) || 'tente de novo em instantes'}.`)
  }

  /** Cancelamento conferido no ERP (Tcar): tira o CT-e do aviso. */
  async ackCancel(user: AuthUser, id: string, ctx: RequestCtx) {
    assertCan(user, 'fretes_cte', 'edit')
    const c = await this.find(user, id)
    if (c.fiscalStatus !== 'CANCELADO') throw new BadRequestException('Este CT-e não está cancelado.')
    await this.prisma.freightCte.update({ where: { id }, data: { cancelAckAt: new Date(), cancelAckBy: user.name.slice(0, 120) } })
    await this.audit.byUser(user, ctx, 'frete.cte.cancelamento_conferido', 'freight_cte', id, { chave: c.key, numero: c.number })
    return { ok: true }
  }

  /**
   * XMLs dos CT-es do filtro (para importar no ERP), em páginas de 100. A tela grava cada um na pasta escolhida; sem
   * essa opção no navegador, baixa um .zip (xmlZip).
   */
  async xmlPage(user: AuthUser, f: CteFilters, page: number) {
    assertCan(user, 'fretes_cte', 'export')
    const { and } = await this.cteWhere(user, f)
    const where: Prisma.FreightCteWhereInput = { AND: [...and, { fileId: { not: null } }] }
    const size = 100
    const [total, rows] = await Promise.all([
      this.prisma.freightCte.count({ where }),
      this.prisma.freightCte.findMany({ where, orderBy: [{ issuedAt: 'desc' }, { id: 'asc' }], skip: (Math.max(1, page) - 1) * size, take: size, select: { key: true, fileId: true } }),
    ])
    const items: { name: string; xml: string }[] = []
    for (const r of rows) {
      const file = await this.files.read(r.fileId!).catch(() => null)
      if (file) items.push({ name: `CTe${r.key}.xml`, xml: file.content.toString('utf8') })
    }
    return { total, page, pageSize: size, items }
  }

  /** Os XMLs do filtro num .zip (até 3 mil). */
  async xmlZip(user: AuthUser, f: CteFilters) {
    assertCan(user, 'fretes_cte', 'export')
    const { and } = await this.cteWhere(user, f)
    const rows = await this.prisma.freightCte.findMany({ where: { AND: [...and, { fileId: { not: null } }] }, orderBy: { issuedAt: 'desc' }, take: 3000, select: { key: true, fileId: true } })
    const entries: Record<string, Uint8Array> = {}
    for (const r of rows) {
      const file = await this.files.read(r.fileId!).catch(() => null)
      if (file) entries[`CTe${r.key}.xml`] = new Uint8Array(file.content)
    }
    return Buffer.from(zipSync(entries, { level: 6 }))
  }

  async xml(user: AuthUser, id: string) {
    assertCan(user, 'fretes_cte', 'export')
    const c = await this.find(user, id)
    if (!c.fileId) throw new NotFoundException('XML não guardado.')
    const { content } = await this.files.read(c.fileId)
    return { fileName: `CTe${c.key}.xml`, content }
  }
}
