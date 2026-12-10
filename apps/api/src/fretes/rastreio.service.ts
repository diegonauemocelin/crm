import { Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common'
import type { AuthUser } from '../common/types'
import { PrismaService } from '../prisma/prisma.service'
import { PedidosService } from './pedidos.service'
import { IntegracoesService } from './integracoes.service'
import { nfFromKey, parseAlfaTracking, parseSswTracking, SSW_TRACKING_URL, type TrackingResult, trackingLine } from './rastreio'
import { allowedUnits, assertCan } from './acesso'
import type { Prisma } from '../generated/prisma/client'
import { carrierIdsOf, expandCarrierFilter } from './filtro-transportadoras'
import { todayUtc } from './tabelas.service'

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
  ) {}

  onApplicationBootstrap() {
    this.timer = setInterval(() => void this.tick(), TICK_MS)
    this.timer.unref()
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer)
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
  private async fetchFor(s: { tenantId: string; unitId: string; carrierId: string | null; invoiceKey: string | null; invoiceNumber: string | null }): Promise<TrackingResult> {
    if (s.carrierId) {
      const c = await this.prisma.freightCarrier.findFirst({ where: { id: s.carrierId, tenantId: s.tenantId }, select: { name: true } })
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

  /** Guarda a consulta e, se entregou, muda o pedido para entregue (com o histórico). */
  private async apply(s: { id: string; status: string; deliveredAt: Date | null }, r: TrackingResult) {
    await this.prisma.freightShipment.update({ where: { id: s.id }, data: { trackingAt: new Date(), trackingLast: trackingLine(r) ?? (r.found ? null : r.message.slice(0, 200) || null), trackingCarrier: r.carrier } })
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
    if (!s.invoiceKey && !s.invoiceNumber) return { available: false as const, message: 'Informe a chave da NF-e no pedido para rastrear.' }
    const r = await this.fetchFor(s).catch((e: unknown) => ({ found: false, message: `Rastreamento fora do ar: ${(e as Error).message}`.slice(0, 200), carrier: null, events: [], deliveredAt: null }) satisfies TrackingResult)
    const delivered = await this.apply(s, r).catch(() => false)
    return { available: true as const, ...r, markedDelivered: delivered }
  }

  /**
   * Tela de rastreamento: pedidos com NF (os que dá para rastrear), com a última ocorrência, a previsão e a entrega.
   * Busca por NF, chave, pedido, nome ou CPF/CNPJ do cliente, cidade ou ocorrência; filtros de situação, transportadora,
   * estado, filial e período (data do pedido).
   */
  async list(user: AuthUser, f: { search?: string; carrierId?: string; situation?: string; uf?: string; unitId?: string; from?: string; to?: string; page?: number }) {
    assertCan(user, 'fretes_pedidos', 'view')
    f = { ...f, carrierId: await expandCarrierFilter(this.prisma, user.tenantId, f.carrierId) }
    const units = allowedUnits(user, 'fretes_pedidos')
    const base: Prisma.FreightShipmentWhereInput[] = [{ tenantId: user.tenantId }, { status: { notIn: ['CANCELADO', 'AGUARDANDO_COTACAO', 'COTADO', 'AGUARDANDO_APROVACAO'] } }, { OR: [{ invoiceKey: { not: null } }, { invoiceNumber: { not: null } }, { trackingCode: { not: null } }] }]
    if (units) base.push({ unitId: { in: units } })
    if (f.unitId) base.push({ unitId: f.unitId })
    if (carrierIdsOf(f.carrierId).length) base.push({ carrierId: { in: carrierIdsOf(f.carrierId) } })
    if (f.uf) base.push({ destUf: f.uf.toUpperCase().slice(0, 2) })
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
    const unitsList = await this.prisma.unit.findMany({ where: { tenantId: user.tenantId, id: { in: [...new Set(rows.map((r) => r.unitId))] } }, select: { id: true, name: true } })
    const keys = Object.keys(SITUATIONS)
    return {
      total,
      pageSize: PAGE,
      counts: { TODOS: counts[0] ?? 0, ...Object.fromEntries(keys.map((k, i) => [k, counts[i + 1] ?? 0])) },
      items: rows.map((r) => ({
        ...r,
        carrierName: carriers.find((c) => c.id === r.carrierId)?.name ?? null,
        unitName: unitsList.find((u) => u.id === r.unitId)?.name ?? null,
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
        select: { id: true, status: true, deliveredAt: true, invoiceKey: true, invoiceNumber: true, tenantId: true, unitId: true, carrierId: true },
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
