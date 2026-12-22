import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { audienceRow, audienceRows, cleanPublicoMeta, DEFAULT_PUBLICO_META, due, metaError, normCity, normEmail, normPhone, replaceBatches, SCHEMA, splitName } from '../src/marketing/publico-meta'

const sha = (v: string) => createHash('sha256').update(v).digest('hex')

describe('Público da Meta: normalização e hash', () => {
  it('hash igual ao exemplo da documentação da Meta', () => {
    const r = audienceRow({ name: null, email: ' Mary@Example.com ', phone: null, city: null, state: null, country: 'US' })!
    expect(r[0]).toBe('f1904cf1a9d73a55fa5de0ac823c4403ded71afd4c3248d00bdcd0866552bb79')
  })

  it('telefone só com números e 55; nome, cidade e UF no formato pedido', () => {
    expect(normPhone('(49) 98863-2548', 'br')).toBe('5549988632548')
    expect(normPhone('55 49 3664-0888', 'br')).toBe('554936640888')
    expect(normPhone('123', 'br')).toBe('')
    expect(splitName('José da Silva Jr.')).toEqual({ fn: 'josé', ln: 'jr' })
    expect(normCity('São Miguel do Oeste')).toBe('saomigueldooeste')
    expect(normEmail('sem-arroba')).toBe('')
    const r = audienceRow({ name: 'Ana Souza', email: null, phone: '49988632548', city: 'Maravilha', state: 'SC', country: 'BR' })!
    expect(r).toEqual(['', sha('5549988632548'), sha('ana'), sha('souza'), sha('maravilha'), sha('sc'), sha('br')])
  })

  it('sem e-mail nem telefone fica de fora; repetidos entram uma vez', () => {
    const base = { name: 'A', city: null, state: null, country: 'BR' }
    expect(audienceRow({ ...base, email: null, phone: null })).toBeNull()
    const rows = audienceRows([
      { ...base, email: 'a@b.com', phone: null },
      { ...base, email: 'A@B.com', phone: '49999990000' },
      { ...base, email: null, phone: '49999990000' },
      { ...base, email: 'c@d.com', phone: null },
    ])
    expect(rows).toHaveLength(2)
  })

  it('lotes de até 10.000 na mesma sessão, o último marcado', () => {
    const rows = Array.from({ length: 23_000 }, () => ['x'])
    const b = replaceBatches(rows, 99)
    expect(b.map((x) => x.payload.data.length)).toEqual([10_000, 10_000, 3_000])
    expect(b.map((x) => x.session.batch_seq)).toEqual([1, 2, 3])
    expect(b.map((x) => x.session.last_batch_flag)).toEqual([false, false, true])
    expect(b[0]!.payload.schema).toEqual([...SCHEMA])
    expect(b[0]!.session).toMatchObject({ session_id: 99, estimated_num_total: 23_000 })
  })

  it('configuração e quando roda', () => {
    const c = cleanPublicoMeta({ enabled: true, adAccountId: '123456789', audienceId: '23851234567890', audienceName: ' Base ' }, DEFAULT_PUBLICO_META)
    expect(c).toMatchObject({ enabled: true, adAccountId: 'act_123456789', audienceId: '23851234567890', audienceName: 'Base' })
    expect(cleanPublicoMeta({ audienceId: 'abc' }, c).audienceId).toBeNull()
    const now = Date.parse('2026-12-22T12:00:00Z')
    expect(due(c, now)).toBe(true)
    expect(due({ ...c, lastRun: { at: '2026-12-22T00:00:00Z', ok: true, sent: 1, invalid: 0, message: '' } }, now)).toBe(false)
    expect(due({ ...c, enabled: false }, now)).toBe(false)
  })

  it('erros da Meta em português', () => {
    expect(metaError({ code: 200, error_subcode: 1870090 }, 400)).toMatch(/Termos/)
    expect(metaError({ code: 190 }, 401)).toMatch(/Token/)
  })
})
