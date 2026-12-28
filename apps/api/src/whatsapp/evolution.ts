/**
 * Cliente da Evolution API (v2), que fica só na rede interna do Docker. O CRM é o único que fala com ela,
 * pela chave do .env (EVOLUTION_API_KEY). Nada aqui sai para a internet.
 */

import { profilePictureUrl } from './contato-wa'
import { secretOfSent } from './edicao-cripto'

export type EvolutionState = 'open' | 'connecting' | 'close'
export type NumberStatus = 'CONECTADO' | 'CONECTANDO' | 'DESCONECTADO'

/**
 * Eventos que a Evolution manda para o CRM em cada instância. MESSAGES_SET: histórico que o WhatsApp manda ao conectar
 * pelo QR Code (recupera as mensagens das últimas horas que não chegaram, ex.: com a sessão caída).
 */
export const WEBHOOK_EVENTS = ['CONNECTION_UPDATE', 'QRCODE_UPDATED', 'MESSAGES_UPSERT', 'MESSAGES_SET', 'MESSAGES_UPDATE', 'MESSAGES_EDITED', 'MESSAGES_DELETE', 'SEND_MESSAGE', 'CALL', 'CONTACTS_UPSERT', 'CONTACTS_UPDATE']

/**
 * Ajustes da instância na Evolution (a /settings/set exige todos). syncFullHistory: com "Importar mensagens do aparelho"
 * ligado no número, o WhatsApp manda o histórico completo ao ler o QR Code (vale para a próxima leitura; a Evolution lê
 * o ajuste ao abrir a conexão). Desligado, só o recente (o CRM aproveita as últimas 48 h).
 */
export function instanceSettings(fullHistory: boolean) {
  return {
    rejectCall: false,
    // Grupos chegam e ficam na aba Grupos do chat (sem lead nem pré-venda).
    groupsIgnore: false,
    alwaysOnline: false,
    readMessages: false,
    readStatus: false,
    syncFullHistory: fullHistory,
  }
}

/**
 * Texto do erro do serviço de WhatsApp. A recusa de envio para número que não tem WhatsApp vem como
 * { message: [{ exists: false, number }] }: vira "o número ... não tem WhatsApp".
 */
export function evolutionErrorText(raw: unknown): string {
  const one = (v: unknown): string => {
    if (typeof v === 'string') return v
    if (v && typeof v === 'object') {
      const o = v as Record<string, unknown>
      if (o.exists === false) return `o número ${String(o.number ?? o.jid ?? '').replace(/@.*/, '')} não tem WhatsApp`.replace('número  não', 'número não')
      if (typeof o.message === 'string') return o.message
      if (Array.isArray(o.message)) return o.message.map(one).join('; ')
    }
    return JSON.stringify(v ?? '')
  }
  return Array.isArray(raw) ? raw.map(one).join('; ') : one(raw)
}

export class EvolutionError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
  ) {
    super(message)
  }
}

export interface EvolutionConfig {
  url: string
  apiKey: string
}

export function statusOf(state: string | null | undefined): NumberStatus {
  return state === 'open' ? 'CONECTADO' : state === 'connecting' ? 'CONECTANDO' : 'DESCONECTADO'
}

/** Número do WhatsApp que conectou, a partir do "ownerJid" (5549999990000@s.whatsapp.net). */
export function phoneFromJid(jid: unknown): string | null {
  if (typeof jid !== 'string') return null
  const m = /^(\d{10,15})(?::\d+)?@s\.whatsapp\.net$/.exec(jid)
  return m ? `+${m[1]}` : null
}

/** QR Code devolvido pela Evolution: só aceita imagem PNG em base64 (vai direto para um <img>). */
export function cleanQr(v: unknown): string | null {
  if (typeof v !== 'string') return null
  return /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(v) && v.length < 200_000 ? v : null
}

/** "Connection Closed": a sessão do número caiu dentro do serviço de WhatsApp (o estado ainda pode dizer "conectado"). */
export function isConnectionClosed(message: string) {
  return /connection closed|connection lost|not connected|socket.*clos/i.test(message)
}

export const CONNECTION_CLOSED_MESSAGE =
  'O WhatsApp deste número perdeu a conexão com o servidor (Connection Closed). O CRM tentou reconectar sozinho e não conseguiu: em Configurações › Números de WhatsApp, clique em Conectar neste número (ou em Novo QR Code, se ele aparecer conectado), leia o QR Code de novo e reenvie.'

