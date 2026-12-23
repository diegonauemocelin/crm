import { Injectable, Logger } from '@nestjs/common'
import { CotacaoService } from '../fretes/cotacao.service'
import { MercadoLivreService } from '../marketplaces/mercadolivre.service'
import { AssistService } from './assist.service'
import { AssistMlService } from './assist-ml.service'
import { crmFreightOptions, DEFAULT_PREFERRED, extractCep } from './frete'
import { askCepMessage, classifyPostSale, freightMessage, ML_AGENT_MLB, type TrackingInfo, trackingMessage } from './posvenda'

const STATE_KEY = 'assist_posvenda'
/** Uma resposta automática por pedido e assunto a cada 12 horas (o resto fica para uma pessoa). */
const COOLDOWN_MS = 12 * 3_600_000

interface PostSaleState {
  handled?: string[]
  sent?: Record<string, string>
}
interface MlMessage {
  from?: { user_id?: number | string }
  text?: string | { plain?: string }
  resource?: string
  resource_id?: string | number
  site_id?: string
}
interface MlOrderLite {
  id?: number | string
  pack_id?: number | string | null
  shipping?: { id?: number | string | null } | null
  total_amount?: number
  order_items?: { item?: { seller_sku?: string | null; seller_custom_field?: string | null }; quantity?: number; unit_price?: number }[]
}

/**
 * Respostas automáticas do pós-venda do Mercado Livre (mensagens do comprador numa venda):
 * - "quando chega / rastreio": acha o envio da venda nos fretes do CRM e responde com transportadora, código e previsão;
 * - "frete / combinar o envio": com o CEP na mensagem, cota pelo CRM saindo da matriz (as 3 opções preferidas); sem CEP,
 *   pede o CEP. O vendedor não pode iniciar a conversa no Mercado Livre: só responde ao que o comprador mandar.
 */
@Injectable()
export class AssistPostSaleService {
  private readonly logger = new Logger('Assistente')

  constructor(
    private readonly assist: AssistService,
    private readonly ml: AssistMlService,
    private readonly mlConn: MercadoLivreService,
    private readonly cotacao: CotacaoService,
  ) {}

  private get prisma() {
    return this.assist.prisma
  }

  async handle(tenantId: string, messageId: string) {
    const ai = await this.assist.ai(tenantId)
    if (!ai.posvenda_frete && !ai.posvenda_rastreio) return
    const st = await this.assist.prisma.tenantSetting.findUnique({ where: { tenantId_key: { tenantId, key: STATE_KEY } } })
    const state = (st?.value as PostSaleState | null) ?? {}
    if (state.handled?.includes(messageId)) return
    const sellerId = String((await this.ml.sellerId(tenantId)) ?? '')
    const msg = await this.ml.get<MlMessage>(tenantId, `/messages/${encodeURIComponent(messageId)}`, { tag: 'post_sale' })
    const from = String(msg.from?.user_id ?? '')
    const text = typeof msg.text === 'string' ? msg.text : (msg.text?.plain ?? '')
    const remember = async (patch: Partial<PostSaleState> = {}) => {
      const next: PostSaleState = { handled: [...(state.handled ?? []), messageId].slice(-400), sent: { ...(state.sent ?? {}), ...(patch.sent ?? {}) } }
      await this.prisma.tenantSetting.upsert({ where: { tenantId_key: { tenantId, key: STATE_KEY } }, create: { tenantId, key: STATE_KEY, value: next as object }, update: { value: next as object } })
    }
    // Mensagem do próprio vendedor (ou sem pedido): nada a responder.
    if (!from || from === sellerId || msg.resource !== 'orders' || !msg.resource_id) return remember()
    const kind = classifyPostSale(text)
    if (!kind || (kind === 'frete' && !ai.posvenda_frete) || (kind === 'rastreio' && !ai.posvenda_rastreio)) return remember()
    const orderId = String(msg.resource_id)
    const key = `${orderId}:${kind}`
    if (state.sent?.[key] && Date.now() - Date.parse(state.sent[key]!) < COOLDOWN_MS) return remember()
    const order = await this.ml.getOrder(tenantId, orderId) as MlOrderLite
    const reply = kind === 'rastreio' ? await this.trackingReply(tenantId, order) : await this.freightReply(tenantId, order, text, ai.frete_preferidas ?? DEFAULT_PREFERRED)
    if (!reply) {
      await this.assist.log(tenantId, 'info', `Pós-venda ${orderId}: ${kind === 'rastreio' ? 'pergunta de entrega sem envio com rastreio no CRM' : 'frete não calculado'}; fica para uma pessoa.`)
      return remember()
    }
    const pack = String(order.pack_id ?? orderId)
    await this.mlConn.apiPost(tenantId, `/messages/packs/${encodeURIComponent(pack)}/sellers/${encodeURIComponent(sellerId)}?tag=post_sale`, { from: { user_id: sellerId }, to: { user_id: msg.site_id && msg.site_id !== 'MLB' ? from : ML_AGENT_MLB }, text: reply })
    await this.assist.log(tenantId, 'info', `Pós-venda ${orderId}: resposta automática de ${kind} enviada.`)
    this.logger.log(`Pós-venda: ${kind} respondido no pedido ${orderId}.`)
    return remember({ sent: { [key]: new Date().toISOString() } })
  }

