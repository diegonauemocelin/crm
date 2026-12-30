import { BadRequestException, Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common'
import type { Prisma } from '../generated/prisma/client'
import { orderCodeVariants } from '../integracoes/magazord-situacao'
import { MercadoLivreService } from '../marketplaces/mercadolivre.service'
import { PrismaService } from '../prisma/prisma.service'
import { SettingsService } from '../settings/settings.service'
import {
  DEFAULT_ML_ME1,
  eligible,
  isMlOrderNumber,
  ML_TARGET_LABEL,
  me1TargetFor,
  type MlMe1Settings,
  type MlShipmentInfo,
  mlShipmentInfo,
  type MlTarget,
  parseLinks,
  plan,
  sellerNotificationBody,
  sellerNotificationPath,
  trackingFor,
} from './ml-me1-situacao'
import { isMlId, mlShipmentIdOf } from './rastreio-ml'
import type { TrackingResult } from './rastreio'

const KEY = 'ml_me1_situacao'
/** Erro do Mercado Livre ou envio ainda não achado: tenta de novo depois de 6 horas, até 6 vezes. */
const RETRY_MS = 6 * 3600_000
const MAX_ATTEMPTS = 6
const RETRY_TICK_MS = 60 * 60_000
const NEW_FORMAT = { 'x-format-new': 'true' }

export interface ShipmentForMl {
  id: string
  tenantId: string
  status: string
}

type Outcome = {
  result: 'ENVIADO' | 'ERRO' | 'IGNORADO' | 'SEM_ENVIO'
  message: string
  retry?: boolean
  mlOrderId?: string | null
  mlShipmentId?: string | null
  mlMode?: string | null
  mlStatus?: string | null
  carrier?: string | null
  trackingNumber?: string | null
  requestBody?: unknown
  responseStatus?: number | null
  response?: unknown
}

type Step = { status: MlTarget; method: 'POST'; path: string; requestBody: unknown; responseStatus: number; response: unknown; ok: boolean }

const json = (v: unknown) => (v === undefined ? undefined : (JSON.parse(JSON.stringify(v ?? null)) as Prisma.InputJsonValue))
const modeText = (i: MlShipmentInfo) => [i.mode, i.logisticType].filter(Boolean).join(' / ') || null

function messageOf(body: unknown) {
  const b = body as { message?: unknown; error?: unknown; cause?: unknown } | null
  const msg = typeof b?.message === 'string' ? `: ${b.message}` : typeof b?.error === 'string' ? `: ${b.error}` : ''
  const cause = b?.cause && (!Array.isArray(b.cause) || b.cause.length) ? ` ${JSON.stringify(b.cause).slice(0, 300)}` : ''
  return `${msg}${cause}`
}

/**
 * Situação no Mercado Livre pelo rastreio dos Fretes (Mercado Envios 1): quando a empresa despacha a venda do Mercado
 * Livre com a transportadora dela, o CRM avisa o Mercado Livre que o pacote saiu (shipped) e, com a entrega confirmada
 * no rastreio da transportadora, que foi entregue (delivered). Só envios ME1/próprios; os do Mercado Envios 2 o próprio
 * Mercado Livre atualiza. Em segundo plano, um de cada vez, separado da situação na Magazord; falha do Mercado Livre
 * nunca atrapalha o rastreio.
 */
@Injectable()
export class MlMe1SituacaoService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(MlMe1SituacaoService.name)
  private chain: Promise<unknown> = Promise.resolve()
  private readonly queued = new Set<string>()
  private timer: NodeJS.Timeout | null = null

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly ml: MercadoLivreService,
  ) {}

  onApplicationBootstrap() {
    this.timer = setInterval(() => void this.retryTick(), RETRY_TICK_MS)
    this.timer.unref()
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer)
  }

  async config(tenantId: string): Promise<MlMe1Settings> {
    const s = await this.settings.get(tenantId, KEY, DEFAULT_ML_ME1)
    return { enabled: !!s.enabled, links: parseLinks(s.links) }
  }

  save(tenantId: string, s: { enabled: boolean; links: unknown }) {
    return this.settings.set(tenantId, KEY, { enabled: !!s.enabled, links: parseLinks(s.links) })
  }

  /** Últimos avisos (e testes) para a tela. */
  async latest(tenantId: string, take = 50) {
    const rows = await this.prisma.mlMe1SituacaoLog.findMany({ where: { tenantId }, orderBy: { updatedAt: 'desc' }, take })
    const ids = [...new Set(rows.map((r) => r.shipmentId).filter((x): x is string => !!x))]
    const ships = ids.length ? await this.prisma.freightShipment.findMany({ where: { tenantId, id: { in: ids } }, select: { id: true, code: true, invoiceNumber: true } }) : []
    return rows.map((r) => {
      const s = ships.find((x) => x.id === r.shipmentId)
      return {
        id: r.id,
        shipmentCode: s?.code ?? null,
        invoiceNumber: s?.invoiceNumber ?? null,
        mlOrderId: r.mlOrderId,
        mlShipmentId: r.mlShipmentId,
        mlMode: r.mlMode,
        mlStatus: r.mlStatus,
        carrier: r.carrier,
        target: r.target,
        targetLabel: ML_TARGET_LABEL[r.target as MlTarget] ?? r.target,
        result: r.result,
        message: r.message,
        responseStatus: r.responseStatus,
        attempts: r.attempts,
        updatedAt: r.updatedAt,
      }
    })
  }

  /** Chamado pelo rastreio depois de guardar a consulta: decide a situação e põe na fila. Não espera nem lança erro. */
  onTracking(s: ShipmentForMl, tracking: TrackingResult | null) {
    const target = me1TargetFor(s, tracking)
    if (target) this.enqueue(s.tenantId, s.id, target)
  }

  private enqueue(tenantId: string, shipmentId: string, target: MlTarget) {
    const key = `${shipmentId}:${target}`
    if (this.queued.has(key)) return
    this.queued.add(key)
    this.chain = this.chain
      .then(() => this.process(tenantId, shipmentId, target))
      .catch((e: unknown) => this.logger.warn(`Situação no Mercado Livre (pedido de frete ${shipmentId}): ${(e as Error).message}`))
      .finally(() => this.queued.delete(key))
  }

  /** De hora em hora: avisos com erro ou envio ainda não achado, depois do intervalo de nova tentativa. */
  private async retryTick() {
    try {
      const rows = await this.prisma.mlMe1SituacaoLog.findMany({
        where: { retry: true, shipmentId: { not: null }, attempts: { lt: MAX_ATTEMPTS }, updatedAt: { lt: new Date(Date.now() - RETRY_MS) } },
        orderBy: { updatedAt: 'asc' },
        take: 50,
        select: { tenantId: true, shipmentId: true, target: true },
      })
      for (const r of rows) if (r.shipmentId && (r.target === 'shipped' || r.target === 'delivered')) this.enqueue(r.tenantId, r.shipmentId, r.target)
    } catch (e) {
      this.logger.warn(`Situação no Mercado Livre (novas tentativas): ${(e as Error).message}`)
    }
  }

  private async record(tenantId: string, shipmentId: string, target: MlTarget, o: Outcome) {
    const data = {
      result: o.result,
      message: o.message.slice(0, 500),
      retry: !!o.retry,
      mlOrderId: o.mlOrderId ?? null,
      mlShipmentId: o.mlShipmentId ?? null,
      mlMode: o.mlMode ?? null,
      mlStatus: o.mlStatus ?? null,
      carrier: o.carrier?.slice(0, 200) ?? null,
      trackingNumber: o.trackingNumber ?? null,
      requestBody: json(o.requestBody),
      responseStatus: o.responseStatus ?? null,
      response: json(o.response),
    }
    await this.prisma.mlMe1SituacaoLog.upsert({
      where: { tenantId_shipmentId_target: { tenantId, shipmentId, target } },
      create: { tenantId, shipmentId, target, ...data },
      update: { ...data, attempts: { increment: 1 } },
    })
  }

  /** Um pedido de frete e uma situação: no máximo um aviso (com novas tentativas só em erro ou envio não achado). */
  async process(tenantId: string, shipmentId: string, target: MlTarget) {
    const cfg = await this.config(tenantId)
    if (!cfg.enabled) return
    const mlCfg = await this.ml.config(tenantId)
    if (mlCfg.status !== 'CONECTADO' || !mlCfg.userId) return
    const s = await this.prisma.freightShipment.findFirst({ where: { id: shipmentId, tenantId }, select: { id: true, tenantId: true, status: true, invoiceKey: true, invoiceNumber: true, carrierId: true, mlShipmentId: true, trackingCode: true } })
    if (!s || s.status === 'CANCELADO') return
    const logs = await this.prisma.mlMe1SituacaoLog.findMany({ where: { tenantId, shipmentId }, select: { target: true, result: true, retry: true, attempts: true, updatedAt: true } })
    if (target === 'shipped' && logs.some((l) => l.target === 'delivered' && l.result === 'ENVIADO')) return
    const prev = logs.find((l) => l.target === target) ?? null
    if (prev && (!prev.retry || prev.attempts >= MAX_ATTEMPTS || Date.now() - prev.updatedAt.getTime() < RETRY_MS)) return
    const outcome = await this.decideAndSend(s, target, cfg, mlCfg.userId).catch((e: unknown): Outcome => ({ result: 'ERRO', message: (e as Error).message || 'Erro ao falar com o Mercado Livre.', retry: true }))
    if (!outcome) return
    await this.record(tenantId, s.id, target, outcome)
    if (outcome.result === 'ENVIADO') {
      await this.prisma.freightShipmentEvent
        .create({ data: { shipmentId: s.id, status: s.status, note: `Envio ${outcome.mlShipmentId} do Mercado Livre avisado como ${ML_TARGET_LABEL[target]}${outcome.carrier ? ` (${outcome.carrier})` : ''}.`.slice(0, 500), userName: 'Rastreamento automático' } })
        .catch(() => undefined)
    } else if (outcome.result === 'ERRO') {
      this.logger.warn(`Situação no Mercado Livre (pedido de frete ${s.id}, ${target}): ${outcome.message.slice(0, 200)}`)
    }
  }

  /** Envio do pedido (ou pack) do Mercado Livre da conta ligada. */
  private async shipmentOfOrder(tenantId: string, orderId: string, userId: string): Promise<{ shipmentId: string | null; reason: string }> {
    const nf404 = (e: unknown) => ((e as { status?: number }).status === 404 ? null : Promise.reject(e))
    const o = await this.ml.apiGet<{ seller?: { id?: unknown } }>(tenantId, `/orders/${orderId}`).catch(nf404)
    if (o && String(o.seller?.id ?? '') !== userId) return { shipmentId: null, reason: 'O pedido é de outra conta do Mercado Livre.' }
    const body = o ?? (await this.ml.apiGet<unknown>(tenantId, `/packs/${orderId}`).catch(nf404))
    if (!body) return { shipmentId: null, reason: `O pedido ${orderId} não foi achado no Mercado Livre.` }
    const shipmentId = mlShipmentIdOf(body)
    return shipmentId ? { shipmentId, reason: '' } : { shipmentId: null, reason: 'O pedido não tem envio pelo Mercado Envios (entrega a combinar ou ainda sem envio).' }
  }

  /**
   * Envio do Mercado Livre do pedido de frete: o já guardado pelo rastreio; senão pela nota (chave da NF-e → "PEDIDO
   * ECOMMERCE" → pedido da Magazord vindo do Mercado Livre → número do pedido lá → envio). null = não é venda do
   * Mercado Livre (nada a fazer, sem registro).
   */
  private async linkOf(s: { id: string; tenantId: string; invoiceKey: string | null; mlShipmentId: string | null }, userId: string): Promise<{ shipmentId: string; orderId: string | null } | Outcome | null> {
    if (s.mlShipmentId) return { shipmentId: s.mlShipmentId, orderId: null }
    if (!s.invoiceKey) return null
    const nf = await this.prisma.freightNfe.findFirst({ where: { tenantId: s.tenantId, key: s.invoiceKey, ecommerceOrder: { not: null } }, select: { ecommerceOrder: true } })
    if (!nf?.ecommerceOrder) return null
    const order = await this.prisma.ecommerceOrder.findFirst({ where: { tenantId: s.tenantId, code: { in: orderCodeVariants(nf.ecommerceOrder) }, channel: { contains: 'Mercado', mode: 'insensitive' } }, select: { marketplaceOrderId: true } })
    if (!order) return null
    if (!order.marketplaceOrderId || !isMlId(order.marketplaceOrderId)) return { result: 'SEM_ENVIO', message: 'Sem envio do Mercado Livre: o número do pedido de lá ainda não veio da Magazord.', retry: true }
    const found = await this.shipmentOfOrder(s.tenantId, order.marketplaceOrderId, userId)
    if (!found.shipmentId) return { result: 'SEM_ENVIO', message: `Sem envio do Mercado Livre: ${found.reason}`, mlOrderId: order.marketplaceOrderId, retry: true }
    await this.prisma.freightShipment.update({ where: { id: s.id }, data: { mlShipmentId: found.shipmentId } })
    return { shipmentId: found.shipmentId, orderId: order.marketplaceOrderId }
  }

  private async decideAndSend(
    s: { id: string; tenantId: string; status: string; invoiceKey: string | null; invoiceNumber: string | null; carrierId: string | null; mlShipmentId: string | null; trackingCode: string | null },
    target: MlTarget,
    cfg: MlMe1Settings,
    userId: string,
  ): Promise<Outcome | null> {
    const link = await this.linkOf(s, userId)
    if (!link) return null
    if ('result' in link) return link
    const base = { mlOrderId: link.orderId, mlShipmentId: link.shipmentId }
    const info = mlShipmentInfo(await this.ml.apiGet<unknown>(s.tenantId, `/shipments/${link.shipmentId}`, {}, undefined, undefined, NEW_FORMAT))
    const more = { ...base, mlMode: modeText(info), mlStatus: info.status }
    const el = eligible(info)
    if (!el.ok) return { result: 'IGNORADO', message: el.reason, ...more }
    const carrier = s.carrierId ? await this.prisma.freightCarrier.findFirst({ where: { id: s.carrierId, tenantId: s.tenantId }, select: { name: true } }) : null
    const tracking = trackingFor(carrier?.name, s, cfg.links)
    const withCarrier = { ...more, carrier: carrier?.name ?? null, trackingNumber: tracking?.number ?? null }
    const p = plan(info, target, !!tracking)
    if (!p.steps.length) return { result: 'IGNORADO', message: p.reason, ...withCarrier }
    const steps = await this.sendSteps(s.tenantId, link.shipmentId, p.steps, tracking)
    const last = steps[steps.length - 1]!
    // Entregue com o envio ainda antes de enviado: o "enviado" que foi junto fica registrado também.
    const shippedStep = target === 'delivered' ? steps.find((x) => x.status === 'shipped') : undefined
    if (shippedStep?.ok) await this.record(s.tenantId, s.id, 'shipped', { result: 'ENVIADO', message: 'Envio avisado como enviado (antes do entregue).', ...withCarrier, requestBody: shippedStep.requestBody, responseStatus: shippedStep.responseStatus, response: shippedStep.response }).catch(() => undefined)
    const failed = steps.find((x) => !x.ok)
    if (failed) return { result: 'ERRO', message: `O Mercado Livre respondeu ${failed.responseStatus} ao aviso ${failed.status}${messageOf(failed.response)}`, retry: true, ...withCarrier, requestBody: failed.requestBody, responseStatus: failed.responseStatus, response: failed.response }
    return { result: 'ENVIADO', message: `Envio ${link.shipmentId} avisado como ${ML_TARGET_LABEL[target]}${tracking ? ` (rastreio ${tracking.number})` : ' (sem link de rastreio)'}.`, ...withCarrier, requestBody: last.requestBody, responseStatus: last.responseStatus, response: last.response }
  }

  /** Manda os avisos em ordem; para no primeiro recusado. */
  private async sendSteps(tenantId: string, shipmentId: string, list: MlTarget[], tracking: { number: string; url: string } | null): Promise<Step[]> {
    const out: Step[] = []
    for (const status of list) {
      const path = sellerNotificationPath(shipmentId)
      const body = sellerNotificationBody(status, tracking)
      const r = await this.ml.apiSendRaw(tenantId, 'POST', path, body)
      const ok = r.status >= 200 && r.status < 300
      out.push({ status, method: 'POST', path, requestBody: body, responseStatus: r.status, response: r.body, ok })
      if (!ok) break
    }
    return out
  }

  /**
   * "Testar em 1 pedido": acha o envio pelo número do pedido do Mercado Livre ou pelo código do pedido da Magazord,
   * mostra o modo e a situação e, se for Mercado Envios 1, manda o aviso de verdade, devolvendo o corpo e a resposta
   * exata. Mesmas travas do automático (só ME1, nunca volta). Entregue exige confirmação (é definitivo).
   */
  async test(tenantId: string, input: string, target: MlTarget, confirmDelivered: boolean) {
    if (target === 'delivered' && !confirmDelivered) throw new BadRequestException('Confirme que entende que "entregue" é definitivo no Mercado Livre.')
    const mlCfg = await this.ml.config(tenantId)
    if (mlCfg.status !== 'CONECTADO' || !mlCfg.userId) throw new BadRequestException('Conecte a conta do Mercado Livre antes de testar.')
    const raw = input.trim()
    let orderId: string | null = null
    if (isMlOrderNumber(raw)) orderId = raw
    else {
      const order = await this.prisma.ecommerceOrder.findFirst({ where: { tenantId, code: { in: orderCodeVariants(raw) } }, select: { code: true, channel: true, marketplaceOrderId: true } })
      if (!order) throw new BadRequestException(`O pedido ${raw} não foi achado nos pedidos da Magazord do CRM. Informe o número do pedido do Mercado Livre (2000...).`)
      if (!order.marketplaceOrderId || !isMlId(order.marketplaceOrderId)) throw new BadRequestException(`O pedido ${order.code} (${order.channel ?? 'sem canal'}) não tem o número do pedido do Mercado Livre.`)
      orderId = order.marketplaceOrderId
    }
    const found = await this.shipmentOfOrder(tenantId, orderId, mlCfg.userId)
    if (!found.shipmentId) throw new BadRequestException(found.reason)
    const shipmentBody = await this.ml.apiGet<unknown>(tenantId, `/shipments/${found.shipmentId}`, {}, undefined, undefined, NEW_FORMAT)
    const info = mlShipmentInfo(shipmentBody)
    const shipment = { id: found.shipmentId, orderId, mode: info.mode, logisticType: info.logisticType, status: info.status, substatus: info.substatus, trackingNumber: info.trackingNumber }
    const freight = await this.prisma.freightShipment.findFirst({ where: { tenantId, mlShipmentId: found.shipmentId }, select: { id: true, code: true, invoiceKey: true, invoiceNumber: true, carrierId: true, trackingCode: true } })
    const carrier = freight?.carrierId ? await this.prisma.freightCarrier.findFirst({ where: { id: freight.carrierId, tenantId }, select: { name: true } }) : null
    const tracking = freight ? trackingFor(carrier?.name, freight, (await this.config(tenantId)).links) : null
    const ctx = { shipment, freightCode: freight?.code ?? null, carrier: carrier?.name ?? null, tracking }
    const el = eligible(info)
    if (!el.ok) return { sent: false as const, reason: el.reason, ...ctx, steps: [] as Step[] }
    const p = plan(info, target, !!tracking)
    if (!p.steps.length) return { sent: false as const, reason: p.reason, ...ctx, steps: [] as Step[] }
    const steps = await this.sendSteps(tenantId, found.shipmentId, p.steps, tracking)
    const ok = steps.every((x) => x.ok)
    const last = steps[steps.length - 1]!
    await this.prisma.mlMe1SituacaoLog.create({
      data: {
        tenantId,
        target,
        mlOrderId: orderId,
        mlShipmentId: found.shipmentId,
        mlMode: modeText(info),
        mlStatus: info.status,
        carrier: carrier?.name ?? null,
        trackingNumber: tracking?.number ?? null,
        result: ok ? 'TESTE_OK' : 'TESTE_ERRO',
        message: (ok ? `Teste: envio ${found.shipmentId} avisado como ${steps.map((x) => x.status).join(' e ')}.` : `Teste: o Mercado Livre respondeu ${last.responseStatus}${messageOf(last.response)}`).slice(0, 500),
        requestBody: json(steps.map((x) => x.requestBody)),
        responseStatus: last.responseStatus,
        response: json(steps.map((x) => x.response)),
      },
    })
    return { sent: true as const, ok, reason: '', ...ctx, steps }
  }
}
