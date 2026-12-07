// Qualidade do atendimento no WhatsApp: a cada 2 minutos lê as mensagens novas dos vendedores (regras grátis); conforme
// o modo, a IA (Claude Haiku) confirma ou descarta o que as regras marcaram, ou lê uma vez por dia as conversas do dia.
// A conversa ganha a cor do pior apontamento em aberto (vermelho/amarelo), que aparece na lista e no chat.

import Anthropic from '@anthropic-ai/sdk'
import { Body, Controller, ForbiddenException, Get, HttpCode, Injectable, Logger, NotFoundException, type OnApplicationBootstrap, type OnModuleDestroy, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common'
import { ApiPropertyOptional, ApiTags } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import { IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator'
import { SECRET_KEY } from '../assistente/constantes'
import { AuditService } from '../audit/audit.service'
import { decrypt } from '../common/crypto'
import { CurrentUser, ReqContext, type RequestCtx } from '../common/decorators'
import { type Action, can } from '../common/permissions'
import type { AuthUser } from '../common/types'
import { PrismaService } from '../prisma/prisma.service'
import { SettingsService } from '../settings/settings.service'
import {
  checkSellerMessage,
  cleanQualityConfig,
  DEFAULT_QUALITY,
  parseAi,
  QUALITY_AI_MODEL,
  QUALITY_AI_PRICE,
  QUALITY_AI_SCHEMA,
  QUALITY_AI_SYSTEM,
  QUALITY_CODE_LABEL,
  type QualityAiResult,
  type QualityConfig,
  isRateLimit,
  spokenText,
  transcript,
} from './qualidade'
import { IaChatService } from './ia-chat.service'

const CONFIG_KEY = 'chat_qualidade'
const STATE_KEY = 'chat_qualidade.estado'
const TICK_MS = 2 * 60_000
/** Mensagens do vendedor lidas por rodada (por empresa). */
const BATCH = 400
/** Espera depois da mensagem para ver se o vendedor completou com uma alternativa. */
const SETTLE_MS = 10 * 60_000
/** Áudios transcritos por rodada (o plano gratuito do Gemini tem limite por minuto); o resto fica para a próxima. */
const AUDIO_PER_SCAN = 20
/** Áudios transcritos por conversa antes da IA ler. */
const AUDIO_PER_CONVERSATION = 15

/** Áudio que precisa de transcrição (e ainda pode ter). */
interface AudioMsg {
  id: string
  type: string
  text: string | null
  transcript: string | null
  transcriptStatus: string | null
  mediaStatus: string | null
  fileId: string | null
  mime: string | null
  createdAt: Date
}
const MSG_SELECT = { id: true, type: true, text: true, transcript: true, transcriptStatus: true, mediaStatus: true, fileId: true, mime: true, createdAt: true } as const
/** Até quando esperar um áudio (download ou limite do Gemini) antes de seguir sem ele, para não travar a análise. */
const AUDIO_WAIT_MS = 6 * 3_600_000

/** Parar a rodada aqui (limite do Gemini ou áudio ainda baixando): a mensagem volta na próxima. */
class RetryLater extends Error {}

interface QualityState {
  /** Cursor: mensagens criadas depois disto ainda não lidas. */
  cursor: string | null
  /** Dia (AAAA-MM-DD) da última análise diária da IA. */
  dailyDone: string | null
  /** Gasto da IA no mês: tokens de entrada e saída e quantas análises. */
  aiMonth: string | null
  aiInput: number
  aiOutput: number
  aiCalls: number
  aiError: string | null
}

const EMPTY_STATE: QualityState = { cursor: null, dailyDone: null, aiMonth: null, aiInput: 0, aiOutput: 0, aiCalls: 0, aiError: null }
const spDay = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })
const spHour = (d: Date) => Number(d.toLocaleString('en-US', { timeZone: 'America/Sao_Paulo', hour: 'numeric', hourCycle: 'h23' }))

