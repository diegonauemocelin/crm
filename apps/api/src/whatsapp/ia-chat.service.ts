import { BadRequestException, Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common'
import { GEMINI_MODELS, SECRET_KEY } from '../assistente/constantes'
import { geminiKeyError, geminiModelsFor } from '../mercado/gemini-modelos'
import { decrypt } from '../common/crypto'
import type { AuthUser } from '../common/types'
import { FilesService } from '../files/files.service'
import type { Prisma } from '../generated/prisma/client'
import { PrismaService } from '../prisma/prisma.service'
import { SettingsService } from '../settings/settings.service'
import { ChatService } from './chat.service'
import { isRateLimit } from './qualidade'
import { audioMime, type ChatLine, type ChatSummary, cleanSuggestion, cleanTranscript, parseSummary, searchTerms, suggestPrompt, SUMMARY_AUDIO_MAX, SUMMARY_MEDIA_MAX, SUMMARY_MEDIA_MAX_BYTES, SUMMARY_MEDIA_MIMES, summaryLine, summaryNote, summaryPrompt, TRANSCRIBE_KEY, TRANSCRIBE_MAX_BYTES, TRANSCRIBE_PROMPT } from './ia-chat'

const GEMINI_API = 'https://generativelanguage.googleapis.com/v1beta/models'
const TICK_MS = 30_000
/** Áudios transcritos por volta (o plano gratuito do Gemini tem limite por minuto). */
const PER_TICK = 4
/** Só áudios recentes entram na transcrição automática (o histórico antigo não). */
const RECENT_MS = 2 * 86_400_000

/**
 * IA no chat do WhatsApp com o Gemini (plano gratuito do Google, a chave já cadastrada no CRM):
 * - transcrição dos áudios recebidos (automática, quando ligada em Configurações, ou num clique no áudio);
 * - resposta sugerida para o atendente, com a conversa e a base de conhecimento/aplicações do Assistente ML. Nada é
 *   enviado sozinho: o texto vai para a caixa de mensagem e o atendente revisa.
 */
@Injectable()
export class IaChatService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger('IaChat')
  private timer: NodeJS.Timeout | null = null
  private running = false

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly files: FilesService,
    private readonly chat: ChatService,
  ) {}

  onApplicationBootstrap() {
    this.timer = setInterval(() => void this.tick(), TICK_MS)
    this.timer.unref()
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer)
  }

  /** Chave do Gemini: a do Assistente ML ou, se não houver, a do e-mail marketing. */
  private async key(tenantId: string) {
    let enc = (await this.settings.get<{ enc?: string }>(tenantId, SECRET_KEY('gemini'), {})).enc
    if (!enc) enc = (await this.settings.get<{ apiKeyEnc?: string | null }>(tenantId, 'email_ia', {})).apiKeyEnc ?? undefined
    if (!enc) return null
    try {
      return decrypt(enc)
    } catch {
      return null
    }
  }

  private async gemini(apiKey: string, parts: Record<string, unknown>[], maxTokens: number) {
    let last = ''
    for (const model of await geminiModelsFor(apiKey, GEMINI_MODELS)) {
      const res = await fetch(`${GEMINI_API}/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify({ contents: [{ role: 'user', parts }], generationConfig: { temperature: 0.2, maxOutputTokens: maxTokens } }),
        signal: AbortSignal.timeout(2 * 60_000),
      }).catch((e: unknown) => {
        last = (e as Error).message
        return null
      })
      if (!res) continue
      const data = (await res.json().catch(() => ({}))) as { error?: { message?: string }; candidates?: { content?: { parts?: { text?: string }[] } }[] }
      if (!res.ok) {
        last = data.error?.message ?? `HTTP ${res.status}`
        if (geminiKeyError(res.status, last)) break
        continue
      }
      return (data.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? '').join('')
    }
    throw new Error(last || 'o Gemini não respondeu')
  }

  // ---------- Transcrição ----------

  async transcribeConfig(tenantId: string) {
    const c = await this.settings.get<{ enabled?: boolean }>(tenantId, TRANSCRIBE_KEY, {})
    return { enabled: c.enabled === true, hasKey: !!(await this.key(tenantId)) }
  }

  async setTranscribe(tenantId: string, enabled: boolean) {
    await this.settings.set(tenantId, TRANSCRIBE_KEY, { enabled })
    return this.transcribeConfig(tenantId)
  }

  private async transcribeOne(tenantId: string, apiKey: string, m: { id: string; fileId: string | null; mime: string | null }) {
    if (!m.fileId) return null
    const { content } = await this.files.read(m.fileId)
    if (content.length > TRANSCRIBE_MAX_BYTES) {
      await this.prisma.whatsappMessage.update({ where: { id: m.id }, data: { transcriptStatus: 'GRANDE' } })
      return null
    }
    const text = cleanTranscript(await this.gemini(apiKey, [{ inline_data: { mime_type: audioMime(m.mime), data: content.toString('base64') } }, { text: TRANSCRIBE_PROMPT }], 4096))
    await this.prisma.whatsappMessage.update({ where: { id: m.id }, data: { transcript: text, transcriptStatus: text ? 'OK' : 'VAZIO' } })
    return text
  }

  /** Tem chave do Gemini para transcrever? */
  async canTranscribe(tenantId: string) {
    return !!(await this.key(tenantId))
  }

  /**
   * Transcreve um áudio para a Qualidade do atendimento (do vendedor ou do cliente), mesmo com a transcrição automática
   * desligada. Sem chave: null. Erro de limite do Gemini sobe (a análise tenta de novo depois); outro erro marca o áudio.
   */
  async transcribeForQuality(tenantId: string, m: { id: string; fileId: string | null; mime: string | null }) {
    const key = await this.key(tenantId)
    if (!key || !m.fileId) return null
    try {
      return await this.transcribeOne(tenantId, key, m)
    } catch (e) {
      const msg = (e as Error).message
      if (!isRateLimit(msg)) await this.prisma.whatsappMessage.update({ where: { id: m.id }, data: { transcriptStatus: 'ERRO' } }).catch(() => undefined)
      throw e
    }
  }

  /** Transcrição automática dos áudios recebidos, nas empresas que ligaram. */
  async tick() {
    if (this.running) return
    this.running = true
    try {
      const on = await this.prisma.tenantSetting.findMany({ where: { key: TRANSCRIBE_KEY }, select: { tenantId: true, value: true } })
      for (const t of on.filter((x) => (x.value as { enabled?: boolean } | null)?.enabled === true)) {
        const key = await this.key(t.tenantId)
        if (!key) continue
        const where: Prisma.WhatsappMessageWhereInput = { tenantId: t.tenantId, type: 'audio', fromMe: false, mediaStatus: 'OK', fileId: { not: null }, transcript: null, transcriptStatus: null, deletedAt: null, sentAt: { gte: new Date(Date.now() - RECENT_MS) } }
        const list = await this.prisma.whatsappMessage.findMany({ where, orderBy: { sentAt: 'desc' }, take: PER_TICK, select: { id: true, fileId: true, mime: true } })
        for (const m of list) {
          try {
            await this.transcribeOne(t.tenantId, key, m)
          } catch (e) {
            this.logger.warn(`Áudio não transcrito: ${(e as Error).message}`)
            await this.prisma.whatsappMessage.update({ where: { id: m.id }, data: { transcriptStatus: 'ERRO' } }).catch(() => undefined)
          }
        }
      }
    } catch (e) {
      this.logger.warn(`Transcrição: ${(e as Error).message}`)
    } finally {
      this.running = false
    }
  }

  // ---------- Resposta sugerida ----------

  async suggest(user: AuthUser, conversationId: string) {
    const conv = await this.chat.conversationFor(user, conversationId)
    const key = await this.key(user.tenantId)
    if (!key) throw new BadRequestException('Falta a chave do Gemini: cadastre em Marketplaces › Assistente ML › Configurações ou no e-mail marketing.')
    const msgs = await this.prisma.whatsappMessage.findMany({ where: { conversationId, internal: false }, orderBy: { sentAt: 'desc' }, take: 20, select: { fromMe: true, type: true, text: true, transcript: true } })
    const lines: ChatLine[] = msgs
      .reverse()
      .map((m) => ({ fromMe: m.fromMe, text: (m.text || m.transcript || (m.type === 'texto' ? '' : `[${m.type}]`)).slice(0, 800) }))
      .filter((l) => l.text)
    if (!lines.some((l) => !l.fromMe)) throw new BadRequestException('O cliente ainda não escreveu nada nesta conversa.')
    const terms = searchTerms(lines)
    const or = (fields: string[]) => terms.flatMap((t) => fields.map((f) => ({ [f]: { contains: t, mode: 'insensitive' as const } })))
    const [knowledge, apps] = terms.length
      ? await Promise.all([
          this.prisma.assistKnowledge.findMany({ where: { tenantId: user.tenantId, status: 'ativo', OR: or(['title', 'question', 'answer', 'partCode', 'product', 'model']) }, take: 6, select: { title: true, answer: true } }),
          this.prisma.assistApplication.findMany({ where: { tenantId: user.tenantId, validationStatus: 'confirmada', OR: or(['partCode', 'productName', 'machineModel', 'application']) }, take: 8, select: { partCode: true, productName: true, machineBrand: true, machineModel: true, application: true } }),
        ])
      : [[], []]
    // Produtos do catálogo da loja (Magazord) pelo código ou pelo nome: a peça certa vai junto, com o link.
    const catalog = terms.length
      ? await this.prisma.storeProduct.findMany({ where: { tenantId: user.tenantId, active: true, OR: or(['code', 'name']) }, orderBy: [{ stock: 'desc' }], take: 5, select: { code: true, name: true, url: true, image: true, stock: true } })
      : []
    const company = (await this.settings.branding(user.tenantId).catch(() => null))?.shortName || 'nossa empresa'
    const prompt = suggestPrompt({
      catalog: catalog.map((p) => `${p.code} · ${p.name}${p.stock != null ? (p.stock > 0 ? ' · em estoque' : ' · sem estoque') : ''}`.slice(0, 300)),
      company,
      agent: user.name.split(' ')[0] ?? user.name,
      client: conv.name ?? null,
      lines,
      knowledge: knowledge.map((k) => `${k.title}: ${k.answer}`.slice(0, 600)),
      products: apps.map((a) => [a.partCode, a.productName, [a.machineBrand, a.machineModel].filter(Boolean).join(' '), a.application].filter(Boolean).join(' · ').slice(0, 300)),
    })
    try {
      const text = cleanSuggestion(await this.gemini(key, [{ text: prompt }], 1024))
      if (!text) throw new Error('resposta vazia')
      return { text, used: { knowledge: knowledge.length, products: apps.length }, catalog: catalog.map((p) => ({ code: p.code, name: p.name, url: p.url, image: p.image, inStock: p.stock == null ? null : p.stock > 0 })) }
    } catch (e) {
      throw new BadRequestException(`O Gemini não sugeriu uma resposta: ${(e as Error).message}`)
    }
  }

  // ---------- Resumo da conversa ----------

  private async lines(conversationId: string, take = 60) {
    const msgs = await this.prisma.whatsappMessage.findMany({ where: { conversationId, internal: false }, orderBy: { sentAt: 'desc' }, take, select: { fromMe: true, type: true, text: true, transcript: true, fileName: true } })
    return msgs
      .reverse()
      .map((m) => summaryLine(m))
      .filter((l): l is ChatLine => !!l)
  }

  /**
   * Conversa para o resumo: transcreve antes os áudios recentes que ainda não têm texto (dos dois lados) e anexa as
   * imagens, prints e PDFs mais recentes, que o Gemini lê junto com o texto (ex.: o orçamento mandado como print).
   */
  private async summaryInput(tenantId: string, apiKey: string, conversationId: string, take = 60) {
    const msgs = (
      await this.prisma.whatsappMessage.findMany({
        where: { conversationId, internal: false, deletedAt: null },
        orderBy: { sentAt: 'desc' },
        take,
        select: { id: true, fromMe: true, type: true, text: true, transcript: true, transcriptStatus: true, fileName: true, fileId: true, mime: true, mediaStatus: true },
      })
    ).reverse()
    // Áudios sem transcrição (os mais recentes primeiro), um de cada vez.
    const pend = msgs.filter((m) => m.type === 'audio' && !m.transcript && !m.transcriptStatus && m.mediaStatus === 'OK' && m.fileId).slice(-SUMMARY_AUDIO_MAX)
    for (const m of pend) {
      try {
        m.transcript = (await this.transcribeOne(tenantId, apiKey, m)) || null
      } catch (e) {
        this.logger.warn(`Resumo: áudio ${m.id} sem transcrição: ${(e as Error).message}`)
        if (isRateLimit((e as Error).message)) break
      }
    }
    // Imagens e PDFs mais recentes viram anexos (numerados na ordem da conversa).
    const media = msgs.filter((m) => (m.type === 'imagem' || m.type === 'documento') && m.mediaStatus === 'OK' && m.fileId && SUMMARY_MEDIA_MIMES.includes((m.mime || '').split(';')[0]!.trim().toLowerCase())).slice(-SUMMARY_MEDIA_MAX)
    const parts: Record<string, unknown>[] = []
    const anexo = new Map<string, number>()
    for (const m of media) {
      try {
        const { content } = await this.files.read(m.fileId!)
        if (content.length > SUMMARY_MEDIA_MAX_BYTES) continue
        const n = anexo.size + 1
        anexo.set(m.id, n)
        parts.push({ text: `Anexo ${n} (${m.fromMe ? 'enviado pelo atendente' : 'enviado pelo cliente'}):` }, { inline_data: { mime_type: (m.mime || '').split(';')[0]!.trim().toLowerCase(), data: content.toString('base64') } })
      } catch (e) {
        this.logger.warn(`Resumo: anexo ${m.id} não abriu: ${(e as Error).message}`)
      }
    }
    const lines = msgs.map((m) => summaryLine(m, anexo.get(m.id))).filter((l): l is ChatLine => !!l)
    return { lines, parts }
  }

  /**
   * Resumo da conversa (o que o cliente quer, peças citadas, o que falta, próximo passo). Fica guardado na conversa
   * até chegar mensagem nova: abrir de novo não gasta outra chamada do Gemini. auto = só quando já tem conversa o
   * bastante (o painel pede sozinho ao abrir).
   */
  async summary(user: AuthUser, conversationId: string, opts: { force?: boolean; auto?: boolean; byTenant?: boolean } = {}): Promise<{ summary: ChatSummary | null; at: Date | null; reason?: string }> {
    // byTenant: ação do servidor depois de um repasse já autorizado (quem repassou pode não ver mais a conversa).
    const conv = opts.byTenant
      ? await this.prisma.whatsappConversation.findFirst({ where: { id: conversationId, tenantId: user.tenantId }, select: { id: true } })
      : await this.chat.conversationFor(user, conversationId)
    if (!conv) return { summary: null, at: null, reason: 'Conversa não encontrada.' }
    const row = await this.prisma.whatsappConversation.findUnique({ where: { id: conv.id }, select: { aiSummary: true, aiSummaryFor: true, lastMessageAt: true, category: true } })
    const fresh = row?.aiSummary && row.aiSummaryFor && row.lastMessageAt && row.aiSummaryFor.getTime() >= row.lastMessageAt.getTime()
    if (fresh && !opts.force) return { summary: row!.aiSummary as unknown as ChatSummary, at: row!.aiSummaryFor }
    if (row?.category === 'GRUPO') return { summary: null, at: null, reason: 'Grupos não têm resumo.' }
    const lines = await this.lines(conv.id)
    const fromClient = lines.filter((l) => !l.fromMe).length
    if (opts.auto && (lines.length < 4 || fromClient < 2)) return { summary: (row?.aiSummary as unknown as ChatSummary) ?? null, at: row?.aiSummaryFor ?? null, reason: 'Conversa curta: peça o resumo quando quiser.' }
    if (!fromClient) return { summary: null, at: null, reason: 'O cliente ainda não escreveu nada nesta conversa.' }
    const key = await this.key(user.tenantId)
    if (!key) return { summary: null, at: null, reason: 'Falta a chave do Gemini: cadastre em Marketplaces › Assistente ML › Configurações ou no e-mail marketing.' }
    const company = (await this.settings.branding(user.tenantId).catch(() => null))?.shortName || 'nossa empresa'
    try {
      const input = await this.summaryInput(user.tenantId, key, conv.id)
      const s = parseSummary(await this.gemini(key, [{ text: summaryPrompt({ company, lines: input.lines }) }, ...input.parts], 4096))
      if (!s) throw new Error('resposta sem o resumo')
      const at = row?.lastMessageAt ?? new Date()
      await this.prisma.whatsappConversation.update({ where: { id: conv.id }, data: { aiSummary: s as unknown as Prisma.InputJsonValue, aiSummaryFor: at } })
      return { summary: s, at }
    } catch (e) {
      const msg = (e as Error).message
      return { summary: (row?.aiSummary as unknown as ChatSummary) ?? null, at: row?.aiSummaryFor ?? null, reason: isRateLimit(msg) ? 'O Gemini está no limite de uso agora. Tente de novo em alguns minutos.' : `O Gemini não resumiu: ${msg.slice(0, 160)}` }
    }
  }

  /** Repasse para outra pessoa: o resumo entra como nota interna na conversa (quem recebe lê sem rolar tudo). */
  async noteOnTransfer(user: AuthUser, conversationId: string) {
    try {
      const r = await this.summary(user, conversationId, { auto: true, byTenant: true })
      if (!r.summary) return
      // Nota da IA (não da pessoa): entra direto, sem a permissão de escrever nota interna.
      await this.prisma.whatsappMessage.create({ data: { tenantId: user.tenantId, conversationId, waId: `nota:ia:${Date.now()}:${conversationId.slice(0, 8)}`, fromMe: true, type: 'nota', text: summaryNote(r.summary), internal: true, sentByName: 'Resumo da IA', status: 'NOTA', sentAt: new Date() } })
      await this.prisma.whatsappConversation.update({ where: { id: conversationId }, data: { noteUnread: true } })
    } catch (e) {
      this.logger.warn(`Resumo no repasse: ${(e as Error).message}`)
    }
  }
}
