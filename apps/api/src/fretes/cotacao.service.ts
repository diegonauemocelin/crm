import { mapLimit } from './limite'
import { catalogFor, checkAgainstSimilar, completeMeasures, imageMime, mergePartSources, type PackingAdvice, packingPrompt, type PartFromImage, partKeys, PARTS_READ_PROMPT, partTypeWords, type SimilarPart, similarParts, parsePacking, parsePartsAi, parseQuoteHeader, partsSearchPrompt } from './pecas-ia'
import { claudeVision, geminiGrounded } from '../mercado/ia'
import { GEMINI_MODELS, SECRET_KEY } from '../assistente/constantes'
import { decrypt } from '../common/crypto'
import { pickVersionsAt } from './versoes'
import { createHash, randomUUID } from 'node:crypto'
import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common'
import { AuditService } from '../audit/audit.service'
import type { RequestCtx } from '../common/decorators'
import { can } from '../common/permissions'
import type { AuthUser } from '../common/types'
import { Prisma } from '../generated/prisma/client'
import { PrismaService } from '../prisma/prisma.service'
import { SettingsService } from '../settings/settings.service'
import { cleanText } from '../sugestoes/sugestoes'
import { allowedUnits, assertCan, assertUnit, unitListWhere } from './acesso'
import type { Pickup } from './coletas'
import { cityKey, formatCep, normalizeCep, normalizeUf, ufByCep, validCnpj, validCpf } from './cep'
import { addBusinessDays, calculate, heaviestVolume, isRedispatchCity, type CalcResult, matchRule, type Measures, measure, type Volume, weights } from './motor'
import { componentsOf, ruleFromRow, settingsOf, todayUtc } from './tabelas.service'
import type { ComponentDef } from './catalogo'
import { FEE_LABEL, FEE_ORDER, type FeeCode } from './taxas'
import { ibgeByCity } from './regioes'
import { internalRateFrom, parseCteXml, type RateLearning } from './cte'
import { IntegracoesService } from './integracoes.service'
import { bestCampaign, CAMPAIGNS_KEY, carrierIdByName, cleanCampaigns, dropOffCampaign, type FreightCampaign } from './campanhas'
import { type OnlineQuote, packageOf } from './integracoes'
import { parseNumber } from './importacao'
import { TcarService } from '../tcar/tcar.service'
import { docNumber, type ErpDocType, weightOf } from '../tcar/erp'
import { cleanSku, skuVolume } from './produto-sku'
import { BOXES_KEY, cleanBoxes, type FreightBox, type PackItem, suggestBox } from './caixas'
import { carrierIdsOf, expandCarrierFilter } from './filtro-transportadoras'
import { type Learned, learnDeadlines, learnedFor } from './prazo-real'
import { cleanRedispatches, comboId, hubsFor, leg1Value, REDISPATCH_KEY, type RedispatchConfig, redispatchApplies } from './redespacho'

/**
 * Tabelas de frete conferidas com a transportadora e liberadas conforme o contrato (controle interno, marcado à mão).
 * Chave: id da tabela. Vale para a versão publicada e a vigência da tabela no momento da conferência: publicar outra
 * versão ou mudar a vigência pede conferir de novo.
 */
const CHECKED_KEY = 'fretes.tabelas_conferidas'
interface CheckedTable {
  label: string
  by: string
  at: string
  /** Vigência conferida (AAAA-MM-DD); depois do fim o selo some. */
  from?: string | null
  until: string | null
  /** Versão publicada que foi conferida. */
  versionId?: string | null
  note: string | null
}

const ONLINE_LABEL: Record<OnlineQuote['source'], string> = {
  CORREIOS: 'Correios (contrato) · cotação online',
  BRASPRESS: 'Braspress · cotação online',
  JADLOG: 'Jadlog · cotação online',
  MELHOR_ENVIO: 'Melhor Envio · cotação online',
  RODONAVES: 'Rodonaves · cotação online',
  AZUL: 'Azul Cargo · cotação online',
  DHL: 'DHL Express · cotação online',
  SSW: 'Cotação online (SSW)',
  ALFA: 'Alfa Transportes · cotação online',
  JT: 'J&T Express · cotação online',
}

export interface QuoteInput {
  unitId: string
  originZip?: string | null
  destZip: string
  destCity?: string | null
  destUf?: string | null
  personType: 'PF' | 'PJ'
  customerName?: string | null
  customerDoc?: string | null
  cargoValue: number
  totalValue?: number | null
  weight?: number | null
  volumes?: Volume[]
  goodsType?: string | null
  quoteDate?: string | null
  reference?: string | null
  erpDocType?: 'ORCAMENTO' | 'PRE_NOTA' | null
  erpDocNumber?: string | null
  /** Consulta da Tcar que preencheu a cotação (guarda itens e pesos junto da cotação). */
  erpActionId?: string | null
  notes?: string | null
  /** Liberar tabela vencida nesta cotação (exige permissão de editar tabelas e justificativa). */
  allowExpired?: boolean
  /** Envio sem nota fiscal, só com declaração de conteúdo (preço SVD quando a tabela tem). */
  noInvoice?: boolean
  expiredReason?: string | null
  /** VENDA (padrão) ou COMPRA: só entram as tabelas desse tipo (e as de compra e venda). */
  /** TRANSFERENCIA: entre filiais da empresa (sem cliente nem fornecedor; vale o custo com reajuste). */
  operation?: 'VENDA' | 'COMPRA' | 'TRANSFERENCIA'
  /** Calcular também os acordos de redespacho (1º trecho pela tabela até a cidade do redespacho + % da nota no 2º). */
  redispatch?: boolean
  /** Redespacho: FILIAL = a carga sai da filial (1º trecho + tabela de redespacho); CENTRO = já está no Centro Logístico (só a tabela de redespacho). */
  redispatchFrom?: 'FILIAL' | 'CENTRO'
  /** Redespacho já no Centro Logístico: de qual endereço sai (vazio = todos os ativos). */
  redispatchHubId?: string | null
  /** Vendedor da venda (vendedor do CRM); vazio = o vendedor ligado a quem cota, se houver. */
  sellerId?: string | null
}

export type ResultStatus = 'OK' | 'SEM_COBERTURA' | 'RESTRITO' | 'FORA_FAIXA' | 'NAO_APLICAVEL' | 'VENCIDA' | 'SEM_VERSAO' | 'ERRO' | 'SEM_TABELA'

export interface QuoteResult {
  tableId: string | null
  tableName: string | null
  /** Modal da tabela (RODOVIARIO, AEREO, AQUAVIARIO, FERROVIARIO, MULTIMODAL, CORREIOS); online: deduzido na tela. */
  modal?: string
  quoteName: string
  carrierId: string
  carrierName: string
  versionId: string | null
  versionNumber: number | null
  status: ResultStatus
  reason: string | null
  total: number | null
  subtotal: number | null
  icms: CalcResult['icms'] | null
  components: CalcResult['components']
  weights: CalcResult['weights'] | null
  deadlineDays: number | null
  /**
   * Prazo real das últimas entregas da transportadora para o destino (cidade ou estado), pelo rastreio. Sem prazo na
   * tabela, ele vira o deadlineDays (deadlineLearned = true).
   */
  learned?: Learned | null
  deadlineLearned?: boolean
  deliveryDate: string | null
  validUntil: string | null
  rule: { id: string | null; by: string; label: string } | null
  warnings: string[]
  expiredUsed: boolean
  /** Taxas da lista de destinatários da transportadora aplicadas (guardadas para reproduzir a cotação). */
  recipientFees?: ComponentDef[]
  /** Coletas da transportadora no dia da cotação, na filial de origem: até que horas tirar pedido e a hora da coleta. */
  pickups?: { cutoff: string; pickup: string; note: string | null }[]
  /** Cotação online (API): de onde veio; não tem tabela no CRM. */
  online?: 'MELHOR_ENVIO' | 'CORREIOS' | 'BRASPRESS' | 'JADLOG' | 'RODONAVES' | 'AZUL' | 'DHL' | 'SSW' | 'ALFA' | 'JT'
  /** Como a carga chega à transportadora: ela coleta na empresa ou a empresa despacha (leva até ela). */
  pickupMode?: 'COLETA' | 'DESPACHO'
  /** Campanha de frete que vale para esta opção: o que cobrar do cliente em vez do total da tabela. */
  campaign?: { id: string; name: string; mode?: string; label: string; customerPrice: number; discount: number } | null
  /** Lista de cidades atendidas: destino só com retirada na base (endereço em contact) e a observação da transportadora. */
  cityInfo?: { pickupOnly: boolean; base: string | null; contact: string | null; note: string | null } | null
  /** Despacho pago a um prestador (somado ao total da cotação, fora da conciliação do CT-e). */
  dropOff?: { cost: number; provider: string | null } | null
  /** Redespacho: os dois trechos (tableId é o id da combinação 1º trecho × tabela de redespacho). */
  redispatch?: {
    agreementId: string
    hub: string
    leg1: { carrierId: string; carrierName: string; pricing?: 'PERCENT' | 'COTACAO'; percent: number; minValue: number | null; total: number; deadlineDays: number | null }
    leg2: { carrierId: string; carrierName: string; tableId: string | null; tableName: string | null; versionId: string | null; total: number | null; deadlineDays: number | null }
  } | null
}

/** Valor do despacho (prestador que leva até a transportadora) dentro do total: sai na conferência do CT-e. */
export function dropOffOf(r: { components?: { code: string; value: number }[] }) {
  return (r.components ?? []).filter((c) => c.code === DROP_OFF_CODE).reduce((s, c) => s + c.value, 0)
}
export const DROP_OFF_CODE = 'DESPACHO_TERCEIRO'

/** Coletas cadastradas na transportadora para a filial e o dia da semana da cotação (horários informados à mão). */
function pickupsOn(raw: unknown, unitId: string, date: Date) {
  const day = date.getUTCDay()
  return ((Array.isArray(raw) ? raw : []) as Pickup[])
    .filter((p) => (!p.unitId || p.unitId === unitId) && p.days.includes(day))
    .sort((a, b) => a.pickup.localeCompare(b.pickup))
    .map((p) => ({ cutoff: p.cutoff, pickup: p.pickup, note: p.note }))
}

const QUOTES_PAGE = 30
/** Limite de cada tabela no cálculo da cotação: passou, a tabela sai como erro e as outras seguem. */
const TABLE_LIMIT_MS = 20_000

/** Tabela que passou do limite de tempo no cálculo. */
function slowTable(t: { id: string; name: string; quoteName: string | null; carrierId: string; carrier: { name: string; quoteName: string | null } }): QuoteResult {
  return {
    tableId: t.id, tableName: t.name, quoteName: t.quoteName || t.carrier.quoteName || t.carrier.name, carrierId: t.carrierId, carrierName: t.carrier.name, versionId: null, versionNumber: null,
    status: 'ERRO', reason: 'Esta tabela demorou demais para calcular e ficou de fora desta cotação. Tente de novo; se repetir, avise o suporte.', total: null, subtotal: null, icms: null, components: [], weights: null,
    deadlineDays: null, deliveryDate: null, validUntil: null, rule: null, warnings: [], expiredUsed: false,
  }
}
const ICMS_KEY = 'fretes.icms'
interface IcmsTable {
  internas: Record<string, number>
  /** De onde veio cada alíquota: cadastro manual ou o CT-e em que foi lida. */
  origem?: Record<string, { fonte: 'manual' | 'cte'; cte?: string | null; data?: string | null; nota?: string | null }>
}
/** SC 17%: conferido no CT-e 340.989 da Expresso São Miguel (Maravilha → Palhoça). As demais UFs a empresa cadastra. */
const DEFAULT_ICMS: IcmsTable = { internas: { SC: 17 }, origem: { SC: { fonte: 'cte', cte: 'CT-e 340.989 (Expresso São Miguel, Maravilha → Palhoça)', data: null, nota: null } } }

type FeeRow = { code: string; fixed: Prisma.Decimal | number; percent: Prisma.Decimal | number | null; doc?: string | null; basis?: string | null; ibge?: string | null; cepStart?: number | null; region?: string | null }

/**
 * Taxa da lista da transportadora como componente: fixo, ou o maior entre o fixo (mínimo) e o percentual — sobre o
 * frete (TDE 222/20%, EMEX 20% mín. 89,61), sobre a nota ou por kg.
 */
export function feeComponent(f: FeeRow): ComponentDef {
  const code = f.code as FeeCode
  const fixed = Number(f.fixed)
  const pct = f.percent === null ? 0 : Number(f.percent)
  const base = f.basis === 'NF' ? `$cargo_value$ * ${pct} / 100` : f.basis === 'KG' ? `$weight$ * ${pct}` : `$subtotal$ * ${pct} / 100`
  return {
    code: `${code}-DEST`,
    name: `${FEE_LABEL[code] ?? code}: ${f.doc ? 'destinatário na lista' : 'destino na lista'}`,
    formula: pct > 0 ? `max(${fixed}, ${base})` : `${fixed}`,
    inTax: true,
    cteName: code,
    order: FEE_ORDER[code] ?? 960,
    active: true,
  }
}
/** Uma taxa de cada tipo: a do destinatário vale mais que a da cidade/CEP, que vale mais que a da região e a da UF. */
export function pickFees<T extends FeeRow>(rows: T[]): T[] {
  const rank = (f: FeeRow) => (f.doc ? 0 : f.ibge || f.cepStart !== null && f.cepStart !== undefined ? 1 : f.region ? 2 : 3)
  const best = new Map<string, T>()
  for (const f of rows) {
    const cur = best.get(f.code)
    if (!cur || rank(f) < rank(cur)) best.set(f.code, f)
  }
  return [...best.values()]
}

const CEP_CACHE_DAYS = 90
const iso = (d: Date) => d.toISOString().slice(0, 10)

const STATUS_ORDER: Record<ResultStatus, number> = { OK: 0, FORA_FAIXA: 1, RESTRITO: 2, SEM_COBERTURA: 3, VENCIDA: 4, NAO_APLICAVEL: 5, SEM_VERSAO: 6, ERRO: 7, SEM_TABELA: 8 }

/** Cotação: calcula todas as tabelas que podem atender e guarda tudo o que foi usado para reproduzir depois. */
/** Claude para ler o print do orçamento: sempre o mais barato (Haiku), pedido do usuário em 30/11/2026. */
const PARTS_CLAUDE_MODEL = 'claude-haiku-5-5'

@Injectable()
export class CotacaoService {
  private readonly logger = new Logger(CotacaoService.name)