  /** Envio da venda nos fretes do CRM: pelo envio do Mercado Livre ou pelo número do pedido. */
  private async trackingReply(tenantId: string, order: MlOrderLite): Promise<string | null> {
    const ids = [order.id, order.pack_id].filter((x) => x !== null && x !== undefined).map(String)
    const ship = order.shipping?.id ? String(order.shipping.id) : null
    const s = await this.prisma.freightShipment.findFirst({
      where: { tenantId, status: { not: 'CANCELADO' }, OR: [...(ship ? [{ mlShipmentId: ship }] : []), ...(ids.length ? [{ orderNumber: { in: ids } }] : [])] },
      orderBy: { createdAt: 'desc' },
      select: { carrierId: true, trackingCode: true, trackingCarrier: true, shippedAt: true, collectedAt: true, expectedDeliveryAt: true, deliveredAt: true, status: true },
    })
    if (!s) return null
    const carrier = s.carrierId ? ((await this.prisma.freightCarrier.findUnique({ where: { id: s.carrierId }, select: { name: true, quoteName: true } })) ?? null) : null
    const info: TrackingInfo = { carrier: carrier?.quoteName || carrier?.name || s.trackingCarrier || null, code: s.trackingCode, shippedAt: s.shippedAt ?? s.collectedAt, expected: s.expectedDeliveryAt, delivered: s.deliveredAt, status: s.status }
    return trackingMessage(info)
  }

  /** Cotação do CRM saindo da matriz até o CEP que o comprador mandou (peso e medidas da Magazord pelo SKU). */
  private async freightReply(tenantId: string, order: MlOrderLite, text: string, preferred: string[]): Promise<string | null> {
    const cep = extractCep(text)
    if (!cep) return askCepMessage()
    const unit = await this.prisma.unit.findFirst({ where: { tenantId, zip: { not: null } }, orderBy: [{ isHeadquarters: 'desc' }, { createdAt: 'asc' }], select: { id: true } })
    if (!unit) return null
    let weight = 0
    const volumes: { quantity: number; weight: number; length: number; width: number; height: number }[] = []
    for (const it of order.order_items ?? []) {
      const sku = (it.item?.seller_sku || it.item?.seller_custom_field || '').trim()
      const qty = Math.max(1, Number(it.quantity) || 1)
      const p = sku ? await this.prisma.storeProduct.findFirst({ where: { tenantId, active: true, code: { equals: sku, mode: 'insensitive' } }, select: { weightKg: true, lengthCm: true, widthCm: true, heightCm: true } }) : null
      const w = Number(p?.weightKg ?? 0)
      if (!(w > 0)) return null
      weight += w * qty
      const [l, wd, h] = [Number(p?.lengthCm ?? 0), Number(p?.widthCm ?? 0), Number(p?.heightCm ?? 0)]
      if (l > 0 && wd > 0 && h > 0) volumes.push({ quantity: qty, weight: w, length: l, width: wd, height: h })
    }
    if (!(weight > 0)) return null
    const cargo = Number(order.total_amount) || (order.order_items ?? []).reduce((a, it) => a + (Number(it.unit_price) || 0) * (Number(it.quantity) || 1), 0)
    // Um volume só com as medidas do primeiro item quando todos têm medidas; senão, só o peso.
    const dims = volumes.length === (order.order_items ?? []).length && volumes.length === 1 && volumes[0]!.quantity === 1 ? { length: volumes[0]!.length, width: volumes[0]!.width, height: volumes[0]!.height } : null
    const results = await this.cotacao.fullResults(tenantId, { unitId: unit.id, destZip: cep, cargoValue: cargo, weight: Math.round(weight * 1000) / 1000, dims })
    const options = crmFreightOptions(results, preferred)
    return options.length ? freightMessage(cep, options) : null
  }
}
