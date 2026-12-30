import { isMarketplace } from '../frota/recompra-loja'
import { BadRequestException, Injectable, Logger } from '@nestjs/common'
import type { Prisma } from '../generated/prisma/client'
import { PrismaService } from '../prisma/prisma.service'
import { SettingsService } from '../settings/settings.service'
import { MagazordService } from './magazord.service'
import {
  cleanExcluded,
  DEFAULT_MAGAZORD_SITUACAO,
  entregasOf,
  isExcludedCarrier,
  MZ_TARGET_LABEL,
  type MagazordSituacaoSettings,
  type MzTarget,
  nfMatch,
  nfRefsOf,
  orderCodeVariants,
  orderStatusOf,
  pickEntrega,
  shouldSend,
  situacaoBody,
  targetFor,
} from './magazord-situacao'

const KEY = 'magazord_situacao_rastreio'
/** Erro da Magazord ou pedido ainda não achado: tenta de novo depois de 12 horas, até 6 vezes. */
const RETRY_MS = 12 * 3600_000
const MAX_ATTEMPTS = 6

export interface ShipmentForMagazord {
  id: string
  tenantId: string
  status: string
  deliveredAt: Date | null
  invoiceKey: string | null
  invoiceNumber: string | null
  carrierId: string | null
  mlShipmentId?: string | null
}

type Outcome = { result: 'ENVIADO' | 'ERRO' | 'IGNORADO' | 'SEM_PEDIDO'; message: string; retry?: boolean; orderCode?: string | null; entregaId?: string | null; carrier?: string | null; requestBody?: unknown; responseStatus?: number | null; response?: unknown }

const json = (v: unknown) => (v === undefined ? undefined : (JSON.parse(JSON.stringify(v ?? null)) as Prisma.InputJsonValue))

/**
 * Situação do pedido na Magazord pelo rastreio dos Fretes: quando o rastreio mostra o pedido de frete em transporte ou
 * entregue, muda o pedido da loja ligado à nota para 7 - Transporte ou 8 - Entregue (menos as transportadoras
 * excluídas: Ebazar, shpsx, Magalu). Em segundo plano, uma de cada vez; falha da Magazord nunca atrapalha o rastreio.
 */
