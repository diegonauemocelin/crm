import { describe, expect, it } from 'vitest'
import { cleanGap, cleanGroups, gapMs, messageParts, nextRun, scheduleRuns, sendErrorText, staggered } from '../src/whatsapp/grupos-envio'

describe('Envio para grupos do WhatsApp', () => {
  const now = new Date('2026-12-23T15:00:00Z') // 12:00 em Brasília, quarta

  it('só grupos válidos, sem repetir', () => {
    expect(cleanGroups([{ jid: '120363000000000001@g.us', name: ' Clientes ' }, { jid: '120363000000000001@g.us' }, { jid: '5549999999999@s.whatsapp.net' }, null])).toEqual([{ jid: '120363000000000001@g.us', name: 'Clientes' }])
  })

  it('intervalo entre 1 e 60 minutos e sorteio dentro dele', () => {
    expect(cleanGap(undefined, undefined)).toEqual({ min: 2, max: 10 })
    expect(cleanGap(15, 5)).toEqual({ min: 5, max: 15 })
    expect(cleanGap(0, 99)).toEqual({ min: 2, max: 10 })
    expect(gapMs({ min: 2, max: 10 }, 0)).toBe(120_000)
    expect(gapMs({ min: 2, max: 10 }, 1)).toBeLessThanOrEqual(600_000)
    const times = staggered(now, 3, { min: 2, max: 10 }, () => 0.5)
    expect(times.map((t) => t.getTime() - now.getTime())).toEqual([0, 360_000, 720_000])
  })

  it('agendamento: agora, uma vez e repetindo em Brasília', () => {
    expect(scheduleRuns({ mode: 'AGORA' }, now)).toEqual([now])
    expect(scheduleRuns({ mode: 'UMA_VEZ', at: '2026-12-24T08:30' }, now)).toEqual([new Date('2026-12-24T11:30:00Z')])
    expect(scheduleRuns({ mode: 'UMA_VEZ', at: '2026-12-22T08:30' }, now)).toEqual({ error: 'A data e a hora do envio já passaram.' })
    // Segundas e sextas até 04/01: 25/12 (sex), 28/12 (seg), 01/01 (sex), 04/01 (seg); hoje (quarta) não entra.
    const r = scheduleRuns({ mode: 'REPETIR', weekdays: [1, 5], until: '2027-01-04', time: '08:00' }, now) as Date[]
    expect(r.map((d) => d.toISOString())).toEqual(['2026-12-25T11:00:00.000Z', '2026-12-28T11:00:00.000Z', '2027-01-01T11:00:00.000Z', '2027-01-04T11:00:00.000Z'])
    // Hoje às 08:00 já passou: sai da lista.
    expect(scheduleRuns({ mode: 'REPETIR', dates: ['2026-12-23'], time: '08:00' }, now)).toEqual({ error: 'Escolha os dias (da semana com a data final, ou datas) com envio pela frente.' })
    expect(nextRun(r, new Date('2026-12-25T11:00:00Z'))?.toISOString()).toBe('2026-12-28T11:00:00.000Z')
    expect(nextRun(r, new Date('2027-01-05T00:00:00Z'))).toBeNull()
  })

  it('texto na legenda do primeiro arquivo; áudio vai sem legenda', () => {
    expect(messageParts('Olá', [])).toEqual([{ text: 'Olá', file: null }])
    expect(messageParts('', [])).toEqual([])
    const img = { mime: 'image/jpeg' }
    const pdf = { mime: 'application/pdf' }
    const audio = { mime: 'audio/ogg' }
    expect(messageParts('Oferta', [img, pdf])).toEqual([{ text: 'Oferta', file: img }, { text: null, file: pdf }])
    expect(messageParts('Ouça', [audio])).toEqual([{ text: null, file: audio }, { text: 'Ouça', file: null }])
  })

  it('erro do WhatsApp em português', () => {
    expect(sendErrorText('not-authorized')).toMatch(/administradores/)
    expect(sendErrorText('item-not-found')).toMatch(/não está mais/)
  })
})