  /**
   * Etapa da cotação com tempo medido: passa de 3 s, fica no log (com a etapa); passa do limite, a cotação para com
   * uma mensagem clara em vez de deixar a tela pensando até o servidor cortar (5 minutos).
   */
  private async step<T>(label: string, work: Promise<T>, limitMs = 60_000): Promise<T> {
    const start = Date.now()
    let timer: NodeJS.Timeout | undefined
    try {
      return await Promise.race([
        work,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new BadRequestException(`A cotação demorou demais na etapa "${label}". Tente de novo em instantes; se continuar, avise o suporte.`)), limitMs)
        }),
      ])
    } finally {
      if (timer) clearTimeout(timer)
      const ms = Date.now() - start
      if (ms > 3_000) this.logger.warn(`Cotação: etapa "${label}" levou ${Math.round(ms / 100) / 10} s`)
    }
  }

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
    private readonly online: IntegracoesService,
    private readonly tcar: TcarService,
  ) {}

  /** Campanhas de frete da empresa. A configuração devolve um objeto ({...padrão, ...valor}): a lista sai dos valores. */
  /**
   * Produto pelo SKU (catálogo da Magazord copiado no CRM): peso e medidas por unidade para a cotação. Sem o SKU exato,
   * devolve até 8 parecidos (código, SKU ou nome) para escolher.
   */
  async productBySku(user: AuthUser, raw: string) {
    assertCan(user, 'fretes_cotacao', 'create')
    const sku = cleanSku(raw)
    if (sku.length < 2) throw new BadRequestException('Digite o SKU do produto.')
    const select = { externalId: true, code: true, name: true, price: true, weightKg: true, heightCm: true, widthCm: true, lengthCm: true, measuresAt: true } as const
    const num = (d: Prisma.Decimal | null) => (d === null ? null : Number(d))
    const view = (r: Prisma.StoreProductGetPayload<{ select: typeof select }>) => skuVolume({ ...r, price: num(r.price), weightKg: num(r.weightKg), heightCm: num(r.heightCm), widthCm: num(r.widthCm), lengthCm: num(r.lengthCm) })
    const exact = await this.prisma.storeProduct.findFirst({
      where: { tenantId: user.tenantId, active: true, OR: [{ externalId: { equals: sku, mode: 'insensitive' } }, { code: { equals: sku, mode: 'insensitive' } }] },
      select,
      orderBy: { updatedAt: 'desc' },
    })
    if (exact) return { product: view(exact), options: [] }
    const like = await this.prisma.storeProduct.findMany({
      where: { tenantId: user.tenantId, active: true, OR: [{ externalId: { contains: sku, mode: 'insensitive' } }, { code: { contains: sku, mode: 'insensitive' } }, { name: { contains: sku, mode: 'insensitive' } }] },
      select,
      orderBy: { name: 'asc' },
      take: 8,
    })
    return { product: null, options: like.map(view) }
  }

  /** Caixas de embalagem cadastradas (para sugerir a caixa na cotação). */
  /**
   * Print do orçamento: o Gemini (gratuito) lê os itens; o peso e as medidas vêm do cadastro da Magazord pelo SKU e, só
   * para o que não estiver lá completo, do próprio Gemini (sem a pesquisa do Google). Volta a lista para a tela montar os volumes (editáveis); nada é salvo.
   */
  /** Leituras de print em andamento (em memória, 15 min): a tela consulta o andamento, sem esperar o pedido inteiro. */
  private readonly partsJobs = new Map<string, { tenantId: string; userId: string; at: number; step: string; result?: unknown; error?: string }>()

  async partsFromImage(user: AuthUser, file: { buffer: Buffer; size: number } | undefined, provider: 'claude' | 'gemini' = 'claude') {
    assertCan(user, 'fretes_cotacao', 'create')
    if (!file?.buffer?.length) throw new BadRequestException('Envie o print do orçamento (imagem).')
    if (file.size > 8 * 1024 * 1024) throw new BadRequestException('Imagem maior que 8 MB.')
    const mime = imageMime(file.buffer)
    if (!mime) throw new BadRequestException('Envie uma imagem PNG, JPG ou WEBP (o print do orçamento).')
    const read = async (enc: string | null | undefined) => {
      try {
        return enc ? decrypt(enc) : null
      } catch {
        return null
      }
    }
    // Claude (pago, chave da Anthropic) ou Gemini (gratuito), conforme a escolha na tela.
    const apiKey =
      provider === 'claude'
        ? await read((await this.settings.get<{ enc?: string }>(user.tenantId, SECRET_KEY('claude'), {})).enc)
        : ((await read((await this.settings.get<{ enc?: string }>(user.tenantId, SECRET_KEY('gemini'), {})).enc)) ?? (await read((await this.settings.get<{ apiKeyEnc?: string | null }>(user.tenantId, 'email_ia', {})).apiKeyEnc)))
    if (!apiKey)
      throw new BadRequestException(
        provider === 'claude'
          ? 'Cadastre a chave da Anthropic (Claude) em Marketplaces › Assistente ML › Configurações, ou escolha o Gemini (gratuito).'
          : 'Cadastre a chave do Gemini (gratuita) em Marketplaces › Assistente ML › Configurações, ou escolha o Claude.',
      )
    const now = Date.now()
    for (const [k, j] of this.partsJobs) if (now - j.at > 15 * 60_000) this.partsJobs.delete(k)
    const id = randomUUID()
    const job: { tenantId: string; userId: string; at: number; step: string; result?: unknown; error?: string } = { tenantId: user.tenantId, userId: user.id, at: now, step: `Lendo o print com o ${provider === 'claude' ? 'Claude' : 'Gemini'}…` }
    this.partsJobs.set(id, job)
    const key = apiKey
    void this.runPartsJob(user.tenantId, provider, key, mime, file.buffer, job).then(
      (r) => {
        job.result = r
      },
      (e: unknown) => {
        job.error = (e as Error).message || 'Erro ao ler o orçamento.'
        this.logger.warn(`Leitura do orçamento: ${job.error}`)
      },
    )
    return { id, step: job.step }
  }

  /** Andamento da leitura do print (a tela consulta a cada 2 segundos). */
  partsJob(user: AuthUser, id: string) {
    assertCan(user, 'fretes_cotacao', 'create')
    const job = this.partsJobs.get(id)
    if (!job || job.tenantId !== user.tenantId || job.userId !== user.id) throw new NotFoundException('Leitura não encontrada (expirou). Envie o print de novo.')
    if (job.error) return { done: true, error: job.error }
    if (job.result) return { done: true, result: job.result }
    return { done: false, step: job.step, seconds: Math.round((Date.now() - job.at) / 1000) }
  }

  private async runPartsJob(tenantId: string, provider: 'claude' | 'gemini', apiKey: string, mime: string, buffer: Buffer, job: { step: string }) {
    // Tudo em até 3 minutos: leitura em até 60 s por modelo, medidas com o que sobrar.
    const deadline = Date.now() + 3 * 60_000
    const name = provider === 'claude' ? 'Claude' : 'Gemini'
    const ask = (prompt: string, images: { mime: string; data: string }[] = []) =>
      provider === 'claude' ? claudeVision(apiKey, PARTS_CLAUDE_MODEL, prompt, images) : geminiGrounded(apiKey, [...GEMINI_MODELS], prompt, images, { search: false, timeoutMs: 60_000, maxTries: 6, deadline })
    // 1) A IA só lê o print (sem pesquisa): itens e cabeçalho.
    const r = await ask(PARTS_READ_PROMPT, [{ mime, data: buffer.toString('base64') }])
    let read: PartFromImage[]
    try {
      read = parsePartsAi(r.text)
    } catch (e) {
      throw new Error((e as Error).message)
    }
    job.step = `Buscando ${read.length} peça(s) na Magazord pelo SKU…`
    // 2) Cada código no cadastro da Magazord pelo SKU (ou pelo código do produto), sem diferenciar traço, ponto e espaço.
    const keys = [...new Set(read.flatMap(partKeys))]
    const likes = keys.filter((k) => k.length >= 5).map((k) => `%${k}%`)
    const norm = (col: string) => Prisma.raw(`regexp_replace(regexp_replace(lower("${col}"), '[^a-z0-9]', '', 'g'), '^0+', '')`)
    const catalog = keys.length
      ? (
          await this.prisma.$queryRaw<{ externalId: string; code: string; name: string; weightKg: Prisma.Decimal | null; lengthCm: Prisma.Decimal | null; widthCm: Prisma.Decimal | null; heightCm: Prisma.Decimal | null }[]>`
            SELECT "externalId", "code", "name", "weightKg", "lengthCm", "widthCm", "heightCm" FROM "store_products"
            WHERE "tenantId" = ${tenantId}::uuid AND "active"
              AND (${norm('externalId')} = ANY(${keys}) OR ${norm('code')} = ANY(${keys})${likes.length ? Prisma.sql` OR ${norm('name')} LIKE ANY(${likes})` : Prisma.empty})
            ORDER BY "updatedAt" DESC LIMIT 300`
        ).map((p) => {
          const n = (d: Prisma.Decimal | null) => (d === null ? null : Number(d))
          return { sku: p.externalId, code: p.code, name: p.name, weight: n(p.weightKg), length: n(p.lengthCm), width: n(p.widthCm), height: n(p.heightCm) }
        })
      : []
    // 2b) Peso bruto do cadastro da Tcar (ERP) pelo código do orçamento ou pela referência: mais certo que a IA.
    const erp = keys.length
      ? (
          await this.prisma.$queryRaw<{ code: string; refs: string[]; grossWeight: Prisma.Decimal | null }[]>`
            SELECT "code", "refs", "grossWeight" FROM "tcar_products"
            WHERE "tenantId" = ${tenantId}::uuid AND "grossWeight" > 0
              AND (${norm('code')} = ANY(${keys}) OR EXISTS (SELECT 1 FROM unnest("refs") r WHERE regexp_replace(regexp_replace(lower(r), '[^a-z0-9]', '', 'g'), '^0+', '') = ANY(${keys})))
            LIMIT 300`
        ).map((e) => ({ code: e.code, refs: e.refs ?? [], weight: Number(e.grossWeight) }))
      : []
    const missing = read.filter((i) => {
      const c = catalogFor(i, catalog)
      return !c || !completeMeasures(c)
    })
    // 2c) Peças do mesmo tipo na Magazord (ex.: "roda guia"), com peso: referência para a IA e conferência do peso dela.
    const types = [...new Set(missing.map((i) => partTypeWords(i.descricao).join(' ')).filter((t) => t.includes(' ') || t.length >= 4))].slice(0, 30)
    const fold = Prisma.raw(`translate(lower("name"), 'áàâãäéèêëíìîïóòôõöúùûüç', 'aaaaaeeeeiiiiooooouuuuc')`)
    const similarPool: SimilarPart[] = types.length
      ? (
          await this.prisma.$queryRaw<{ externalId: string; name: string; weightKg: Prisma.Decimal; lengthCm: Prisma.Decimal | null; widthCm: Prisma.Decimal | null; heightCm: Prisma.Decimal | null }[]>`
            SELECT "externalId", "name", "weightKg", "lengthCm", "widthCm", "heightCm" FROM "store_products"
            WHERE "tenantId" = ${tenantId}::uuid AND "active" AND "weightKg" > 0
              AND ${fold} LIKE ANY(${types.map((t) => `%${t.split(' ').join('%')}%`)})
            ORDER BY "updatedAt" DESC LIMIT 600`
        ).map((p) => {
          const n = (d: Prisma.Decimal | null) => (d === null ? null : Number(d))
          return { sku: p.externalId, name: p.name, weight: Number(p.weightKg), length: n(p.lengthCm), width: n(p.widthCm), height: n(p.heightCm) }
        })
      : []
    const similarOf = (desc: string) => similarParts(desc, similarPool)
    // 3) Só o que não está completo na Magazord: o Gemini informa pelo próprio conhecimento (sem a pesquisa do Google, lenta).
    let web: PartFromImage[] = []
    const sources: string[] = []
    let warning: string | null = null
    if (missing.length) {
      job.step = `Buscando no ${name} as medidas de ${missing.length} peça(s) que não estão completas na Magazord…`
      try {
        const w = await ask(partsSearchPrompt(missing.map((i) => ({ ...i, parecidas: similarOf(i.descricao) }))))
        web = parsePartsAi(w.text)
      } catch (e) {
        warning = `O ${name} não informou as medidas das peças fora da Magazord (${(e as Error).message}). Preencha as medidas delas na mão.`
      }
    }
    // Peso da IA muito longe do das peças parecidas da Magazord (mais do dobro ou menos da metade): vale o cadastro.
    const items = mergePartSources(read, catalog, web, erp).map((i) => checkAgainstSimilar(i, similarOf(i.descricao)))
    // 4) Sugestão de embalagem (peso com faixa, caixas cadastradas ou palete, volumes, peso cubado × real).
    let packing: PackingAdvice | null = null
    if (items.length && Date.now() < deadline - 20_000) {
      job.step = `Montando a sugestão de embalagem com as caixas cadastradas…`
      try {
        const boxes = (await this.boxes(tenantId)).filter((b) => b.active)
        packing = parsePacking((await ask(packingPrompt(items.map((i) => ({ descricao: i.descricao, referencia: i.referencia, quantidade: i.quantidade, comprimento: i.comprimento, largura: i.largura, altura: i.altura, peso: i.peso, origem: i.origem ?? 'ESTIMADO' })), boxes))).text)
      } catch (e) {
        this.logger.warn(`Sugestão de embalagem: ${(e as Error).message}`)
      }
    }
    return { header: parseQuoteHeader(r.text), items, sources, model: r.model, provider, warning, fromCatalog: items.filter((i) => i.origem === 'MAGAZORD').length, corrected: items.filter((i) => i.origem === 'PARECIDA').length, packing }
  }

  async boxes(tenantId: string): Promise<FreightBox[]> {
    // O settings.get mistura com o padrão como objeto: a lista volta com as posições como chaves.
    const raw = await this.settings.get<Record<string, unknown>>(tenantId, BOXES_KEY, {})
    return cleanBoxes(Array.isArray(raw) ? raw : Object.values(raw), () => randomUUID())
  }

  async saveBoxes(user: AuthUser, raw: unknown, ctx: RequestCtx) {
    assertCan(user, 'fretes_tabelas', 'edit')
    const list = cleanBoxes(raw, () => randomUUID())
    await this.settings.set(user.tenantId, BOXES_KEY, list)
    await this.audit.byUser(user, ctx, 'frete.caixas.alteradas', 'settings', BOXES_KEY, { caixas: list.map((b) => `${b.name} ${b.length}x${b.width}x${b.height}`) })
    return list
  }

  /** Menor caixa cadastrada em que os itens da cotação cabem. */
  async suggestBox(user: AuthUser, items: PackItem[]) {
    assertCan(user, 'fretes_cotacao', 'create')
    // Só as medidas escolhem a caixa: o peso máximo não limita (saiu da tela; valores antigos ficam sem efeito).
    return suggestBox(items, (await this.boxes(user.tenantId)).map((b) => ({ ...b, maxWeight: null })))
  }

  // ---------- Tabela conferida (controle interno) ----------

  /** Tabelas conferidas com a transportadora que ainda valem (mesma versão publicada, mesma vigência, não vencida). */
  async checkedTables(user: AuthUser) {
    if (!(['fretes_cotacao', 'fretes_tabelas'] as const).some((m) => can(user.permissions, user.role.isSystem, m, 'view'))) throw new ForbiddenException('Você não tem permissão para esta ação.')
    const all = await this.settings.get<Record<string, CheckedTable>>(user.tenantId, CHECKED_KEY, {})
    const ids = Object.keys(all).filter((k) => /^[0-9a-f-]{36}$/i.test(k))
    if (!ids.length) return {}
    const tables = await this.prisma.freightTable.findMany({ where: { tenantId: user.tenantId, id: { in: ids } }, select: { id: true, publishedVersionId: true, validFrom: true, validTo: true } })
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })
    const out: Record<string, CheckedTable> = {}
    for (const t of tables) {
      const c = all[t.id]
      const from = t.validFrom.toISOString().slice(0, 10), to = t.validTo.toISOString().slice(0, 10)
      if (!c || to < today) continue
      if (c.versionId && c.versionId !== t.publishedVersionId) continue
      if (c.versionId && (c.from !== from || c.until !== to)) continue
      out[t.id] = c
    }
    return out
  }

  /** Marca (ou desmarca) a tabela como conferida e liberada conforme o contrato, para a vigência e a versão publicada atuais. */
  async setCheckedTable(user: AuthUser, d: { tableId: string; note?: string | null; remove?: boolean }, ctx: RequestCtx) {
    assertCan(user, 'fretes_tabelas', 'edit')
    const t = await this.prisma.freightTable.findFirst({ where: { id: d.tableId, tenantId: user.tenantId }, select: { id: true, name: true, publishedVersionId: true, validFrom: true, validTo: true, carrier: { select: { name: true } } } })
    if (!t) throw new NotFoundException('Tabela não encontrada.')
    const all = await this.settings.get<Record<string, CheckedTable>>(user.tenantId, CHECKED_KEY, {})
    const label = `${t.carrier.name} · ${t.name}`.slice(0, 160)
    if (d.remove) delete all[t.id]
    else {
      if (!t.publishedVersionId) throw new BadRequestException('Publique uma versão da tabela antes de marcar como conferida.')
      all[t.id] = { label, by: user.name.slice(0, 120), at: new Date().toISOString(), from: t.validFrom.toISOString().slice(0, 10), until: t.validTo.toISOString().slice(0, 10), versionId: t.publishedVersionId, note: d.note?.trim().slice(0, 300) || null }
    }
    // Só ficam as chaves de tabelas (as antigas, da cotação online, saem).
    for (const k of Object.keys(all)) if (!/^[0-9a-f-]{36}$/i.test(k)) delete all[k]
    await this.settings.set(user.tenantId, CHECKED_KEY, all)
    await this.audit.byUser(user, ctx, d.remove ? 'frete.tabela_conferida_removida' : 'frete.tabela_conferida', 'freight_table', t.id, { tabela: label, vigencia: d.remove ? null : `${t.validFrom.toISOString().slice(0, 10)} a ${t.validTo.toISOString().slice(0, 10)}` })
    return this.checkedTables(user)
  }

  async campaigns(tenantId: string): Promise<FreightCampaign[]> {
    const raw = await this.settings.get<Record<string, unknown>>(tenantId, CAMPAIGNS_KEY, {})
    return cleanCampaigns(Array.isArray(raw) ? raw : Object.values(raw), () => randomUUID())
  }

  async saveCampaigns(user: AuthUser, raw: unknown, ctx: RequestCtx) {
    assertCan(user, 'fretes_tabelas', 'edit')
    const list = cleanCampaigns(raw, () => randomUUID())
    await this.settings.set(user.tenantId, CAMPAIGNS_KEY, list)
    await this.audit.byUser(user, ctx, 'frete.campanhas.alteradas', 'settings', CAMPAIGNS_KEY, { campanhas: list.map((c) => ({ nome: c.name, ativa: c.active, tipo: c.mode, valor: c.value, ufs: c.ufs, cidades: c.cities.length, transportadoras: c.carrierIds.length })) })
    return list
  }

  /** Redespacho (Logística e Fretes › Campanhas): os endereços do Centro Logístico e as opções do 1º trecho. */
  async redispatches(tenantId: string): Promise<RedispatchConfig> {
    return cleanRedispatches(await this.settings.get<object>(tenantId, REDISPATCH_KEY, { hubs: [], list: [] }), () => randomUUID())
  }

  /** Para a tela: a configuração e as tabelas de redespacho (para escolher de qual endereço cada uma sai). */
  async redispatchView(tenantId: string) {
    const [cfg, tables] = await Promise.all([
      this.redispatches(tenantId),
      this.prisma.freightTable.findMany({ where: { tenantId, redispatch: true, status: { not: 'RASCUNHO' } }, select: { id: true, name: true, status: true, carrier: { select: { name: true } } }, orderBy: { name: 'asc' } }),
    ])
    return { ...cfg, tables: tables.map((t) => ({ id: t.id, name: t.name, carrierName: t.carrier.name, active: t.status === 'ATIVA' })) }
  }

  async saveRedispatches(user: AuthUser, raw: unknown, ctx: RequestCtx) {
    assertCan(user, 'fretes_tabelas', 'edit')
    const cfg = cleanRedispatches(raw, () => randomUUID())
    if (cfg.list.length && !cfg.hubs.length) throw new BadRequestException('Informe a cidade, a UF e o CEP de pelo menos um endereço do Centro Logístico.')
    await this.settings.set(user.tenantId, REDISPATCH_KEY, cfg)
    await this.audit.byUser(user, ctx, 'frete.redespachos.alterados', 'settings', REDISPATCH_KEY, { centros: cfg.hubs.map((h) => ({ nome: h.name, cidade: `${h.city}/${h.uf}`, cep: h.zip, ativo: h.active, tabelas: h.tableIds.length })), opcoes: cfg.list.map((a) => ({ nome: a.name, ativo: a.active, centro: cfg.hubs.find((h) => h.id === a.hubId)?.name ?? null, percentual: a.percent, minimo: a.minValue, ufs: a.ufs })) })
    return cfg
  }

  /**
   * Opções de redespacho da cotação: cada transportadora do 1º trecho (campanha: % da nota com frete mínimo, até o
   * Centro Logístico) somada a cada tabela de redespacho que atende o destino (2º trecho, saindo do Centro Logístico).
   * O prazo é a soma dos dois.
   */
  private async redispatchResults(user: Pick<AuthUser, 'tenantId'>, d: QuoteInput, p: { unit: { id: string }; destUf: string | null; destCity: string | null; quoteDate: Date }, allowExpired: boolean): Promise<QuoteResult[]> {
    const cfg = await this.redispatches(user.tenantId)
    const hubs = hubsFor(cfg)
    if (!hubs.length) return []
    const sib = await this.siblingUnits(user.tenantId, p.unit.id)
    const list = cfg.list.filter((a) => hubs.some((h) => h.id === a.hubId) && redispatchApplies(a, sib, p.destUf, p.destCity))
    if (!list.length) return []
    // 2º trecho: as tabelas de redespacho de cada endereço usado, com a origem no CEP dele (uma conta por endereço).
    const leg2By = new Map<string, QuoteResult[]>()
    for (const h of hubs.filter((x) => list.some((a) => a.hubId === x.id))) {
      leg2By.set(
        h.id,
        await this.compute(user, { ...d, originZip: h.zip, redispatch: false }, allowExpired, { redispatch: true, tableIds: h.tableIds })
          .then((r) => r.results.filter((x) => x.status === 'OK' && x.total !== null && x.tableId))
          .catch(() => [] as QuoteResult[]),
      )
    }
    const carriers = await this.prisma.freightCarrier.findMany({ where: { tenantId: user.tenantId, kind: 'TRANSPORTADORA' }, select: { id: true, name: true, quoteName: true } })
    const names = new Map(carriers.map((c) => [c.id, c.quoteName || c.name]))
    // 1º trecho pela cotação da transportadora (tabela, API ou SSW) até o CEP de cada endereço: uma cotação por endereço.
    const leg1By = new Map<string, QuoteResult[]>()
    for (const h of hubs.filter((x) => list.some((a) => a.hubId === x.id && a.pricing === 'COTACAO'))) {
      leg1By.set(
        h.id,
        await this.compute(user, { ...d, destZip: h.zip, destCity: h.city, destUf: h.uf, customerDoc: null, customerName: null, personType: 'PJ', redispatch: false }, allowExpired)
          .then((r) => r.results.filter((x) => x.status === 'OK' && x.total !== null))
          .catch(() => [] as QuoteResult[]),
      )
    }
    const out: QuoteResult[] = []
    const money = (v: number) => `R$ ${v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
    const none = (a: { leg1CarrierId: string }, name: string, quoteName: string, reason: string): QuoteResult => ({
      tableId: null, tableName: name, quoteName, carrierId: a.leg1CarrierId, carrierName: quoteName,
      versionId: null, versionNumber: null, status: 'SEM_COBERTURA', reason,
      total: null, subtotal: null, icms: null, components: [], weights: null, deadlineDays: null, deliveryDate: null, validUntil: null, rule: null, warnings: [], expiredUsed: false,
    })
    for (const a of list) {
      const hub = hubs.find((h) => h.id === a.hubId)!
      const leg2 = leg2By.get(hub.id) ?? []
      const leg1Name = names.get(a.leg1CarrierId) ?? 'Transportadora do 1º trecho'
      let l1: number
      let l1Label: string
      let l1Days = a.leg1Days
      if (a.pricing === 'COTACAO') {
        // A mais barata da transportadora até o centro: tabela do CRM ou cotação online (API/SSW) dela.
        const own = (leg1By.get(hub.id) ?? []).filter((r) => (r.carrierId || carrierIdByName(carriers, r.carrierName)) === a.leg1CarrierId).sort((x, y) => x.total! - y.total!)[0]
        if (!own) {
          out.push(none(a, `Redespacho pelo ${hub.name}`, `${leg1Name} + redespacho`, `${leg1Name} não cotou até o ${hub.name} (CEP ${hub.zip}): sem tabela ativa, API ou SSW que atenda esse CEP.`))
          continue
        }
        l1 = own.total!
        l1Days = own.deadlineDays ?? a.leg1Days
        l1Label = `1º trecho: ${leg1Name} até o ${hub.name} pela ${own.online ? `cotação online (${own.tableName ?? 'API'})` : `tabela ${own.tableName ?? ''}`.trim()}`
      } else {
        l1 = leg1Value(a, d.cargoValue)
        const pct = `${a.percent.toLocaleString('pt-BR', { maximumFractionDigits: 4 })}%`
        l1Label = `1º trecho: ${leg1Name} até o ${hub.name} (${pct} da nota${a.minValue !== null ? `, mínimo ${money(a.minValue)}` : ''}${a.minValue !== null && l1 === a.minValue ? ': cobrado o mínimo' : ''})`
      }
      if (!leg2.length) {
        out.push(none(a, `Redespacho pelo ${hub.name}`, `${leg1Name} + redespacho (${hub.name})`, `Nenhuma transportadora de redespacho atende este destino saindo do ${hub.name} (tabela de redespacho ativa e vigente).`))
        continue
      }
      for (const r of leg2) {
        const total = Math.round((l1 + r.total!) * 100) / 100
        const deadline = l1Days !== null && r.deadlineDays !== null ? l1Days + r.deadlineDays : null
        out.push({
          ...r,
          tableId: comboId(a.id, r.tableId!, (x) => createHash('md5').update(x).digest('hex')),
          tableName: `Redespacho pelo ${hub.name}: ${r.tableName ?? ''}`.trim(),
          quoteName: `${leg1Name} + ${r.quoteName}`,
          carrierName: `${r.carrierName} (redespacho pelo ${hub.name})`,
          total,
          subtotal: total,
          components: [
            { code: 'REDESP_T1', name: l1Label, cteName: null, value: l1, inTax: false, formula: '', skipped: false, missing: [] },
            ...r.components.map((c) => ({ ...c, name: `2º trecho: ${c.name}` })),
          ],
          deadlineDays: deadline,
          deliveryDate: deadline !== null ? iso(addBusinessDays(p.quoteDate, deadline)) : null,
          warnings: [
            `Redespacho: ${leg1Name} leva até o ${hub.name} (${hub.city}/${hub.uf}) e ${r.carrierName} leva até o destino pela tabela de redespacho. Vêm dois CT-es, um de cada transportadora.`,
            ...(l1Days === null ? ['Prazo do 1º trecho não cadastrado: o prazo mostrado é só o do redespacho.'] : []),
            ...(a.notes ? [a.notes] : []),
            ...r.warnings.map((w) => `2º trecho: ${w}`),
          ],
          campaign: null,
          redispatch: {
            agreementId: a.id,
            hub: hub.name,
            leg1: { carrierId: a.leg1CarrierId, carrierName: leg1Name, pricing: a.pricing, percent: a.percent, minValue: a.minValue, total: l1, deadlineDays: l1Days },
            leg2: { carrierId: r.carrierId, carrierName: r.carrierName, tableId: r.tableId, tableName: r.tableName, versionId: r.versionId, total: r.total, deadlineDays: r.deadlineDays },
          },
        })
      }
    }
    return out
  }

  /** Alíquotas internas de ICMS por UF cadastradas pela empresa (frete dentro do mesmo estado). */
  icmsRates(tenantId: string) {
    return this.settings.get<IcmsTable>(tenantId, ICMS_KEY, DEFAULT_ICMS)
  }

  async saveIcmsRates(user: AuthUser, rates: Record<string, number | null>, ctx: RequestCtx) {
    assertCan(user, 'fretes_filiais', 'edit')
    if (allowedUnits(user, 'fretes_filiais')) throw new ForbiddenException('Só quem tem acesso a todas as filiais altera as alíquotas.')
    const internas: Record<string, number> = {}
    for (const [uf, v] of Object.entries(rates)) {
      const u = normalizeUf(uf)
      if (!u) throw new BadRequestException(`UF inválida: ${uf}.`)
      if (v === null || v === undefined) continue
      if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v >= 100) throw new BadRequestException(`Alíquota de ${u} inválida.`)
      internas[u] = v
    }
    const before = await this.icmsRates(user.tenantId)
    const origem = Object.fromEntries(
      Object.entries(internas).map(([uf, v]) => [uf, before.internas[uf] === v && before.origem?.[uf] ? before.origem[uf]! : { fonte: 'manual' as const, data: new Date().toISOString().slice(0, 10) }]),
    )
    await this.settings.set<IcmsTable>(user.tenantId, ICMS_KEY, { internas, origem })
    await this.audit.byUser(user, ctx, 'frete.icms.alterado', 'tenant_setting', ICMS_KEY, { antes: before.internas, depois: internas })
    return { internas, origem }
  }

  /**
   * Atualiza as alíquotas internas pelos XMLs de CT-e: cada frete dentro do mesmo estado com ICMS tributado vira a
   * alíquota daquela UF (vale o CT-e mais recente).
   */
  async learnIcmsFromCtes(user: AuthUser, files: Express.Multer.File[], ctx: RequestCtx) {
    assertCan(user, 'fretes_filiais', 'edit')
    if (allowedUnits(user, 'fretes_filiais')) throw new ForbiddenException('Só quem tem acesso a todas as filiais altera as alíquotas.')
    if (!files?.length) throw new BadRequestException('Envie os arquivos XML dos CT-es.')
    const ignored: { file: string; reason: string }[] = []
    const learnings: Extract<RateLearning, { ok: true }>[] = []
    for (const f of files.slice(0, 200)) {
      const name = cleanText(f.originalname, 120)
      let learned: RateLearning
      try {
        learned = internalRateFrom(parseCteXml(f.buffer.toString('utf8')))
      } catch (e) {
        ignored.push({ file: name, reason: (e as Error).message })
        continue
      }
      if (!learned.ok) ignored.push({ file: name, reason: learned.reason })
      else learnings.push(learned)
    }
    const r = await this.applyIcmsLearnings(user, learnings, ctx)
    return { read: files.length, ...r, ignored }
  }

  /**
   * Grava as alíquotas internas aprendidas dos CT-es (vale o mais recente de cada UF). Chamado pelo botão da tela e
   * pela importação de CT-e (automático, sem exigir a permissão de Filiais); fica na auditoria com a chave do CT-e.
   */
  async applyIcmsLearnings(user: AuthUser, learnings: Extract<RateLearning, { ok: true }>[], ctx: RequestCtx, automatic = false) {
    const best = new Map<string, Extract<RateLearning, { ok: true }>>()
    for (const l of learnings) {
      const cur = best.get(l.uf)
      if (!cur || (l.issuedAt ?? '') > (cur.issuedAt ?? '')) best.set(l.uf, l)
    }
    const table = await this.icmsRates(user.tenantId)
    const internas = { ...table.internas }
    const origem = { ...(table.origem ?? {}) }
    const updated: { uf: string; from: number | null; to: number; cte: string | null }[] = []
    for (const [uf, l] of best) {
      // Na importação automática, um CT-e mais antigo que o já usado não volta a alíquota.
      const prev = origem[uf]
      if (automatic && prev?.fonte === 'cte' && prev.data && l.issuedAt && l.issuedAt.slice(0, 10) < prev.data) continue
      if (internas[uf] !== l.rate) updated.push({ uf, from: internas[uf] ?? null, to: l.rate, cte: l.key })
      internas[uf] = l.rate
      origem[uf] = { fonte: 'cte', cte: l.key, data: l.issuedAt?.slice(0, 10) ?? null, nota: l.note }
    }
    if (best.size) {
      await this.settings.set<IcmsTable>(user.tenantId, ICMS_KEY, { internas, origem })
      if (updated.length || !automatic) await this.audit.byUser(user, ctx, 'frete.icms.aprendido_cte', 'tenant_setting', ICMS_KEY, { automatico: automatic, alteradas: updated, ctes: [...best.values()].map((l) => ({ uf: l.uf, aliquota: l.rate, chave: l.key })) })
    }
    return { used: [...best.values()].map((l) => ({ uf: l.uf, rate: l.rate, cte: l.key, note: l.note })), updated, internas, origem }
  }

  /** Cidade e UF do CEP: cache local; senão ViaCEP (serviço público). Sem resposta, a UF sai da faixa oficial de CEPs. */
  async cep(raw: string) {
    const cep = normalizeCep(raw)
    if (!cep) throw new BadRequestException('CEP inválido.')
    const cached = await this.prisma.freightCep.findUnique({ where: { cep } })
    if (cached && Date.now() - cached.fetchedAt.getTime() < CEP_CACHE_DAYS * 86_400_000) {
      return { cep, city: cached.city, uf: cached.uf ?? ufByCep(cep), district: cached.district, street: cached.street, found: cached.found, source: 'cache' as const }
    }
    try {
      const res = await fetch(`https://viacep.com.br/ws/${cep}/json/`, { signal: AbortSignal.timeout(4000), headers: { Accept: 'application/json' } })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const j = (await res.json()) as { erro?: boolean | string; localidade?: string; uf?: string; bairro?: string; logradouro?: string }
      const found = !j.erro
      const data = {
        city: found ? cleanText(j.localidade, 120) || null : null,
        uf: found ? normalizeUf(j.uf) : null,
        district: found ? cleanText(j.bairro, 120) || null : null,
        street: found ? cleanText(j.logradouro, 200) || null : null,
        found,
        fetchedAt: new Date(),
      }
      await this.prisma.freightCep.upsert({ where: { cep }, create: { cep, ...data }, update: data })
      return { cep, ...data, uf: data.uf ?? ufByCep(cep), source: 'viacep' as const }
    } catch (err) {
      this.logger.warn(`Consulta de CEP ${cep} sem resposta: ${(err as Error).message}`)
      return { cep, city: cached?.city ?? null, uf: cached?.uf ?? ufByCep(cep), district: null, street: null, found: !!cached?.found, source: 'faixa' as const }
    }
  }

  private async prepare(user: Pick<AuthUser, 'tenantId'>, d: QuoteInput, simulation = false) {
    const unit = await this.prisma.unit.findFirst({ where: { id: d.unitId, tenantId: user.tenantId } })
    if (!unit) throw new BadRequestException('Filial de origem inválida.')
    // Compra: a mercadoria sai do fornecedor (CEP de origem, obrigatório) e chega na filial. A UF de origem (ICMS
    // interno ou interestadual) passa a ser a do fornecedor.
    const purchase = d.operation === 'COMPRA'
    if (purchase && !simulation && !normalizeCep(d.originZip)) throw new BadRequestException('Na cotação de compra, informe o CEP do fornecedor (de onde sai a mercadoria).')
    const originZip = normalizeCep(d.originZip || unit.zip)
    if (!originZip && !simulation) throw new BadRequestException(`Informe o CEP de origem (ou cadastre o CEP de expedição da filial ${unit.name}).`)
    const originUf = purchase && originZip && originZip !== normalizeCep(unit.zip) ? ((await this.cep(originZip)).uf ?? unit.state) : unit.state
    const destZip = normalizeCep(d.destZip)
    if (!destZip) throw new BadRequestException('CEP de destino inválido.')
    let destCity = cleanText(d.destCity, 120) || null
    let destUf = d.destUf ? normalizeUf(d.destUf) : null
    if (!destCity || !destUf) {
      const info = await this.cep(destZip)
      destCity ??= info.city
      destUf ??= info.uf
    }
    if (!(d.cargoValue >= 0) || d.cargoValue > 100_000_000) throw new BadRequestException('Valor da mercadoria inválido.')
    let m: Measures
    try {
      m = measure((d.volumes ?? []).slice(0, 200), d.weight)
    } catch (e) {
      throw new BadRequestException((e as Error).message)
    }
    if (!(m.realWeight > 0)) throw new BadRequestException('Informe o peso (total ou por volume).')
    const doc = (d.customerDoc ?? '').replace(/\D/g, '') || null
    if (doc && !(doc.length === 11 ? validCpf(doc) : doc.length === 14 ? validCnpj(doc) : false)) throw new BadRequestException('CPF/CNPJ do destinatário inválido.')
    const quoteDate = d.quoteDate ? new Date(`${d.quoteDate}T00:00:00Z`) : todayUtc()
    if (Number.isNaN(quoteDate.getTime())) throw new BadRequestException('Data da cotação inválida.')
    const { internas } = await this.icmsRates(user.tenantId)
    if (purchase && doc && doc.length !== 14) throw new BadRequestException('Na cotação de compra, o fornecedor é sempre pessoa jurídica: informe o CNPJ (CPF não vale).')
    // Taxas por destinatário (TDA/TDE): na compra quem recebe é a própria filial.
    const recipientDoc = purchase ? unit.cnpj?.replace(/\D/g, '') || null : doc
    return { unit, originZip, originUf, purchase, recipientDoc, destZip, destCity, destUf, measures: m, doc, quoteDate, internalRates: internas }
  }

  /**
   * Avalia uma tabela. forceVersionId: reprodução de cotação antiga (usa exatamente aquela versão, mesmo substituída).
   */
  private async evaluate(
    t: Prisma.FreightTableGetPayload<{ include: { carrier: true } }>,
    p: Awaited<ReturnType<CotacaoService['prepare']>>,
    d: QuoteInput,
    opts: { allowExpired: boolean; forceVersionId?: string; fees?: ComponentDef[]; icmsRate?: number | null; versionAt?: string | null; notServed?: boolean },
  ): Promise<QuoteResult> {
    const base: QuoteResult = {
      modal: t.modal,
      tableId: t.id,
      tableName: t.name,
      quoteName: t.quoteName || t.carrier.quoteName || t.carrier.name,
      carrierId: t.carrierId,
      carrierName: t.carrier.name,
      pickups: pickupsOn(t.carrier.pickups, p.unit.id, p.quoteDate),
      pickupMode: t.carrier.pickupMode === 'DESPACHO' ? 'DESPACHO' : 'COLETA',
      versionId: null,
      versionNumber: null,
      status: 'OK',
      reason: null,
      total: null,
      subtotal: null,
      icms: null,
      components: [],
      weights: null,
      deadlineDays: null,
      deliveryDate: null,
      validUntil: iso(t.validTo),
      rule: null,
      warnings: [],
      expiredUsed: false,
    }
    const no = (status: ResultStatus, reason: string): QuoteResult => ({ ...base, status, reason })
    const forced = !!opts.forceVersionId
    if (!forced) {
      if (t.validFrom > p.quoteDate) return no('NAO_APLICAVEL', `Vigência começa em ${t.validFrom.toLocaleDateString('pt-BR', { timeZone: 'UTC' })}.`)
      if (t.validTo < p.quoteDate) {
        if (!opts.allowExpired) return no('VENCIDA', `Tabela vencida em ${t.validTo.toLocaleDateString('pt-BR', { timeZone: 'UTC' })}. Só entra com liberação justificada.`)
        base.expiredUsed = true
        base.warnings.push(`Tabela vencida em ${t.validTo.toLocaleDateString('pt-BR', { timeZone: 'UTC' })}, usada com liberação.`)
      }
      if (t.personType !== 'AMBOS' && t.personType !== d.personType) return no('NAO_APLICAVEL', `Tabela só para ${t.personType === 'PF' ? 'pessoa física' : 'pessoa jurídica'}.`)
      if (t.goodsTypes.length && d.goodsType && !t.goodsTypes.includes(d.goodsType)) return no('NAO_APLICAVEL', `Tabela não vale para o tipo de mercadoria ${d.goodsType}.`)
      // Faixa de peso por volume (ex.: até 70 kg cada): vale o volume mais pesado, não o total da carga.
      const perVol = t.weightPerVolume
      const w = perVol ? heaviestVolume(d.volumes, p.measures.realWeight, p.measures.quantity) : p.measures.realWeight
      const unit = perVol ? ' por volume' : ''
      if (t.weightMin !== null && w < Number(t.weightMin)) return no('NAO_APLICAVEL', `Peso${perVol ? ' do volume' : ''} abaixo do mínimo da tabela (${Number(t.weightMin)} kg${unit}).`)
      if (t.weightMax !== null && w > Number(t.weightMax)) return no('NAO_APLICAVEL', `Peso${perVol ? ' do volume mais pesado' : ''} acima do máximo da tabela (${Number(t.weightMax)} kg${unit}).`)
      if (t.valueMin !== null && d.cargoValue < Number(t.valueMin)) return no('NAO_APLICAVEL', `Valor abaixo do mínimo da tabela (R$ ${Number(t.valueMin).toFixed(2)}).`)
      if (t.valueMax !== null && d.cargoValue > Number(t.valueMax)) return no('NAO_APLICAVEL', `Valor acima do máximo da tabela (R$ ${Number(t.valueMax).toFixed(2)}).`)
    }
    // Transportadora marcada para cotar só a lista de cidades atendidas: destino fora da lista não entra.
    if (opts.notServed) return no('SEM_COBERTURA', `${p.destCity ?? 'Destino'}${p.destUf ? `/${p.destUf}` : ''} não está na lista de cidades atendidas da transportadora.`)
    const versionId = opts.forceVersionId ?? opts.versionAt ?? t.publishedVersionId
    if (!versionId) return no('SEM_VERSAO', 'Tabela sem versão publicada.')
    const v = await this.prisma.freightTableVersion.findUnique({ where: { id: versionId } })
    if (!v) return no('SEM_VERSAO', 'Versão da tabela não encontrada.')
    base.versionId = v.id
    base.versionNumber = v.number

    const zip = Number(p.destZip)
    const key = cityKey(p.destCity)
    // Três buscas, cada uma pelo seu índice (juntas num OR, o banco lia a tabela de regras inteira: minutos por cotação).
    // A cidade também pelas regras com CEP: a cidade pode ter trocado de CEP (faixa nova por rua).
    // Tempo de cada etapa: tabela que passa de 3 s fica no log (para achar a causa quando uma tabela estoura o limite).
    const t0 = Date.now()
    const found = await Promise.all([
      this.rulesByCep(v.id, zip),
      p.destUf ? this.prisma.freightRule.findMany({ where: { versionId: v.id, cepStart: null, uf: p.destUf }, take: 2000 }) : Promise.resolve([]),
      key ? this.prisma.freightRule.findMany({ where: { versionId: v.id, cityKey: key }, take: 2000 }) : Promise.resolve([]),
    ])
    const seen = new Set<string>()
    const rows = found.flat().filter((r) => !seen.has(r.id) && !!seen.add(r.id))
    const settings = settingsOf(v.settings)
    const m = p.measures
    const match = matchRule(rows.map(ruleFromRow), { zip, uf: p.destUf, city: p.destCity }, weights(m, settings).taxed)
    const took = Date.now() - t0
    if (took > 3000) this.logger.warn(`Cotação lenta: tabela "${t.name}" levou ${took} ms para achar a regra (${rows.length} regra(s) lidas, CEP ${formatCep(zip)}, cidade ${p.destCity ?? '?'}/${p.destUf ?? '?'}).`)
    if (!match.rule) return no('SEM_COBERTURA', `${match.reason} Destino: ${p.destCity ?? '?'}/${p.destUf ?? '?'}, CEP ${formatCep(zip)}.`)
    const r = match.rule
    const label = match.by === 'CEP' ? `CEP ${formatCep(r.cepStart)} a ${formatCep(r.cepEnd)}` : match.by === 'CIDADE' ? `${r.city}${r.uf ? `/${r.uf}` : ''}` : `UF ${r.uf}`
    base.rule = { id: r.id ?? null, by: match.by, label: `${label}, ${r.weightMin} a ${r.weightMax ?? '∞'} kg` }
    // Observação da transportadora para o destino (taxa por volume, dias de entrega): aparece para quem cota.
    const note = rows.find((x) => x.id === r.id)?.note
    if (note) base.warnings.push(`Observação da transportadora: ${note}`)
    if (r.restricted) return no('RESTRITO', `A transportadora marcou restrição de atendimento para este destino.${note ? ` ${note}` : ''}`)
    const fees = opts.fees ?? []
    if (fees.length) base.recipientFees = fees
    const sameState = !!p.originUf && !!p.destUf && p.originUf === p.destUf
    const res = calculate(componentsOf(v.components), settings, match, { cargoValue: d.cargoValue, totalValue: d.totalValue, personType: d.personType, measures: m, noInvoice: !!d.noInvoice, sameState, extraComponents: fees, originUf: p.originUf, destUf: p.destUf, internalRates: p.internalRates, quoteDate: p.quoteDate.toISOString().slice(0, 10), redispatch: isRedispatchCity(note, p.destCity), ...(opts.icmsRate !== undefined ? { forceIcmsRate: opts.icmsRate } : {}) })
    base.weights = res.weights
    base.components = res.components
    base.warnings.push(...res.warnings)
    if (!res.ok) return { ...base, status: match.exceeded ? 'FORA_FAIXA' : 'ERRO', reason: res.error }
    // Regra sem prazo (ex.: cidade com preço próprio na planilha, sem a coluna de prazo): vale o prazo da lista de
    // cidades atendidas da transportadora para o destino.
    let days = r.deadlineDays
    if (days === null && p.destUf && cityKey(p.destCity)) {
      const reg = await this.prisma.freightCarrierRegion.findFirst({ where: { carrierId: t.carrierId, uf: p.destUf, cityKey: cityKey(p.destCity)!, deadlineDays: { not: null } }, select: { deadlineDays: true }, orderBy: { deadlineDays: 'asc' } })
      days = reg?.deadlineDays ?? null
    }
    const deadline = days === null ? null : days + (t.dispatchDays ?? 0)
    return {
      ...base,
      total: res.total,
      subtotal: res.subtotal,
      icms: res.icms,
      deadlineDays: deadline,
      deliveryDate: deadline === null ? null : iso(addBusinessDays(p.quoteDate, deadline)),
    }
  }

  /**
   * Quem atende uma cidade: em todas as transportadoras ativas, as tabelas publicadas e vigentes com regra para a cidade
   * (pela cidade, pela faixa de CEP ou pela UF) e as cidades atendidas (regiões/bases), com o prazo de cada uma.
   */
  async cityCoverage(user: AuthUser, q: { city?: string; uf?: string; cep?: string }) {
    assertCan(user, 'fretes_transportadoras', 'view')
    let city = cleanText(q.city, 120) || null
    let uf = q.uf ? normalizeUf(q.uf) : null
    let zip: number | null = null
    let cepSource: 'informado' | 'regra' | 'consulta' | 'cte' | null = null
    if (q.cep && normalizeCep(q.cep)) {
      const info = await this.cep(q.cep)
      zip = Number(info.cep)
      cepSource = 'informado'
      city = info.city ?? city
      uf = info.uf ?? uf
    }
    if (!city || !uf) throw new BadRequestException('Informe a cidade e a UF, ou um CEP.')
    const key = cityKey(city)
    if (!key) throw new BadRequestException('Cidade inválida.')
    // Sem CEP: um CEP da cidade (de uma regra com cidade e CEP, de uma consulta de CEP ou de um CT-e) para as tabelas por faixa.
    if (zip === null) {
      const r = await this.prisma.freightRule.findFirst({ where: { cityKey: key, uf, cepStart: { not: null } }, select: { cepStart: true } })
      if (r?.cepStart) (zip = r.cepStart), (cepSource = 'regra')
    }
    if (zip === null) {
      const c = await this.prisma.freightCep.findFirst({ where: { uf, found: true, city: { equals: city, mode: 'insensitive' } }, select: { cep: true } })
      if (c) (zip = Number(c.cep)), (cepSource = 'consulta')
    }
    if (zip === null) {
      const c = await this.prisma.freightCte.findFirst({ where: { tenantId: user.tenantId, ufFim: uf, cityFim: { equals: city, mode: 'insensitive' }, destZip: { not: null } }, select: { destZip: true } })
      if (c?.destZip) (zip = Number(c.destZip)), (cepSource = 'cte')
    }
    const today = todayUtc()
    const carriers = await this.prisma.freightCarrier.findMany({ where: { tenantId: user.tenantId, active: true, ...unitListWhere(allowedUnits(user, 'fretes_transportadoras')) }, select: { id: true, name: true, quoteName: true } })
    const ids = carriers.map((c) => c.id)
    const tables = await this.prisma.freightTable.findMany({
      where: { tenantId: user.tenantId, carrierId: { in: ids }, status: 'ATIVA', publishedVersionId: { not: null }, validFrom: { lte: today }, validTo: { gte: today } },
      select: { id: true, name: true, quoteName: true, carrierId: true, publishedVersionId: true, dispatchDays: true, modal: true },
    })
    const versionIds = tables.map((t) => t.publishedVersionId!)
    const rules = versionIds.length
      ? await this.prisma.freightRule.findMany({
          where: {
            versionId: { in: versionIds },
            OR: [{ cityKey: key, uf }, { cityKey: key, uf: null }, { cepStart: null, cityKey: null, uf }, ...(zip !== null ? [{ cepStart: { lte: zip }, cepEnd: { gte: zip } }] : [])],
          },
          select: { versionId: true, cepStart: true, cityKey: true, uf: true, deadlineDays: true, restricted: true, note: true },
          take: 20_000,
        })
      : []
    const regions = await this.prisma.freightCarrierRegion.findMany({ where: { carrierId: { in: ids }, uf, cityKey: key }, select: { carrierId: true, code: true, deadlineDays: true, businessDays: true, pickup: true, contact: true, note: true } })
    const rank = { CEP: 0, CIDADE: 1, UF: 2 } as const
    const out = carriers
      .map((c) => {
        const tabs = tables
          .filter((t) => t.carrierId === c.id)
          .map((t) => {
            const rs = rules.filter((r) => r.versionId === t.publishedVersionId)
            if (!rs.length) return null
            const by = (r: (typeof rs)[number]) => (r.cepStart !== null ? 'CEP' : r.cityKey ? 'CIDADE' : 'UF')
            const best = Math.min(...rs.map((r) => rank[by(r)]))
            const used = rs.filter((r) => rank[by(r)] === best)
            const days = used.map((r) => r.deadlineDays).filter((x): x is number => x !== null)
            const extra = t.dispatchDays ?? 0
            return {
              id: t.id,
              name: t.quoteName || t.name,
              modal: t.modal,
              by: (['CEP', 'CIDADE', 'UF'] as const)[best]!,
              deadlineMin: days.length ? Math.min(...days) + extra : null,
              deadlineMax: days.length ? Math.max(...days) + extra : null,
              restricted: used.every((r) => r.restricted),
              note: used.find((r) => r.note)?.note ?? null,
            }
          })
          .filter((x): x is NonNullable<typeof x> => !!x)
        const reg = regions.find((r) => r.carrierId === c.id) ?? null
        if (!tabs.length && !reg) return null
        return { carrierId: c.id, carrier: c.quoteName || c.name, tables: tabs, region: reg && { code: reg.code, deadlineDays: reg.deadlineDays, businessDays: reg.businessDays, pickup: reg.pickup, contact: reg.contact, note: reg.note } }
      })
      .filter((x): x is NonNullable<typeof x> => !!x)
      .sort((a, b) => {
        const d = (x: (typeof out)[number]) => Math.min(...x.tables.filter((t) => !t.restricted).map((t) => t.deadlineMin ?? 999), x.region?.deadlineDays ?? 999)
        return d(a) - d(b) || a.carrier.localeCompare(b.carrier)
      })
    return { city, uf, cep: zip === null ? null : String(zip).padStart(8, '0'), cepSource, carriers: out, checked: carriers.length }
  }

  /**
   * Cotação online (Melhor Envio e Correios, quando ligados em Logística e Fretes › Integrações): entra na lista junto com as
   * tabelas, para comparar. Não tem tabela no CRM, então não fica como opção escolhida do pedido.
   */
  private async onlineResults(tenantId: string, p: Awaited<ReturnType<CotacaoService['prepare']>>, d: QuoteInput): Promise<QuoteResult[]> {
    if (!p.originZip) return []
    const originCity = await this.originCity(p.unit, p.originZip, !!d.originZip)
    const quotes = await this.online
      .quote(tenantId, p.originZip, p.destZip, { ...packageOf({ realWeight: p.measures.realWeight, volumes: d.volumes }, d.cargoValue), cubicM3: p.measures.cubicMeters, count: p.measures.quantity }, p.purchase ? { senderDoc: p.doc, recipientDoc: p.unit.cnpj?.replace(/\D/g, '') || null } : { senderDoc: p.unit.cnpj?.replace(/\D/g, '') || null, recipientDoc: p.doc }, { originCity, destCity: p.destCity, unitId: p.unit.id })
      .catch(() => [])
    return quotes.map((q) => {
      const ok = q.price !== null && !q.error
      const label = ONLINE_LABEL[q.source]
      return {
        tableId: null,
        tableName: label,
        quoteName: [q.carrier, q.service].filter(Boolean).join(' · ') || label,
        carrierId: '',
        carrierName: q.carrier,
        versionId: null,
        versionNumber: null,
        status: ok ? 'OK' : 'ERRO',
        reason: ok ? null : q.error,
        total: ok ? q.price : null,
        subtotal: ok ? q.price : null,
        icms: null,
        components: ok ? [{ code: 'ONLINE', name: `Frete (${label})`, cteName: null, value: q.price!, inTax: false, formula: '', skipped: false, missing: [] }] : [],
        weights: null,
        deadlineDays: ok ? q.deadlineDays : null,
        deliveryDate: ok && q.deadlineDays !== null ? iso(addBusinessDays(p.quoteDate, q.deadlineDays)) : null,
        validUntil: null,
        rule: null,
        warnings: ok ? [...(q.warning ? [`Aviso da transportadora: ${q.warning}`] : []), 'Cotação online: valor informado pela API na hora; não é tabela do CRM e não fica como opção escolhida do pedido.'] : [],
        expiredUsed: false,
        online: q.source,
      } satisfies QuoteResult
    })
  }

  /** Cidade de origem: a da filial, ou a do CEP quando a cotação usa outro CEP de origem (ou a filial não tem cidade). */
  private async originCity(unit: { city: string | null; zip: string | null }, originZip: string, custom: boolean) {
    if (!custom && unit.city) return unit.city
    return (await this.cep(originZip)).city ?? unit.city
  }

  /** A tela de cotação mostra a cotação internacional (DHL Express)? */
  async internationalStatus(user: AuthUser) {
    assertCan(user, 'fretes_cotacao', 'view')
    return { dhl: await this.online.internationalEnabled(user.tenantId) }
  }

  /** Cotação internacional na DHL Express (mercadoria com despacho aduaneiro). Não fica salva como cotação do CRM. */
  async international(user: AuthUser, d: { unitId: string; countryCode: string; postalCode?: string; cityName: string; weight: number; length?: number | null; width?: number | null; height?: number | null; cargoValue?: number | null }) {
    assertCan(user, 'fretes_cotacao', 'create')
    assertUnit(user, 'fretes_cotacao', d.unitId)
    const country = d.countryCode.trim().toUpperCase()
    if (country === 'BR') throw new BadRequestException('Para destinos no Brasil, use a cotação normal (com o CEP).')
    const city = cleanText(d.cityName, 80)
    if (!city) throw new BadRequestException('Informe a cidade de destino.')
    const unit = await this.prisma.unit.findFirst({ where: { id: d.unitId, tenantId: user.tenantId } })
    if (!unit) throw new BadRequestException('Filial de origem inválida.')
    const originZip = normalizeCep(unit.zip)
    if (!originZip) throw new BadRequestException(`Cadastre o CEP de expedição da filial ${unit.name} para cotar envios internacionais.`)
    const originCity = await this.originCity(unit, originZip, false)
    if (!originCity) throw new BadRequestException(`Cadastre a cidade da filial ${unit.name} para cotar envios internacionais.`)
    const vol = d.length && d.width && d.height ? [{ length: d.length, width: d.width, height: d.height, quantity: 1 }] : []
    const pkg = packageOf({ realWeight: d.weight, volumes: vol }, d.cargoValue ?? 0)
    const quotes = await this.online.dhlInternationalQuote(user.tenantId, { country: 'BR', postalCode: originZip, city: originCity }, { country, postalCode: (d.postalCode ?? '').trim().slice(0, 20), city }, pkg)
    return { unit: { id: unit.id, name: unit.name }, quotes: quotes.map((q) => ({ service: q.service, serviceId: q.serviceId, price: q.price, deadlineDays: q.deadlineDays, error: q.error })) }
  }

  /**
   * Orçamento ou pré-nota da Tcar para preencher a cotação. A consulta vai pelo PingAlive: o CRM pede, a Tcar responde
   * no próximo contato (segundos) e a tela acompanha pelo id. Na Tcar desta empresa a pré-nota é sempre venda.
   */
  async erpRequest(user: AuthUser, type: string, number: string) {
    assertCan(user, 'fretes_cotacao', 'create')
    if (type !== 'ORCAMENTO' && type !== 'PRE_NOTA') throw new BadRequestException('Escolha orçamento ou pré-nota.')
    if (!docNumber(number)) throw new BadRequestException('Informe o número do documento (só dígitos).')
    return this.tcar.requestDocument(user.tenantId, type, number)
  }

  /** Dados para a cotação: itens, valor, peso (quantidade × peso bruto do cadastro da Tcar), destino e filial de origem. */
  async erpResult(user: AuthUser, id: string) {
    assertCan(user, 'fretes_cotacao', 'create')
    const r = await this.tcar.documentResult(user.tenantId, id)
    if (r.status !== 'OK') return r
    const { doc, address, clientError } = r.result
    const weights = await this.tcar.productWeights(user.tenantId, doc.items.map((i) => i.code))
    const w = weightOf(doc.items, weights)
    const units = allowedUnits(user, 'fretes_cotacao')
    const unit = r.unitId && (!units || units.includes(r.unitId)) ? await this.prisma.unit.findFirst({ where: { id: r.unitId, tenantId: user.tenantId }, select: { id: true, name: true, zip: true } }) : null
    const zip = normalizeCep(address?.zip ?? null)
    return {
      status: 'OK' as const,
      type: doc.type,
      number: doc.number,
      statusLabel: doc.statusLabel,
      issuedAt: doc.issuedAt,
      customerName: doc.customerName,
      customerDoc: doc.customerCnpj,
      personType: doc.personType,
      destZip: zip,
      destCity: address?.city ?? null,
      destUf: address?.uf ?? (zip ? ufByCep(zip) : null),
      clientWarning: clientError,
      cargoValue: doc.productsTotal ?? doc.total,
      documentTotal: doc.total,
      documentFreight: doc.freight,
      weight: w.total > 0 ? w.total : null,
      missingWeight: w.missing,
      items: doc.items.map((i) => ({ ...i, unitWeight: weights.get(i.code) ?? null })),
      unit,
    }
  }

  /** Itens e pesos da consulta da Tcar que preencheu a cotação (só se for do mesmo documento). */
  private async erpDataFor(tenantId: string, d: QuoteInput) {
    if (!d.erpActionId || !d.erpDocType || !d.erpDocNumber) return null
    const r = await this.tcar.documentResult(tenantId, d.erpActionId).catch(() => null)
    if (!r || r.status !== 'OK') return null
    const doc = r.result.doc
    if (doc.type !== (d.erpDocType as ErpDocType) || doc.number !== docNumber(d.erpDocNumber)) return null
    const weights = await this.tcar.productWeights(tenantId, doc.items.map((i) => i.code))
    const w = weightOf(doc.items, weights)
    return {
      source: 'TCAR',
      statusLabel: doc.statusLabel,
      productsTotal: doc.productsTotal,
      total: doc.total,
      freight: doc.freight,
      weight: w.total,
      missingWeight: w.missing,
      items: doc.items.slice(0, 300).map((i) => ({ code: i.code, description: i.description, quantity: i.quantity, total: i.total, unitWeight: weights.get(i.code) ?? null })),
    }
  }

  /** Taxas das listas que valem para este envio: pelo CPF/CNPJ do destinatário ou pelo destino (cidade, CEP, região, UF). */
  private async feesFor(carrierIds: string[], p: { recipientDoc: string | null; destZip: string; destCity: string | null; destUf: string | null }) {
    if (!carrierIds.length) return []
    const zip = Number(p.destZip)
    const ibge = p.destUf && p.destCity ? ibgeByCity(p.destUf, p.destCity) : null
    const regions = ibge ? await this.prisma.freightCarrierRegion.findMany({ where: { carrierId: { in: carrierIds }, ibge }, select: { carrierId: true, code: true } }) : []
    const rows = await this.prisma.freightRecipientFee.findMany({
      where: {
        carrierId: { in: carrierIds },
        OR: [
          ...(p.recipientDoc ? [{ doc: p.recipientDoc }] : []),
          ...(ibge ? [{ doc: null, ibge }] : []),
          ...(Number.isFinite(zip) ? [{ doc: null, cepStart: { lte: zip }, cepEnd: { gte: zip } }] : []),
          ...(regions.length ? [{ doc: null, region: { in: [...new Set(regions.map((r) => r.code))] } }] : []),
          ...(p.destUf ? [{ doc: null, uf: p.destUf, ibge: null, cepStart: null, region: null }] : []),
        ],
      },
    })
    // Região é da transportadora: só vale a da própria.
    const ok = rows.filter((f) => !f.region || f.doc || f.ibge || f.cepStart !== null || regions.some((r) => r.carrierId === f.carrierId && r.code === f.region))
    return carrierIds.flatMap((id) => pickFees(ok.filter((f) => f.carrierId === id)))
  }

  /**
   * lean: só as tabelas do CRM (sem cotação online e sem listar transportadoras sem tabela), opcionalmente de algumas
   * transportadoras; é o cálculo em massa do frete do Google Shopping.
   */
  /**
   * Transportadoras (das marcadas "só cidades atendidas") que não atendem o destino: têm lista de cidades e a cidade não
   * está nela. Sem lista importada, não bloqueia (seria bloquear tudo por falta de cadastro).
   */
  /** Informação da lista de cidades atendidas para o destino em cada opção (somente retirada, base, observação). */
  private async cityInfo(results: QuoteResult[], crmCarriers: { id: string; name: string }[], p: { destCity: string | null; destUf: string | null }) {
    const key = cityKey(p.destCity)
    if (!key || !p.destUf) return
    const idOf = (r: QuoteResult) => r.carrierId || carrierIdByName(crmCarriers, r.carrierName) || ''
    const ids = [...new Set(results.map(idOf).filter(Boolean))]
    if (!ids.length) return
    const regions = await this.prisma.freightCarrierRegion.findMany({ where: { carrierId: { in: ids }, uf: p.destUf, cityKey: key }, select: { carrierId: true, code: true, pickup: true, contact: true, note: true } })
    for (const r of results) {
      const reg = regions.find((x) => x.carrierId === idOf(r))
      if (!reg || (reg.pickup !== false && !reg.note)) continue
      r.cityInfo = { pickupOnly: reg.pickup === false, base: reg.code || null, contact: reg.contact, note: reg.note }
    }
  }

  private async notServed(carrierIds: string[], p: { destCity: string | null; destUf: string | null }) {
    const ids = [...new Set(carrierIds)]
    if (!ids.length || !p.destUf) return new Set<string>()
    const key = cityKey(p.destCity)
    const [withList, inList] = await Promise.all([
      this.prisma.freightCarrierRegion.groupBy({ by: ['carrierId'], where: { carrierId: { in: ids } } }),
      key ? this.prisma.freightCarrierRegion.groupBy({ by: ['carrierId'], where: { carrierId: { in: ids }, uf: p.destUf, cityKey: key } }) : Promise.resolve([]),
    ])
    const served = new Set(inList.map((r) => r.carrierId))
    return new Set(withList.map((r) => r.carrierId).filter((id) => !served.has(id)))
  }

  private async compute(user: Pick<AuthUser, 'tenantId'>, d: QuoteInput, allowExpired: boolean, lean?: { carrierIds?: string[]; redispatch?: boolean; tableIds?: string[] }) {
    // CPF informado é pessoa física; CNPJ, jurídica (vale o documento, não o botão). Sem documento, vale o escolhido.
    const docDigits = (d.customerDoc ?? '').replace(/\D/g, '').length
    if (docDigits === 11 || docDigits === 14) d = { ...d, personType: docDigits === 11 ? 'PF' : 'PJ' }
    // Compra: quem recebe é a própria filial (pessoa jurídica).
    if (d.operation === 'COMPRA') d = { ...d, personType: 'PJ' }
    const p = await this.step('dados do envio e CEP', this.prepare(user, d))
    const sib = await this.siblingUnits(user.tenantId, p.unit.id)
    const tables = await this.step('tabelas da filial', this.prisma.freightTable.findMany({
      where: {
        tenantId: user.tenantId,
        ...(lean?.carrierIds?.length ? { carrierId: { in: lean.carrierIds } } : {}),
        ...(lean?.tableIds?.length ? { id: { in: lean.tableIds } } : {}),
        status: 'ATIVA',
        usage: { in: ['COTACAO_CONCILIACAO', 'COTACAO'] },
        // Cotação de compra não traz tabela só de venda (e vice-versa). Transferência entre filiais: todas as tabelas
        // que cobrem o trecho (a filial manda e a outra recebe).
        ...(d.operation === 'TRANSFERENCIA' ? {} : { kind: { in: ['COMPRA_VENDA', d.operation === 'COMPRA' ? 'COMPRA' : 'VENDA'] } }),
        // Tabela de redespacho (sai do Centro Logístico SP) só entra no 2º trecho do redespacho.
        ...(lean?.redispatch
          ? { redispatch: true, carrier: { active: true, redispatch: true, kind: 'TRANSPORTADORA' } }
          : {
              redispatch: false,
              OR: [{ unitIds: { isEmpty: true } }, { unitIds: { hasSome: sib } }],
              carrier: { active: true, quote: true, kind: 'TRANSPORTADORA', OR: [{ unitIds: { isEmpty: true } }, { unitIds: { hasSome: sib } }] },
            }),
      },
      include: { carrier: true },
    }))
    // Taxas por destinatário: só quando o CPF/CNPJ informado está na lista da transportadora.
    const carrierIds = [...new Set(tables.map((t) => t.carrierId))]
    const notServed = await this.notServed(tables.filter((t) => t.carrier.onlyListedCities).map((t) => t.carrierId), p)
    const [fees, withLists] = await this.step('taxas por destinatário', Promise.all([
      this.feesFor(carrierIds, p),
      p.recipientDoc ? Promise.resolve([]) : this.prisma.freightRecipientFee.groupBy({ by: ['carrierId'], where: { carrierId: { in: carrierIds }, doc: { not: null } }, _count: { _all: true } }),
    ]))
    // Até 6 tabelas ao mesmo tempo (o banco atende poucas consultas por vez) e cada uma com limite próprio: a tabela que
    // demorar sai como erro, sem derrubar a cotação das outras.
    const results = await this.step(`cálculo das ${tables.length} tabelas`, mapLimit(tables, 6, async (t) => {
      const start = Date.now()
      let timer: NodeJS.Timeout | undefined
      try {
        const r = await Promise.race([
          this.evaluate(t, p, d, { allowExpired, fees: fees.filter((f) => f.carrierId === t.carrierId).map(feeComponent), notServed: notServed.has(t.carrierId) }),
          new Promise<null>((resolve) => {
            timer = setTimeout(() => resolve(null), TABLE_LIMIT_MS)
          }),
        ])
        if (!r) {
          this.logger.warn(`Cotação: a tabela "${t.name}" (${t.carrier.name}) passou de ${TABLE_LIMIT_MS / 1000} s e ficou de fora`)
          return slowTable(t)
        }
        if (withLists.some((w) => w.carrierId === t.carrierId)) r.warnings.push('Esta transportadora cobra TDA/TDE/TDC/TVD de destinatários específicos: informe o CPF/CNPJ para conferir se este cliente está na lista.')
        return r
      } finally {
        if (timer) clearTimeout(timer)
        const ms = Date.now() - start
        if (ms > 3_000) this.logger.warn(`Cotação: a tabela "${t.name}" (${t.carrier.name}) levou ${Math.round(ms / 100) / 10} s`)
      }
    }), 90_000)
    // Transportadoras ativas da filial sem nenhuma tabela ativa: aparecem para ninguém achar que foram esquecidas.
    const withTable = new Set(tables.map((t) => t.carrierId))
    const carriers = lean ? [] : await this.prisma.freightCarrier.findMany({
      where: { tenantId: user.tenantId, active: true, quote: true, kind: 'TRANSPORTADORA', id: { notIn: [...withTable] }, OR: [{ unitIds: { isEmpty: true } }, { unitIds: { hasSome: sib } }] },
      select: { id: true, name: true, quoteName: true },
      take: 100,
    })
    for (const c of carriers) {
      results.push({
        tableId: null, tableName: null, quoteName: c.quoteName || c.name, carrierId: c.id, carrierName: c.name, versionId: null, versionNumber: null,
        status: 'SEM_TABELA', reason: 'Sem tabela de frete ativa para esta filial.', total: null, subtotal: null, icms: null, components: [], weights: null,
        deadlineDays: null, deliveryDate: null, validUntil: null, rule: null, warnings: [], expiredUsed: false,
      })
    }
    // Despacho: a transportadora não coleta e um prestador leva a carga até ela; o valor entra no total da cotação.
    const providerIds = [...new Set(tables.map((t) => t.carrier.dropOffProviderId).filter((x): x is string => !!x))]
    const providers = new Map((providerIds.length ? await this.prisma.freightCarrier.findMany({ where: { id: { in: providerIds }, tenantId: user.tenantId }, select: { id: true, name: true } }) : []).map((x) => [x.id, x.name]))
    for (const r of results) {
      const t = tables.find((x) => x.id === r.tableId)
      if (!t || t.carrier.pickupMode !== 'DESPACHO') continue
      const cost = t.carrier.dropOffCost === null ? 0 : Number(t.carrier.dropOffCost)
      const provider = t.carrier.dropOffProviderId ? (providers.get(t.carrier.dropOffProviderId) ?? null) : null
      r.dropOff = cost > 0 ? { cost, provider } : null
      if (cost > 0 && r.status === 'OK' && r.total !== null) {
        r.components = [...r.components, { code: DROP_OFF_CODE, name: `Despacho até a transportadora${provider ? ` (${provider})` : ''}`, cteName: null, value: cost, inTax: false, formula: '', skipped: false, missing: [] }]
        r.total = Math.round((r.total + cost) * 100) / 100
      }
    }
    if (!lean) results.push(...(await this.step('cotação online das transportadoras', this.onlineResults(user.tenantId, p, d), 45_000)))
    // Cotação online sem transportadora do CRM: acha pelo nome (ex.: "Jadlog"), para valer o despacho e as campanhas dela.
    const crmCarriers = results.some((r) => !r.carrierId) ? await this.prisma.freightCarrier.findMany({ where: { tenantId: user.tenantId, kind: 'TRANSPORTADORA' }, select: { id: true, name: true, pickupMode: true, dropOffCost: true, dropOffProviderId: true } }) : []
    if (crmCarriers.length) {
      const names = new Map(crmCarriers.map((c) => [c.id, c.name]))
      for (const r of results) {
        if (r.carrierId || r.tableId || r.status !== 'OK' || r.total === null || r.dropOff) continue
        const c = crmCarriers.find((x) => x.id === carrierIdByName(crmCarriers, r.carrierName))
        const cost = c?.pickupMode === 'DESPACHO' && c.dropOffCost !== null ? Number(c.dropOffCost) : 0
        if (!c || cost <= 0) continue
        const provider = c.dropOffProviderId ? (names.get(c.dropOffProviderId) ?? null) : null
        r.dropOff = { cost, provider }
        r.components = [...r.components, { code: DROP_OFF_CODE, name: `Despacho até a transportadora${provider ? ` (${provider})` : ''}`, cteName: null, value: cost, inTax: false, formula: '', skipped: false, missing: [] }]
        r.total = Math.round((r.total + cost) * 100) / 100
      }
    }
    // Lista de cidades atendidas da transportadora: somente retirada (e onde) e a observação dela para a cidade.
    await this.step('cidades atendidas', this.cityInfo(results, crmCarriers, p))
    // Campanhas de frete (Logística e Fretes › Campanhas): quanto cobrar do cliente em cada opção.
    const campaigns = (await this.step('campanhas de frete', this.campaigns(user.tenantId))).filter((c) => c.active)
    if (campaigns.length) {
      const date = p.quoteDate.toISOString().slice(0, 10)
      for (const r of results) {
        if (r.status !== 'OK' || r.total === null) continue
        const target = { carrierId: r.carrierId || carrierIdByName(crmCarriers, r.carrierName) || '', destUf: p.destUf, destCity: p.destCity, cargoValue: d.cargoValue, date }
        // Despacho por terceiro (campanha): custo da empresa somado ao frete, antes do que cobrar do cliente.
        const drop = r.dropOff ? null : dropOffCampaign(campaigns, target)
        if (drop) {
          r.dropOff = { cost: drop.value, provider: drop.name }
          r.components = [...r.components, { code: DROP_OFF_CODE, name: `Despacho até a transportadora (${drop.name})`, cteName: null, value: drop.value, inTax: false, formula: '', skipped: false, missing: [] }]
          r.total = Math.round((r.total + drop.value) * 100) / 100
        }
        // Compra e transferência: não há cliente, então só o reajuste da tabela (acréscimo) vale: é o custo real com a transportadora.
        r.campaign = bestCampaign(d.operation === 'COMPRA' || d.operation === 'TRANSFERENCIA' ? campaigns.filter((c) => c.mode === 'ACRESCIMO') : campaigns, target, r.total)
      }
    }
    // Prazo aprendido pelas entregas rastreadas: ao lado do prazo da tabela, ou no lugar dele quando a tabela não tem.
    const learned = await this.learnedDeadlines(user.tenantId).catch(() => null)
    if (learned?.size) {
      const city = cityKey(p.destCity)
      for (const r of results) {
        if (r.status !== 'OK' || !r.carrierId) continue
        r.learned = learnedFor(learned, r.carrierId, p.destUf, city)
        if (r.deadlineDays === null && r.learned) {
          r.deadlineDays = r.learned.days
          r.deadlineLearned = true
          r.deliveryDate = iso(addBusinessDays(p.quoteDate, r.learned.days))
        }
      }
    }
    results.sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || (a.total ?? Infinity) - (b.total ?? Infinity) || (a.deadlineDays ?? 999) - (b.deadlineDays ?? 999))
    return { p, results }
  }

  /**
   * Frete pelas tabelas do CRM sem gravar cotação (Frete no Google Shopping): pessoa física, data de hoje, só tabelas
   * ativas e vigentes da filial (e das transportadoras escolhidas). Devolve os resultados em ordem (o mais barato primeiro).
   */
  async tableResults(tenantId: string, d: { unitId: string; destZip: string; cargoValue: number; weight: number; dims?: { length: number; width: number; height: number } | null }, carrierIds: string[] = []) {
    // Com as medidas, um volume com o peso do produto: a tabela aplica a cubagem como numa cotação.
    const volumes = d.dims ? [{ quantity: 1, weight: d.weight, ...d.dims }] : undefined
    const { results } = await this.compute({ tenantId }, { unitId: d.unitId, destZip: d.destZip, personType: 'PF', cargoValue: d.cargoValue, weight: d.weight, volumes }, false, { carrierIds })
    return results
  }

  /**
   * Cotação completa sem gravar no histórico (tabelas, cotações online como Correios e J&T, campanhas e prazos
   * aprendidos), como a tela de cotação: usada pelo Assistente ML para responder perguntas de frete.
   */
  async fullResults(tenantId: string, d: { unitId: string; destZip: string; cargoValue: number; weight: number; dims?: { length: number; width: number; height: number } | null }) {
    const volumes = d.dims ? [{ quantity: 1, weight: d.weight, ...d.dims }] : undefined
    const { results } = await this.compute({ tenantId }, { unitId: d.unitId, destZip: d.destZip, personType: 'PF', cargoValue: d.cargoValue, weight: d.weight, volumes, operation: 'VENDA' }, false)
    return results
  }

  private readonly learnedCache = new Map<string, { at: number; map: Promise<Map<string, { days: number; count: number }>> }>()

  /**
   * Prazos reais (mediana em dias úteis) das entregas do último ano: da coleta (ou do despacho, ou da emissão do CT-e)
   * até a entrega registrada pelo rastreio. Guardado por 1 hora.
   */
  learnedDeadlines(tenantId: string) {
    const cur = this.learnedCache.get(tenantId)
    if (cur && Date.now() - cur.at < 3_600_000) return cur.map
    const map = (async () => {
      const rows = await this.prisma.$queryRaw<{ carrierId: string; destUf: string | null; destCity: string | null; deliveredAt: Date; start: Date | null }[]>`
        SELECT s."carrierId", s."destUf", s."destCity", s."deliveredAt", COALESCE(s."collectedAt", s."shippedAt", c.issued) AS start
        FROM freight_shipments s
        LEFT JOIN (
          SELECT "shipmentId", min("issuedAt") AS issued FROM freight_ctes
          WHERE "tenantId" = ${tenantId}::uuid AND "shipmentId" IS NOT NULL AND "fiscalStatus" <> 'CANCELADO' AND "ignoredAt" IS NULL GROUP BY "shipmentId"
        ) c ON c."shipmentId" = s.id
        WHERE s."tenantId" = ${tenantId}::uuid AND s.status <> 'CANCELADO' AND s."carrierId" IS NOT NULL AND s."deliveredAt" IS NOT NULL
          AND s."deliveredAt" > now() - interval '365 days'
        LIMIT 50000`
      return learnDeadlines(rows.filter((r) => r.start).map((r) => ({ carrierId: r.carrierId, uf: r.destUf, city: cityKey(r.destCity), start: r.start!, delivered: r.deliveredAt })))
    })()
    this.learnedCache.set(tenantId, { at: Date.now(), map })
    map.catch(() => this.learnedCache.delete(tenantId))
    return map
  }

  /** Versões publicadas das tabelas ativas da filial (para saber se alguma tabela mudou desde a última conta). */
  async tablesKey(tenantId: string, unitId: string, carrierIds: string[] = []) {
    const sib = await this.siblingUnits(tenantId, unitId)
    const rows = await this.prisma.freightTable.findMany({
      where: {
        tenantId,
        ...(carrierIds.length ? { carrierId: { in: carrierIds } } : {}),
        status: 'ATIVA',
        usage: { in: ['COTACAO_CONCILIACAO', 'COTACAO'] },
        redispatch: false,
        OR: [{ unitIds: { isEmpty: true } }, { unitIds: { hasSome: sib } }],
        carrier: { active: true, quote: true, kind: 'TRANSPORTADORA' },
      },
      select: { id: true, publishedVersionId: true, validTo: true },
    })
    return rows.map((r) => `${r.id}:${r.publishedVersionId ?? ''}:${iso(r.validTo)}`).sort().join(',')
  }

  private inputSnapshot(d: QuoteInput, p: Awaited<ReturnType<CotacaoService['prepare']>>) {
    return {
      unitId: d.unitId,
      originZip: p.originZip,
      destZip: p.destZip,
      destCity: p.destCity,
      destUf: p.destUf,
      personType: d.personType,
      cargoValue: d.cargoValue,
      totalValue: d.totalValue ?? null,
      weight: d.weight ?? null,
      volumes: d.volumes ?? [],
      goodsType: d.goodsType ?? null,
      noInvoice: !!d.noInvoice,
      ...(d.redispatch ? { redispatch: true, redispatchFrom: d.redispatchFrom === 'CENTRO' ? 'CENTRO' : 'FILIAL', ...(d.redispatchFrom === 'CENTRO' && d.redispatchHubId ? { redispatchHubId: d.redispatchHubId } : {}) } : {}),
      quoteDate: iso(p.quoteDate),
      // Compra: origem no fornecedor (a UF de origem vem do CEP dele); refazer o cálculo usa a mesma regra.
      ...(p.purchase ? { operation: 'COMPRA' as const } : {}),
    }
  }

  /** Calcula e (por padrão) salva no histórico. Toda cotação calculada fica registrada com a versão de cada tabela. */
  async quote(user: AuthUser, d: QuoteInput, ctx: RequestCtx) {
    assertCan(user, 'fretes_cotacao', 'create')
    assertUnit(user, 'fretes_cotacao', d.unitId)
    let reason: string | null = null
    if (d.allowExpired) {
      if (!can(user.permissions, user.role.isSystem, 'fretes_tabelas', 'edit')) throw new ForbiddenException('Só quem pode editar tabelas de frete libera tabela vencida.')
      reason = cleanText(d.expiredReason, 500)
      if (reason.length < 10) throw new BadRequestException('Explique por que a tabela vencida pode ser usada (mínimo 10 caracteres).')
    }
    // Compra ou venda: o perfil diz o que o usuário cota (Administrador: as duas).
    const mode = user.role.isSystem ? 'AMBOS' : ((await this.prisma.role.findUnique({ where: { id: user.role.id }, select: { freightQuoteMode: true } }))?.freightQuoteMode ?? 'AMBOS')
    // Transferência entre filiais vale para qualquer perfil (é da própria empresa).
    const operation: 'VENDA' | 'COMPRA' | 'TRANSFERENCIA' =
      d.operation === 'TRANSFERENCIA' ? 'TRANSFERENCIA' : mode === 'VENDA' || mode === 'COMPRA' ? mode : d.operation === 'COMPRA' ? 'COMPRA' : 'VENDA'
    if (d.operation && d.operation !== operation) throw new ForbiddenException(`Seu perfil só faz cotação de ${operation === 'COMPRA' ? 'compra' : 'venda'}.`)
    d = { ...d, operation, ...(operation !== 'VENDA' ? { personType: 'PJ' as const } : {}) }
    // CPF é pessoa física e CNPJ, jurídica: a cotação guarda o tipo do documento informado.
    const docLen = (d.customerDoc ?? '').replace(/\D/g, '').length
    if (docLen === 11 || docLen === 14) d = { ...d, personType: docLen === 11 ? 'PF' : 'PJ' }
    // Saindo do Centro Logístico: a origem é o CEP de lá e só entram as tabelas de redespacho.
    const fromHubs = d.redispatch && d.redispatchFrom === 'CENTRO' ? hubsFor(await this.redispatches(user.tenantId), d.redispatchHubId) : null
    if (fromHubs && !fromHubs.length) throw new BadRequestException('Cadastre o Centro Logístico (cidade, UF e CEP) em Logística e Fretes › Campanhas de frete › Redespacho.')
    const fromHub = fromHubs?.[0] ?? null
    let p: Awaited<ReturnType<CotacaoService['compute']>>['p']
    let results: QuoteResult[]
    if (fromHubs) {
      // Já está no Centro Logístico: cada endereço escolhido (ou todos os ativos) com as tabelas de redespacho dele.
      results = []
      let first: typeof p | null = null
      for (const h of fromHubs) {
        const r = await this.compute(user, { ...d, originZip: h.zip }, !!d.allowExpired, { redispatch: true, tableIds: h.tableIds })
        first ??= r.p
        // Mesma tabela em dois endereços: o id vira o da combinação (endereço × tabela), para a escolha não se confundir.
        const named = fromHubs.length > 1
          ? r.results.map((x) => ({
              ...x,
              tableId: x.tableId && results.some((y) => y.tableId === x.tableId) ? comboId(h.id, x.tableId, (v) => createHash('md5').update(v).digest('hex')) : x.tableId,
              tableName: `${x.tableName ?? ''} (saindo do ${h.name})`.trim(),
              warnings: [`Sai do ${h.name} (${h.city}/${h.uf}).`, ...x.warnings],
            }))
          : r.results
        results.push(...named)
        if (!r.results.some((x) => x.status === 'OK')) results.push({ tableId: null, tableName: `Redespacho pelo ${h.name}`, quoteName: 'Redespacho', carrierId: '', carrierName: `Saindo do ${h.name}`, versionId: null, versionNumber: null, status: 'SEM_COBERTURA', reason: `Nenhuma transportadora de redespacho atende este destino saindo do ${h.name} (tabela de redespacho ativa e vigente).`, total: null, subtotal: null, icms: null, components: [], weights: null, deadlineDays: null, deliveryDate: null, validUntil: null, rule: null, warnings: [], expiredUsed: false })
      }
      p = first!
      results.sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || (a.total ?? Infinity) - (b.total ?? Infinity) || (a.deadlineDays ?? 999) - (b.deadlineDays ?? 999))
    } else {
      ;({ p, results } = await this.compute(user, d, !!d.allowExpired))
    }
    // Redespacho saindo da filial só quando a pessoa marca a opção na cotação.
    if (d.redispatch && !fromHub) {
      results.push(...(await this.step('acordos de redespacho', this.redispatchResults(user, d, p, !!d.allowExpired))))
      results.sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || (a.total ?? Infinity) - (b.total ?? Infinity) || (a.deadlineDays ?? 999) - (b.deadlineDays ?? 999))
    }
    const ok = results.filter((r) => r.status === 'OK')
    const erpData = await this.step('documento da Tcar', this.erpDataFor(user.tenantId, d))
    // Vendedor (só na venda): o escolhido na tela (de um vendedor ativo da empresa) ou o ligado a quem cota.
    const seller = operation === 'VENDA' ? await this.quoteSeller(user, d.sellerId) : null
    const q = await this.prisma.freightQuote.create({
      data: {
        tenantId: user.tenantId,
        unitId: p.unit.id,
        reference: cleanText(d.reference, 80) || null,
        erpDocType: d.erpDocType === 'ORCAMENTO' || d.erpDocType === 'PRE_NOTA' ? d.erpDocType : null,
        erpDocNumber: d.erpDocType ? cleanText(d.erpDocNumber, 30) || null : null,
        operation,
        ...(erpData ? { erpData: erpData as unknown as Prisma.InputJsonValue } : {}),
        customerName: cleanText(d.customerName, 160) || null,
        customerDoc: p.doc,
        personType: d.personType,
        originZip: p.originZip!,
        destZip: p.destZip,
        destCity: p.destCity,
        destUf: p.destUf,
        cargoValue: d.cargoValue,
        realWeight: p.measures.realWeight,
        cubicMeters: p.measures.cubicMeters,
        volumes: (d.volumes ?? []) as unknown as Prisma.InputJsonValue,
        quoteDate: p.quoteDate,
        input: this.inputSnapshot(d, p) as unknown as Prisma.InputJsonValue,
        results: results as unknown as Prisma.InputJsonValue,
        bestTotal: ok[0]?.total ?? null,
        expiredAllowedReason: reason,
        notes: cleanText(d.notes, 2000, true) || null,
        sellerId: seller?.id ?? null,
        sellerName: seller?.name ?? null,
        createdById: user.id,
        createdByName: user.name,
      },
    })
    if (reason) await this.audit.byUser(user, ctx, 'frete.cotacao.tabela_vencida_liberada', 'freight_quote', q.id, { cotacao: q.code, justificativa: reason, tabelas: results.filter((r) => r.expiredUsed).map((r) => r.tableId) })
    return this.view(q)
  }

  /**
   * Cotação em lote: uma linha por destino (planilha). Calcula com as mesmas regras da cotação, mas não grava cada
   * linha no histórico: serve para comparar transportadoras e orçar vários envios de uma vez.
   */
  async batch(user: AuthUser, unitId: string, rows: unknown[][], ctx: RequestCtx) {
    assertCan(user, 'fretes_cotacao', 'create')
    assertUnit(user, 'fretes_cotacao', unitId)
    const hIdx = rows.slice(0, 15).findIndex((r) => r.filter((c) => typeof c === 'string' && c.trim()).length >= 2)
    if (hIdx < 0) throw new BadRequestException('Não achei o cabeçalho da planilha.')
    const norm = (v: unknown) => String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()
    const h = rows[hIdx]!.map(norm)
    const col = (re: RegExp) => h.findIndex((x) => re.test(x))
    const c = {
      ref: col(/refer|pedido|^id$|^codigo/),
      zip: col(/cep/),
      city: col(/cidade|municipio/),
      uf: col(/^uf$|estado/),
      type: col(/^tipo|pessoa|^pf|^pj/),
      doc: col(/cpf|cnpj|documento/),
      value: col(/valor/),
      weight: col(/peso/),
    }
    if (c.zip < 0 || c.weight < 0) throw new BadRequestException('A planilha precisa das colunas CEP e Peso (e, de preferência, Valor da NF).')
    const data = rows.slice(hIdx + 1).map((r, i) => ({ r, line: hIdx + 2 + i })).filter(({ r }) => r && r.some((x) => x !== null && String(x).trim() !== ''))
    if (data.length > 300) throw new BadRequestException('Envie até 300 linhas por vez.')
    const get = (r: unknown[], i: number) => (i >= 0 && r[i] !== null && r[i] !== undefined ? String(r[i]).trim() : '')
    const num = (r: unknown[], i: number) => {
      const x = i >= 0 ? parseNumber(r[i]) : null
      return x === null || Number.isNaN(x) ? null : x
    }
    const out: { line: number; reference: string | null; destZip: string; destCity: string | null; destUf: string | null; weight: number | null; cargoValue: number | null; options: number; best: { carrierName: string; tableName: string | null; total: number; deadlineDays: number | null } | null; second: { carrierName: string; total: number } | null; error: string | null }[] = []
    // Poucas linhas em paralelo para não sobrecarregar o banco nem a consulta de CEP.
    for (let i = 0; i < data.length; i += 5) {
      const chunk = data.slice(i, i + 5)
      const done = await Promise.all(
        chunk.map(async ({ r, line }) => {
          const doc = get(r, c.doc).replace(/\D/g, '')
          const type = norm(get(r, c.type))
          const base = { line, reference: get(r, c.ref) || null, destZip: get(r, c.zip), destCity: get(r, c.city) || null, destUf: get(r, c.uf) || null, weight: num(r, c.weight), cargoValue: num(r, c.value), options: 0, best: null, second: null, error: null }
          try {
            const { p, results } = await this.compute(user, { unitId, destZip: base.destZip, destCity: base.destCity, destUf: base.destUf, personType: type.includes('f') || doc.length === 11 ? 'PF' : 'PJ', customerDoc: doc || null, cargoValue: base.cargoValue ?? 0, weight: base.weight }, false)
            const ok = results.filter((x) => x.status === 'OK' && x.total !== null)
            return {
              ...base,
              destZip: p.destZip,
              destCity: p.destCity,
              destUf: p.destUf,
              options: ok.length,
              best: ok[0] ? { carrierName: ok[0].carrierName, tableName: ok[0].tableName, total: ok[0].total!, deadlineDays: ok[0].deadlineDays } : null,
              second: ok[1] ? { carrierName: ok[1].carrierName, total: ok[1].total! } : null,
              error: ok.length ? null : (results[0]?.reason ?? 'Nenhuma transportadora atende.'),
            }
          } catch (e) {
            return { ...base, error: e instanceof BadRequestException ? e.message : 'Erro ao calcular esta linha.' }
          }
        }),
      )
      out.push(...done)
    }
    await this.audit.byUser(user, ctx, 'frete.cotacao.lote', 'unit', unitId, { linhas: out.length, comErro: out.filter((x) => x.error).length })
    return { rows: out, total: out.reduce((s, x) => s + (x.best?.total ?? 0), 0) }
  }

  private view(q: Prisma.FreightQuoteGetPayload<object>, unitName?: string) {
    return {
      id: q.id,
      code: q.code,
      unitId: q.unitId,
      unitName: unitName ?? null,
      reference: q.reference,
      erpDocType: q.erpDocType,
      erpDocNumber: q.erpDocNumber,
      operation: q.operation === 'COMPRA' || q.operation === 'TRANSFERENCIA' ? q.operation : 'VENDA',
      erpData: q.erpData,
      customerName: q.customerName,
      customerDoc: q.customerDoc,
      personType: q.personType,
      originZip: q.originZip,
      destZip: q.destZip,
      destCity: q.destCity,
      destUf: q.destUf,
      cargoValue: Number(q.cargoValue),
      realWeight: Number(q.realWeight),
      cubicMeters: Number(q.cubicMeters),
      volumes: q.volumes,
      quoteDate: iso(q.quoteDate),
      input: q.input,
      results: q.results as unknown as QuoteResult[],
      bestTotal: q.bestTotal === null ? null : Number(q.bestTotal),
      status: q.status,
      selectedTableId: q.selectedTableId,
      selectedVersionId: q.selectedVersionId,
      selectedCarrierId: q.selectedCarrierId,
      selectedTotal: q.selectedTotal === null ? null : Number(q.selectedTotal),
      selectedAt: q.selectedAt,
      selectedByName: q.selectedByName,
      selectionNote: q.selectionNote,
      expiredAllowedReason: q.expiredAllowedReason,
      notes: q.notes,
      sellerId: q.sellerId,
      sellerName: q.sellerName,
      createdByName: q.createdByName,
      createdAt: q.createdAt,
    }
  }

  /** Vendedor da cotação: o escolhido (precisa ser da empresa) ou o vendedor ligado ao usuário. */
  private async quoteSeller(user: AuthUser, sellerId: string | null | undefined) {
    if (sellerId) {
      const s = await this.prisma.seller.findFirst({ where: { id: sellerId, tenantId: user.tenantId }, select: { id: true, name: true } })
      if (!s) throw new BadRequestException('Vendedor não encontrado.')
      // Quem só vê as próprias cotações não cota em nome de outro vendedor.
      const own = await this.ownQuoteScope(user)
      if (own && !own.all && own.sellerId !== s.id) throw new ForbiddenException('Seu perfil só faz cotação no seu nome.')
      return s
    }
    return this.prisma.seller.findFirst({ where: { tenantId: user.tenantId, userId: user.id }, select: { id: true, name: true } })
  }

  /**
   * Perfil com "Cotação de frete" só nos próprios (alcance OWN): as cotações do vendedor ligado ao usuário e as que ele
   * mesmo fez. null = vê de todos.
   */
  private async ownQuoteScope(user: AuthUser): Promise<{ sellerId: string | null; where: Prisma.FreightQuoteWhereInput; all?: boolean } | null> {
    // Perfil que só cota compra ou só venda (setor de compras, vendedores) vê só as cotações desse tipo.
    const mode = user.role.isSystem ? 'AMBOS' : ((await this.prisma.role.findUnique({ where: { id: user.role.id }, select: { freightQuoteMode: true } }))?.freightQuoteMode ?? 'AMBOS')
    // As transferências entre filiais aparecem para todos.
    const byMode: Prisma.FreightQuoteWhereInput | null = mode === 'VENDA' || mode === 'COMPRA' ? { operation: { in: [mode, 'TRANSFERENCIA'] } } : null
    if (user.role.isSystem || (user.permissions.fretes_cotacao?.scope ?? 'ALL') !== 'OWN') return byMode ? { sellerId: null, where: byMode, all: true } : null
    const me = await this.prisma.seller.findFirst({ where: { tenantId: user.tenantId, userId: user.id }, select: { id: true } })
    const mine: Prisma.FreightQuoteWhereInput = { OR: [{ createdById: user.id }, ...(me ? [{ sellerId: me.id }] : [])] }
    return { sellerId: me?.id ?? null, where: byMode ? { AND: [byMode, mine] } : mine }
  }

  /** Vendedores para a cotação e o filtro do histórico (quem só vê as próprias, só ele). */
  async quoteSellers(user: AuthUser) {
    assertCan(user, 'fretes_cotacao', 'view')
    const own = await this.ownQuoteScope(user)
    const rows = await this.prisma.seller.findMany({ where: { tenantId: user.tenantId, ...(own && !own.all ? { id: own.sellerId ?? '00000000-0000-0000-0000-000000000000' } : { active: true }) }, select: { id: true, name: true, userId: true }, orderBy: { name: 'asc' } })
    return { own: !!own && !own.all, mine: rows.find((r) => r.userId === user.id)?.id ?? null, sellers: rows.map((r) => ({ id: r.id, name: r.name })) }
  }

  private async find(user: AuthUser, id: string) {
    const units = allowedUnits(user, 'fretes_cotacao')
    const own = await this.ownQuoteScope(user)
    const q = await this.prisma.freightQuote.findFirst({ where: { id, tenantId: user.tenantId, ...(units ? { unitId: { in: units } } : {}), ...(own ? { AND: [own.where] } : {}) } })
    if (!q) throw new NotFoundException('Cotação não encontrada.')
    return q
  }

  async get(user: AuthUser, id: string) {
    assertCan(user, 'fretes_cotacao', 'view')
    const q = await this.find(user, id)
    // Dados da filial que cotou: cabeçalho da cotação impressa (razão social, CNPJ e endereço).
    const unit = await this.prisma.unit.findUnique({ where: { id: q.unitId }, select: { name: true, legalName: true, cnpj: true, address: true, city: true, state: true, zip: true } })
    return { ...this.view(q, unit?.name), unit: unit ?? null }
  }

  async list(user: AuthUser, f: { unitId?: string; carrierId?: string; status?: string; from?: string; to?: string; search?: string; page?: number; sellerId?: string; operation?: 'VENDA' | 'COMPRA' | 'TRANSFERENCIA' }) {
    // Filtro "todas menos estas" (!,id1,id2) vira a lista das escolhidas.
    f = { ...f, carrierId: await expandCarrierFilter(this.prisma, user.tenantId, f.carrierId) }
    assertCan(user, 'fretes_cotacao', 'view')
    const units = allowedUnits(user, 'fretes_cotacao')
    const and: Prisma.FreightQuoteWhereInput[] = [{ tenantId: user.tenantId }]
    if (units) and.push({ unitId: { in: units } })
    if (f.unitId) and.push({ unitId: f.unitId })
    const own = await this.ownQuoteScope(user)
    if (own) and.push(own.where)
    if (f.sellerId) and.push({ sellerId: f.sellerId })
    if (f.operation) and.push({ operation: f.operation })
    if (carrierIdsOf(f.carrierId).length) and.push({ selectedCarrierId: { in: carrierIdsOf(f.carrierId) } })
    if (f.status && ['CALCULADA', 'SELECIONADA', 'CANCELADA'].includes(f.status)) and.push({ status: f.status })
    if (f.from) and.push({ createdAt: { gte: new Date(`${f.from}T00:00:00-03:00`) } })
    if (f.to) and.push({ createdAt: { lt: new Date(new Date(`${f.to}T00:00:00-03:00`).getTime() + 86_400_000) } })
    const term = f.search?.trim()
    if (term) {
      const digits = term.replace(/\D/g, '')
      and.push({
        OR: [
          { reference: { contains: term, mode: 'insensitive' } },
          { customerName: { contains: term, mode: 'insensitive' } },
          { destCity: { contains: term, mode: 'insensitive' } },
          // CPF/CNPJ do cliente (com ou sem pontos) e o número do orçamento ou pré-nota da Tcar.
          ...(digits.length >= 5 ? [{ customerDoc: { contains: digits } }, { erpDocNumber: { contains: digits } }] : []),
          ...(digits.length >= 5 ? [{ destZip: { startsWith: digits.slice(0, 8) } }] : []),
          ...(/^\d{1,9}$/.test(term) ? [{ code: Number(term) }] : []),
        ],
      })
    }
    const page = Math.max(1, f.page ?? 1)
    const where = { AND: and }
    const [total, rows, unitRows] = await Promise.all([
      this.prisma.freightQuote.count({ where }),
      this.prisma.freightQuote.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (page - 1) * QUOTES_PAGE, take: QUOTES_PAGE }),
      this.prisma.unit.findMany({ where: { tenantId: user.tenantId }, select: { id: true, name: true } }),
    ])
    return {
      total,
      page,
      pageSize: QUOTES_PAGE,
      items: rows.map((q) => {
        const v = this.view(q, unitRows.find((u) => u.id === q.unitId)?.name)
        const sel = v.results.find((r) => r.tableId === q.selectedTableId)
        return {
          ...v,
          results: undefined,
          input: undefined,
          options: v.results.filter((r) => r.status === 'OK').length,
          selectedCarrierName: sel?.carrierName ?? null,
        }
      }),
    }
  }

  /** Escolha da transportadora. Não sendo a mais barata, pede o motivo (prazo, restrição, regra comercial). */
  async select(user: AuthUser, id: string, d: { tableId: string; note?: string | null }, ctx: RequestCtx) {
    assertCan(user, 'fretes_cotacao', 'edit')
    const q = await this.find(user, id)
    if (q.status === 'CANCELADA') throw new BadRequestException('Cotação cancelada.')
    const results = q.results as unknown as QuoteResult[]
    const r = results.find((x) => x.tableId === d.tableId)
    if (!r || r.status !== 'OK' || r.total === null) throw new BadRequestException('Escolha uma opção calculada (com valor).')
    const note = cleanText(d.note, 500) || null
    const cheapest = Math.min(...results.filter((x) => x.status === 'OK' && x.total !== null).map((x) => x.total!))
    if (r.total > cheapest + 0.004 && (!note || note.length < 5)) throw new BadRequestException('Esta não é a opção mais barata: informe o motivo da escolha (ex.: prazo, restrição de entrega, pedido do cliente).')
    const updated = await this.prisma.freightQuote.update({
      where: { id },
      data: { status: 'SELECIONADA', selectedTableId: r.tableId, selectedVersionId: r.versionId, selectedCarrierId: r.carrierId, selectedTotal: r.total, selectedAt: new Date(), selectedByName: user.name, selectionNote: note },
    })
    await this.audit.byUser(user, ctx, 'frete.cotacao.transportadora_escolhida', 'freight_quote', id, { cotacao: q.code, transportadora: r.carrierName, tabela: r.tableName, versao: r.versionNumber, valor: r.total, maisBarata: cheapest, motivo: note })
    return this.view(updated)
  }

  async cancel(user: AuthUser, id: string, ctx: RequestCtx) {
    assertCan(user, 'fretes_cotacao', 'edit')
    const q = await this.find(user, id)
    const updated = await this.prisma.freightQuote.update({ where: { id }, data: { status: 'CANCELADA' } })
    await this.audit.byUser(user, ctx, 'frete.cotacao.cancelada', 'freight_quote', id, { cotacao: q.code })
    return this.view(updated)
  }

  /** Cancelar várias cotações de uma vez (as já canceladas ficam como estão). */
  async bulkCancel(user: AuthUser, ids: string[], ctx: RequestCtx) {
    assertCan(user, 'fretes_cotacao', 'edit')
    const list = [...new Set(ids)]
    if (!list.length) throw new BadRequestException('Escolha ao menos uma cotação.')
    let cancelled = 0
    for (const id of list) {
      const q = await this.find(user, id)
      if (q.status === 'CANCELADA') continue
      await this.prisma.freightQuote.update({ where: { id }, data: { status: 'CANCELADA' } })
      await this.audit.byUser(user, ctx, 'frete.cotacao.cancelada', 'freight_quote', id, { cotacao: q.code, emLote: true })
      cancelled++
    }
    return { cancelled }
  }

  /**
   * Refaz o cálculo com as entradas e as mesmas versões de tabela gravadas na cotação, e compara com o resultado original.
   * Diferença aqui indica alteração indevida de dados (versões publicadas não mudam).
   */
  async reproduce(user: AuthUser, id: string) {
    assertCan(user, 'fretes_cotacao', 'view')
    const q = await this.find(user, id)
    const input = q.input as unknown as QuoteInput
    const original = (q.results as unknown as QuoteResult[]).filter((r) => r.status === 'OK' && r.tableId && r.versionId)
    const p = await this.prepare(user, { ...input, destCity: q.destCity, destUf: q.destUf })
    const tables = await this.prisma.freightTable.findMany({ where: { id: { in: original.map((r) => r.tableId!) }, tenantId: user.tenantId }, include: { carrier: true } })
    const out = []
    for (const o of original) {
      const t = tables.find((x) => x.id === o.tableId)
      if (!t) {
        out.push({ tableId: o.tableId, carrierName: o.carrierName, versionNumber: o.versionNumber, original: o.total, recalculated: null, same: false, reason: 'Tabela não encontrada.' })
        continue
      }
      const r = await this.evaluate(t, p, input, { allowExpired: true, forceVersionId: o.versionId!, fees: o.recipientFees, ...(o.icms ? { icmsRate: o.icms.rate } : {}) })
      const original = o.total === null ? null : Math.round((o.total - dropOffOf(o)) * 100) / 100
      out.push({ tableId: o.tableId, carrierName: o.carrierName, versionNumber: o.versionNumber, original, recalculated: r.total, same: r.status === 'OK' && r.total === original, reason: r.status === 'OK' ? null : r.reason })
    }
    return { code: q.code, quoteDate: iso(q.quoteDate), allSame: out.every((x) => x.same), items: out }
  }

  /**
   * Valor esperado de um CT-e sem cotação ligada: recalcula com as tabelas da transportadora vigentes na data do CT-e
   * (a mais barata que atende, na versão publicada naquela data), com as taxas da lista do destinatário. null quando
   * nenhuma tabela calcula.
   */
  /**
   * Filiais que saem do mesmo lugar valem juntas: mesmo CNPJ (ex.: E-commerce e Matriz, mesmo CNPJ em Maravilha) ou a
   * mesma cidade de origem. A tabela cadastrada para uma vale para as outras, na cotação e na conciliação.
   */
  private async siblingUnits(tenantId: string, unitId: string, originCity?: string | null, originUf?: string | null) {
    const units = await this.prisma.unit.findMany({ where: { tenantId }, select: { id: true, cnpj: true, city: true, state: true } })
    const self = units.find((u) => u.id === unitId)
    const city = originCity ?? self?.city ?? null
    const uf = originUf ?? self?.state ?? null
    const same = (a: string | null | undefined, b: string | null | undefined) => !!a && !!b && a.localeCompare(b, 'pt-BR', { sensitivity: 'base' }) === 0
    return [...new Set(units.filter((u) => u.id === unitId || (self?.cnpj && u.cnpj === self.cnpj) || (city && same(u.city, city) && (!uf || !u.state || u.state === uf))).map((u) => u.id))]
  }

  async expectedByTable(user: AuthUser, d: { unitId: string; carrierId: string; destZip: string; destCity: string | null; destUf: string | null; personType: 'PF' | 'PJ'; recipientDoc: string | null; cargoValue: number; weight: number; date: Date; originCity?: string | null; originUf?: string | null }) {
    const input: QuoteInput = { unitId: d.unitId, destZip: d.destZip, destCity: d.destCity, destUf: d.destUf, personType: d.personType, cargoValue: d.cargoValue, weight: d.weight, quoteDate: d.date.toISOString().slice(0, 10) }
    let p: Awaited<ReturnType<CotacaoService['prepare']>>
    try {
      // A origem é a do CT-e: a filial não precisa ter o CEP de expedição cadastrado para conferir.
      p = await this.prepare(user, input, true)
    } catch (e) {
      return { reasons: [{ table: 'Dados do CT-e', reason: (e as Error).message }], noTables: false }
    }
    const all = await this.prisma.freightTable.findMany({ where: { tenantId: user.tenantId, carrierId: d.carrierId, status: { not: 'RASCUNHO' }, redispatch: false }, include: { carrier: true } })
    // Filiais que saem do mesmo lugar valem juntas: mesmo CNPJ (ex.: E-commerce faturado pela Matriz) ou a mesma cidade de
    // origem do CT-e. Assim a tabela cadastrada para a Matriz confere o CT-e que caiu no E-commerce.
    const siblings = new Set(await this.siblingUnits(user.tenantId, d.unitId, d.originCity, d.originUf))
    const tables = all.filter((t) => !t.unitIds.length || t.unitIds.some((id) => siblings.has(id)))
    const fees = await this.feesFor([d.carrierId], { recipientDoc: d.recipientDoc, destZip: p.destZip, destCity: p.destCity, destUf: p.destUf })
    // Versão de cada tabela na data do CT-e: a última publicada até lá, ou uma publicada depois que corrige a anterior
    // e vale desde uma data (ctesFrom) até o CT-e.
    const versions = pickVersionsAt(await this.prisma.freightTableVersion.findMany({ where: { tableId: { in: tables.map((t) => t.id) }, publishedAt: { not: null } }, select: { id: true, tableId: true, publishedAt: true, ctesFrom: true } }), d.date)
    const results = await Promise.all(tables.map((t) => this.evaluate(t, p, input, { allowExpired: false, fees: fees.map(feeComponent), versionAt: versions.get(t.id) ?? null })))
    const best = results.filter((r) => r.status === 'OK' && r.total !== null).sort((a, b) => a.total! - b.total!)[0] ?? null
    // Sem resultado: o motivo de cada tabela, para quem confere saber o que ajustar (filial, vigência, destino, peso...).
    const reasons = [
      ...results.map((r) => ({ table: r.tableName ?? 'Tabela', reason: r.reason ?? r.status })),
      ...all.filter((t) => !tables.includes(t)).map((t) => ({ table: t.name, reason: 'Não vale para a filial deste CT-e (confira as filiais da tabela).' })),
    ]
    return best ?? { reasons, noTables: !all.length }
  }

  /**
   * Regras da faixa de CEP que contém o CEP. Primeiro a faixa que começa mais perto (uma leitura no índice versão + CEP,
   * sem transação); só se ela não cobrir o CEP (faixas sobrepostas ou CEP fora da tabela) faz a busca completa. Buscar
   * direto "início ≤ CEP ≤ fim" fazia o Postgres ler a tabela de regras inteira, e tabelas grandes (Azul) passavam do
   * tempo da cotação.
   */
  private async rulesByCep(versionId: string, zip: number) {
    const near = await this.prisma.freightRule.findFirst({ where: { versionId, cepStart: { lte: zip } }, orderBy: { cepStart: 'desc' }, select: { cepStart: true } })
    if (!near || near.cepStart === null) return []
    const rows = await this.prisma.freightRule.findMany({ where: { versionId, cepStart: near.cepStart, cepEnd: { gte: zip } }, take: 2000 })
    if (rows.length) return rows
    return this.prisma.freightRule.findMany({ where: { versionId, cepStart: { lte: zip }, cepEnd: { gte: zip } }, take: 2000 })
  }

  /** Simulador do editor de componentes: calcula com uma versão específica (inclusive rascunho), sem salvar. */
  async simulate(user: AuthUser, d: QuoteInput & { tableId: string; versionId: string }) {
    assertCan(user, 'fretes_tabelas', 'view')
    const t = await this.prisma.freightTable.findFirst({ where: { id: d.tableId, tenantId: user.tenantId, ...unitListWhere(allowedUnits(user, 'fretes_tabelas')) }, include: { carrier: true } })
    if (!t) throw new NotFoundException('Tabela de frete não encontrada.')
    const v = await this.prisma.freightTableVersion.findFirst({ where: { id: d.versionId, tableId: t.id } })
    if (!v) throw new NotFoundException('Versão não encontrada.')
    const unitId = d.unitId || t.unitIds[0] || (await this.prisma.unit.findFirst({ where: { tenantId: user.tenantId, active: true }, orderBy: { isHeadquarters: 'desc' } }))?.id
    if (!unitId) throw new BadRequestException('Cadastre uma filial antes de simular.')
    const p = await this.prepare(user, { ...d, unitId }, true)
    const r = await this.evaluate(t, p, d, { allowExpired: true, forceVersionId: v.id })
    return { ...r, destCity: p.destCity, destUf: p.destUf, measures: p.measures }
  }
}
