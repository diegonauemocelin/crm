import { describe, expect, it } from 'vitest'
import { cleanMachine, cleanRecompra, cleanReminder, dueStatus, intervalDaysOf, machineLabel, nextDue, renderReminder } from '../src/frota/frota'

const now = new Date('2026-12-04T15:00:00Z')

describe('frota do cliente', () => {
  it('normaliza a máquina', () => {
    const m = cleanMachine({ brand: '  caterpillar ', model: '320d', serial: 'abc123', year: '2015', hoursPerDay: '9.5' }, now)
    expect(m).toMatchObject({ brand: 'Caterpillar', model: '320D', serial: 'ABC123', year: 2015, hoursPerDay: 9.5, hourMeter: null })
    expect(cleanMachine({ brand: 'jcb', model: '3cx' }, now).brand).toBe('JCB')
    expect(cleanMachine({ brand: 'john deere', model: '310L' }, now).brand).toBe('John Deere')
  })

  it('recusa máquina sem marca, modelo ou com ano inválido', () => {
    expect(() => cleanMachine({ brand: '', model: 'x' }, now)).toThrow(/marca/)
    expect(() => cleanMachine({ brand: 'Volvo', model: '' }, now)).toThrow(/modelo/)
    expect(() => cleanMachine({ brand: 'Volvo', model: 'EC210', year: 1900 }, now)).toThrow(/Ano/)
    expect(() => cleanMachine({ brand: 'Volvo', model: 'EC210', hoursPerDay: 30 }, now)).toThrow(/Horas/)
  })

  it('calcula a próxima troca por horas de uso ou por dias', () => {
    expect(intervalDaysOf({ intervalHours: 250, intervalDays: null }, 10)).toBe(25)
    expect(intervalDaysOf({ intervalHours: 250, intervalDays: null }, null)).toBe(32)
    expect(intervalDaysOf({ intervalHours: null, intervalDays: 90 }, 10)).toBe(90)
    const last = new Date('2026-11-01T12:00:00Z')
    expect(nextDue({ intervalHours: 500, intervalDays: null, lastDoneAt: last }, 10).toISOString()).toBe('2026-12-21T12:00:00.000Z')
  })

  it('valida o lembrete', () => {
    const r = cleanReminder({ item: 'Filtros do motor', intervalHours: 250, lastDoneAt: '2026-11-20' }, now)
    expect(r.intervalHours).toBe(250)
    expect(r.intervalDays).toBeNull()
    expect(r.lastDoneAt.toISOString()).toBe('2026-11-20T15:00:00.000Z')
    expect(() => cleanReminder({ item: 'x' }, now)).toThrow(/intervalo/)
    expect(() => cleanReminder({ item: '', intervalDays: 30 }, now)).toThrow(/trocar/)
    expect(() => cleanReminder({ item: 'Óleo', intervalDays: 30, lastDoneAt: '2027-02-01' }, now)).toThrow(/futuro/)
  })

  it('situação do lembrete', () => {
    expect(dueStatus(new Date('2026-12-01T00:00:00Z'), now)).toBe('ATRASADO')
    expect(dueStatus(new Date('2026-12-10T00:00:00Z'), now)).toBe('PROXIMO')
    expect(dueStatus(new Date('2027-03-10T00:00:00Z'), now)).toBe('EM_DIA')
  })

  it('monta a mensagem de recompra', () => {
    const t = renderReminder('', { nome: 'João da Silva', empresa: 'Loja', maquina: machineLabel({ brand: 'Caterpillar', model: '320D', year: 2015 }), item: 'Filtros do motor', serie: null })
    expect(t).toBe('Olá, João! Aqui é da Loja. Pela nossa conta, está chegando a hora de trocar filtros do motor da sua Caterpillar 320D (2015). Quer que a gente separe as peças? É só responder aqui.')
    expect(renderReminder('{nome}: {item}', { nome: null, empresa: '', maquina: 'X', item: 'Revisar o hidráulico.', serie: null })).toBe('tudo bem: revisar o hidráulico')
    expect(renderReminder('{item}', { nome: null, empresa: '', maquina: 'X', item: 'ABS do freio', serie: null })).toBe('trocar ABS do freio')
  })

  it('configuração do envio automático', () => {
    const c = cleanRecompra({ enabled: true, numberId: 'n1', gapMin: 12, gapMax: 3, daysBefore: 99, template: 'curto' })
    expect(c).toMatchObject({ enabled: true, numberId: 'n1', gapMin: 3, gapMax: 12, daysBefore: 7 })
    expect(c.template).toMatch(/\{item\}/)
  })
})
