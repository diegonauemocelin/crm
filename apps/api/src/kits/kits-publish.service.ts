import { BadRequestException, Injectable, Logger, NotFoundException, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common'
import { GEMINI_MODELS } from '../assistente/constantes'
import { AuditService } from '../audit/audit.service'
import type { RequestCtx } from '../common/decorators'
import type { AuthUser } from '../common/types'
import { env } from '../config/env'
import { MagazordService } from '../integracoes/magazord.service'
import { Prisma } from '../generated/prisma/client'
import { PrismaService } from '../prisma/prisma.service'
import { aiWrite } from '../prospeccao/ia'
import { SettingsService } from '../settings/settings.service'
import { ShopifyService } from '../shopify/shopify.service'
import { kitPricing } from './kits'
import { fetchImage, KitsService, type StoredItem } from './kits.service'
import { cleanPublishConfig, kitDescriptionHtml, kitSku, parseKitTexts, type PublishConfig, PUBLISH_KEY, textsPrompt } from './publicacao'

const TICK_MS = 10 * 60_000
/** IA paga sempre no modelo mais barato (decisão do usuário). */
const CLAUDE_MODEL = 'claude-haiku-5-5'

const listOf = (data: unknown): Record<string, unknown>[] => {
  const d = data as { items?: unknown } | unknown[] | null
  return (Array.isArray(d) ? d : Array.isArray((d as { items?: unknown })?.items) ? (d as { items: unknown[] }).items : []) as Record<string, unknown>[]
}

/**
 * Cadastro dos kits aprovados nas lojas. Magazord (documentação da API): produto do tipo 3 (Kit) → derivação do kit →
 * itens do kit (as fotos das peças vão junto) → preço automático do kit com o desconto → foto de capa. Shopify:
 * produto em espanhol com o preço em dólar. Cada passo fica registrado para continuar de onde parou em caso de erro.
 * Roda sozinho a cada 10 minutos para os kits aprovados (se ligado) e pelo botão "Cadastrar agora".
 */
@Injectable()
export class KitsPublishService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(KitsPublishService.name)
  private timer: NodeJS.Timeout | null = null
  private busy = new Set<string>()

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly magazord: MagazordService,
    private readonly shopify: ShopifyService,
    private readonly kits: KitsService,
    private readonly audit: AuditService,
  ) {}

  onApplicationBootstrap() {
    this.timer = setInterval(() => void this.tick(), TICK_MS)
    this.timer.unref()
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer)
  }

  async config(tenantId: string): Promise<PublishConfig> {
    return cleanPublishConfig(await this.settings.get<Record<string, unknown>>(tenantId, PUBLISH_KEY, {}))
  }

  async saveConfig(user: AuthUser, raw: unknown, ctx: RequestCtx) {
    this.kits.assertCan(user, 'edit')
    const cfg = cleanPublishConfig(raw)
    await this.settings.set(user.tenantId, PUBLISH_KEY, cfg as unknown as object)
    await this.audit.byUser(user, ctx, 'kits.publicacao.config', 'settings', PUBLISH_KEY, { ...cfg })
    return cfg
  }

  /** Opções da Magazord para a configuração: marcas, categorias, tabelas de preço e derivações (para escolher pelo nome). */
  async magazordOptions(user: AuthUser, q: { marca?: string; categoria?: string }) {
    this.kits.assertCan(user, 'edit')
    const pick = (rows: Record<string, unknown>[]) => rows.map((r) => ({ id: Number(r.id), name: String(r.nome ?? r.name ?? r.descricao ?? r.id) })).filter((r) => Number.isFinite(r.id))
    const safe = async (path: string, params: Record<string, string | number>) => {
      try {
        return { ok: true as const, items: pick(listOf(await this.magazord.apiGet<unknown>(user.tenantId, path, { limit: 100, page: 1, ...params }))) }
      } catch (e) {
        return { ok: false as const, error: (e as Error).message, items: [] }
      }
    }
    const [marcas, categorias, tabelas, derivacoes] = await Promise.all([
      safe('/v2/site/marca', q.marca ? { nome: q.marca } : {}),
      safe('/v2/site/categoria', q.categoria ? { nome: q.categoria } : {}),
      safe('/v2/site/tabelaPreco', {}),
      safe('/v2/site/derivacao', {}),
    ])
    return { marcas, categorias, tabelas, derivacoes }
  }

  /** Textos do kit com a IA (Claude Haiku; sem chave, Gemini gratuito): título e descrição em português e em espanhol. */
  async writeTexts(user: AuthUser, id: string) {
    this.kits.assertCan(user, 'edit')
    const k = await this.prisma.kit.findFirst({ where: { id, tenantId: user.tenantId } })
    if (!k) throw new NotFoundException('Kit não encontrado.')
    const items = (k.items ?? []) as unknown as StoredItem[]
    const refs = await this.prisma.tcarProduct.findMany({ where: { tenantId: user.tenantId, code: { in: items.map((i) => i.code) } }, select: { code: true, refs: true, factoryCode: true, application: true } })
    const prompt = textsPrompt({
      name: k.name,
      machine: [k.machineBrand, k.machineModel].filter(Boolean).join(' ') || null,
      items: items.map((i) => ({
        ...i,
        refs: [refs.find((r) => r.code === i.code)?.factoryCode, ...(refs.find((r) => r.code === i.code)?.refs ?? [])].filter((x): x is string => !!x).slice(0, 4),
        application: refs.find((r) => r.code === i.code)?.application ?? null,
      })),
    })
    const claude = await this.shopify.aiKey(user.tenantId, 'claude')
    const gemini = claude ? null : await this.shopify.aiKey(user.tenantId, 'gemini')
    if (!claude && !gemini) throw new BadRequestException('Cadastre a chave do Claude (ou do Gemini) em Marketplaces › Assistente ML › Configurações.')
    const text = claude ? await aiWrite('claude', claude, CLAUDE_MODEL, [], prompt) : await aiWrite('gemini', gemini!, CLAUDE_MODEL, [...GEMINI_MODELS], prompt)
    const t = parseKitTexts(text)
    if (!t) throw new BadRequestException('A IA não devolveu os textos no formato esperado. Tente de novo.')
    await this.prisma.kit.update({ where: { id }, data: { title: t.title, description: t.description, titleEs: t.titleEs, descriptionEs: t.descriptionEs } })
    return t
  }

  /** Cadastrar agora (botão): os aprovados pendentes desta empresa, ou um kit. */
  async publishNow(user: AuthUser, id: string | null, ctx: RequestCtx) {
    this.kits.assertCan(user, 'edit')
    const where: Prisma.KitWhereInput = id ? { id, tenantId: user.tenantId } : { tenantId: user.tenantId, status: 'APROVADO' }
    const list = await this.prisma.kit.findMany({ where, take: id ? 1 : 30, orderBy: { approvedAt: 'asc' } })
    if (id && !list.length) throw new NotFoundException('Kit não encontrado.')
    if (id && list[0]!.status !== 'APROVADO') throw new BadRequestException('Aprove o kit antes de cadastrar nas lojas.')
    let done = 0
    let failed = 0
    for (const k of list) {
      const r = await this.publishOne(user.tenantId, k.id, true)
      if (r === 'ok') done++
      else if (r === 'erro') failed++
    }
    await this.audit.byUser(user, ctx, 'kits.cadastrar', 'kit', id ?? undefined, { kits: list.length, cadastrados: done, erros: failed })
    return { done, failed }
  }

  private async tick() {
    const tenants = await this.prisma.kit.groupBy({ by: ['tenantId'], where: { status: 'APROVADO', OR: [{ mzStatus: { in: ['PENDENTE', 'CADASTRANDO'] } }, { mzStatus: null }, { shopifyStatus: { in: ['PENDENTE'] } }, { shopifyStatus: null }] } })
    for (const t of tenants) {
      const cfg = await this.config(t.tenantId)
      if (!cfg.auto) continue
      const list = await this.prisma.kit.findMany({ where: { tenantId: t.tenantId, status: 'APROVADO' }, take: 20, orderBy: { approvedAt: 'asc' } })
      for (const k of list) await this.publishOne(t.tenantId, k.id, false).catch((e: unknown) => this.logger.warn(`Kit ${k.code}: ${(e as Error).message}`))
    }
  }

  /** Um kit nas lojas escolhidas. 'ok' = algo cadastrado agora; 'nada' = já estava; 'erro' = falhou (fica registrado). */
  private async publishOne(tenantId: string, id: string, manual: boolean): Promise<'ok' | 'nada' | 'erro'> {
    if (this.busy.has(id)) return 'nada'
    this.busy.add(id)
    try {
      const k = await this.prisma.kit.findUnique({ where: { id } })
      if (!k || k.status !== 'APROVADO') return 'nada'
      // Depois de um erro, o automático não insiste: só o botão tenta de novo.
      let result: 'ok' | 'nada' | 'erro' = 'nada'
      if (k.stores.includes('MAGAZORD') && k.mzStatus !== 'CADASTRADO' && (manual || k.mzStatus !== 'ERRO')) result = (await this.toMagazord(tenantId, k)) ? 'ok' : 'erro'
      const fresh = (await this.prisma.kit.findUnique({ where: { id } }))!
      if (fresh.stores.includes('SHOPIFY') && fresh.shopifyStatus !== 'CADASTRADO' && (manual || fresh.shopifyStatus !== 'ERRO')) {
        const ok = await this.toShopify(tenantId, fresh)
        result = ok ? (result === 'erro' ? 'erro' : 'ok') : 'erro'
      }
      return result
    } finally {
      this.busy.delete(id)
    }
  }

  private async toMagazord(tenantId: string, k: Prisma.KitGetPayload<object>) {
    const cfg = await this.config(tenantId)
    const steps = new Set(k.mzSteps)
    const save = (data: Prisma.KitUpdateInput) => this.prisma.kit.update({ where: { id: k.id }, data })
    if (!cfg.marcaId || !cfg.categoriaIds.length || !cfg.derivacaoId || !cfg.tabelaPrecoId) {
      await save({ mzStatus: 'ERRO', mzError: 'Configure a publicação na Magazord (marca, categoria, derivação e tabela de preço) na aba Cadastro nas lojas.', mzAt: new Date() })
      return false
    }
    const items = (k.items ?? []) as unknown as StoredItem[]
    const sku = k.mzCode ?? kitSku(cfg.codePrefix, k.code)
    const storeId = await this.magazord.storeIdOf(tenantId)
    const tiers = await this.kits.tiers(tenantId)
    const pricing = kitPricing(items, tiers, k.discountPct === null ? null : Number(k.discountPct))
    const title = (k.title || k.name).slice(0, 100)
    await save({ mzCode: sku, mzStatus: 'CADASTRANDO', mzError: null })
    const step = async (name: string, fn: () => Promise<unknown>) => {
      if (steps.has(name)) return
      await fn()
      steps.add(name)
      await save({ mzSteps: [...steps] })
    }
    try {
      // 1) Produto pai do tipo Kit.
      await step('produto', () =>
        this.magazord.apiSend(tenantId, 'POST', '/v2/site/produto', {
          codigo: sku,
          nome: title,
          marca: cfg.marcaId,
          tipo: 3,
          ativo: cfg.ativo,
          derivacoes: [cfg.derivacaoId],
          categorias: cfg.categoriaIds,
          palavraChave: [k.machineBrand, k.machineModel, ...items.map((i) => i.code)].filter(Boolean).join(', ').slice(0, 1500),
          produtoLoja: [{ loja: storeId, titulo: title, descricao: k.description ? kitDescriptionHtml(k.description) : kitDescriptionHtml(defaultDescription(k.name, items)), descricaoResumida: (k.description ?? k.name).slice(0, 250) }],
        }),
      )
      // 2) Derivação (o kit que vai para o carrinho), com o mesmo código.
      await step('derivacao', () =>
        this.magazord.apiSend(tenantId, 'POST', `/v2/site/produto/${encodeURIComponent(sku)}/derivacao`, {
          codigo: sku,
          nome: title,
          ativo: cfg.ativo,
          derivacoes: [{ derivacao: cfg.derivacaoId, ...(cfg.derivacaoItemId ? { derivacaoItemId: cfg.derivacaoItemId } : { valor: cfg.derivacaoValor || 'Kit' }) }],
          lojas: [storeId],
        }),
      )
      // 3) Itens do kit (a primeira peça é a principal). As fotos das peças vão junto.
      await step('itens', () => this.magazord.apiSend(tenantId, 'POST', `/v2/site/kit/${encodeURIComponent(sku)}/itens`, [{ codigoKit: sku, itens: items.map((i, n) => ({ codigo: i.sku ?? i.code, quantidade: i.quantity, principal: n === 0 })) }]))
      // 4) Preço automático do kit (soma das peças) com o desconto do kit.
      await step('preco', () => this.magazord.apiSend(tenantId, 'POST', '/v1/preco', [{ produto: sku, tabelaPreco: cfg.tabelaPrecoId, kitSetup: { precoKitAutomatico: true, descontoKit: pricing.pct || 0, persistir: true } }]))
      // 5) Fotos: a capa (montagem com as peças, feita agora se ainda não existe) como principal e, depois, a foto de
      // cada peça do kit (baixada da Magazord e enviada de novo, ligada à derivação do kit).
      await step('fotos', async () => {
        let coverId = k.coverFileId
        if (!coverId) coverId = await this.kits.makeCover(tenantId, k.id).then((c) => c.coverFileId, () => null)
        const files: { buf: Buffer; name: string }[] = []
        if (coverId && !steps.has('capa') && (await this.prisma.fileAsset.findUnique({ where: { id: coverId } }))) files.push({ buf: (await this.kitsFile(coverId)).content, name: `${sku.toLowerCase()}-capa.jpg` })
        const seen = new Set<string>()
        for (const [n, i] of items.entries()) {
          if (!i.image || seen.has(i.image)) continue
          seen.add(i.image)
          const got = await fetchImage(i.image)
          if (got.buf) files.push({ buf: got.buf, name: `${sku.toLowerCase()}-peca-${n + 1}.${/\.png(\?|$)/i.test(i.image) ? 'png' : 'jpg'}` })
          else this.logger.warn(`Kit ${k.code}: foto da peça ${i.code} não baixou (${got.why})`)
        }
        const ids: number[] = []
        for (const f of files) {
          const media = await this.magazord.apiSend<{ id?: string | number }>(tenantId, 'POST', '/v2/site/midia/upload', { tipo: 1, plataforma: 1, tipoMidia: 1, midiaFile: f.buf.toString('base64'), nomeArquivo: f.name })
          if (!media?.id) throw new Error(`A Magazord não devolveu o id da foto ${f.name}.`)
          ids.push(Number(media.id))
        }
        // Na ordem: capa primeiro (principal), depois as peças.
        if (ids.length) await this.magazord.apiSend(tenantId, 'POST', `/v2/site/produto/${encodeURIComponent(sku)}/derivacao/${encodeURIComponent(sku)}/midia`, { midiaId: ids })
      })
      await save({ mzStatus: 'CADASTRADO', mzAt: new Date(), mzError: null })
      return true
    } catch (e) {
      const msg = `${[...steps].length ? `Feito: ${[...steps].join(', ')}. ` : ''}${(e as Error).message}`.slice(0, 1000)
      await save({ mzStatus: 'ERRO', mzError: msg, mzAt: new Date() })
      this.logger.warn(`Kit ${k.code} na Magazord: ${msg}`)
      return false
    }
  }

  private async kitsFile(id: string) {
    const { readFile } = await import('node:fs/promises')
    const { resolve } = await import('node:path')
    const f = await this.prisma.fileAsset.findUniqueOrThrow({ where: { id } })
    return { asset: f, content: await readFile(resolve(env.uploadDir, f.path)) }
  }

  private async toShopify(tenantId: string, k: Prisma.KitGetPayload<object>) {
    const save = (data: Prisma.KitUpdateInput) => this.prisma.kit.update({ where: { id: k.id }, data })
    const items = (k.items ?? []) as unknown as StoredItem[]
    const cfg = await this.config(tenantId)
    const tiers = await this.kits.tiers(tenantId)
    const pricing = kitPricing(items, tiers, k.discountPct === null ? null : Number(k.discountPct))
    if (!k.titleEs || !k.descriptionEs) {
      await save({ shopifyStatus: 'ERRO', shopifyError: 'Faltam o título e a descrição em espanhol: use "Escrever textos com IA" ou preencha à mão.', shopifyAt: new Date() })
      return false
    }
    if (pricing.price === null) {
      await save({ shopifyStatus: 'ERRO', shopifyError: `Peças sem preço no cadastro: ${pricing.missingPrice.join(', ')}.`, shopifyAt: new Date() })
      return false
    }
    try {
      const base = env.appUrl.replace(/\/$/, '')
      const coverId = k.coverFileId ?? (await this.kits.makeCover(tenantId, k.id).then((c) => c.coverFileId, () => null))
      const images = [...(coverId ? [`${base}/api/files/public/${coverId}`] : []), ...items.map((i) => i.image).filter((x): x is string => !!x)]
      const r = await this.shopify.upsertKit(tenantId, {
        productId: k.shopifyId,
        sku: k.mzCode ?? kitSku(cfg.codePrefix, k.code),
        title: k.titleEs,
        descriptionHtml: kitDescriptionHtml(k.descriptionEs),
        priceBrl: pricing.price,
        stock: pricing.stock ?? 0,
        images,
        tags: [k.machineBrand, k.machineModel, ...items.map((i) => i.code)].filter((x): x is string => !!x),
      })
      await save({ shopifyId: r.productId, shopifyStatus: 'CADASTRADO', shopifyAt: new Date(), shopifyError: null })
      return true
    } catch (e) {
      const msg = (e as Error).message.slice(0, 1000)
      await save({ shopifyStatus: 'ERRO', shopifyError: msg, shopifyAt: new Date() })
      return false
    }
  }

  /** Painel do cadastro: aprovados e a situação em cada loja. */
  async panel(user: AuthUser) {
    this.kits.assertCan(user, 'view')
    const rows = await this.prisma.kit.findMany({
      where: { tenantId: user.tenantId, status: 'APROVADO' },
      orderBy: [{ approvedAt: 'desc' }],
      take: 500,
      select: {
        id: true,
        code: true,
        name: true,
        stores: true,
        mzCode: true,
        mzStatus: true,
        mzAt: true,
        mzError: true,
        mzSteps: true,
        shopifyId: true,
        shopifyStatus: true,
        shopifyAt: true,
        shopifyError: true,
        approvedAt: true,
        approvedByName: true,
        coverFileId: true,
      },
    })
    const cfg = await this.config(user.tenantId)
    const count = (f: (r: (typeof rows)[number]) => boolean) => rows.filter(f).length
    return {
      config: cfg,
      totals: {
        aprovados: rows.length,
        magazord: { cadastrados: count((r) => r.mzStatus === 'CADASTRADO'), erros: count((r) => r.mzStatus === 'ERRO'), pendentes: count((r) => r.stores.includes('MAGAZORD') && r.mzStatus !== 'CADASTRADO' && r.mzStatus !== 'ERRO') },
        shopify: {
          cadastrados: count((r) => r.shopifyStatus === 'CADASTRADO'),
          erros: count((r) => r.shopifyStatus === 'ERRO'),
          pendentes: count((r) => r.stores.includes('SHOPIFY') && r.shopifyStatus !== 'CADASTRADO' && r.shopifyStatus !== 'ERRO'),
        },
      },
      items: rows,
    }
  }
}

/** Descrição simples (sem IA): o que vem no kit. */
function defaultDescription(name: string, items: StoredItem[]) {
  return `${name}\n\nO kit contém:\n${items.map((i) => `- ${i.quantity}x ${i.name} (código ${i.code})`).join('\n')}`
}