@Injectable()
export class ChatQualityService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger('ChatQualidade')
  private timer: NodeJS.Timeout | null = null
  private running = false

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
    private readonly ia: IaChatService,
  ) {}

  onApplicationBootstrap() {
    this.timer = setInterval(() => void this.tick(), TICK_MS)
    this.timer.unref()
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer)
  }

  assertCan(user: AuthUser, action: Action) {
    if (!can(user.permissions, user.role.isSystem, 'monitoramento', action)) throw new ForbiddenException('Só quem monitora as conversas vê a qualidade do atendimento.')
  }

  config(tenantId: string) {
    return this.settings.get<QualityConfig>(tenantId, CONFIG_KEY, DEFAULT_QUALITY).then((c) => ({ ...DEFAULT_QUALITY, ...c }))
  }

  private state(tenantId: string) {
    return this.settings.get<QualityState>(tenantId, STATE_KEY, EMPTY_STATE).then((s) => ({ ...EMPTY_STATE, ...s }))
  }

  private async apiKey(tenantId: string) {
    const r = await this.settings.get<{ enc?: string }>(tenantId, SECRET_KEY('claude'), {})
    if (!r.enc) return null
    try {
      return decrypt(r.enc)
    } catch {
      return null
    }
  }

  // ---------- Rodada ----------

  async tick(now = new Date()) {
    if (this.running) return
    this.running = true
    try {
      const tenants = await this.prisma.whatsappNumber.findMany({ where: { deletedAt: null }, distinct: ['tenantId'], select: { tenantId: true } })
      for (const { tenantId } of tenants) {
        await this.scan(tenantId, now).catch((e: unknown) => this.logger.warn(`Qualidade ${tenantId}: ${(e as Error).message}`))
      }
    } finally {
      this.running = false
    }
  }

  /** Números monitorados: os escolhidos (ou todos), menos os apagados. */
  private async numbers(tenantId: string, cfg: QualityConfig) {
    return this.prisma.whatsappNumber.findMany({ where: { tenantId, deletedAt: null, ...(cfg.numberIds.length ? { id: { in: cfg.numberIds } } : {}) }, select: { id: true } })
  }

  async scan(tenantId: string, now = new Date()) {
    const cfg = await this.config(tenantId)
    if (!cfg.enabled) return
    const st = await this.state(tenantId)
    // Primeira vez: começa de agora (ligar não varre o histórico inteiro).
    if (!st.cursor) return void (await this.settings.set(tenantId, STATE_KEY, { ...st, cursor: now.toISOString() }))
    const nums = (await this.numbers(tenantId, cfg)).map((n) => n.id)
    if (!nums.length) return
    const until = new Date(now.getTime() - SETTLE_MS)
    // Mensagens do vendedor (pelo CRM ou pelo celular do número), não as automáticas nem as notas internas.
    const msgs = await this.prisma.whatsappMessage.findMany({
      where: {
        tenantId,
        fromMe: true,
        internal: false,
        type: { in: ['texto', 'audio'] },
        createdAt: { gt: new Date(st.cursor), lte: until },
        OR: [{ sentById: { not: null } }, { sentByName: null }],
        conversation: { numberId: { in: nums }, category: { not: 'GRUPO' } },
      },
      orderBy: { createdAt: 'asc' },
      take: BATCH,
      select: { ...MSG_SELECT, conversationId: true, sentAt: true, sentByName: true, conversation: { select: { numberId: true } } },
    })
    const created: string[] = []
    const budget = { left: AUDIO_PER_SCAN }
    let stopAt: Date | null = null
    for (const m of msgs) {
      try {
        const said = await this.said(tenantId, cfg, m, budget)
        if (!said) continue
        const after = await this.prisma.whatsappMessage.findMany({
          where: { conversationId: m.conversationId, fromMe: true, internal: false, sentAt: { gt: m.sentAt, lte: new Date(m.sentAt.getTime() + SETTLE_MS) } },
          orderBy: { sentAt: 'asc' },
          take: 5,
          select: MSG_SELECT,
        })
        const next: string[] = []
        for (const a of after) next.push((await this.said(tenantId, cfg, a, budget)) ?? '')
        const hit = checkSellerMessage(said, next)
        if (!hit) continue
        const f = await this.prisma.chatQualityFlag.create({
          data: { tenantId, conversationId: m.conversationId, numberId: m.conversation.numberId, messageId: m.id, code: hit.code, level: hit.level, source: 'REGRA', reason: hit.reason, snippet: `${m.type === 'audio' ? '[áudio] ' : ''}${said}`.slice(0, 300), author: m.sentByName },
        })
        created.push(f.id)
        await this.refresh(m.conversationId)
      } catch (e) {
        if (!(e instanceof RetryLater)) throw e
        // Volta a ler a partir desta mensagem na próxima rodada.
        stopAt = new Date(m.createdAt.getTime() - 1)
        break
      }
    }
    const cursor = stopAt ? stopAt.toISOString() : msgs.length === BATCH ? msgs[msgs.length - 1]!.createdAt.toISOString() : until.toISOString()
    await this.settings.set(tenantId, STATE_KEY, { ...(await this.state(tenantId)), cursor })
    // IA: confirma ou descarta o que as regras marcaram agora.
    if (cfg.mode !== 'REGRAS' && created.length) for (const id of created) await this.aiReview(tenantId, id).catch(() => undefined)
    // IA: uma vez por dia, as conversas do dia.
    if (cfg.mode === 'IA_DIARIA' && spHour(now) >= cfg.dailyHour) {
      const today = spDay(now)
      const fresh = await this.state(tenantId)
      if (fresh.dailyDone !== today) {
        await this.settings.set(tenantId, STATE_KEY, { ...fresh, dailyDone: today })
        void this.daily(tenantId, cfg, nums, now).catch((e: unknown) => this.logger.warn(`Qualidade diária ${tenantId}: ${(e as Error).message}`))
      }
    }
  }

  /** Cor da conversa: o pior apontamento em aberto (vermelho antes de amarelo), ou nenhuma. */
  async refresh(conversationId: string) {
    const open = await this.prisma.chatQualityFlag.findMany({ where: { conversationId, resolvedAt: null }, orderBy: { createdAt: 'desc' }, select: { level: true, reason: true, createdAt: true } })
    const worst = open.find((f) => f.level === 'VERMELHO') ?? open[0] ?? null
    await this.prisma.whatsappConversation.update({ where: { id: conversationId }, data: { qualityLevel: worst?.level ?? null, qualityReason: worst?.reason ?? null, qualityAt: worst?.createdAt ?? null } })
  }

  // ---------- IA ----------

  /**
   * O que a mensagem diz: o texto ou a transcrição do áudio. Áudio sem transcrição é transcrito agora (Gemini), se a
   * análise de áudios está ligada e ainda cabe na rodada; RetryLater quando é para tentar de novo depois.
   */
  private async said(tenantId: string, cfg: QualityConfig, m: AudioMsg, budget: { left: number }, wait = true): Promise<string | null> {
    const retry = wait && Date.now() - m.createdAt.getTime() < AUDIO_WAIT_MS
    if (m.type !== 'audio') return m.text?.trim() ? m.text : null
    if (m.transcript?.trim()) return m.transcript.trim()
    if (!cfg.audio || m.transcriptStatus || !m.fileId) {
      // Áudio ainda baixando: espera (sem fileId e sem status de erro).
      if (cfg.audio && retry && !m.transcriptStatus && (m.mediaStatus === null || m.mediaStatus === 'PENDENTE')) throw new RetryLater()
      return null
    }
    if (m.mediaStatus !== 'OK') return null
    if (budget.left <= 0) {
      if (retry) throw new RetryLater()
      return null
    }
    budget.left--
    try {
      const text = await this.ia.transcribeForQuality(tenantId, m)
      return text?.trim() ? text.trim() : null
    } catch (e) {
      if (retry && isRateLimit((e as Error).message)) throw new RetryLater()
      this.logger.warn(`Áudio ${m.id} não transcrito: ${(e as Error).message}`)
      return null
    }
  }

  /** As últimas mensagens da conversa (textos e áudios transcritos) para a IA ler. */
  private async lines(tenantId: string, conversationId: string) {
    const cfg = await this.config(tenantId)
    const rows = (await this.prisma.whatsappMessage.findMany({ where: { conversationId, internal: false, deletedAt: null, type: { in: ['texto', 'audio'] } }, orderBy: { sentAt: 'desc' }, take: 40, select: { ...MSG_SELECT, fromMe: true } })).reverse()
    const budget = { left: AUDIO_PER_CONVERSATION }
    const out: { fromMe: boolean; text: string }[] = []
    for (const r of rows) {
      if (r.type === 'audio' && !r.transcript) r.transcript = await this.said(tenantId, cfg, r, budget, false)
      const t = spokenText(r)
      if (t) out.push({ fromMe: r.fromMe, text: t })
    }
    return out
  }

  /** Uma chamada ao Claude Haiku com saída em JSON; soma o gasto do mês. */
  private async ask(tenantId: string, convText: string): Promise<QualityAiResult | null> {
    const key = await this.apiKey(tenantId)
    if (!key) {
      await this.saveAi(tenantId, 0, 0, 'Sem a chave da Anthropic (Configurações do Assistente ML › IA).')
      return null
    }
    try {
      const client = new Anthropic({ apiKey: key, timeout: 120_000, maxRetries: 2 })
      const msg = await client.messages.create({
        model: QUALITY_AI_MODEL,
        max_tokens: 2000,
        system: [{ type: 'text', text: QUALITY_AI_SYSTEM, cache_control: { type: 'ephemeral' } }],
        messages: [{ role: 'user', content: `Conversa (mais antiga primeiro):\n${convText}` }],
        output_config: { effort: 'low', format: { type: 'json_schema', schema: QUALITY_AI_SCHEMA as unknown as Record<string, unknown> } },
      })
      await this.saveAi(tenantId, msg.usage.input_tokens + (msg.usage.cache_read_input_tokens ?? 0) + (msg.usage.cache_creation_input_tokens ?? 0), msg.usage.output_tokens, null)
      if (msg.stop_reason === 'refusal' || msg.stop_reason === 'max_tokens') return null
      const text = (msg.content as { type: string; text?: string }[]).map((b) => (b.type === 'text' ? (b.text ?? '') : '')).join('')
      return parseAi(JSON.parse(text))
    } catch (e) {
      const why = e instanceof Anthropic.AuthenticationError ? 'Chave da Anthropic inválida.' : e instanceof Anthropic.RateLimitError ? 'Limite ou saldo da Anthropic esgotado.' : (e as Error).message.slice(0, 200)
      await this.saveAi(tenantId, 0, 0, why)
      return null
    }
  }

  private async saveAi(tenantId: string, input: number, output: number, error: string | null) {
    const st = await this.state(tenantId)
    const month = new Date().toISOString().slice(0, 7)
    const same = st.aiMonth === month
    await this.settings.set(tenantId, STATE_KEY, { ...st, aiMonth: month, aiInput: (same ? st.aiInput : 0) + input, aiOutput: (same ? st.aiOutput : 0) + output, aiCalls: (same ? st.aiCalls : 0) + (input ? 1 : 0), aiError: error })
  }

  /** A IA lê a conversa do apontamento da regra: confirma (com o motivo dela) ou descarta. */
  async aiReview(tenantId: string, flagId: string) {
    const f = await this.prisma.chatQualityFlag.findFirst({ where: { id: flagId, tenantId } })
    if (!f || f.aiVerdict) return
    const r = await this.ask(tenantId, transcript(await this.lines(tenantId, f.conversationId)))
    if (!r) return
    await this.prisma.chatQualityFlag.update({
      where: { id: f.id },
      data: r.problema
        ? { aiVerdict: 'CONFIRMADO', reason: r.motivo || f.reason, ...(r.nivel === 'atencao' ? { level: 'AMARELO' } : {}) }
        : { aiVerdict: 'DESCARTADO', resolvedAt: new Date(), resolvedByName: 'IA (sem problema na conversa)' },
    })
    await this.refresh(f.conversationId)
  }

  /** Análise diária: conversas com mensagem do vendedor hoje, até o teto do dia; só cria apontamento quando a IA vê problema. */
  private async daily(tenantId: string, cfg: QualityConfig, nums: string[], now: Date) {
    const start = new Date(`${spDay(now)}T00:00:00-03:00`)
    const convs = await this.prisma.whatsappConversation.findMany({
      where: { tenantId, numberId: { in: nums }, category: { not: 'GRUPO' }, messages: { some: { fromMe: true, internal: false, sentAt: { gte: start } } } },
      orderBy: { lastMessageAt: 'desc' },
      take: cfg.dailyMax,
      select: { id: true, numberId: true },
    })
    for (const c of convs) {
      // Já analisada hoje (por apontamento de regra revisado ou da IA): pula.
      if (await this.prisma.chatQualityFlag.count({ where: { conversationId: c.id, createdAt: { gte: start }, OR: [{ source: 'IA' }, { aiVerdict: { not: null } }] } })) continue
      const r = await this.ask(tenantId, transcript(await this.lines(tenantId, c.id)))
      if (!r?.problema) continue
      await this.prisma.chatQualityFlag.create({ data: { tenantId, conversationId: c.id, numberId: c.numberId, code: 'IA', level: r.nivel === 'critico' ? 'VERMELHO' : 'AMARELO', source: 'IA', reason: r.motivo || QUALITY_CODE_LABEL.IA, snippet: r.trecho || null, aiVerdict: 'CONFIRMADO' } })
      await this.refresh(c.id)
    }
  }

  // ---------- Tela ----------

  async view(user: AuthUser, days: number) {
    this.assertCan(user, 'view')
    const [cfg, st] = await Promise.all([this.config(user.tenantId), this.state(user.tenantId)])
    const since = new Date(Date.now() - days * 86_400_000)
    const flags = await this.prisma.chatQualityFlag.findMany({ where: { tenantId: user.tenantId, createdAt: { gte: since } }, orderBy: { createdAt: 'desc' }, take: 2000 })
    const [numbers, convs] = await Promise.all([
      this.prisma.whatsappNumber.findMany({ where: { tenantId: user.tenantId, deletedAt: null }, select: { id: true, name: true, sellerIds: true } }),
      this.prisma.whatsappConversation.findMany({ where: { id: { in: [...new Set(flags.map((f) => f.conversationId))] } }, select: { id: true, name: true, phone: true } }),
    ])
    // Por número (o vendedor do número) e motivo; descartadas pela IA não contam.
    const valid = flags.filter((f) => f.aiVerdict !== 'DESCARTADO')
    const byNumber = numbers
      .map((n) => {
        const list = valid.filter((f) => f.numberId === n.id)
        const by: Record<string, number> = {}
        for (const f of list) by[f.code] = (by[f.code] ?? 0) + 1
        return { numberId: n.id, name: n.name, total: list.length, red: list.filter((f) => f.level === 'VERMELHO').length, open: list.filter((f) => !f.resolvedAt).length, byCode: by }
      })
      .filter((x) => x.total)
      .sort((a, b) => b.red - a.red || b.total - a.total)
    const usd = (st.aiInput * QUALITY_AI_PRICE[0] + st.aiOutput * QUALITY_AI_PRICE[1]) / 1_000_000
    return {
      config: cfg,
      codes: QUALITY_CODE_LABEL,
      audio: { hasKey: await this.ia.canTranscribe(user.tenantId) },
      ai: { month: st.aiMonth, calls: st.aiCalls, usd: Math.round(usd * 10_000) / 10_000, error: st.aiError, hasKey: !!(await this.apiKey(user.tenantId)) },
      numbers: numbers.map((n) => ({ id: n.id, name: n.name })),
      byNumber,
      discarded: flags.length - valid.length,
      flags: flags.slice(0, 300).map((f) => ({ ...f, conversation: convs.find((c) => c.id === f.conversationId) ?? null, numberName: numbers.find((n) => n.id === f.numberId)?.name ?? null })),
    }
  }

  async saveConfig(user: AuthUser, raw: Partial<QualityConfig>, ctx: RequestCtx) {
    this.assertCan(user, 'edit')
    const cfg = cleanQualityConfig(raw, await this.config(user.tenantId))
    await this.settings.set(user.tenantId, CONFIG_KEY, cfg)
    await this.audit.byUser(user, ctx, 'whatsapp.qualidade_config', 'tenant_setting', CONFIG_KEY, { ligado: cfg.enabled, modo: cfg.mode })
    return cfg
  }

  /** Apontamentos em aberto da conversa (aviso no chat). */
  async ofConversation(user: AuthUser, conversationId: string) {
    if (!can(user.permissions, user.role.isSystem, 'monitoramento', 'view')) return []
    return this.prisma.chatQualityFlag.findMany({ where: { tenantId: user.tenantId, conversationId, resolvedAt: null }, orderBy: { createdAt: 'desc' }, take: 10 })
  }

  /** Marca como visto (resolvido) um apontamento ou todos os da conversa. */
  async resolve(user: AuthUser, conversationId: string, flagId: string | null, ctx: RequestCtx) {
    this.assertCan(user, 'view')
    const conv = await this.prisma.whatsappConversation.findFirst({ where: { id: conversationId, tenantId: user.tenantId }, select: { id: true } })
    if (!conv) throw new NotFoundException('Conversa não encontrada.')
    const r = await this.prisma.chatQualityFlag.updateMany({ where: { tenantId: user.tenantId, conversationId, resolvedAt: null, ...(flagId ? { id: flagId } : {}) }, data: { resolvedAt: new Date(), resolvedByName: user.name.slice(0, 120) } })
    await this.refresh(conversationId)
    await this.audit.byUser(user, ctx, 'whatsapp.qualidade_visto', 'whatsapp_conversation', conversationId, { apontamentos: r.count })
    return { ok: true, resolved: r.count }
  }

  /** Pede à IA para ler a conversa agora (botão na tela). */
  async analyzeNow(user: AuthUser, conversationId: string) {
    this.assertCan(user, 'view')
    const c = await this.prisma.whatsappConversation.findFirst({ where: { id: conversationId, tenantId: user.tenantId }, select: { id: true, numberId: true } })
    if (!c) throw new NotFoundException('Conversa não encontrada.')
    const r = await this.ask(user.tenantId, transcript(await this.lines(user.tenantId, c.id)))
    if (!r) return { ok: false, message: (await this.state(user.tenantId)).aiError ?? 'A IA não respondeu.' }
    if (r.problema) {
      await this.prisma.chatQualityFlag.create({ data: { tenantId: user.tenantId, conversationId: c.id, numberId: c.numberId, code: 'IA', level: r.nivel === 'critico' ? 'VERMELHO' : 'AMARELO', source: 'IA', reason: r.motivo || QUALITY_CODE_LABEL.IA, snippet: r.trecho || null, aiVerdict: 'CONFIRMADO' } })
      await this.refresh(c.id)
    }
    return { ok: true, result: r }
  }
}