/** Motivo gravado no número quando a sessão morre por dentro da Evolution (ela ainda diz "conectado"). */
export const SESSION_DEAD_REASON = 'A sessão caiu no serviço de WhatsApp (Connection Closed). Clique em Conectar e leia o QR Code.'

/** Motivo gravado quando a equipe clica em Desconectar: o número só volta pelo Conectar (QR Code novo). */
export const DISCONNECTED_BY_CRM = 'Desconectado pelo CRM'

/**
 * Conexão "aberta" que parou de receber: sem nenhum evento de mensagem (recebida, enviada ou confirmação) por este
 * tempo, no horário de atendimento, o CRM renova a conexão (reinício com a credencial salva, sem QR Code).
 */
export const SILENT_REFRESH_MS = 45 * 60_000

/** Hora de renovar: em horário de atendimento, sem mensagens há SILENT_REFRESH_MS e sem renovar nesse tempo. */
/** Aviso no número quando ele envia mas não recebe nada (o WhatsApp parou de entregar ao CRM). */
export const DEAF_REASON = 'Pode estar sem receber mensagens: envia normalmente, mas nada chega há mais de 1 hora. Gere o QR Code de novo (as mensagens que faltaram entram na volta).'
/** Mensagens enviadas sem nenhuma recebida que contam como sinal de problema. */
export const DEAF_SENT_MIN = 3

/**
 * Número "surdo": no horário de atendimento, enviou várias mensagens e não recebeu nenhuma há 45 min (o WhatsApp parou
 * de entregar as mensagens recebidas ao aparelho do CRM). Primeiro renova a conexão (sem QR Code); se 30 min depois
 * continuar assim, avisa na tela para gerar o QR Code de novo.
 */
export function deafAction(s: { lastInbound: number; sentSince: number; lastRefresh: number; warned: boolean }, now: number, open: boolean): 'nada' | 'renovar' | 'avisar' {
  if (!open || s.sentSince < DEAF_SENT_MIN || now - s.lastInbound < SILENT_REFRESH_MS) return 'nada'
  if (s.lastRefresh < s.lastInbound) return 'renovar'
  if (!s.warned && now - s.lastRefresh >= 30 * 60_000) return 'avisar'
  return 'nada'
}

export function silentTooLong(lastTraffic: number, lastRefresh: number, now: number, open: boolean) {
  return open && now - lastTraffic >= SILENT_REFRESH_MS && now - lastRefresh >= SILENT_REFRESH_MS
}

/**
 * Situação que um evento da Evolution pode gravar no número (null = ignora):
 * - evento de uma instância que não é mais a do número (sessão trocada pelo Desconectar ou pelo QR Code novo) não vale;
 * - "connecting" vem também nas reconexões automáticas: só vale durante a leitura do QR Code, que quem começa é o Conectar;
 * - número desconectado pela equipe não volta sozinho a "Conectado".
 */
export function acceptedStatus(current: { status: string; statusReason: string | null; instanceName: string }, instanceName: string, state: string): NumberStatus | null {
  if (current.instanceName !== instanceName) return null
  const status = statusOf(state)
  if (status === 'CONECTANDO' && current.status !== 'CONECTANDO') return null
  if (status === 'CONECTADO' && current.status === 'DESCONECTADO' && current.statusReason === DISCONNECTED_BY_CRM) return null
  return status
}

/** Resposta da conferência de números: tem WhatsApp e o identificador que o WhatsApp usa (ex.: celular antigo sem o 9). */
export interface NumberCheck {
  number: string
  exists: boolean
  jid: string | null
}

export function parseNumberChecks(data: unknown): NumberCheck[] {
  const raw = data as { response?: unknown } | null
  const list = Array.isArray(data) ? data : Array.isArray(raw?.response) ? raw.response : []
  return list.flatMap((x): NumberCheck[] => {
    if (!x || typeof x !== 'object') return []
    const r = x as Record<string, unknown>
    const jid = typeof r.jid === 'string' && /^\d{8,15}@s\.whatsapp\.net$/.test(r.jid) ? r.jid : null
    const number = typeof r.number === 'string' ? r.number.replace(/\D/g, '') : (jid?.split('@')[0] ?? '')
    return [{ number, exists: r.exists === true, jid }]
  })
}

/** Envio que passa disso vai para o log do servidor. */
export const SLOW_SEND_MS = 5_000

export class EvolutionClient {
  constructor(
    private readonly cfg: EvolutionConfig,
    private readonly fetchImpl: typeof fetch = fetch,
    /** Espera entre reiniciar a conexão do número e tentar o envio de novo. */
    private readonly retryDelayMs = 5_000,
  ) {}

