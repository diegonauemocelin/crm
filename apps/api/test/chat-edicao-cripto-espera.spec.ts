import { createCipheriv, hkdfSync, randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { addressKind, missingSecretHint, parseSecretEditEvent, PendingEdits, pendingKey, pickOriginal, secretEditSenders, secretEditStep, secretFills, secretOfSent } from '../src/whatsapp/edicao-cripto'
import { openSecretEdit, parseSecretEdit } from '../src/whatsapp/mensagens'

const field = (no: number, bytes: Buffer) => Buffer.concat([Buffer.from([(no << 3) | 2, bytes.length]), bytes])
const asJson = (b: Buffer) => Object.fromEntries([...b].map((v, i) => [String(i), v]))

function encrypt(secret: Buffer, id: string, sender: string, plain: Buffer) {
  const key = Buffer.from(hkdfSync('sha256', secret, Buffer.alloc(0), Buffer.from(`${id}${sender}${sender}Message Edit`), 32))
  const iv = randomBytes(12)
  const c = createCipheriv('aes-256-gcm', key, iv)
  return { enc: Buffer.concat([c.update(plain), c.final(), c.getAuthTag()]), iv }
}

const secret = randomBytes(32)
const lid = '111122223333444@lid'
const phone = '5549988887777@s.whatsapp.net'
const plain = field(12, field(14, field(1, Buffer.from('Peça corrigida'))))

describe('edição criptografada: remetentes candidatos', () => {
  it('usa o @lid guardado na conversa quando o evento só traz o telefone', () => {
    // Cifrada com o @lid; o evento chegou só com o telefone (Evolution trocou o remoteJid).
    const { enc, iv } = encrypt(secret, 'O1', lid, plain)
    const e = parseSecretEdit({ key: { id: 'E1', remoteJid: phone, fromMe: false }, message: { secretEncryptedMessage: { targetMessageKey: { id: 'O1' }, encPayload: asJson(enc), encIv: asJson(iv) } } })!
    expect(openSecretEdit(secret.toString('base64'), 'O1', e.senders, enc, iv).text).toBeNull()
    const senders = secretEditSenders(e, { ownPhone: '+55 49 3333-0000', conversation: { jid: phone, phone: '+5549988887777', lid } })
    expect(senders).toContain(lid)
    expect(openSecretEdit(secret.toString('base64'), 'O1', senders, enc, iv).text).toBe('Peça corrigida')
  })

  it('no grupo usa quem escreveu (guardado na mensagem) e não o jid do grupo', () => {
    const s = secretEditSenders({ fromMe: false, senders: [] }, { ownPhone: null, conversation: { jid: '1203@g.us', phone: null, lid: null }, messageSenders: [lid] })
    expect(s).toEqual([lid])
  })

  it('edição da empresa: o próprio número vem primeiro, sem o aparelho', () => {
    const s = secretEditSenders({ fromMe: true, senders: ['5549333300001:7@s.whatsapp.net'] }, { ownPhone: '+55 (49) 3333-0000', conversation: { jid: phone, phone: null, lid: null } })
    expect(s[0]).toBe('554933330000@s.whatsapp.net')
    expect(s).toContain('5549333300001@s.whatsapp.net')
  })

  it('lê o participant da chave da mensagem original', () => {
    const { enc, iv } = encrypt(secret, 'O2', lid, plain)
    const e = parseSecretEdit({ key: { id: 'E2', remoteJid: '1203@g.us', fromMe: false }, message: { secretEncryptedMessage: { targetMessageKey: { id: 'O2', remoteJid: '1203@g.us', participant: lid }, encPayload: asJson(enc), encIv: asJson(iv) } } })!
    expect(e.senders).toEqual([lid])
  })
})

describe('edição criptografada nos eventos messages.update e messages.edited', () => {
  const { enc, iv } = encrypt(secret, 'O3', lid, plain)
  const sem = { targetMessageKey: { id: 'O3' }, encPayload: asJson(enc), encIv: asJson(iv), secretEncType: 'MESSAGE_EDIT' }

  it('{ key, update: { message } }', () => {
    const r = parseSecretEditEvent('messages.update', [{ key: { id: 'E3', remoteJid: lid, fromMe: false }, update: { message: { secretEncryptedMessage: sem } } }])
    expect(r.map((x) => x.targetWaId)).toEqual(['O3'])
  })

  it('{ keyId, remoteJid, message } com editedMessage', () => {
    const r = parseSecretEditEvent('messages.edited', { keyId: 'E3', remoteJid: lid, fromMe: false, message: { editedMessage: { message: { secretEncryptedMessage: sem } } } })
    expect(r).toHaveLength(1)
    expect(r[0]!.senders).toEqual([lid])
  })

  it('ignora outros eventos e edições comuns', () => {
    expect(parseSecretEditEvent('messages.upsert', [{ key: { id: 'E3' }, message: { secretEncryptedMessage: sem } }])).toEqual([])
    expect(parseSecretEditEvent('messages.update', [{ key: { id: 'E4' }, update: { status: 'READ' } }])).toEqual([])
  })
})

describe('espera da mensagem original', () => {
  it('guarda, entrega uma vez e respeita o prazo', () => {
    const p = new PendingEdits<string>(1000, 10)
    p.add(pendingKey('n1', 'A'), 'edicao-A', 0)
    expect(p.take(pendingKey('n1', 'A'), 500)).toBe('edicao-A')
    expect(p.take(pendingKey('n1', 'A'), 600)).toBeNull()
    p.add('n1:B', 'edicao-B', 0)
    expect(p.take('n1:B', 1500)).toBeNull()
  })

  it('devolve as vencidas e as que passam do limite', () => {
    const p = new PendingEdits<string>(1000, 2)
    p.add('a', 'A', 0)
    expect(p.add('b', 'B', 2000)).toEqual(['A'])
    p.add('c', 'C', 2001)
    expect(p.add('d', 'D', 2002)).toEqual(['B'])
    expect(p.size).toBe(2)
  })

  it('a mesma edição de novo mantém a hora da primeira', () => {
    const p = new PendingEdits<string>(1000, 10)
    p.add('a', 'A1', 0)
    p.add('a', 'A2', 900)
    expect(p.tries('a')).toBe(2)
    expect(p.take('a', 1100)).toBeNull()
  })
})

describe('espera sem corrida e sem perder a chave', () => {
  it('a edição entra na espera antes da busca: quem chega por último abre uma vez só', () => {
    const p = new PendingEdits<{ id: string }>(1000, 10)
    const ed = { id: 'E1' }
    p.add('n1:O1', ed, 0)
    // A original foi gravada no meio da busca: o gatilho dela tira a edição primeiro.
    expect(p.takeEntry('n1:O1', 10)).toEqual({ item: ed, at: 0 })
    // A busca da edição achou a original com a chave, mas outro caminho já abriu: não abre de novo.
    expect(p.remove('n1:O1', ed)).toBe(false)
  })

  it('remove só a mesma edição (uma mais nova da mesma mensagem fica)', () => {
    const p = new PendingEdits<{ id: string }>(1000, 10)
    const a = { id: 'A' }
    const b = { id: 'B' }
    p.add('k', a, 0)
    p.add('k', b, 5)
    expect(p.remove('k', a)).toBe(false)
    expect(p.remove('k', b)).toBe(true)
    expect(p.size).toBe(0)
  })

  it('volta à espera da chave sem ganhar mais prazo', () => {
    const p = new PendingEdits<string>(1000, 10)
    p.add('k', 'E', 0)
    const x = p.takeEntry('k', 800)!
    // A original chegou sem a chave: volta para esperar, com a hora da primeira espera.
    expect(p.add('k', x.item, 800, x.at)).toEqual([])
    expect(p.takeEntry('k', 900)).toEqual({ item: 'E', at: 0 })
    p.add('k', 'E', 900, 0)
    expect(p.add('outra', 'F', 1100)).toEqual(['E'])
  })

  it('etapa conforme a original', () => {
    expect(secretEditStep(null)).toBe('original')
    expect(secretEditStep({ secret: null })).toBe('chave')
    expect(secretEditStep({ secret: 'abc' })).toBe('abrir')
  })

  it('chaves do histórico só para as linhas sem chave', () => {
    const items = [
      { waId: 'A', secret: 'sa' },
      { waId: 'B', secret: null },
      { waId: 'C', secret: 'sc' },
      { waId: 'A', secret: 'outra' },
    ]
    expect(secretFills(items, [{ id: '1', waId: 'A' }, { id: '2', waId: 'B' }, { id: '3', waId: 'A' }])).toEqual([
      { id: '1', waId: 'A', secret: 'sa' },
      { id: '3', waId: 'A', secret: 'sa' },
    ])
    expect(secretFills(items, [])).toEqual([])
  })
})

describe('apoio ao registro e ao envio', () => {
  it('prefere a cópia da original que tem a chave', () => {
    expect(pickOriginal([{ secret: null, id: 1 }, { secret: 'x', id: 2 }])?.id).toBe(2)
    expect(pickOriginal([{ secret: null, id: 1 }])?.id).toBe(1)
    expect(pickOriginal([])).toBeNull()
  })

  it('tipo do endereço sem o número', () => {
    expect(addressKind(lid)).toBe('@lid')
    expect(addressKind(phone)).toBe('telefone')
    expect(addressKind('1@g.us')).toBe('grupo')
    expect(addressKind(null)).toBe('sem endereço')
  })

  it('motivo da falta de chave', () => {
    expect(missingSecretHint({ fromMe: true, sentById: 'u1', status: 'ENVIADA' })).toContain('enviada pelo CRM')
    expect(missingSecretHint({ fromMe: true, sentById: null, status: null })).toContain('celular da empresa')
    expect(missingSecretHint({ fromMe: false, sentById: null, status: null })).toContain('recebida sem a chave')
  })

  it('chave da resposta do envio (base64, Buffer em JSON ou objeto indexado)', () => {
    expect(secretOfSent({ key: { id: 'X' }, message: { messageContextInfo: { messageSecret: secret.toString('base64') } } })).toBe(secret.toString('base64'))
    expect(secretOfSent({ message: { messageContextInfo: { messageSecret: { type: 'Buffer', data: [...secret] } } } })).toBe(secret.toString('base64'))
    expect(secretOfSent({ message: { messageContextInfo: { messageSecret: asJson(secret) } } })).toBe(secret.toString('base64'))
    expect(secretOfSent({ key: { id: 'X' } })).toBeNull()
    expect(secretOfSent(null)).toBeNull()
  })
})
