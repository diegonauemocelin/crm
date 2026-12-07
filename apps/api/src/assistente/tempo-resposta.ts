// Tempo de resposta das perguntas do Mercado Livre nas mesmas faixas do painel do Mercado Livre (seg a sex 9–18h,
// seg a sex 18–0h, sábado e domingo; e a madrugada, que o Mercado Livre não mostra): quanto demorou, quantas em até
// 1 hora, quem respondeu e por que as atrasadas ficaram esperando. Sem banco e sem rede
// (test/assistente-tempo-resposta.spec.ts).

export type Slot = 'COMERCIAL' | 'NOITE' | 'MADRUGADA' | 'FIM_DE_SEMANA'
export const SLOT_LABEL: Record<Slot, string> = {
  COMERCIAL: 'Seg a sex, das 9 às 18h',
  NOITE: 'Seg a sex, das 18 às 0h',
  MADRUGADA: 'Seg a sex, das 0 às 9h',
  FIM_DE_SEMANA: 'Sábado e domingo',
}
export const SLOTS: Slot[] = ['COMERCIAL', 'NOITE', 'MADRUGADA', 'FIM_DE_SEMANA']

/** Quem respondeu: o assistente sozinho, uma pessoa aprovando a sugestão, uma pessoa escrevendo, ou fora do CRM. */
export type AnsweredBy = 'AUTOMATICA' | 'APROVADA' | 'MANUAL' | 'FORA_DO_CRM'
export const ANSWERED_BY_LABEL: Record<AnsweredBy, string> = {
  AUTOMATICA: 'Automática (sem pessoa)',
  APROVADA: 'Sugestão aprovada por uma pessoa',
  MANUAL: 'Escrita por uma pessoa',
  FORA_DO_CRM: 'Respondida fora do CRM',
}

export interface QuestionFact {
  receivedAt: Date
  firstSeenAt: Date
  answeredAt: Date | null
  by: AnsweredBy | null
  /** Motivo da pendência (A a G) quando a pergunta esperou uma pessoa. */
  pendingReason: string | null
}

/** Faixa da pergunta pela hora em que chegou (horário de Brasília). */
export function slotOf(d: Date): Slot {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Sao_Paulo', weekday: 'short', hour: 'numeric', hourCycle: 'h23' }).formatToParts(d)
  const wd = parts.find((p) => p.type === 'weekday')?.value
  const h = Number(parts.find((p) => p.type === 'hour')?.value ?? 0)
  if (wd === 'Sat' || wd === 'Sun') return 'FIM_DE_SEMANA'
  if (h >= 9 && h < 18) return 'COMERCIAL'
  if (h >= 18) return 'NOITE'
  return 'MADRUGADA'
}

const median = (xs: number[]) => {
  if (!xs.length) return null
  const s = [...xs].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2
}
const minutes = (a: Date, b: Date) => Math.max(0, (b.getTime() - a.getTime()) / 60_000)
const round1 = (n: number | null) => (n === null ? null : Math.round(n * 10) / 10)

export interface SlotReport {
  slot: Slot
  label: string
  questions: number
  answered: number
  /** Ainda sem resposta. */
  open: number
  /** Mediana e média em minutos, da chegada até a resposta. */
  medianMin: number | null
  avgMin: number | null
  /** % respondidas em até 1 hora (sobre as respondidas). */
  withinHourPct: number | null
  by: Record<AnsweredBy, number>
  /** Motivos das que passaram de 1 hora (ou seguem sem resposta). */
  lateReasons: Record<string, number>
}

export function responseReport(facts: QuestionFact[]) {
  const slots = SLOTS.map((slot): SlotReport => {
    const list = facts.filter((f) => slotOf(f.receivedAt) === slot)
    const done = list.filter((f) => f.answeredAt)
    const mins = done.map((f) => minutes(f.receivedAt, f.answeredAt!))
    const by: Record<AnsweredBy, number> = { AUTOMATICA: 0, APROVADA: 0, MANUAL: 0, FORA_DO_CRM: 0 }
    for (const f of done) if (f.by) by[f.by]++
    const lateReasons: Record<string, number> = {}
    for (const f of list) {
      const late = !f.answeredAt || minutes(f.receivedAt, f.answeredAt) > 60
      if (late && f.pendingReason) lateReasons[f.pendingReason] = (lateReasons[f.pendingReason] ?? 0) + 1
    }
    return {
      slot,
      label: SLOT_LABEL[slot],
      questions: list.length,
      answered: done.length,
      open: list.length - done.length,
      medianMin: round1(median(mins)),
      avgMin: round1(mins.length ? mins.reduce((s, x) => s + x, 0) / mins.length : null),
      withinHourPct: mins.length ? Math.round((mins.filter((m) => m <= 60).length / mins.length) * 100) : null,
      by,
      lateReasons,
    }
  })
  // Atraso para o CRM ver a pergunta (webhook ou leitura periódica): se for alto, o problema é a chegada, não a resposta.
  const seen = facts.map((f) => minutes(f.receivedAt, f.firstSeenAt))
  const all = facts.filter((f) => f.answeredAt).map((f) => minutes(f.receivedAt, f.answeredAt!))
  return {
    total: facts.length,
    medianMin: round1(median(all)),
    avgMin: round1(all.length ? all.reduce((s, x) => s + x, 0) / all.length : null),
    withinHourPct: all.length ? Math.round((all.filter((m) => m <= 60).length / all.length) * 100) : null,
    seenMedianMin: round1(median(seen)),
    slots,
  }
}