@Injectable()
export class MagazordSituacaoService {
  private readonly logger = new Logger(MagazordSituacaoService.name)
  private chain: Promise<unknown> = Promise.resolve()
  private readonly queued = new Set<string>()

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly magazord: MagazordService,
  ) {}

  async config(tenantId: string): Promise<MagazordSituacaoSettings> {
    const s = await this.settings.get(tenantId, KEY, DEFAULT_MAGAZORD_SITUACAO)
    return { enabled: !!s.enabled, excluded: cleanExcluded(s.excluded) }
  }

  save(tenantId: string, s: MagazordSituacaoSettings) {
    return this.settings.set(tenantId, KEY, { enabled: !!s.enabled, excluded: cleanExcluded(s.excluded) })
  }

  /** Últimos envios (e testes) para a tela. */
  async latest(tenantId: string, take = 50) {
    const rows = await this.prisma.magazordSituacaoLog.findMany({ where: { tenantId }, orderBy: { updatedAt: 'desc' }, take })
    const ids = [...new Set(rows.map((r) => r.shipmentId).filter((x): x is string => !!x))]
    const ships = ids.length ? await this.prisma.freightShipment.findMany({ where: { tenantId, id: { in: ids } }, select: { id: true, code: true, invoiceNumber: true } }) : []
    return rows.map((r) => {
      const s = ships.find((x) => x.id === r.shipmentId)
      return { id: r.id, shipmentCode: s?.code ?? null, invoiceNumber: s?.invoiceNumber ?? null, orderCode: r.orderCode, carrier: r.carrier, target: r.target, targetLabel: MZ_TARGET_LABEL[r.target as MzTarget] ?? r.target, result: r.result, message: r.message, responseStatus: r.responseStatus, attempts: r.attempts, updatedAt: r.updatedAt }
    })
  }

  /**
   * Chamado pelo rastreio depois de guardar a consulta: decide a situação (Transporte ou Entregue) e põe na fila. Não
   * espera nem lança erro.
   */
  onTracking(s: ShipmentForMagazord, tracking: { deliveredAt: string | null; found: boolean; events: { occurrence: string; description?: string | null }[] } | null) {
    const target = targetFor(s, tracking)
    if (!target) return
    const key = `${s.id}:${target}`
    if (this.queued.has(key)) return
    this.queued.add(key)
    this.chain = this.chain
      .then(() => this.process(s, target))
      .catch((e: unknown) => this.logger.warn(`Situação na Magazord (pedido de frete ${s.id}): ${(e as Error).message}`))
      .finally(() => this.queued.delete(key))
  }

  private async record(tenantId: string, shipmentId: string, target: MzTarget, o: Outcome, previous: { id: string; attempts: number } | null) {
    const data = {
      result: o.result,
      message: o.message.slice(0, 500),
      retry: !!o.retry,
      orderCode: o.orderCode ?? null,
      entregaId: o.entregaId ?? null,
      carrier: o.carrier?.slice(0, 200) ?? null,
      requestBody: json(o.requestBody),
      responseStatus: o.responseStatus ?? null,
      response: json(o.response),
    }
    if (previous) await this.prisma.magazordSituacaoLog.update({ where: { id: previous.id }, data: { ...data, attempts: previous.attempts + 1 } })
    else await this.prisma.magazordSituacaoLog.create({ data: { tenantId, shipmentId, target, ...data } })
  }

  /** Um pedido de frete e uma situação: no máximo um envio (com novas tentativas só em erro ou pedido não achado). */
  async process(given: ShipmentForMagazord, target: MzTarget) {
    const cfg = await this.config(given.tenantId)
    if (!cfg.enabled) return
    const magazord = await this.magazord.config(given.tenantId)
    if (!magazord.enabled) return
    // Dados do pedido de frete como estão agora (o rastreio pode ter achado o envio do Mercado Livre nesta consulta).
    const s = await this.prisma.freightShipment.findFirst({ where: { id: given.id, tenantId: given.tenantId }, select: { id: true, tenantId: true, status: true, deliveredAt: true, invoiceKey: true, invoiceNumber: true, carrierId: true, mlShipmentId: true } })
    if (!s || s.status === 'CANCELADO') return
    const logs = await this.prisma.magazordSituacaoLog.findMany({ where: { tenantId: s.tenantId, shipmentId: s.id }, select: { id: true, target: true, result: true, retry: true, attempts: true, updatedAt: true } })
    if (target === 'TRANSPORTE' && logs.some((l) => l.target === 'ENTREGUE' && l.result === 'ENVIADO')) return
    const prev = logs.find((l) => l.target === target) ?? null
    if (prev && (!prev.retry || prev.attempts >= MAX_ATTEMPTS || Date.now() - prev.updatedAt.getTime() < RETRY_MS)) return
    const outcome = await this.decideAndSend(s, target, cfg).catch((e: unknown): Outcome => ({ result: 'ERRO', message: (e as Error).message || 'Erro ao falar com a Magazord.', retry: true }))
    await this.record(s.tenantId, s.id, target, outcome, prev)
    if (outcome.result === 'ENVIADO') {
      await this.prisma.freightShipmentEvent
        .create({ data: { shipmentId: s.id, status: s.status, note: `Situação do pedido ${outcome.orderCode} na Magazord mudada para ${MZ_TARGET_LABEL[target]}${outcome.carrier ? ` (${outcome.carrier})` : ''}.`.slice(0, 500), userName: 'Rastreamento automático' } })
        .catch(() => undefined)
    } else if (outcome.result === 'ERRO') {
      this.logger.warn(`Situação na Magazord (pedido de frete ${s.id}, ${target}): ${outcome.message.slice(0, 200)}`)
    }
  }

  /**
   * Pedido da Magazord do pedido de frete: pela nota (chave da NF-e → nota importada nos Fretes → "PEDIDO ECOMMERCE"
   * dos dados adicionais); sem a chave, pelo número da nota (só se houver uma nota com esse número).
   */
  private async orderOf(s: ShipmentForMagazord) {
    const nf = s.invoiceKey
      ? await this.prisma.freightNfe.findFirst({ where: { tenantId: s.tenantId, key: s.invoiceKey }, select: { key: true, number: true, series: true, ecommerceOrder: true } })
      : await (async () => {
          const n = Number(s.invoiceNumber?.replace(/\D/g, '') || 0)
          if (!n) return null
          const list = await this.prisma.freightNfe.findMany({ where: { tenantId: s.tenantId, number: n, status: { not: 'CANCELADA' } }, select: { key: true, number: true, series: true, ecommerceOrder: true }, take: 2 })
          return list.length === 1 ? list[0]! : null
        })()
    if (!nf) return { nf: null, code: null, order: null }
    if (!nf.ecommerceOrder) return { nf, code: null, order: null }
    const order = await this.prisma.ecommerceOrder.findFirst({ where: { tenantId: s.tenantId, code: { in: orderCodeVariants(nf.ecommerceOrder) } }, select: { code: true, statusCode: true, statusName: true, channel: true } })
    return { nf, code: order?.code ?? nf.ecommerceOrder.trim(), order }
  }

  private async decideAndSend(s: ShipmentForMagazord, target: MzTarget, cfg: MagazordSituacaoSettings): Promise<Outcome> {
    if (s.mlShipmentId) return { result: 'IGNORADO', message: 'Envio do Mercado Livre (Mercado Envios): a situação é mudada pelo Mercado Livre.' }
    const carrier = s.carrierId ? await this.prisma.freightCarrier.findFirst({ where: { id: s.carrierId, tenantId: s.tenantId }, select: { name: true } }) : null
    if (isExcludedCarrier(carrier?.name, cfg.excluded)) return { result: 'IGNORADO', message: `Transportadora excluída (${carrier!.name}).`, carrier: carrier!.name }
    const { nf, code, order } = await this.orderOf(s)
    if (!nf) return { result: 'SEM_PEDIDO', message: 'Sem pedido da Magazord: a nota do pedido de frete ainda não foi importada nos Fretes.', retry: true }
    if (!code) return { result: 'SEM_PEDIDO', message: 'Sem pedido da Magazord: a nota não traz o "PEDIDO ECOMMERCE" nos dados adicionais.' }
    // Pedido de marketplace ("Vendido por Mercado Livre"...): a situação é do marketplace e o Fluxo de Situações da Magazord recusa.
    if (isMarketplace(order?.channel)) return { result: 'IGNORADO', message: `Pedido de marketplace (${order!.channel}): a situação é mudada pelo marketplace.`, orderCode: code }
    let detail: unknown
    try {
      detail = await this.magazord.apiGet<unknown>(s.tenantId, `/v2/site/pedido/${encodeURIComponent(code)}`)
    } catch (e) {
      const msg = (e as Error).message
      if (/respondeu 404/.test(msg)) return { result: 'SEM_PEDIDO', message: `Sem pedido da Magazord: o pedido ${code} não foi achado lá.`, orderCode: code, retry: true }
      return { result: 'ERRO', message: `Consulta do pedido ${code}: ${msg}`, orderCode: code, retry: true }
    }
    const nfRef = { key: nf.key, number: String(nf.number), series: nf.series }
    // A nota do pedido da Magazord tem de ser a mesma do pedido de frete (chave; sem chave, número e série).
    if (nfMatch(nfRefsOf(detail), nfRef) === 'nao') return { result: 'IGNORADO', message: `O pedido ${code} da Magazord tem outra nota fiscal (não é a ${nf.number}).`, orderCode: code }
    const picked = pickEntrega(entregasOf(detail, nfRef))
    if (!picked.entrega) return { result: 'IGNORADO', message: picked.reason, orderCode: code, retry: true }
    const e = picked.entrega
    const carrierName = e.carrier ?? carrier?.name ?? null
    if (isExcludedCarrier(e.carrier, cfg.excluded)) return { result: 'IGNORADO', message: `Transportadora excluída (${e.carrier}).`, orderCode: code, entregaId: String(e.id), carrier: e.carrier }
    const current = orderStatusOf(detail)
    const check = shouldSend(current.code ? current : { code: order?.statusCode ?? null, name: order?.statusName ?? null }, target)
    if (!check.send) return { result: 'IGNORADO', message: check.reason, orderCode: code, entregaId: String(e.id), carrier: carrierName }
    const body = situacaoBody(target, e.id)
    const r = await this.magazord.apiSendRaw(s.tenantId, 'PUT', `/v2/site/pedido/${encodeURIComponent(code)}/situacao`, body)
    const ok = r.status >= 200 && r.status < 300 && (r.body as { status?: string } | null)?.status !== 'error'
    return {
      result: ok ? 'ENVIADO' : 'ERRO',
      message: ok ? `Pedido ${code} mudado para ${MZ_TARGET_LABEL[target]}.` : `A Magazord respondeu ${r.status}${messageOf(r.body)}`,
      retry: !ok,
      orderCode: code,
      entregaId: String(e.id),
      carrier: carrierName,
      requestBody: body,
      responseStatus: r.status,
      response: r.body,
    }
  }

  /**
   * "Testar em 1 pedido": manda a situação de verdade para um pedido da Magazord e devolve o corpo enviado e a resposta
   * exata, para confirmar o formato. Respeita as mesmas travas (não volta de Entregue, não mexe em cancelado).
   */
  async test(tenantId: string, orderCode: string, target: MzTarget, entregaId?: string | null) {
    const code = orderCode.trim()
    const path = `/v2/site/pedido/${encodeURIComponent(code)}`
    let detail: unknown
    try {
      detail = await this.magazord.apiGet<unknown>(tenantId, path)
    } catch (e) {
      throw new BadRequestException(`Consulta do pedido ${code} na Magazord: ${(e as Error).message}`)
    }
    const entregas = entregasOf(detail, { key: null, number: null, series: null })
    const chosen = entregaId ? entregas.find((x) => String(x.id) === entregaId.trim()) : entregas.length === 1 ? entregas[0] : undefined
    if (!chosen) {
      const ids = entregas.map((x) => `${x.id}${x.carrier ? ` (${x.carrier})` : ''}`).join(', ')
      throw new BadRequestException(entregas.length ? `O pedido tem ${entregas.length} entregas: ${ids}. Informe o ID da entrega.` : `Não achei o ID da entrega (arrayPedidoRastreio) no pedido ${code}. Campos do pedido: ${Object.keys((detail ?? {}) as object).slice(0, 40).join(', ')}`)
    }
    const current = orderStatusOf(detail)
    const check = shouldSend(current, target)
    if (!check.send) throw new BadRequestException(check.reason)
    const body = situacaoBody(target, chosen.id)
    const r = await this.magazord.apiSendRaw(tenantId, 'PUT', `${path}/situacao`, body)
    const ok = r.status >= 200 && r.status < 300 && (r.body as { status?: string } | null)?.status !== 'error'
    await this.prisma.magazordSituacaoLog.create({
      data: { tenantId, target, orderCode: code, entregaId: String(chosen.id), carrier: chosen.carrier, result: ok ? 'TESTE_OK' : 'TESTE_ERRO', message: (ok ? `Teste: pedido ${code} mudado para ${MZ_TARGET_LABEL[target]}.` : `Teste: a Magazord respondeu ${r.status}${messageOf(r.body)}`).slice(0, 500), requestBody: json(body), responseStatus: r.status, response: json(r.body) },
    })
    return { ok, method: 'PUT', path: `${path}/situacao`, requestBody: body, responseStatus: r.status, response: r.body, entregaId: String(chosen.id), carrier: chosen.carrier, statusBefore: current }
  }
}

function messageOf(body: unknown) {
  const b = body as { message?: unknown; errors?: unknown } | null
  const msg = typeof b?.message === 'string' ? `: ${b.message}` : ''
  const errs = b?.errors ? ` ${JSON.stringify(b.errors).slice(0, 300)}` : ''
  return `${msg}${errs}`
}