  /** Avisado quando um envio falha duas vezes com "Connection Closed" (a sessão do número morreu). */
  onSessionDead: ((instanceName: string) => void) | null = null

  /** Avisado quando um envio demora mais que SLOW_SEND_MS (para achar a causa de "fica pensando para enviar"). */
  onSlow: ((info: { instanceName: string; path: string; ms: number; retried: boolean; ok: boolean }) => void) | null = null

  /** Reinicia a conexão do número no serviço de WhatsApp (sem pedir QR Code se a sessão ainda vale). */
  restart(instanceName: string) {
    return this.call('POST', `/instance/restart/${encodeURIComponent(instanceName)}`, undefined, 20_000)
  }

  /**
   * Envio com uma segunda chance: se a conexão estava fechada ("Connection Closed"), espera a reconexão e tenta de novo
   * uma vez. Caindo de novo, devolve a explicação do que fazer.
   */
  private async send<T>(instanceName: string, path: string, body: unknown, timeoutMs: number, method = 'POST'): Promise<T> {
    const started = Date.now()
    const state = { retried: false, ok: false }
    try {
      const r = await this.sendOnce<T>(instanceName, path, body, timeoutMs, method, state)
      state.ok = true
      return r
    } finally {
      const ms = Date.now() - started
      if (ms >= SLOW_SEND_MS) this.onSlow?.({ instanceName, path: path.split('/').slice(0, 3).join('/'), ms, ...state })
    }
  }

  private async sendOnce<T>(instanceName: string, path: string, body: unknown, timeoutMs: number, method: string, state: { retried: boolean }): Promise<T> {
    try {
      return await this.call<T>(method, path, body, timeoutMs)
    } catch (err) {
      if (!(err instanceof EvolutionError) || !isConnectionClosed(err.message)) throw err
      state.retried = true
      await this.afterClosed(instanceName)
      try {
        return await this.call<T>(method, path, body, timeoutMs)
      } catch (again) {
        if (again instanceof EvolutionError && isConnectionClosed(again.message)) {
          this.onSessionDead?.(instanceName)
          throw new EvolutionError(CONNECTION_CLOSED_MESSAGE, again.status)
        }
        throw again
      }
    }
  }

  /**
   * Quase sempre o "Connection Closed" é a Evolution reconectando sozinha: espera voltar (até uns 15 s) em vez de
   * reiniciar, porque reiniciar derruba a reconexão em andamento. Só reinicia quando ela diz "aberta" e mesmo assim falhou.
   */
  private async afterClosed(instanceName: string) {
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
    if ((await this.state(instanceName).catch(() => null)) === 'open') {
      await this.restart(instanceName).catch(() => undefined)
      return wait(this.retryDelayMs)
    }
    for (let i = 0; i < 10; i++) {
      await wait(Math.min(1_500, this.retryDelayMs))
      if ((await this.state(instanceName).catch(() => null)) === 'open') return
    }
  }

