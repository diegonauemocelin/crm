import { describe, expect, it } from 'vitest'
import {
  buildSendBody,
  campaignError,
  cleanCondition,
  cleanData,
  cleanLabel,
  cleanProjectId,
  cleanRange,
  cleanTopic,
  dailySeries,
  fcmError,
  keyFileProject,
  labelFromName,
  messageIdOf,
  notificationEvents,
  payloadBytes,
  targetOf,
  totalsByPlatform,
} from '../src/app-loja/app-loja'

describe('App da loja: destino', () => {
  it('tópico sem /topics/ e só com os caracteres aceitos', () => {
    expect(cleanTopic('/topics/promocoes')).toBe('promocoes')
    expect(cleanTopic('todos_os-clientes.~%')).toBe('todos_os-clientes.~%')
    expect(cleanTopic('com espaço')).toBeNull()
    expect(cleanTopic('')).toBeNull()
  })

  it('condição com até 5 tópicos, só &&, || e parênteses', () => {
    expect(cleanCondition("'a' in topics && ('b' in topics || 'c' in topics)")).toEqual({ value: "'a' in topics && ('b' in topics || 'c' in topics)" })
    expect('error' in cleanCondition("'a' in topics && 'b' in topics && 'c' in topics && 'd' in topics && 'e' in topics && 'f' in topics")).toBe(true)
    expect('error' in cleanCondition("'a' in topics ; drop")).toBe(true)
    expect('error' in cleanCondition("('a' in topics")).toBe(true)
    expect('error' in cleanCondition("'a b' in topics")).toBe(true)
  })

  it('tópico tem preferência; sem nenhum, não dá para enviar', () => {
    expect(targetOf({ topic: 'todos', condition: "'x' in topics" })).toEqual({ topic: 'todos' })
    expect(targetOf({ topic: '', condition: "'x' in topics" })).toEqual({ condition: "'x' in topics" })
    expect(targetOf({ topic: '', condition: '' })).toBeNull()
  })

  it('ID do projeto, não o nome de exibição', () => {
    expect(cleanProjectId('magazord-site-usaparts')).toBe('magazord-site-usaparts')
    expect(cleanProjectId('Magazord Site Usaparts')).toBeNull()
    expect(cleanProjectId('1abc')).toBeNull()
  })
})

describe('App da loja: mensagem do FCM v1', () => {
  const now = new Date('2026-12-22T15:00:00Z')

  it('monta só os campos documentados, com imagem nas duas plataformas', () => {
    const body = buildSendBody({ title: 'Oferta', body: 'Filtros com desconto', imageUrl: 'https://crm.exemplo.com/api/files/public/abc.png', channelId: 'promo', sound: true, ttlSeconds: 86_400, analyticsLabel: 'natal-2026', data: { tela: 'filtros' } }, { topic: 'todos' }, now)
    expect(body).toEqual({
      message: {
        topic: 'todos',
        notification: { title: 'Oferta', body: 'Filtros com desconto', image: 'https://crm.exemplo.com/api/files/public/abc.png' },
        data: { tela: 'filtros' },
        android: { ttl: '86400s', notification: { channel_id: 'promo', sound: 'default', image: 'https://crm.exemplo.com/api/files/public/abc.png' } },
        apns: {
          payload: { aps: { sound: 'default', 'mutable-content': 1 } },
          headers: { 'apns-expiration': String(Math.floor(now.getTime() / 1000) + 86_400) },
          fcm_options: { image: 'https://crm.exemplo.com/api/files/public/abc.png' },
        },
        fcm_options: { analytics_label: 'natal-2026' },
      },
    })
  })

  it('sem som e sem extras: nada de sound, data, ttl ou rótulo; teste com validate_only', () => {
    const body = buildSendBody({ title: 'T', body: 'B', sound: false }, { condition: "'a' in topics" }, now, true) as { validate_only: boolean; message: Record<string, unknown> }
    expect(body.validate_only).toBe(true)
    expect(body.message).toEqual({ condition: "'a' in topics", notification: { title: 'T', body: 'B' }, apns: { payload: { aps: {} } } })
  })

  it('imagem que não é https não vai', () => {
    const body = buildSendBody({ title: 'T', body: 'B', imageUrl: 'http://x.com/a.png', sound: true }, { topic: 't' }, now) as { message: { notification: object } }
    expect(body.message.notification).toEqual({ title: 'T', body: 'B' })
  })

  it('conta bytes de título, texto e dados (limite de tópico)', () => {
    expect(payloadBytes({ title: 'ã', body: 'b', data: { k: 'v' } })).toBe('title'.length + 2 + 'body'.length + 1 + 2)
  })

  it('id da mensagem a partir do name', () => {
    expect(messageIdOf('projects/myproject-b5ae1/messages/0:1500415314455276%31bd1c9631bd1c96')).toBe('0:1500415314455276%31bd1c9631bd1c96')
    expect(messageIdOf('outra coisa')).toBeNull()
  })
})