class QualityConfigDto {
  @ApiPropertyOptional() @IsOptional() @IsBoolean() enabled?: boolean
  @ApiPropertyOptional() @IsOptional() @IsIn(['REGRAS', 'REGRAS_IA', 'IA_DIARIA']) mode?: 'REGRAS' | 'REGRAS_IA' | 'IA_DIARIA'
  @ApiPropertyOptional() @IsOptional() @IsArray() @IsUUID('all', { each: true }) numberIds?: string[]
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(23) dailyHour?: number
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(10) @Max(5000) dailyMax?: number
  @ApiPropertyOptional() @IsOptional() @IsBoolean() audio?: boolean
}

class ResolveDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() flagId?: string
}

/** Qualidade do atendimento (monitoramento das conversas dos vendedores). */
@ApiTags('WhatsApp')
@Controller('whatsapp/qualidade')
export class ChatQualityController {
  constructor(private readonly svc: ChatQualityService) {}

  @Get()
  view(@CurrentUser() user: AuthUser, @Query('dias') dias?: string) {
    return this.svc.view(user, Math.min(90, Math.max(1, Number(dias) || 30)))
  }

  @Put('config')
  save(@CurrentUser() user: AuthUser, @Body() dto: QualityConfigDto, @ReqContext() ctx: RequestCtx) {
    return this.svc.saveConfig(user, dto, ctx)
  }

  @Get('conversa/:id')
  ofConversation(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.ofConversation(user, id)
  }

  @Post('conversa/:id/visto')
  @HttpCode(200)
  resolve(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ResolveDto, @ReqContext() ctx: RequestCtx) {
    return this.svc.resolve(user, id, dto.flagId ?? null, ctx)
  }

  @Post('conversa/:id/analisar')
  @HttpCode(200)
  analyze(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.analyzeNow(user, id)
  }
}