  private async call<T>(method: string, path: string, body?: unknown, timeoutMs = 15_000): Promise<T> {
    let res: Response
    try {
      res = await this.fetchImpl(`${this.cfg.url}${path}`, {
        method,
        headers: { apikey: this.cfg.apiKey, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(timeoutMs),
        redirect: 'error',
      })
    } catch {
      throw new EvolutionError('O serviço de WhatsApp não respondeu. Ele está ativo no servidor (deploy/whatsapp.sh status)?', null)
    }
    const data = (await res.json().catch(() => null)) as Record<string, unknown> | null
    if (!res.ok) {
      const msg = evolutionErrorText(data?.response ?? data?.message ?? data?.error)
      throw new EvolutionError(`O serviço de WhatsApp recusou (${res.status}): ${msg.slice(0, 200)}`, res.status)
    }
    return data as T
  }

  /** Versão e saúde do serviço. */
  async health() {
    const r = await this.call<{ version?: string; message?: string }>('GET', '/', undefined, 5_000)
    return { version: typeof r?.version === 'string' ? r.version : null }
  }

  /** Cria a instância já com o endereço de eventos do CRM (com o segredo no caminho). */
  createInstance(instanceName: string, webhookUrl: string, fullHistory = false) {
    return this.call('POST', '/instance/create', {
      instanceName,
      integration: 'WHATSAPP-BAILEYS',
      qrcode: false,
      // Não guarda conversas na Evolution: o CRM é quem guarda (e aplica as regras de LGPD).
      ...instanceSettings(fullHistory),
      webhook: { url: webhookUrl, byEvents: false, base64: false, events: WEBHOOK_EVENTS },
    })
  }

  /** Pede o QR Code (inicia a conexão). */
  async connect(instanceName: string) {
    const r = await this.call<{ base64?: string; code?: string; pairingCode?: string | null; instance?: { state?: string } }>('GET', `/instance/connect/${encodeURIComponent(instanceName)}`)
    return { qr: cleanQr(r?.base64), state: r?.instance?.state ?? null }
  }

  async state(instanceName: string): Promise<EvolutionState | null> {
    const r = await this.call<{ instance?: { state?: string } }>('GET', `/instance/connectionState/${encodeURIComponent(instanceName)}`, undefined, 8_000)
    const s = r?.instance?.state
    return s === 'open' || s === 'connecting' || s === 'close' ? s : null
  }

  /** Número e nome do perfil que conectou. */
  async info(instanceName: string) {
    const r = await this.call<{ ownerJid?: string; profileName?: string }[]>('GET', `/instance/fetchInstances?instanceName=${encodeURIComponent(instanceName)}`, undefined, 8_000)
    const i = Array.isArray(r) ? r[0] : null
    return { phone: phoneFromJid(i?.ownerJid), profileName: typeof i?.profileName === 'string' ? i.profileName.slice(0, 120) : null }
  }

  /** Desconecta o aparelho (para voltar, precisa ler o QR Code de novo). */
  async logout(instanceName: string) {
    await this.call('DELETE', `/instance/logout/${encodeURIComponent(instanceName)}`).catch((err: unknown) => {
      // Já desconectada: tudo certo.
      if (!(err instanceof EvolutionError && (err.status === 400 || err.status === 404))) throw err
    })
  }

  /**
   * A Evolution 2.3.x pode dizer "open" com a sessão já morta por dentro: só um pedido que usa a conexão revela.
   * Confere o próprio número do aparelho. true = viva, false = Connection Closed, null = não deu para saber.
   */
  async alive(instanceName: string, phone: string | null): Promise<boolean | null> {
    const digits = phone?.replace(/\D/g, '') ?? ''
    if (digits.length < 10) return null
    try {
      await this.checkNumbers(instanceName, [digits])
      return true
    } catch (err) {
      return err instanceof EvolutionError && isConnectionClosed(err.message) ? false : null
    }
  }

  /** Atualiza o endereço e os eventos de uma instância já criada (ex.: depois de uma atualização do CRM). */
  setWebhook(instanceName: string, webhookUrl: string) {
    return this.call('POST', `/webhook/set/${encodeURIComponent(instanceName)}`, {
      webhook: { enabled: true, url: webhookUrl, byEvents: false, base64: false, events: WEBHOOK_EVENTS },
    })
  }

  /** Ajustes da instância (as já criadas recebem de novo depois de uma atualização do CRM: ex. passar a receber grupos). */
  setSettings(instanceName: string, fullHistory = false) {
    return this.call('POST', `/settings/set/${encodeURIComponent(instanceName)}`, instanceSettings(fullHistory))
  }

  /** Nome (assunto) de um grupo. */
  async groupSubject(instanceName: string, groupJid: string) {
    const r = await this.call<{ subject?: unknown }>('GET', `/group/findGroupInfos/${encodeURIComponent(instanceName)}?groupJid=${encodeURIComponent(groupJid)}`, undefined, 8_000)
    return typeof r?.subject === 'string' && r.subject.trim() ? r.subject.trim().slice(0, 120) : null
  }

  /**
   * Grupos de que o número participa (rota fetchAllGroups da Evolution, sem os participantes). Só o identificador
   * (@g.us), o nome, o tamanho e se só administradores mandam mensagem (announce).
   */
  async groups(instanceName: string) {
    const r = await this.call<unknown>('GET', `/group/fetchAllGroups/${encodeURIComponent(instanceName)}?getParticipants=false`, undefined, 60_000)
    return (Array.isArray(r) ? (r as Record<string, unknown>[]) : [])
      .map((g) => {
        const jid = typeof g.id === 'string' && /^[\d-]{5,40}@g\.us$/.test(g.id) ? g.id : null
        if (!jid) return null
        const name = typeof g.subject === 'string' && g.subject.trim() ? g.subject.trim().slice(0, 120) : null
        const size = typeof g.size === 'number' && Number.isFinite(g.size) ? g.size : null
        return { jid, name, size, adminsOnly: g.announce === true, community: g.isCommunity === true }
      })
      .filter((x): x is NonNullable<typeof x> => !!x && !x.community)
      .slice(0, 2000)
  }

  /** Participantes do grupo: identificador (telefone ou @lid) e o telefone, quando o WhatsApp informa. */
  async groupParticipants(instanceName: string, groupJid: string) {
    const r = await this.call<{ participants?: unknown }>('GET', `/group/participants/${encodeURIComponent(instanceName)}?groupJid=${encodeURIComponent(groupJid)}`, undefined, 10_000)
    const list = Array.isArray(r?.participants) ? (r.participants as Record<string, unknown>[]) : []
    return list
      .map((p) => {
        const id = typeof p.id === 'string' ? p.id.replace(/:\d+@/, '@') : null
        const phone = [p.phoneNumber, p.jid, p.id].map((v) => (typeof v === 'string' ? /^(\d{8,15})(?::\d+)?@s\.whatsapp\.net$/.exec(v)?.[1] : null)).find(Boolean) ?? null
        const name = typeof p.name === 'string' && p.name.trim() ? p.name.trim().slice(0, 120) : typeof p.notify === 'string' && p.notify.trim() ? p.notify.trim().slice(0, 120) : null
        return id ? { jid: id, phone, name, admin: p.admin === 'admin' || p.admin === 'superadmin' } : null
      })
      .filter((x): x is NonNullable<typeof x> => !!x)
      .slice(0, 1100)
  }

  /** Baixa a mídia de uma mensagem (a Evolution não guarda as mensagens: vai a mensagem inteira). */
  async media(instanceName: string, raw: { key: unknown; message: unknown }) {
    const r = await this.call<{ base64?: string; mimetype?: string }>('POST', `/chat/getBase64FromMediaMessage/${encodeURIComponent(instanceName)}`, { message: raw, convertToMp4: false }, 180_000)
    return typeof r?.base64 === 'string' ? { base64: r.base64, mime: typeof r.mimetype === 'string' ? r.mimetype : null } : null
  }

  /** Resposta dos envios: id da mensagem no WhatsApp e o contato como o WhatsApp registrou. */
  private sent(r: { key?: { id?: unknown; remoteJid?: unknown }; messageTimestamp?: unknown; message?: unknown } | null) {
    const id = typeof r?.key?.id === 'string' ? r.key.id : null
    if (!id) throw new EvolutionError('O serviço de WhatsApp não confirmou o envio.', null)
    const ts = Number(r?.messageTimestamp)
    // A chave da mensagem (messageSecret) abre as edições que o celular da empresa fizer nela depois.
    return { waId: id, remoteJid: typeof r?.key?.remoteJid === 'string' ? r.key.remoteJid : null, at: Number.isFinite(ts) && ts > 0 ? new Date(ts * 1000) : new Date(), secret: secretOfSent(r) }
  }

  /** Contatos que o WhatsApp do número conhece (agenda sincronizada e quem já conversou). */
  async contacts(instanceName: string) {
    // A resposta pode ser a lista solta ou um objeto com a lista dentro (varia com a versão): quem lê é contactsFromWhatsapp.
    return this.call<unknown>('POST', `/chat/findContacts/${encodeURIComponent(instanceName)}`, { where: {} }, 60_000)
  }

  /**
   * Endereço da foto do perfil de um contato ou grupo (identificador completo: telefone, @lid ou @g.us). O endereço é
   * assinado e expira: quem chama baixa a imagem na hora. Sem foto ou perfil fechado → null.
   */
  async profilePicture(instanceName: string, jid: string) {
    return profilePictureUrl(await this.call<unknown>('POST', `/chat/fetchProfilePictureUrl/${encodeURIComponent(instanceName)}`, { number: jid }, 15_000))
  }

  /** Confere se os telefones (só dígitos, com o código do país) têm WhatsApp. */
  async checkNumbers(instanceName: string, numbers: string[]) {
    return parseNumberChecks(await this.call<unknown>('POST', `/chat/whatsappNumbers/${encodeURIComponent(instanceName)}`, { numbers }, 20_000))
  }

  /** Texto; com quoted, sai como resposta (citação) a uma mensagem da conversa. */
  async sendText(instanceName: string, number: string, text: string, quoted?: { waId: string; fromMe: boolean; remoteJid: string; text: string }, mentioned?: string[]) {
    const q = quoted ? { quoted: { key: { id: quoted.waId, fromMe: quoted.fromMe, remoteJid: quoted.remoteJid }, message: { conversation: quoted.text } } } : {}
    const men = mentioned?.length ? { mentioned } : {}
    return this.sent(await this.send(instanceName, `/message/sendText/${encodeURIComponent(instanceName)}`, { number, text, ...q, ...men }, 30_000))
  }

  /** Corrige o texto de uma mensagem enviada (o WhatsApp aceita até 15 minutos depois do envio). */
  async editText(instanceName: string, key: { id: string; remoteJid: string }, text: string) {
    const number = key.remoteJid.endsWith('@s.whatsapp.net') ? key.remoteJid.split('@')[0]! : key.remoteJid
    await this.send(instanceName, `/chat/updateMessage/${encodeURIComponent(instanceName)}`, { number, key: { id: key.id, remoteJid: key.remoteJid, fromMe: true }, text }, 20_000)
  }

  /** Apaga para todos uma mensagem enviada pela empresa. */
  async deleteForEveryone(instanceName: string, key: { id: string; remoteJid: string }) {
    await this.send(instanceName, `/chat/deleteMessageForEveryone/${encodeURIComponent(instanceName)}`, { id: key.id, remoteJid: key.remoteJid, fromMe: true }, 20_000, 'DELETE')
  }

  /** Reação (emoji) a uma mensagem; emoji vazio tira a reação. */
  async sendReaction(instanceName: string, key: { id: string; fromMe: boolean; remoteJid: string }, reaction: string) {
    await this.send(instanceName, `/message/sendReaction/${encodeURIComponent(instanceName)}`, { key, reaction }, 20_000)
  }

  /** Cartão de contato (vCard): no WhatsApp aparece com os botões "Conversar" e "Adicionar". */
  async sendContact(instanceName: string, number: string, c: { fullName: string; wuid: string; phoneNumber: string }) {
    // O botão "Conversar" do cartão abre o WhatsApp do waid: precisa ser o número que o WhatsApp tem para a conta
    // (celular antigo do Brasil pode estar sem o 9). Pergunta ao WhatsApp; sem resposta, vai como foi digitado.
    const real = await this.checkNumbers(instanceName, [c.wuid]).then((r) => r.find((x) => x.exists)?.jid?.split('@')[0]).catch(() => undefined)
    if (real && /^\d{10,15}$/.test(real)) c = { ...c, wuid: real }
    return this.sent(await this.send(instanceName, `/message/sendContact/${encodeURIComponent(instanceName)}`, { number, contact: [{ fullName: c.fullName, wuid: c.wuid, phoneNumber: c.phoneNumber }] }, 30_000))
  }

  async sendMedia(instanceName: string, number: string, m: { mediatype: 'image' | 'video' | 'document'; mimetype: string; base64: string; fileName: string; caption?: string }) {
    return this.sent(
      await this.send(instanceName, `/message/sendMedia/${encodeURIComponent(instanceName)}`, { number, mediatype: m.mediatype, mimetype: m.mimetype, media: m.base64, fileName: m.fileName, caption: m.caption ?? '' }, 300_000),
    )
  }

  /** Figurinha (a Evolution converte a imagem para WEBP, o formato de figurinha do WhatsApp). */
  async sendSticker(instanceName: string, number: string, base64: string) {
    return this.sent(await this.send(instanceName, `/message/sendSticker/${encodeURIComponent(instanceName)}`, { number, sticker: base64 }, 60_000))
  }

  /** Áudio de voz (a Evolution converte para o formato do WhatsApp). */
  async sendAudio(instanceName: string, number: string, base64: string) {
    return this.sent(await this.send(instanceName, `/message/sendWhatsAppAudio/${encodeURIComponent(instanceName)}`, { number, audio: base64 }, 90_000))
  }

  /** Todas as instâncias da Evolution, com a situação gravada nela (para achar as que nenhum número usa mais). */
  async instances() {
    const r = await this.call<unknown>('GET', '/instance/fetchInstances', undefined, 15_000)
    return (Array.isArray(r) ? r : []).flatMap((i) => {
      const x = (i ?? {}) as { name?: unknown; connectionStatus?: unknown }
      return typeof x.name === 'string' ? [{ name: x.name, state: typeof x.connectionStatus === 'string' ? x.connectionStatus : null }] : []
    })
  }

  async deleteInstance(instanceName: string) {
    await this.call('DELETE', `/instance/delete/${encodeURIComponent(instanceName)}`).catch((err: unknown) => {
      if (!(err instanceof EvolutionError && err.status === 404)) throw err
    })
  }
}
