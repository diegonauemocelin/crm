/**
 * Envio programado de material para grupos do WhatsApp: regras puras (testadas em test/grupos-envio.spec.ts).
 * Os grupos de um mesmo envio saem um por vez, com um intervalo sorteado entre eles (padrão 2 a 10 minutos), para o
 * WhatsApp não ver o número como spam.
 */
import { repeatDates } from '../postagens/postagens'

export const GROUPS_MAX = 100
export const RUNS_MAX = 60
export const GAP_DEFAULT = { min: 2, max: 10 }
export const FILES_MAX = 10
export const TEXT_MAX = 4000

export interface GroupTarget {
  jid: string
  name: string | null
}

export interface BroadcastFile {
  fileId: string
  fileName: string
  mime: string
}

/** Grupos válidos (identificador @g.us), sem repetir. */
export function cleanGroups(raw: unknown): GroupTarget[] {
  const out = new Map<string, GroupTarget>()
  for (const g of Array.isArray(raw) ? (raw as Record<string, unknown>[]) : []) {
    const jid = typeof g?.jid === 'string' && /^[\d-]{5,40}@g\.us$/.test(g.jid) ? g.jid : null
    if (!jid || out.has(jid)) continue
    out.set(jid, { jid, name: typeof g.name === 'string' && g.name.trim() ? g.name.trim().slice(0, 120) : null })
  }
  return [...out.values()].slice(0, GROUPS_MAX)
}

/** Intervalo entre grupos (minutos), de 1 a 60, mínimo nunca maior que o máximo. */
export function cleanGap(min: unknown, max: unknown) {
  const n = (v: unknown, d: number) => (Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 60 ? (v as number) : d)
  const a = n(min, GAP_DEFAULT.min)
  const b = n(max, GAP_DEFAULT.max)
  return { min: Math.min(a, b), max: Math.max(a, b) }
}

/** Minutos sorteados entre min e max (rand de 0 a 1), em milissegundos. */
export function gapMs(gap: { min: number; max: number }, rand: number) {
  const r = Math.min(Math.max(rand, 0), 0.999999)
  return Math.round((gap.min + (gap.max - gap.min) * r) * 60_000)
}

/** "AAAA-MM-DD" + "HH:MM" no horário de Brasília (-03:00). */
export function brDate(day: string, time: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return null
  const t = Date.parse(`${day}T${time}:00-03:00`)
  return Number.isFinite(t) ? new Date(t) : null
}

/** Dia de hoje em Brasília (AAAA-MM-DD). */
export const brToday = (now: Date) => new Date(now.getTime() - 3 * 3_600_000).toISOString().slice(0, 10)

export interface ScheduleInput {
  /** AGORA, UMA_VEZ ou REPETIR */
  mode?: string
  /** UMA_VEZ: data e hora (AAAA-MM-DDTHH:MM, Brasília). */
  at?: string | null
  /** REPETIR: dias da semana (0 = domingo) até "until", e/ou datas escolhidas. */
  weekdays?: number[]
  until?: string | null
  dates?: string[]
  /** REPETIR: hora de cada envio (HH:MM). */
  time?: string | null
}

/** Datas de envio pedidas, só as futuras (ou agora), em ordem. */
export function scheduleRuns(d: ScheduleInput, now: Date): Date[] | { error: string } {
  if (d.mode === 'AGORA') return [now]
  if (d.mode === 'UMA_VEZ') {
    const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(d.at ?? '')
    const at = m ? brDate(m[1]!, m[2]!) : null
    if (!at) return { error: 'Escolha a data e a hora do envio.' }
    if (at.getTime() < now.getTime() - 60_000) return { error: 'A data e a hora do envio já passaram.' }
    return [at]
  }
  if (d.mode === 'REPETIR') {
    const time = d.time ?? ''
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return { error: 'Escolha a hora dos envios.' }
    const today = brToday(now)
    const days = repeatDates({ dates: d.dates, weekdays: d.weekdays, until: d.until, from: today, today })
    const runs = days
      .map((day) => brDate(day, time))
      .filter((x): x is Date => !!x && x.getTime() >= now.getTime() - 60_000)
      .slice(0, RUNS_MAX)
    if (!runs.length) return { error: 'Escolha os dias (da semana com a data final, ou datas) com envio pela frente.' }
    return runs
  }
  return { error: 'Escolha quando enviar.' }
}

/** Próximo envio depois de "after" (null = acabou). */
export function nextRun(runs: Date[], after: Date): Date | null {
  return runs.filter((r) => r.getTime() > after.getTime()).sort((a, b) => a.getTime() - b.getTime())[0] ?? null
}

/** Horário de cada grupo numa rodada: o primeiro na hora, os outros depois de intervalos sorteados. */
export function staggered(start: Date, count: number, gap: { min: number; max: number }, rand: () => number): Date[] {
  const out: Date[] = []
  let t = start.getTime()
  for (let i = 0; i < count; i++) {
    if (i) t += gapMs(gap, rand())
    out.push(new Date(t))
  }
  return out
}

/** Partes de uma mensagem: cada arquivo (o texto vai na legenda do primeiro que aceita legenda) ou só o texto. */
export function messageParts<T extends { mime: string }>(text: string, files: T[]): { text: string | null; file: T | null }[] {
  const body = text.trim() || null
  if (!files.length) return body ? [{ text: body, file: null }] : []
  // Áudio não tem legenda no WhatsApp: o texto vai no primeiro arquivo que não é áudio, ou sozinho no fim.
  const captionAt = files.findIndex((f) => !f.mime.startsWith('audio/'))
  const parts = files.map((f, i) => ({ text: i === captionAt ? body : null, file: f }))
  return captionAt < 0 && body ? [...parts, { text: body, file: null }] : parts
}

/** Mensagem de erro do WhatsApp em português (grupo só de administradores, número fora do grupo). */
export function sendErrorText(message: string) {
  const m = message.toLowerCase()
  if (/not-authorized|forbidden|403|announcement|only admins/.test(m)) return 'O grupo só deixa administradores mandarem mensagens, e o número não é administrador.'
  if (/item-not-found|not.*participant|404|not found/.test(m)) return 'O número não está mais neste grupo.'
  return message.slice(0, 300)
}
