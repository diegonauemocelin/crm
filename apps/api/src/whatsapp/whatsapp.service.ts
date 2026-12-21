import { BadRequestException, Injectable, Logger, NotFoundException, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common'
import { AuditService } from '../audit/audit.service'
import { randomToken, safeEqual } from '../common/crypto'
import type { RequestCtx } from '../common/decorators'
import type { AuthUser } from '../common/types'
import { env } from '../config/env'
import { PrismaService } from '../prisma/prisma.service'
import { ChatService } from './chat.service'
import { Prisma } from '../generated/prisma/client'
import { DEAF_REASON, DISCONNECTED_BY_CRM, EvolutionClient, EvolutionError, SESSION_DEAD_REASON, acceptedStatus, cleanQr, deafAction, type NumberStatus, silentTooLong } from './evolution'
import { isOpen } from './envio'
import { HISTORY_IDLE_MS, historyFloors, historyFrom, historyHours, importDays, slimHistory } from './historico'

export interface NumberInput {
  name: string
  unitId?: string | null
  sellerIds?: string[]
  userIds?: string[]
  splitAttendance?: boolean
  defaultUserId?: string | null
  createRecords?: boolean
  signMessages?: boolean
  purpose?: 'ATENDIMENTO' | 'MONITORAMENTO'
  /** Importar mensagens do aparelho ao ler o QR Code, e o período (2, 7, 15 ou 30 dias). */
  importHistory?: boolean
  importHistoryDays?: number
}

/** QR Code vale ~40 s na Evolution; sem leitura em 3 minutos, a conexão é cancelada. */
const QR_TTL_MS = 60_000
const CONNECT_TIMEOUT_MS = 3 * 60_000
const TICK_MS = 60_000
const CHECK_CONNECTED_MS = 5 * 60_000
/** Espera depois de reiniciar a conexão de um número antes de conferir de novo. */
const RESTART_WAIT_MS = 10_000
/** De quanto em quanto tempo apaga na Evolution as instâncias que nenhum número usa mais. */
const ORPHAN_CHECK_MS = 10 * 60_000

/** Nome de instância novo na Evolution (o endereço de eventos só aceita esse formato). */
const newInstanceName = () => `crm-${randomToken(9).toLowerCase().replace(/[^a-z0-9]/g, 'x')}`

/**
 * Números de WhatsApp da empresa (Evolution API). Limites do .env: WHATSAPP_MAX_NUMBERS cadastrados e
 * WHATSAPP_MAX_CONNECTED conectados ao mesmo tempo (conferido com trava no banco, sem corrida entre dois cliques).
 * O QR Code fica só na memória: com ele dá para conectar um aparelho ao número, então não vai para o banco.
 */
@Injectable()
export class WhatsappService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger('WhatsApp')
  private readonly qrs = new Map<string, { qr: string; at: number; instanceName: string }>()
  /** Números conectados que a conferência achou reconectando ("connecting"): na segunda vez seguida, aparecem desconectados. */
  private readonly reconnecting = new Set<string>()
  private timer: NodeJS.Timeout | null = null
  private lastFullCheck = 0
  private lastOrphanCheck = 0
  private running = false
  /** Os testes trocam o cliente. */
  client: EvolutionClient | null = env.evolutionApiKey ? new EvolutionClient({ url: env.evolutionUrl, apiKey: env.evolutionApiKey }) : null

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly chat: ChatService,
  ) {
    this.chat.clientOf = () => this.client
    if (this.client) this.client.onSessionDead = (instanceName) => void this.markDead(instanceName)
    if (this.client) {
      this.client.onSlow = (i) =>
        this.logger.warn(`WhatsApp demorou ${(i.ms / 1000).toFixed(1)} s para ${i.ok ? 'enviar' : 'falhar'} (${i.path}, instância ${i.instanceName}${i.retried ? ', com reconexão (Connection Closed)' : ''}).`)
    }
  }

  /** Testes encurtam a espera depois de reiniciar a conexão. */
  restartWaitMs = RESTART_WAIT_MS
  /** Último evento de mensagem de cada número e a última renovação por falta de mensagens (em memória). */
  private readonly traffic = new Map<string, number>()
  private readonly refreshed = new Map<string, number>()
  /** Por número: última mensagem RECEBIDA, quantas enviou desde então e se já avisou na tela. */
  private readonly inbound = new Map<string, { at: number; sentSince: number; warned: boolean }>()
  private readonly bootAt = Date.now()

  /**
   * Sessão morta por dentro da Evolution (ela ainda diz "conectado"): o número passa a aparecer desconectado,
   * com o motivo, para a equipe clicar em Conectar em vez de descobrir no envio.
   */
  async markDead(instanceName: string) {
    const n = await this.prisma.whatsappNumber.findUnique({ where: { instanceName } })
    if (!n || n.deletedAt || n.status !== 'CONECTADO') return
    this.logger.warn(`Sessão do número ${n.name} caiu (Connection Closed).`)
    await this.prisma.whatsappNumber.update({ where: { id: n.id }, data: { status: 'DESCONECTADO', statusReason: SESSION_DEAD_REASON, disconnectedAt: new Date() } })
  }

  /**
   * Troca a instância do número na Evolution: a sessão antiga (caída, ou reconectando sozinha com a credencial salva)
   * deixa de valer para o número, e a próxima conexão é por um QR Code novo. A antiga é apagada em segundo plano; se a
   * Evolution não deixar agora (reconectando), a conferência periódica apaga depois (dropOrphans).
   */
  private async retireInstance(n: { id: string; instanceName: string }) {
    const instanceName = newInstanceName()
    const { count } = await this.prisma.whatsappNumber.updateMany({ where: { id: n.id, instanceName: n.instanceName }, data: { instanceName } })
    this.qrs.delete(n.id)
    // Outro pedido trocou ao mesmo tempo (clique duplo): segue com a instância dele.
    if (!count) return (await this.prisma.whatsappNumber.findUnique({ where: { id: n.id }, select: { instanceName: true } }))?.instanceName ?? instanceName
    void this.dropInstance(n.instanceName)
    return instanceName
  }

  /** Sai da sessão (o aparelho some de "Aparelhos conectados" no celular) e apaga a instância; reconectando, a Evolution recusa: tenta de novo. */
  private async dropInstance(instanceName: string) {
    const evo = this.client
    if (!evo) return
    for (let i = 0; i < 3; i++) {
      if (i) await new Promise((r) => setTimeout(r, this.restartWaitMs))
      await evo.logout(instanceName).catch(() => undefined)
      const ok = await evo.deleteInstance(instanceName).then(
        () => true,
        (err: unknown) => (i === 2 && this.logger.warn(`Instância ${instanceName} não apagada agora (a conferência tenta de novo): ${(err as Error).message}`), false),
      )
      if (ok) return
    }
  }

  /** Instâncias que nenhum número usa mais (trocadas ou de número excluído) e que a Evolution não deixou apagar na hora. */
  private async dropOrphans() {
    if (!this.client) return
    const list = await this.client.instances()
    const used = new Set((await this.prisma.whatsappNumber.findMany({ where: { deletedAt: null }, select: { instanceName: true } })).map((n) => n.instanceName))
    // Reconectando, a Evolution não deixa sair nem apagar: fica para a próxima. Poucas por vez.
    const orphans = list.filter((i) => /^crm-[a-z0-9x]{6,20}$/.test(i.name) && !used.has(i.name) && i.state !== 'connecting').slice(0, 3)
    for (const i of orphans) {
      if (i.state === 'open' && !(await this.client.logout(i.name).then(() => true, () => false))) continue
      await this.client.deleteInstance(i.name).then(
        () => this.logger.log(`Instância ${i.name} (sem número no CRM) apagada.`),
        (err: unknown) => this.logger.warn(`Instância ${i.name} (sem número no CRM) não apagada: ${(err as Error).message}`),
      )
    }
  }

  onApplicationBootstrap() {
    if (!this.client) return
    this.timer = setInterval(() => void this.tick(), TICK_MS)
    this.timer.unref()
    // Instâncias criadas por versões anteriores passam a mandar as mensagens (e o endereço certo do CRM).
    setTimeout(() => void this.syncWebhooks(), 20_000).unref()
  }

  private async syncWebhooks() {
    if (!this.client || !env.evolutionWebhookSecret) return
    const numbers = await this.prisma.whatsappNumber.findMany({ where: { deletedAt: null, status: { not: 'DESCONECTADO' } }, select: { instanceName: true, name: true, importHistory: true } })
    for (const n of numbers) {
      await this.client.setWebhook(n.instanceName, this.webhookUrl()).catch((err: unknown) => this.logger.warn(`Eventos do número ${n.name} não atualizados: ${(err as Error).message}`))
      await this.client.setSettings(n.instanceName, n.importHistory).catch((err: unknown) => this.logger.warn(`Ajustes do número ${n.name} não atualizados: ${(err as Error).message}`))
    }
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer)
  }

  limits() {
    return { maxNumbers: env.whatsappMaxNumbers, maxConnected: env.whatsappMaxConnected }
  }

  private evo() {
    if (!this.client) throw new BadRequestException('O WhatsApp ainda não foi ativado no servidor (deploy/whatsapp.sh ativar).')
    return this.client
  }

  private webhookUrl() {
    if (!env.evolutionWebhookSecret) throw new BadRequestException('Falta EVOLUTION_WEBHOOK_SECRET no .env do servidor (deploy/whatsapp.sh ativar).')
    return `${env.internalApiUrl}/api/webhooks/whatsapp/${env.evolutionWebhookSecret}`
  }

  private async load(tenantId: string, id: string) {
    const n = await this.prisma.whatsappNumber.findFirst({ where: { id, tenantId, deletedAt: null } })
    if (!n) throw new NotFoundException('Número não encontrado.')
    return n
  }

  private view(n: Awaited<ReturnType<WhatsappService['load']>>) {
    const { tenantId: _t, deletedAt: _d, instanceName: _i, ...rest } = n
    return rest
  }

  /** O serviço de WhatsApp (Evolution) responde? null quando não está ativado neste servidor. */
  async serviceOnline(): Promise<{ online: boolean; error: string | null } | null> {
    if (!this.client) return null
    try {
      await this.client.health()
      return { online: true, error: null }
    } catch (err) {
      return { online: false, error: (err as Error).message }
    }
  }

  async list(user: AuthUser) {
    const numbers = await this.prisma.whatsappNumber.findMany({ where: { tenantId: user.tenantId, deletedAt: null }, orderBy: { createdAt: 'asc' } })
    let service: { configured: boolean; online: boolean; version: string | null; error: string | null } = { configured: !!this.client, online: false, version: null, error: null }
    if (this.client) {
      try {
        service = { ...service, online: true, version: (await this.client.health()).version }
      } catch (err) {
        service = { ...service, error: (err as Error).message }
      }
    }
    // Para escolher quem usa cada número (só nome; quem vê esta tela é o administrador dos números).
    const users = await this.prisma.user.findMany({ where: { tenantId: user.tenantId, active: true }, orderBy: { name: 'asc' }, select: { id: true, name: true } })
    return {
      users,
      numbers: numbers.map((n) => this.view(n)),
      limits: { ...this.limits(), connected: numbers.filter((n) => n.status !== 'DESCONECTADO').length, registered: numbers.length },
      service,
    }
  }

  private async assertRefs(tenantId: string, d: NumberInput) {
    if (d.unitId && !(await this.prisma.unit.count({ where: { tenantId, id: d.unitId } }))) throw new BadRequestException('Unidade inválida.')
    const ids = [...new Set(d.sellerIds ?? [])]
    if (ids.length && (await this.prisma.seller.count({ where: { tenantId, id: { in: ids } } })) !== ids.length) throw new BadRequestException('Vendedor inválido.')
    return ids
  }

  private async assertUsers(tenantId: string, d: NumberInput) {
    const ids = [...new Set(d.userIds ?? [])]
    if (ids.length && (await this.prisma.user.count({ where: { tenantId, id: { in: ids } } })) !== ids.length) throw new BadRequestException('Usuário inválido.')
    return ids
  }

  async create(user: AuthUser, d: NumberInput, ctx: RequestCtx) {
    const name = d.name.trim().slice(0, 80)
    if (name.length < 2) throw new BadRequestException('Dê um nome ao número (ex.: Vendas Paraná).')
    const sellerIds = await this.assertRefs(user.tenantId, d)
    const userIds = await this.assertUsers(user.tenantId, d)
    const n = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`wa-numbers:${user.tenantId}`}))`
      const count = await tx.whatsappNumber.count({ where: { tenantId: user.tenantId, deletedAt: null } })
      if (count >= env.whatsappMaxNumbers) throw new BadRequestException(`Limite de ${env.whatsappMaxNumbers} números cadastrados. Exclua um para cadastrar outro.`)
      return tx.whatsappNumber.create({
        data: { tenantId: user.tenantId, name, instanceName: `crm-${randomToken(9).toLowerCase().replace(/[^a-z0-9]/g, 'x')}`, unitId: d.unitId ?? null, sellerIds, userIds, splitAttendance: d.splitAttendance ?? false, defaultUserId: d.defaultUserId && userIds.includes(d.defaultUserId) ? d.defaultUserId : null, createRecords: d.createRecords ?? true, signMessages: d.signMessages ?? true, purpose: d.purpose ?? 'ATENDIMENTO', importHistory: d.importHistory ?? false, importHistoryDays: importDays(d.importHistoryDays) },
      })
    })
    await this.audit.byUser(user, ctx, 'whatsapp.numero_criado', 'whatsapp_number', n.id, { nome: name })
    return this.view(n)
  }

  async update(user: AuthUser, id: string, d: NumberInput, ctx: RequestCtx) {
    await this.load(user.tenantId, id)
    const name = d.name.trim().slice(0, 80)
    if (name.length < 2) throw new BadRequestException('Dê um nome ao número.')
    const sellerIds = await this.assertRefs(user.tenantId, d)
    // Sem a lista na requisição (tela antiga), mantém os usuários atuais.
    const userIds = d.userIds ? await this.assertUsers(user.tenantId, d) : undefined
    const current = await this.prisma.whatsappNumber.findUnique({ where: { id }, select: { userIds: true, defaultUserId: true, importHistory: true, importHistoryDays: true, instanceName: true } })
    // Atendente padrão: precisa ser um dos usuários do número (saiu do número: deixa de receber).
    const finalUsers = userIds ?? current?.userIds ?? []
    const wanted = d.defaultUserId === undefined ? (current?.defaultUserId ?? null) : d.defaultUserId
    const defaultUserId = wanted && finalUsers.includes(wanted) ? wanted : null
    const n = await this.prisma.whatsappNumber.update({ where: { id }, data: { name, unitId: d.unitId ?? null, sellerIds, defaultUserId, ...(userIds ? { userIds } : {}), ...(d.splitAttendance !== undefined ? { splitAttendance: d.splitAttendance } : {}), ...(d.createRecords !== undefined ? { createRecords: d.createRecords } : {}), ...(d.signMessages !== undefined ? { signMessages: d.signMessages } : {}), ...(d.purpose ? { purpose: d.purpose } : {}), ...(d.importHistory !== undefined ? { importHistory: d.importHistory } : {}), ...(d.importHistoryDays !== undefined ? { importHistoryDays: importDays(d.importHistoryDays) } : {}) } })
    // Importar mensagens do aparelho: a Evolution passa a pedir (ou não) o histórico completo na próxima leitura do QR Code.
    if (this.client && current && n.importHistory !== current.importHistory) {
      await this.client.setSettings(n.instanceName, n.importHistory).catch((err: unknown) => this.logger.warn(`Ajustes do número ${n.name} não atualizados: ${(err as Error).message}`))
    }
    const historico = n.importHistory !== current?.importHistory || n.importHistoryDays !== current?.importHistoryDays ? { importarHistorico: n.importHistory ? `${n.importHistoryDays} dias` : 'desligado' } : {}
    await this.audit.byUser(user, ctx, 'whatsapp.numero_alterado', 'whatsapp_number', id, { nome: name, vendedores: sellerIds.length, usuarios: userIds?.length ?? null, uso: n.purpose, ...historico })
    return this.view(n)
  }

  async remove(user: AuthUser, id: string, ctx: RequestCtx) {
    const n = await this.load(user.tenantId, id)
    if (this.client) {
      // Desconecta e apaga a sessão na Evolution; se o serviço estiver fora, o número sai do CRM do mesmo jeito.
      await this.client.logout(n.instanceName).catch(() => undefined)
      await this.client.deleteInstance(n.instanceName).catch((err: unknown) => this.logger.warn(`Instância ${n.instanceName} não apagada: ${(err as Error).message}`))
    }
    this.qrs.delete(id)
    await this.prisma.whatsappNumber.update({ where: { id }, data: { deletedAt: new Date(), status: 'DESCONECTADO' } })
    await this.audit.byUser(user, ctx, 'whatsapp.numero_excluido', 'whatsapp_number', id, { nome: n.name, telefone: n.phone })
    return { ok: true }
  }

  /**
   * Começa a conexão: reserva uma das vagas de conexão e pede o QR Code. fresh ("Novo QR Code"): QR Code novo mesmo com
   * o número aparecendo conectado (sessão caída que a Evolution ainda dá como aberta).
   */
  async connect(user: AuthUser, id: string, ctx: RequestCtx, fresh = false) {
    const evo = this.evo()
    const webhook = this.webhookUrl()
    const n = await this.load(user.tenantId, id)
    if (n.status === 'CONECTADO' && !fresh) return this.qrStatus(user, id)
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`wa-connect:${user.tenantId}`}))`
      const busy = await tx.whatsappNumber.count({ where: { tenantId: user.tenantId, deletedAt: null, status: { in: ['CONECTADO', 'CONECTANDO'] }, id: { not: id } } })
      if (busy >= env.whatsappMaxConnected) {
        throw new BadRequestException(`Limite de ${env.whatsappMaxConnected} números conectados ao mesmo tempo. Desconecte um para conectar este.`)
      }
      await tx.whatsappNumber.update({ where: { id }, data: { status: 'CONECTANDO', statusReason: null, connectingAt: new Date() } })
      this.inbound.delete(id)
    })
    let retired = false
    try {
      // Leitura do QR Code já em andamento: segue na mesma instância.
      const reuse = n.status === 'CONECTANDO' && !fresh
      // Caiu por um motivo passageiro e a sessão salva voltou sozinha: conecta sem QR Code.
      if (!reuse && !fresh && n.statusReason !== DISCONNECTED_BY_CRM && (await this.recovered(evo, n))) {
        await this.applyState(n.id, n.instanceName, 'open', null)
      } else {
        // Fora isso, começa numa instância nova: a sessão antiga não volta sozinha e o QR Code é sempre novo.
        let instanceName = n.instanceName
        if (reuse) {
          // Eventos em dia antes do QR Code (instância de versão anterior): o histórico que o WhatsApp manda ao conectar não se perde.
          await evo.setWebhook(instanceName, webhook).catch(() => undefined)
          // Importar mensagens do aparelho ligado ou desligado: ajuste antes de pedir o QR Code.
          await evo.setSettings(instanceName, n.importHistory).catch(() => undefined)
        } else {
          instanceName = await this.retireInstance(n)
          retired = true
        }
        let r = await evo.connect(instanceName).catch(async (err: unknown) => {
          // Instância nova (ou apagada na Evolution): cria antes de pedir o QR Code.
          if (err instanceof EvolutionError && err.status === 404) {
            await evo.createInstance(instanceName, webhook, n.importHistory)
            return evo.connect(instanceName)
          }
          throw err
        })
        if (!r.qr && r.state !== 'open') r = await evo.connect(instanceName)
        if (r.qr) this.qrs.set(id, { qr: r.qr, at: Date.now(), instanceName })
        // Importar mensagens do aparelho: a importação começa quando o celular ler o QR Code e o WhatsApp mandar o histórico.
        if (n.importHistory) await this.prisma.whatsappNumber.update({ where: { id }, data: { historyStatus: 'AGUARDANDO', historyCount: 0, historyStartedAt: null, historyUpdatedAt: null, historyFinishedAt: null, historyStats: Prisma.DbNull } })
        if (r.state === 'open') await this.applyState(n.id, instanceName, 'open', null)
      }
    } catch (err) {
      // "Novo QR Code" num número que funcionava e a troca nem começou: ele segue como estava.
      const back = fresh && !retired && n.status === 'CONECTADO' ? { status: 'CONECTADO', statusReason: n.statusReason } : { status: 'DESCONECTADO', statusReason: 'Falha ao pedir o QR Code' }
      await this.prisma.whatsappNumber.update({ where: { id }, data: back })
      throw err instanceof EvolutionError ? new BadRequestException(err.message) : err
    }
    await this.audit.byUser(user, ctx, 'whatsapp.conexao_iniciada', 'whatsapp_number', id, { nome: n.name, ...(fresh ? { qrCodeNovo: true } : {}), ...(n.importHistory ? { importarHistorico: `${importDays(n.importHistoryDays)} dias` } : {}) })
    return this.qrStatus(user, id)
  }

  /** A sessão salva voltou a funcionar? A Evolution diz "aberta" e um pedido que usa a conexão responde. */
  private async recovered(evo: EvolutionClient, n: { instanceName: string; phone: string | null }) {
    if ((await evo.state(n.instanceName).catch(() => null)) !== 'open') return false
    return (await evo.alive(n.instanceName, n.phone)) === true
  }

  /** A tela consulta a cada poucos segundos enquanto mostra o QR Code. */
  async qrStatus(user: AuthUser, id: string) {
    let n = await this.load(user.tenantId, id)
    if (n.status === 'CONECTANDO' && this.client) {
      const state = await this.client.state(n.instanceName).catch(() => null)
      if (state === 'open') n = (await this.applyState(n.id, n.instanceName, 'open', null)) ?? n
    }
    const q = this.qrs.get(id)
    const qr = n.status === 'CONECTANDO' && q && q.instanceName === n.instanceName && Date.now() - q.at < QR_TTL_MS ? q.qr : null
    return { status: n.status as NumberStatus, qr, phone: n.phone, profileName: n.profileName, statusReason: n.statusReason }
  }

  async disconnect(user: AuthUser, id: string, ctx: RequestCtx) {
    const n = await this.load(user.tenantId, id)
    this.evo()
    // Troca a instância: a sessão sai mesmo caída ou reconectando sozinha, o número não volta a "Conectado" e o Conectar mostra QR Code novo.
    await this.retireInstance(n)
    const r = await this.prisma.whatsappNumber.update({ where: { id }, data: { status: 'DESCONECTADO', statusReason: DISCONNECTED_BY_CRM, disconnectedAt: new Date() } })
    await this.audit.byUser(user, ctx, 'whatsapp.desconectado', 'whatsapp_number', id, { nome: n.name, telefone: n.phone })
    return this.view(r)
  }

  /** Grava a nova situação; ao conectar, busca o número e o nome do perfil. */
  private async applyState(id: string, instanceName: string, state: string, reason: string | null) {
    const now = new Date()
    const current = await this.prisma.whatsappNumber.findUnique({ where: { id } })
    if (!current || current.deletedAt) return null
    // Evento da instância antiga, reconexão automática ou número desconectado pela equipe: não muda a situação.
    const status = acceptedStatus(current, instanceName, state)
    if (!status) return current
    // Só grava se a instância ainda é a mesma (o Desconectar ou o QR Code novo podem trocar enquanto busca o perfil).
    const write = async (data: Prisma.WhatsappNumberUpdateManyMutationInput) => {
      await this.prisma.whatsappNumber.updateMany({ where: { id, instanceName }, data })
      return this.prisma.whatsappNumber.findUnique({ where: { id } })
    }
    // "close" enquanto espera a leitura do QR Code não derruba a tentativa (a Evolution fecha e reabre ao gerar outro QR).
    if (status === 'DESCONECTADO' && current.status === 'CONECTANDO' && current.connectingAt && now.getTime() - current.connectingAt.getTime() < CONNECT_TIMEOUT_MS && !reason) return current
    let extra: { phone?: string | null; profileName?: string | null } = {}
    if (status === 'CONECTADO' && current.status !== 'CONECTADO' && this.client) {
      extra = await this.client.info(instanceName).catch(() => ({}))
      this.qrs.delete(id)
    }
    if (status === current.status && !extra.phone) return write({ lastEventAt: now })
    return write({
        status,
        statusReason: reason?.slice(0, 160) ?? null,
        lastEventAt: now,
        ...(status === 'CONECTADO' ? { connectedAt: now, ...(extra.phone ? { phone: extra.phone } : {}), ...(extra.profileName ? { profileName: extra.profileName } : {}) } : {}),
        ...(status === 'DESCONECTADO' ? { disconnectedAt: now } : {}),
    })
  }

  /** Eventos da Evolution (rede interna), autenticados pelo segredo no caminho. */
  async webhook(secret: string, body: unknown) {
    if (!env.evolutionWebhookSecret || !safeEqual(secret, env.evolutionWebhookSecret)) return false
    const b = (body ?? {}) as { event?: string; instance?: string; data?: Record<string, unknown>; isLatest?: unknown; progress?: unknown }
    if (typeof b.instance !== 'string' || !/^crm-[a-z0-9x]{6,20}$/.test(b.instance)) return true
    const n = await this.prisma.whatsappNumber.findUnique({ where: { instanceName: b.instance } })
    if (!n || n.deletedAt) return true
    const event = String(b.event ?? '').toLowerCase().replace(/_/g, '.')
    if (event.startsWith('messages.') || event === 'send.message') this.traffic.set(n.id, Date.now())
    if (event === 'messages.upsert' || event === 'send.message') await this.countInbound(n, event, b.data)
    // Mensagem recebida, enviada pelo celular (upsert com fromMe) ou pelo CRM (send.message).
    if (event === 'messages.upsert' || event === 'send.message') {
      const list = Array.isArray(b.data) ? b.data : [b.data]
      for (const item of list.slice(0, 50)) void this.chat.ingest(n, item, this.client)
      return true
    }
    // Histórico que o WhatsApp manda ao conectar pelo QR Code: entram só as mensagens recentes que faltam no CRM.
    if (event === 'messages.set') {
      // Responde na hora; os pedaços são gravados em segundo plano, um de cada vez por número.
      // Enxuga na hora (só o período, sem grupos e sem miniaturas) e solta o pedaço original da memória.
      const slim = slimHistory(b.data, historyFrom(new Date(), historyFloors(n), historyHours(n)))
      b.data = undefined
      void this.chat.importHistory(n, slim.items, this.client, { isLatest: b.isLatest, progress: b.progress, pre: { recebidas: slim.recebidas, grupos: slim.grupos, foraDaJanela: slim.foraDaJanela } }).catch((err: unknown) => this.logger.warn(`Histórico do WhatsApp não importado (${n.name}): ${(err as Error).message}`))
      return true
    }
    // Confirmação de entrega e leitura (os tracinhos do WhatsApp); a edição de uma mensagem também vem aqui.
    if (event === 'messages.update') {
      void this.chat.applyReceipts(n, b.data).catch((err: unknown) => this.logger.warn(`Confirmação de leitura não gravada: ${(err as Error).message}`))
      void this.chat.ingestRevisions(n, event, b.data).catch((err: unknown) => this.logger.warn(`Edição de mensagem não gravada: ${(err as Error).message}`))
      return true
    }
    // Mensagem editada ou apagada para todos (Evolution 2.3: eventos próprios, fora do messages.upsert).
    if (event === 'messages.edited' || event === 'messages.delete') {
      void this.chat.ingestRevisions(n, event, b.data).catch((err: unknown) => this.logger.warn(`Edição ou exclusão de mensagem não gravada: ${(err as Error).message}`))
      return true
    }
    // Nomes dos contatos (o WhatsApp manda ao conectar e quando mudam): dão nome às conversas que ficaram sem nome.
    if (event === 'contacts.upsert' || event === 'contacts.update') {
      void this.chat.applyContactNames(n, b.data).catch((err: unknown) => this.logger.warn(`Nomes dos contatos não gravados: ${(err as Error).message}`))
      return true
    }
    if (event === 'call') {
      void this.chat.ingestCalls(n, b.data).catch((err: unknown) => this.logger.warn(`Ligação não registrada: ${(err as Error).message}`))
      return true
    }
    if (event === 'qrcode.updated') {
      const qr = cleanQr((b.data?.qrcode as { base64?: unknown } | undefined)?.base64)
      if (qr) this.qrs.set(n.id, { qr, at: Date.now(), instanceName: b.instance })
    } else if (event === 'connection.update') {
      const state = typeof b.data?.state === 'string' ? b.data.state : null
      if (state) {
        const code = b.data?.statusReason
        // 401 = o aparelho desconectou o CRM (em "Aparelhos conectados" no celular).
        const reason = state === 'close' ? (code === 401 ? 'Desconectado pelo celular' : typeof code === 'number' ? `Conexão encerrada (código ${code})` : null) : null
        await this.applyState(n.id, b.instance, state, reason)
      }
    }
    return true
  }

  /** Conta recebidas e enviadas: recebeu, o número volta ao normal (e sai o aviso, se tinha). */
  private async countInbound(n: { id: string; statusReason: string | null }, event: string, data: unknown) {
    const list = (Array.isArray(data) ? data : [data]) as { key?: { fromMe?: boolean } }[]
    const received = event === 'messages.upsert' && list.some((m) => m?.key && m.key.fromMe !== true)
    const cur = this.inbound.get(n.id) ?? { at: this.bootAt, sentSince: 0, warned: false }
    if (received) {
      this.inbound.set(n.id, { at: Date.now(), sentSince: 0, warned: false })
      if (cur.warned || n.statusReason === DEAF_REASON) await this.prisma.whatsappNumber.updateMany({ where: { id: n.id, statusReason: DEAF_REASON }, data: { statusReason: null } })
      return
    }
    const sent = list.filter((m) => event === 'send.message' || m?.key?.fromMe === true).length
    if (sent) this.inbound.set(n.id, { ...cur, sentSince: cur.sentSince + sent })
  }

  /** Envia mas não recebe: renova a conexão e, se continuar, avisa na tela para gerar o QR Code. */
  private async checkDeaf(n: { id: string; tenantId: string; name: string; instanceName: string }) {
    const s = this.inbound.get(n.id)
    if (!s || !this.client) return
    const now = Date.now()
    const open = isOpen((await this.chat.rules(n.tenantId)).businessHours, new Date(now))
    const action = deafAction({ lastInbound: s.at, sentSince: s.sentSince, lastRefresh: this.refreshed.get(n.id) ?? 0, warned: s.warned }, now, open)
    if (action === 'renovar') {
      this.refreshed.set(n.id, now)
      await this.client.restart(n.instanceName).catch(() => undefined)
      this.logger.warn(`Número ${n.name}: enviou ${s.sentSince} mensagem(ns) e não recebeu nenhuma há mais de 45 min; conexão renovada (sem QR Code).`)
    } else if (action === 'avisar') {
      this.inbound.set(n.id, { ...s, warned: true })
      await this.prisma.whatsappNumber.updateMany({ where: { id: n.id, status: 'CONECTADO' }, data: { statusReason: DEAF_REASON } })
      this.logger.warn(`Número ${n.name}: continua sem receber mensagens depois de renovar a conexão; aviso para gerar o QR Code.`)
    }
  }

  private async refreshIfSilent(n: { id: string; tenantId: string; name: string; instanceName: string }) {
    const now = Date.now()
    const open = isOpen((await this.chat.rules(n.tenantId)).businessHours, new Date(now))
    if (!this.client || !silentTooLong(this.traffic.get(n.id) ?? this.bootAt, this.refreshed.get(n.id) ?? 0, now, open)) return
    this.refreshed.set(n.id, now)
    this.traffic.set(n.id, now)
    await this.client.restart(n.instanceName).catch(() => undefined)
    this.logger.warn(`Número ${n.name}: sem mensagens há 45 min com a conexão aberta; conexão renovada (sem QR Code).`)
  }

  /** Cancela conexões sem leitura do QR Code e confere de tempos em tempos os conectados (caso um evento se perca). */
  async tick() {
    if (this.running || !this.client) return
    this.running = true
    try {
      const stale = await this.prisma.whatsappNumber.findMany({ where: { deletedAt: null, status: 'CONECTANDO', connectingAt: { lt: new Date(Date.now() - CONNECT_TIMEOUT_MS) } } })
      for (const n of stale) {
        const state = await this.client.state(n.instanceName).catch(() => null)
        if (state === 'open') {
          await this.applyState(n.id, n.instanceName, 'open', null)
          continue
        }
        await this.client.logout(n.instanceName).catch(() => undefined)
        this.qrs.delete(n.id)
        await this.prisma.whatsappNumber.update({ where: { id: n.id }, data: { status: 'DESCONECTADO', statusReason: 'QR Code não foi lido a tempo', disconnectedAt: new Date() } })
      }
      if (Date.now() - this.lastFullCheck >= CHECK_CONNECTED_MS) {
        this.lastFullCheck = Date.now()
        const connected = await this.prisma.whatsappNumber.findMany({ where: { deletedAt: null, status: 'CONECTADO' } })
        for (const n of connected) {
          const state = await this.client.state(n.instanceName).catch(() => undefined)
          // Reconectando: na conferência seguinte, se continuar assim, o número aparece desconectado (sem mexer na sessão).
          if (state === 'connecting' && !this.reconnecting.has(n.id)) {
            this.reconnecting.add(n.id)
            continue
          }
          this.reconnecting.delete(n.id)
          // Sem resposta do serviço: não muda nada (não é o número que caiu).
          if (state === 'close' || state === 'connecting') await this.applyState(n.id, n.instanceName, 'close', 'Conexão perdida')
          // "open" pode mentir: confere usando a conexão; morta, reinicia e confere de novo antes de avisar.
          else if (state === 'open' && n.phone && (await this.client.alive(n.instanceName, n.phone)) === false) {
            // A instância pode ter sido trocada (Desconectar, QR Code novo) enquanto conferia: não mexe na antiga.
            if ((await this.prisma.whatsappNumber.findUnique({ where: { id: n.id }, select: { instanceName: true } }))?.instanceName !== n.instanceName) continue
            await this.client.restart(n.instanceName).catch(() => undefined)
            await new Promise((r) => setTimeout(r, this.restartWaitMs))
            if ((await this.client.alive(n.instanceName, n.phone)) === false) await this.markDead(n.instanceName)
            else this.logger.log(`Sessão do número ${n.name} recuperada sozinha.`)
          }
          // Número ainda sem telefone (a consulta falhou na hora de conectar): tenta de novo.
          else if (state === 'open' && !n.phone) {
            const info = await this.client.info(n.instanceName).catch(() => null)
            if (info?.phone) await this.prisma.whatsappNumber.update({ where: { id: n.id }, data: { phone: info.phone, profileName: info.profileName ?? n.profileName } })
          }
          // "Conectado", mas sem receber nada há muito tempo no horário de atendimento (já aconteceu: o WhatsApp diz que
          // está aberto e as mensagens não chegam): renova a conexão, sem QR Code. As pendentes chegam na volta.
          if (state === 'open') await this.refreshIfSilent(n)
          // Envia mas não recebe (o WhatsApp parou de entregar ao CRM): renova e, se não voltar, avisa na tela.
          if (state === 'open') await this.checkDeaf(n)
        }
      }
      // Importação do histórico do aparelho parada (o aviso de fim pode não vir): encerra com o que chegou.
      // Isolado: um problema aqui não impede o resto da conferência (limpeza das instâncias sem número).
      try {
        const importing = await this.prisma.whatsappNumber.findMany({ where: { deletedAt: null, historyStatus: { in: ['AGUARDANDO', 'IMPORTANDO'] } }, select: { id: true, historyStatus: true, historyUpdatedAt: true } })
        for (const n of importing ?? []) {
          if (n.historyStatus === 'IMPORTANDO' && n.historyUpdatedAt && Date.now() - n.historyUpdatedAt.getTime() <= HISTORY_IDLE_MS) continue
          // Sem esperar: se ainda houver um pedaço sendo gravado, encerra depois dele (e só se continuar parado).
          void Promise.resolve()
            .then(() => this.chat.finishStaleHistory(n, n.historyStatus === 'AGUARDANDO' ? 'o WhatsApp não mandou histórico' : 'sem novos pedaços do histórico'))
            .catch((err: unknown) => this.logger.warn(`Importação do histórico não encerrada: ${(err as Error).message}`))
        }
      } catch (err) {
        this.logger.warn(`Importação do histórico (conferência): ${(err as Error).message}`)
      }
      if (Date.now() - this.lastOrphanCheck >= ORPHAN_CHECK_MS) {
        this.lastOrphanCheck = Date.now()
        await this.dropOrphans()
      }
    } catch (err) {
      this.logger.error(`WhatsApp (conferência): ${(err as Error).message}`)
    } finally {
      this.running = false
    }
  }
}