describe('App da loja: validação', () => {
  it('rascunho precisa só do nome; envio precisa de título e texto', () => {
    expect(campaignError({ name: '', title: '', body: '' }, false)).toMatch(/nome/)
    expect(campaignError({ name: 'Natal', title: '', body: '' }, false)).toBeNull()
    expect(campaignError({ name: 'Natal', title: '', body: 'x' }, true)).toMatch(/título/)
    expect(campaignError({ name: 'Natal', title: 'x', body: 'y', ttlSeconds: 3_000_000 }, true)).toMatch(/Expiração/)
    expect(campaignError({ name: 'Natal', title: 'x', body: 'y', imageUrl: 'ftp://a' }, true)).toMatch(/https/)
  })

  it('rótulo de análise no formato do Firebase', () => {
    expect(cleanLabel('natal_2026')).toBe('natal_2026')
    expect(cleanLabel('')).toBeUndefined()
    expect(cleanLabel('com espaço')).toBeNull()
    expect(cleanLabel('x'.repeat(51))).toBeNull()
    expect(labelFromName('Promoção de Natal!', '1234abcd-0000-0000-0000-000000000000')).toBe('promocao-de-natal-1234abcd')
  })

  it('dados personalizados: texto, sem chave reservada nem repetida', () => {
    expect(cleanData([{ key: 'tela', value: 'filtros' }, { key: '', value: '' }])).toEqual({ value: { tela: 'filtros' } })
    expect('error' in cleanData([{ key: 'from', value: 'x' }])).toBe(true)
    expect('error' in cleanData([{ key: 'google.x', value: 'x' }])).toBe(true)
    expect('error' in cleanData([{ key: 'gcm.notification.x', value: 'x' }])).toBe(true)
    expect('error' in cleanData([{ key: 'a', value: '1' }, { key: 'a', value: '2' }])).toBe(true)
  })
})

describe('App da loja: erros do Google em português', () => {
  it('API desativada aponta o projeto de onde ativar', () => {
    const msg = fcmError(403, { error: { status: 'PERMISSION_DENIED', message: 'Firebase Cloud Messaging API has not been used in project 123', details: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'SERVICE_DISABLED', metadata: { consumer: 'projects/123' } }] } }, 'sa@p.iam.gserviceaccount.com', 'proj')
    expect(msg).toMatch(/desativada/)
    expect(msg).toMatch(/projects\/123/)
  })

  it('sem permissão diz qual papel dar e a quem', () => {
    const msg = fcmError(403, { error: { status: 'PERMISSION_DENIED', message: 'denied' } }, 'sa@p.iam.gserviceaccount.com', 'proj')
    expect(msg).toMatch(/sa@p\.iam\.gserviceaccount\.com/)
    expect(msg).toMatch(/Firebase Cloud Messaging API Admin/)
  })

  it('projeto errado, cota e mensagem grande', () => {
    expect(fcmError(404, null, 'a', 'proj')).toMatch(/ID do projeto/)
    expect(fcmError(429, { error: { details: [{ errorCode: 'QUOTA_EXCEEDED' }] } }, 'a', 'p')).toMatch(/1 minuto/)
    expect(fcmError(400, { error: { message: 'Message too big' } }, 'a', 'p')).toMatch(/2048/)
  })

  it('lê o project_id do arquivo da chave', () => {
    expect(keyFileProject(JSON.stringify({ type: 'service_account', project_id: 'meu-proj' }))).toBe('meu-proj')
    expect(keyFileProject('não é json')).toBe('')
  })
})

describe('App da loja: números do GA4', () => {
  it('soma só Android e iOS (o site fica de fora)', () => {
    const t = totalsByPlatform([
      { platform: 'Android', activeUsers: 10, newUsers: 2, sessions: 30 },
      { platform: 'iOS', activeUsers: 4, newUsers: 1, sessions: 9 },
      { platform: 'web', activeUsers: 999, newUsers: 9, sessions: 99 },
    ])
    expect(t).toEqual({ Android: { activeUsers: 10, newUsers: 2, sessions: 30 }, iOS: { activeUsers: 4, newUsers: 1, sessions: 9 } })
  })

  it('série diária com os dias vazios em zero', () => {
    const s = dailySeries([{ date: '2026-12-02', platform: 'Android', activeUsers: 3 }], '2026-12-01', '2026-12-03')
    expect(s).toEqual([
      { date: '2026-12-01', Android: 0, iOS: 0 },
      { date: '2026-12-02', Android: 3, iOS: 0 },
      { date: '2026-12-03', Android: 0, iOS: 0 },
    ])
  })

  it('eventos de notificação por plataforma', () => {
    const e = notificationEvents([
      { eventName: 'notification_open', platform: 'iOS', eventCount: 5 },
      { eventName: 'notification_receive', platform: 'Android', eventCount: 40 },
      { eventName: 'page_view', platform: 'web', eventCount: 100 },
    ])
    expect(e.notification_open).toEqual({ Android: 0, iOS: 5 })
    expect(e.notification_receive).toEqual({ Android: 40, iOS: 0 })
  })

  it('período até hoje e de no máximo um ano', () => {
    expect(cleanRange('2026-12-01', '2026-12-22', '2026-12-22')).toEqual({ from: '2026-12-01', to: '2026-12-22' })
    expect(cleanRange('2026-12-01', '2026-12-23', '2026-12-22')).toBeNull()
    expect(cleanRange('2025-01-01', '2026-12-22', '2026-12-22')).toBeNull()
    expect(cleanRange('2026-12-10', '2026-12-01', '2026-12-22')).toBeNull()
  })
})
