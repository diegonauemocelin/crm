import { afterEach, describe, expect, it, vi } from 'vitest'
import { EvolutionClient } from '../src/whatsapp/evolution'

const ok = () => Promise.resolve(new Response(JSON.stringify({ key: { id: 'X', remoteJid: '5549@s.whatsapp.net', fromMe: true } }), { status: 200 }))

describe('aviso de envio lento do WhatsApp', () => {
  afterEach(() => vi.restoreAllMocks())

  it('avisa quando o envio passa de 5 s, sem o conteúdo da mensagem', async () => {
    const client = new EvolutionClient({ url: 'http://evo', apiKey: 'k' }, ok as typeof fetch)
    const seen: unknown[] = []
    client.onSlow = (i) => seen.push(i)
    const t = vi.spyOn(Date, 'now')
    t.mockReturnValueOnce(1_000).mockReturnValueOnce(8_500)
    await client.sendText('loja', '5549999999999', 'olá')
    expect(seen).toEqual([{ instanceName: 'loja', path: '/message/sendText', ms: 7_500, retried: false, ok: true }])
  })

  it('envio rápido não avisa', async () => {
    const client = new EvolutionClient({ url: 'http://evo', apiKey: 'k' }, ok as typeof fetch)
    const seen: unknown[] = []
    client.onSlow = (i) => seen.push(i)
    await client.sendText('loja', '5549999999999', 'olá')
    expect(seen).toEqual([])
  })
})
