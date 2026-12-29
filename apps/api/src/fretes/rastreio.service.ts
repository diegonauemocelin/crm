import { Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common'
import type { AuthUser } from '../common/types'
import { MercadoLivreService } from '../marketplaces/mercadolivre.service'
import { PrismaService } from '../prisma/prisma.service'
import { isMlId, mlShipmentIdOf, mlTracking } from './rastreio-ml'
import { isCorreiosCode, parseCorreiosTracking, prePostCodeFor, prePostItems } from './etiqueta-correios'
import { PedidosService } from './pedidos.service'
import { IntegracoesService } from './integracoes.service'
import { nfFromKey, parseAlfaTracking, parseSswTracking, SSW_TRACKING_URL, type TrackingResult, trackingLine } from './rastreio'
import { allowedUnits, assertCan } from './acesso'
import type { Prisma } from '../generated/prisma/client'
import { carrierIdsOf, expandCarrierFilter } from './filtro-transportadoras'
import { todayUtc } from './tabelas.service'
import { MagazordSituacaoService } from '../integracoes/magazord-situacao.service'
import { eligible, mlShipmentInfo } from './ml-me1-situacao'
import { MlMe1SituacaoService } from './ml-me1-situacao.service'

/** Pedidos que ainda podem mudar com o rastreamento (já saíram ou vão sair, e não foram entregues). */
const OPEN_STATUSES = ['APROVADO', 'AGUARDANDO_COLETA', 'DESPACHADO', 'EM_TRANSITO', 'COM_OCORRENCIA']
const TICK_MS = 30 * 60_000
/** Cada pedido é consultado de novo depois de 4 horas; só os dos últimos 60 dias. */
const RECHECK_MS = 4 * 3600_000
const MAX_AGE_DAYS = 60
const BATCH = 80
const PAUSE_MS = 1500
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/**
 * Rastreamento dos pedidos pela chave da NF-e (SSW: TW Transportes e outras transportadoras do sistema SSW). Na tela
 * do pedido, na hora; em segundo plano, a cada 30 minutos, os pedidos em aberto: guarda a última ocorrência e, quando
 * o rastreamento mostra a entrega, marca o pedido como entregue com a data da entrega.
 */
@Injectable()
export class RastreioService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(RastreioService.name)
  private timer: NodeJS.Timeout | null = null
  private busy = false

  constructor(
    private readonly prisma: PrismaService,
    private readonly shipments: PedidosService,
    private readonly integrations: IntegracoesService,
    private readonly ml: MercadoLivreService,
    private readonly magazordSituacao: MagazordSituacaoService,
    private readonly mlMe1Situacao: MlMe1SituacaoService,
  ) {}

  onApplicationBootstrap() {
    this.timer = setInterval(() => void this.tick(), TICK_MS)
    this.timer.unref()
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer)
  }

  /** Pré-postagens do contrato dos Correios (últimos 45 dias), guardadas 20 minutos por empresa. */
  private prePosts = new Map<string, { at: number; list: ReturnType<typeof prePostItems>['items'] }>()
  private async correiosPrePosts(tenantId: string) {
    const hit = this.prePosts.get(tenantId)
    if (hit && Date.now() - hit.at < 20 * 60_000) return hit.list
    const day = (d: Date) => d.toISOString().slice(0, 10)
    const to = new Date()
    const from = new Date(Date.now() - 45 * 86_400_000)
    const list: ReturnType<typeof prePostItems>['items'] = []
    for (const q of [`status=POSTADO&dataInicialCriacaoPrePostagem=${day(from)}&dataFinalCriacaoPrePostagem=${day(to)}`, 'status=PREPOSTADO']) {
      for (let page = 0; page < 40; page++) {
        const r = await this.integrations.correiosCall(tenantId, 'GET', `/prepostagem/v2/prepostagens?${q}&page=${page}&size=50`)
        if (r.status >= 300) {
          this.logger.warn(`Pré-postagens dos Correios (${q.split('&')[0]}): HTTP ${r.status}`)
          break
        }
        const p = prePostItems(r.body)
        list.push(...p.items)
        if (!p.next) break
      }
    }
    this.prePosts.set(tenantId, { at: Date.now(), list })
    return list
  }

  private async fetchSsw(key: string): Promise<TrackingResult> {
    const res = await fetch(SSW_TRACKING_URL, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ chave_nfe: key }), signal: AbortSignal.timeout(15_000) })
    const body = await res.json().catch(() => null)
    if (!res.ok && !body) throw new Error(`O rastreamento respondeu HTTP ${res.status}.`)
    return parseSswTracking(body)
  }

  /**
   * Rastreio do pedido: pela API da transportadora quando ela tem integração ligada (Alfa, Jadlog, Braspress, Rodonaves,
   * Azul, pela NF); nas outras, no SSW pela chave da NF-e.
   */
  private async fetchFor(s: { id?: string; tenantId: string; unitId: string; carrierId: string | null; invoiceKey: string | null; invoiceNumber: string | null; mlShipmentId?: string | null; trackingCode?: string | null; customerDoc?: string | null }): Promise<TrackingResult> {
    const carrier = s.carrierId ? await this.prisma.freightCarrier.findFirst({ where: { id: s.carrierId, tenantId: s.tenantId }, select: { name: true } }) : null
    const correios = !!carrier && /correios|sedex/i.test(carrier.name)
    // Correios sem o código no pedido: procura nas pré-postagens do contrato pela chave ou pelo número da nota.
    if (correios && !isCorreiosCode(s.trackingCode)) {
      const code = await this.correiosPrePosts(s.tenantId)
        .then((list) => prePostCodeFor(list, { key: s.invoiceKey, number: s.invoiceNumber, doc: s.customerDoc ?? null }))
        .catch((e: unknown) => {
          this.logger.warn(`Pré-postagens dos Correios: ${(e as Error).message}`)
          return null
        })
      if (code) {
        s = { ...s, trackingCode: code }
        if (s.id) await this.prisma.freightShipment.updateMany({ where: { id: s.id, trackingCode: null }, data: { trackingCode: code } })
      }
    }
    // Código de objeto dos Correios (etiqueta gerada no CRM ou informado no pedido): rastreio no contrato (SRO Rastro).
    if (isCorreiosCode(s.trackingCode)) {
      const r = await this.integrations.correiosCall(s.tenantId, 'GET', `/srorastro/v1/objetos/${encodeURIComponent(s.trackingCode!.trim().toUpperCase())}?resultado=T`).catch(() => null)
      if (r && r.status < 300) return parseCorreiosTracking(r.body)
    }
    // Venda do Mercado Livre (nota com o pedido da loja virtual que veio de lá): rastreio pela API do Mercado Livre.
    const ml = await this.fetchMl(s).catch((e: unknown) => {
      this.logger.warn(`Rastreio do Mercado Livre (${s.invoiceKey ?? s.id}): ${(e as Error).message}`)
      return null
    })
    if (ml) return ml
    if (correios) {
      if (isCorreiosCode(s.trackingCode)) return { found: false, message: 'Os Correios não responderam o rastreio agora; tente de novo em instantes.', carrier: 'Correios', events: [], deliveredAt: null }
      return {
        found: false,
        message: 'Correios: o pedido ainda não tem o código de rastreio e a nota não foi achada nas pré-postagens do contrato. Gere a etiqueta em Logística e Fretes › Etiquetas Correios ou informe o código (ex.: AB123456789BR) no pedido.',
        carrier: 'Correios',
        events: [],
        deliveredAt: null,
      }
    }
    if (s.carrierId) {
      const c = carrier
      const nf = nfFromKey(s.invoiceKey)
      const number = nf?.number ?? s.invoiceNumber?.replace(/\D/g, '') ?? ''
      if (c && /\balfa\b/i.test(c.name)) {
        if (number) {
          const body = await this.integrations.alfaTracking(s.tenantId, s.unitId, number, nf?.cnpj ?? null)
          if (body) return parseAlfaTracking(body)
        }
      } else if (c && nf) {
        // Jadlog, Braspress, Rodonaves e Azul: pela API delas (credenciais da cotação); sem integração, segue pelo SSW.
        const r = await this.integrations.carrierTracking(s.tenantId, s.unitId, c.name, { number: nf.number, cnpj: nf.cnpj, key: s.invoiceKey })
        if (r) return r
      }
    }
    if (!s.invoiceKey) return { found: false, message: 'Informe a chave da NF-e no pedido para rastrear.', carrier: null, events: [], deliveredAt: null }
    return this.fetchSsw(s.invoiceKey)
  }

  /**
   * Envio do Mercado Livre do pedido: nota → pedido da loja virtual (PEDIDO ECOMMERCE nos dados adicionais) → pedido
   * da Magazord vindo do Mercado Livre (número de lá) → pedido ou pack no Mercado Livre (o envio, só se for da conta
   * ligada) → situação e histórico do envio. null = não é venda do Mercado Livre (segue o rastreio da transportadora).
   */
  private async fetchMl(s: { id?: string; tenantId: string; invoiceKey: string | null; mlShipmentId?: string | null }): Promise<TrackingResult | null> {
    let shipmentId = s.mlShipmentId ?? null
    if (!shipmentId) {
      if (!s.invoiceKey) return null
      const nf = await this.prisma.freightNfe.findFirst({ where: { tenantId: s.tenantId, key: s.invoiceKey, ecommerceOrder: { not: null } }, select: { ecommerceOrder: true } })
      if (!nf?.ecommerceOrder) return null
      const code = nf.ecommerceOrder.replace(/^0+/, '')
      const order = await this.prisma.ecommerceOrder.findFirst({
        where: { tenantId: s.tenantId, code: { in: [...new Set([nf.ecommerceOrder, code, code.padStart(13, '0')])] }, channel: { contains: 'Mercado', mode: 'insensitive' } },
        select: { marketplaceOrderId: true },
      })
      if (!order) return null
      if (!order.marketplaceOrderId || !isMlId(order.marketplaceOrderId)) return { found: false, message: 'Venda do Mercado Livre: o número do pedido de lá ainda não veio da Magazord (a cópia dos pedidos busca em até 30 minutos).', carrier: null, events: [], deliveredAt: null }
      const cfg = await this.ml.config(s.tenantId)
      if (cfg.status !== 'CONECTADO' || !cfg.userId) return { found: false, message: 'Venda do Mercado Livre: ligue a conta do Mercado Livre no CRM para rastrear.', carrier: null, events: [], deliveredAt: null }
      // O "Identificador" da Magazord pode ser o pedido ou o pack (vários pedidos num envio).
      const order404 = (e: unknown) => ((e as { status?: number }).status === 404 ? null : Promise.reject(e))
      const o = await this.ml.apiGet<{ seller?: { id?: unknown } }>(s.tenantId, `/orders/${order.marketplaceOrderId}`).catch(order404)
      if (o && String(o.seller?.id ?? '') !== cfg.userId) return { found: false, message: 'Venda do Mercado Livre: o pedido é de outra conta do Mercado Livre.', carrier: null, events: [], deliveredAt: null }
      const body = o ?? (await this.ml.apiGet<unknown>(s.tenantId, `/packs/${order.marketplaceOrderId}`).catch(order404))
      shipmentId = mlShipmentIdOf(body)
      if (!shipmentId) return { found: false, message: 'Venda do Mercado Livre sem envio pelo Mercado Envios (entrega a combinar ou ainda sem envio).', carrier: null, events: [], deliveredAt: null }
      if (s.id) await this.prisma.freightShipment.update({ where: { id: s.id }, data: { mlShipmentId: shipmentId } })
    }
    const h = { 'x-format-new': 'true' }
    const shipment = await this.ml.apiGet<unknown>(s.tenantId, `/shipments/${shipmentId}`, {}, undefined, undefined, h)
    // Mercado Envios 1 (ou envio próprio): quem leva é a transportadora da empresa, e o Mercado Livre só sabe o que o
    // vendedor avisa. O rastreio é o da transportadora (segue abaixo); o envio fica guardado para avisar o Mercado Livre.
    if (eligible(mlShipmentInfo(shipment)).ok) return null
    const [history, carrier] = await Promise.all([
      this.ml.apiGet<unknown>(s.tenantId, `/shipments/${shipmentId}/history`, {}, undefined, undefined, h).catch(() => []),
      this.ml.apiGet<{ name?: unknown }>(s.tenantId, `/shipments/${shipmentId}/carrier`, {}, undefined, undefined, h).catch(() => null),
    ])
    return mlTracking(shipment, history, typeof carrier?.name === 'string' ? carrier.name : null)
  }

  /**
   * Guarda a consulta e, se entregou, muda o pedido para entregue (com o histórico). Em seguida (em segundo plano, sem
   * esperar) a situação do pedido na Magazord: Transporte ou Entregue, quando ligado em Configurações › Loja virtual;
   * e, nas vendas do Mercado Livre por Mercado Envios 1, o aviso de enviado/entregue ao Mercado Livre (Configurações ›
   * Marketplaces › Conexões).
   */
  private async apply(s: { id: string; tenantId: string; status: string; deliveredAt: Date | null; invoiceKey: string | null; invoiceNumber: string | null; carrierId: string | null; mlShipmentId?: string | null }, r: TrackingResult) {
    await this.prisma.freightShipment.update({ where: { id: s.id }, data: { trackingAt: new Date(), trackingLast: trackingLine(r) ?? (r.found ? null : r.message.slice(0, 200) || null), trackingCarrier: r.carrier } })
    try {
      this.magazordSituacao.onTracking(s, r)
    } catch (e) {
      this.logger.warn(`Situação na Magazord (pedido ${s.id}): ${(e as Error).message}`)
    }
    try {
      this.mlMe1Situacao.onTracking(s, r)
    } catch (e) {
      this.logger.warn(`Situação no Mercado Livre (pedido ${s.id}): ${(e as Error).message}`)
    }
    if (!r.deliveredAt || !OPEN_STATUSES.includes(s.status)) return false
    const at = new Date(r.deliveredAt)
    await this.prisma.freightShipment.update({ where: { id: s.id }, data: { status: 'ENTREGUE', deliveredAt: at } })
    const who = r.events.find((e) => e.receiver)?.receiver
    await this.prisma.freightShipmentEvent.create({ data: { shipmentId: s.id, status: 'ENTREGUE', note: `Entrega confirmada pelo rastreamento da transportadora${r.carrier ? ` (${r.carrier})` : ''}${who ? `, recebido por ${who}` : ''}.`.slice(0, 500), userName: 'Rastreamento automático' } })
    return true
  }

  /** Rastreio de um pedido, na hora (tela do pedido). */
  async track(user: AuthUser, id: string) {
    assertCan(user, 'fretes_pedidos', 'view')
    const s = await this.shipments.find(user, id)
    if (!s.invoiceKey && !s.invoiceNumber && !isCorreiosCode(s.trackingCode)) return { available: false as const, message: 'Informe a chave da NF-e no pedido para rastrear.' }
    const r = await this.fetchFor(s).catch((e: unknown) => ({ found: false, message: `Rastreamento fora do ar: ${(e as Error).message}`.slice(0, 200), carrier: null, events: [], deliveredAt: null }) satisfies TrackingResult)
    const delivered = await this.apply(s, r).catch(() => false)
    return { available: true as const, ...r, markedDelivered: delivered }
  }

  /**
   * Busca pelo código dos Correios (ex.: AP930926702BR): histórico direto nos Correios (SRO) e o pedido do CRM com esse
   * código; sem pedido com o código, liga pela chave da NF da pré-postagem do contrato.
   */
  async correiosLookup(user: AuthUser, raw: string) {
    assertCan(user, 'fretes_pedidos', 'view')
    const code = raw.replace(/\s+/g, '').toUpperCase()
    if (!isCorreiosCode(code)) return { valid: false as const, code, message: 'Código dos Correios tem 2 letras, 9 números e 2 letras (ex.: AP930926702BR).' }
    const r = await this.integrations.correiosCall(user.tenantId, 'GET', `/srorastro/v1/objetos/${code}?resultado=T`).catch((e: unknown) => ({ status: 0, body: null, error: (e as Error).message }))
    const tracking: TrackingResult = r.status && r.status < 300 ? parseCorreiosTracking(r.body) : { found: false, message: 'error' in r ? r.error : `Os Correios responderam HTTP ${r.status}.`, carrier: 'Correios', events: [], deliveredAt: null }
    let linked = false
    if (!(await this.prisma.freightShipment.findFirst({ where: { tenantId: user.tenantId, trackingCode: { equals: code, mode: 'insensitive' } }, select: { id: true } }))) {
      const pp = await this.integrations.correiosCall(user.tenantId, 'GET', `/prepostagem/v2/prepostagens?codigoObjeto=${code}`).catch(() => null)
      const hit = pp && pp.status < 300 ? prePostItems(pp.body).items.find((i) => i.code === code) : undefined
      if (hit?.key.length === 44) linked = (await this.prisma.freightShipment.updateMany({ where: { tenantId: user.tenantId, invoiceKey: hit.key, trackingCode: null }, data: { trackingCode: code } })).count > 0
    }
    const found = await this.list(user, { search: code })
    return { valid: true as const, code, tracking, linked, shipments: found.items }
  }

  /**
   * Tela de rastreamento: pedidos com NF (os que dá para rastrear), com a última ocorrência, a previsão e a entrega.
   * Busca por NF, chave, pedido, nome ou CPF/CNPJ do cliente, cidade ou ocorrência; filtros de situação, transportadora,
   * estado, filial e período (data do pedido).
   */
  async list(user: AuthUser, f: { search?: string; carrierId?: string; situation?: string; uf?: string; unitId?: string; from?: string; to?: string; page?: number; seller?: string }) {
    assertCan(user, 'fretes_pedidos', 'view')
    f = { ...f, carrierId: await expandCarrierFilter(this.prisma, user.tenantId, f.carrierId) }
    const units = allowedUnits(user, 'fretes_pedidos')
    const base: Prisma.FreightShipmentWhereInput[] = [{ tenantId: user.tenantId }, { status: { notIn: ['CANCELADO', 'AGUARDANDO_COTACAO', 'COTADO', 'AGUARDANDO_APROVACAO'] } }, { OR: [{ invoiceKey: { not: null } }, { invoiceNumber: { not: null } }, { trackingCode: { not: null } }] }]
    if (units) base.push({ unitId: { in: units } })
    if (f.unitId) base.push({ unitId: f.unitId })
    if (carrierIdsOf(f.carrierId).length) base.push({ carrierId: { in: carrierIdsOf(f.carrierId) } })
    if (f.uf) base.push({ destUf: f.uf.toUpperCase().slice(0, 2) })
    // Vendedor da nota: o escolhido no filtro; quem só vê os próprios fica preso aos nomes dele.
    const own = await this.shipments.ownSellers(user)
    const pick = f.seller?.trim()
    const names = own ? (pick ? own.filter((n) => n === pick) : own) : pick ? [pick] : null
    if (names) {
      const ids = names.length
        ? await this.prisma.$queryRaw<{ id: string }[]>`
            SELECT s.id FROM freight_shipments s
            JOIN freight_nfes n ON n."tenantId" = s."tenantId" AND n.key = s."invoiceKey"
            WHERE s."tenantId" = ${user.tenantId}::uuid AND n.seller = ANY(${names})`
        : []
      base.push({ id: { in: ids.map((r) => r.id) } })
    }
    if (f.from) base.push({ createdAt: { gte: new Date(`${f.from}T00:00:00-03:00`) } })
    if (f.to) base.push({ createdAt: { lt: new Date(new Date(`${f.to}T00:00:00-03:00`).getTime() + 86_400_000) } })
    const term = f.search?.trim()
    if (term) {
      const digits = term.replace(/\D/g, '')
      base.push({
        OR: [
          { invoiceNumber: { contains: term, mode: 'insensitive' } },
          { orderNumber: { contains: term, mode: 'insensitive' } },
          { customerName: { contains: term, mode: 'insensitive' } },
          { destCity: { contains: term, mode: 'insensitive' } },
          { trackingCode: { contains: term, mode: 'insensitive' } },
          { trackingLast: { contains: term, mode: 'insensitive' } },
          ...(digits.length >= 5 ? [{ customerDoc: { contains: digits } }] : []),
          ...(digits.length === 44 ? [{ invoiceKey: digits }] : []),
          ...(/^\d{1,9}$/.test(term) ? [{ code: Number(term) }] : []),
        ],
      })
    }
    const late: Prisma.FreightShipmentWhereInput = { status: { in: ['AGUARDANDO_COLETA', 'DESPACHADO', 'EM_TRANSITO', 'COM_OCORRENCIA'] }, expectedDeliveryAt: { lt: todayUtc() } }
    const SITUATIONS: Record<string, Prisma.FreightShipmentWhereInput> = {
      TRANSITO: { status: { in: OPEN_STATUSES } },
      ATRASADO: late,
      OCORRENCIA: { status: 'COM_OCORRENCIA' },
      ENTREGUE: { OR: [{ deliveredAt: { not: null } }, { status: 'ENTREGUE' }] },
      SEM_RASTREIO: { trackingLast: null, deliveredAt: null },
    }
    const sit = f.situation && SITUATIONS[f.situation] ? SITUATIONS[f.situation]! : null
    const where = { AND: sit ? [...base, sit] : base }
    const page = Math.max(1, f.page ?? 1)
    const PAGE = 50
    const [total, rows, ...counts] = await Promise.all([
      this.prisma.freightShipment.count({ where }),
      this.prisma.freightShipment.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }],
        skip: (page - 1) * PAGE,
        take: PAGE,
        select: { id: true, code: true, unitId: true, orderNumber: true, invoiceNumber: true, invoiceKey: true, customerName: true, customerDoc: true, destCity: true, destUf: true, carrierId: true, status: true, shippedAt: true, expectedDeliveryAt: true, deliveredAt: true, trackingCode: true, trackingAt: true, trackingLast: true, trackingCarrier: true, createdAt: true },
      }),
      this.prisma.freightShipment.count({ where: { AND: base } }),
      ...Object.values(SITUATIONS).map((w) => this.prisma.freightShipment.count({ where: { AND: [...base, w] } })),
    ])
    const carriers = await this.prisma.freightCarrier.findMany({ where: { tenantId: user.tenantId, id: { in: [...new Set(rows.map((r) => r.carrierId).filter((x): x is string => !!x))] } }, select: { id: true, name: true } })
    const rowKeys = rows.map((r) => r.invoiceKey).filter((x): x is string => !!x)
    const nfSellers = rowKeys.length ? await this.prisma.freightNfe.findMany({ where: { tenantId: user.tenantId, key: { in: rowKeys } }, select: { key: true, seller: true } }) : []
    const unitsList = await this.prisma.unit.findMany({ where: { tenantId: user.tenantId, id: { in: [...new Set(rows.map((r) => r.unitId))] } }, select: { id: true, name: true } })
    const keys = Object.keys(SITUATIONS)
    return {
      total,
      pageSize: PAGE,
      ownOnly: !!own,
      counts: { TODOS: counts[0] ?? 0, ...Object.fromEntries(keys.map((k, i) => [k, counts[i + 1] ?? 0])) },
      items: rows.map((r) => ({
        ...r,
        carrierName: carriers.find((c) => c.id === r.carrierId)?.name ?? null,
        unitName: unitsList.find((u) => u.id === r.unitId)?.name ?? null,
        seller: (r.invoiceKey && nfSellers.find((n) => n.key === r.invoiceKey)?.seller) || null,
        late: !r.deliveredAt && !!r.expectedDeliveryAt && r.expectedDeliveryAt < todayUtc() && ['AGUARDANDO_COLETA', 'DESPACHADO', 'EM_TRANSITO', 'COM_OCORRENCIA'].includes(r.status),
      })),
    }
  }

  private async tick() {
    if (this.busy) return
    this.busy = true
    try {
      const since = new Date(Date.now() - MAX_AGE_DAYS * 86_400_000)
      const list = await this.prisma.freightShipment.findMany({
        where: { invoiceKey: { not: null }, status: { in: OPEN_STATUSES }, createdAt: { gte: since }, OR: [{ trackingAt: null }, { trackingAt: { lt: new Date(Date.now() - RECHECK_MS) } }] },
        orderBy: [{ trackingAt: { sort: 'asc', nulls: 'first' } }],
        take: BATCH,
        select: { id: true, status: true, deliveredAt: true, invoiceKey: true, invoiceNumber: true, tenantId: true, unitId: true, carrierId: true, mlShipmentId: true, trackingCode: true, customerDoc: true },
      })
      let delivered = 0
      for (const s of list) {
        try {
          if (await this.apply(s, await this.fetchFor(s))) delivered++
        } catch (e) {
          this.logger.warn(`Rastreio do pedido ${s.id}: ${(e as Error).message}`)
        }
        await sleep(PAUSE_MS)
      }
      if (delivered) this.logger.log(`Rastreamento: ${delivered} pedido(s) marcados como entregues.`)
    } catch (e) {
      this.logger.warn(`Rastreamento: ${(e as Error).message}`)
    } finally {
      this.busy = false
    }
  }
}
