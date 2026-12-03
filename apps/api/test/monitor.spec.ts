import { describe, expect, it } from 'vitest'
import { bucket, cpuPercent, numberLevel, RequestCounter, usageLevel, normalizeServerAlerts, watchStep } from '../src/monitor/monitor'

describe('monitoramento', () => {
  it('calcula a CPU entre duas leituras e conta os pedidos', () => {
    expect(cpuPercent({ idle: 100, total: 200 }, { idle: 150, total: 400 })).toBe(75)
    expect(cpuPercent({ idle: 1, total: 1 }, { idle: 1, total: 1 })).toBe(0)
    const c = new RequestCounter()
    c.add(100, 200)
    c.add(300, 500)
    expect(c.take()).toEqual({ requests: 2, errors: 1, avgMs: 200 })
    expect(c.take()).toEqual({ requests: 0, errors: 0, avgMs: 0 })
  })
  it('agrupa as amostras e classifica', () => {
    const at = (m: number) => new Date(Date.UTC(2026, 10, 17, 12, m))
    const b = bucket(
      [
        { at: at(0), cpuPct: 10, memPct: 50, diskPct: 40, dbMs: 2, requests: 10, errors: 0, avgMs: 20, apiMemMb: 150 },
        { at: at(5), cpuPct: 30, memPct: 52, diskPct: 40, dbMs: 4, requests: 5, errors: 1, avgMs: 40, apiMemMb: 160 },
        { at: at(20), cpuPct: 50, memPct: 60, diskPct: null, dbMs: 6, requests: 0, errors: 0, avgMs: 0, apiMemMb: 170 },
      ],
      15,
    )
    expect(b).toHaveLength(2)
    expect(b[0]).toMatchObject({ cpu: 20, requests: 15, errors: 1, avgMs: 30 })
    expect(b[1]!.disk).toBeNull()
    expect(usageLevel(95)).toBe('problema')
    expect(usageLevel(80)).toBe('atencao')
    const now = Date.now()
    expect(numberLevel({ status: 'DESCONECTADO', statusReason: null, lastInboundAt: null }, now, true).level).toBe('problema')
    expect(numberLevel({ status: 'CONECTADO', statusReason: null, lastInboundAt: new Date(now - 5 * 3_600_000) }, now, true).level).toBe('atencao')
    expect(numberLevel({ status: 'CONECTADO', statusReason: null, lastInboundAt: new Date(now - 5 * 3_600_000) }, now, false).level).toBe('ok')
  })
})

describe('vigia do servidor (watchStep)', () => {
  const MIN = 60_000
  it('só avisa quando o problema dura o tempo mínimo e repete no intervalo', () => {
    let st = { since: null, alertedAt: null } as import('../src/monitor/monitor').WatchState
    let r = watchStep(st, true, 0, 10 * MIN, 360 * MIN)
    expect(r.send).toBeNull()
    r = watchStep(r.state, true, 9 * MIN, 10 * MIN, 360 * MIN)
    expect(r.send).toBeNull()
    r = watchStep(r.state, true, 10 * MIN, 10 * MIN, 360 * MIN)
    expect(r.send).toBe('problema')
    r = watchStep(r.state, true, 60 * MIN, 10 * MIN, 360 * MIN)
    expect(r.send).toBeNull()
    r = watchStep(r.state, true, 370 * MIN, 10 * MIN, 360 * MIN)
    expect(r.send).toBe('problema')
    r = watchStep(r.state, false, 371 * MIN, 10 * MIN, 360 * MIN)
    expect(r.send).toBe('normal')
    st = r.state
    expect(st).toEqual({ since: null, alertedAt: null })
  })
  it('pico curto não avisa nem manda "voltou ao normal"', () => {
    const a = watchStep({ since: null, alertedAt: null }, true, 0, 10 * MIN, 360 * MIN)
    expect(watchStep(a.state, false, MIN, 10 * MIN, 360 * MIN).send).toBeNull()
  })
  it('normaliza a configuração dos avisos', () => {
    expect(normalizeServerAlerts({ emails: [' TI@Empresa.com ', 'x', 'ti@empresa.com'], memPct: 200, diskPct: 10 })).toEqual({ emails: ['ti@empresa.com'], memPct: 99, diskPct: 50, backup: true })
  })
})
