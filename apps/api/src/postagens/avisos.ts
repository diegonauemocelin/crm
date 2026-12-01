// Responsável pela postagem e avisos por e-mail: postagem nova para ele, alteração feita por outra pessoa e prazo do
// material (lembrete diário). Também o histórico das alterações (as últimas aparecem na postagem e no e-mail).
// Funções puras, testadas em test/postagens-avisos.spec.ts.

/** Prazo do material: tantos dias antes da data da postagem (para produzir, mandar para aprovação e agendar). */
export const MATERIAL_LEAD_DAYS = 2
/** Lembrete diário a partir desta hora (Brasília). */
export const REMINDER_HOUR = 8
/** Alterações guardadas na postagem (a tela e o e-mail mostram as últimas 5). */
export const HISTORY_MAX = 30
export const HISTORY_SHOWN = 5

export interface HistoryEntry {
  at: string
  by: string
  what: string
}

export interface PostSnapshot {
  title: string
  caption: string
  briefing: string | null
  format: string
  scheduledAt: Date | string | null
  mediaIds: string[]
  accountIds: string[]
  assigneeId: string | null
}

const time = (v: Date | string | null) => (v ? new Date(v).getTime() : null)

/** O que mudou entre duas versões da postagem, em palavras (vazio = nada mudou). */
export function changeSummary(before: PostSnapshot, after: PostSnapshot): string[] {
  const out: string[] = []
  if (before.title !== after.title) out.push('título')
  if (before.caption !== after.caption) out.push('legenda')
  if ((before.briefing ?? '') !== (after.briefing ?? '')) out.push('briefing')
  if (before.format !== after.format) out.push('formato')
  if (time(before.scheduledAt) !== time(after.scheduledAt)) out.push('data')
  if (before.mediaIds.join() !== after.mediaIds.join()) out.push('imagens/vídeo')
  if (before.accountIds.join() !== after.accountIds.join()) out.push('contas')
  if (before.assigneeId !== after.assigneeId) out.push('responsável')
  return out
}

/** Acrescenta uma alteração ao histórico (mais recente no fim), guardando as últimas HISTORY_MAX. */
export function pushHistory(history: unknown, entry: HistoryEntry): HistoryEntry[] {
  const list = Array.isArray(history) ? (history as HistoryEntry[]).filter((h) => h && typeof h.at === 'string') : []
  return [...list, { at: entry.at, by: entry.by.slice(0, 120), what: entry.what.slice(0, 300) }].slice(-HISTORY_MAX)
}

/** As últimas alterações, da mais recente para a mais antiga. */
export const lastChanges = (history: unknown, n = HISTORY_SHOWN): HistoryEntry[] => (Array.isArray(history) ? [...(history as HistoryEntry[])].reverse().slice(0, n) : [])

/** Data no horário de Brasília (AAAA-MM-DD). */
export const brDay = (d: Date) => new Date(d.getTime() - 3 * 3_600_000).toISOString().slice(0, 10)
const brHour = (d: Date) => new Date(d.getTime() - 3 * 3_600_000).getUTCHours()
const dayDiff = (a: string, b: string) => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000)

/** Data limite do material (AAAA-MM-DD): MATERIAL_LEAD_DAYS antes da postagem. */
export function materialDue(scheduledAt: Date | null) {
  if (!scheduledAt) return null
  return brDay(new Date(scheduledAt.getTime() - MATERIAL_LEAD_DAYS * 86_400_000))
}

/**
 * Lembrete de prazo do material para o responsável: postagem ainda em rascunho (ou devolvida), com data, a partir do
 * prazo do material menos 1 dia até a data da postagem (e até 2 dias depois, como atrasada). Uma vez por dia, depois
 * das REMINDER_HOUR horas. null = não avisar agora.
 */
export function reminderFor(p: { status: string; scheduledAt: Date | null; assigneeId: string | null; remindedAt: Date | null }, now: Date): { daysToPost: number; overdue: boolean; due: string } | null {
  if (!p.assigneeId || !p.scheduledAt || (p.status !== 'RASCUNHO' && p.status !== 'ERRO')) return null
  if (brHour(now) < REMINDER_HOUR) return null
  const today = brDay(now)
  if (p.remindedAt && brDay(p.remindedAt) === today) return null
  const due = materialDue(p.scheduledAt)!
  const daysToPost = dayDiff(brDay(p.scheduledAt), today)
  if (dayDiff(due, today) > 1 || daysToPost < -2) return null
  return { daysToPost, overdue: dayDiff(today, due) > 0, due }
}

const fmtDay = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`
const fmtDateTime = (d: Date | null) => (d ? new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(d) : 'sem data')

export type NoticeKind = 'ATRIBUIDA' | 'ALTERADA' | 'PRAZO'

/** Assunto e texto do aviso (o HTML usa o modelo simples do e-mail do sistema). */
export function noticeText(
  kind: NoticeKind,
  p: { title: string; format: string; scheduledAt: Date | null; briefing: string | null; history: unknown },
  extra: { by?: string; what?: string[]; reminder?: { daysToPost: number; overdue: boolean; due: string } | null },
) {
  const when = fmtDateTime(p.scheduledAt)
  const due = materialDue(p.scheduledAt)
  const r = extra.reminder
  const subject =
    kind === 'ATRIBUIDA'
      ? `Nova postagem para você: ${p.title}`
      : kind === 'ALTERADA'
        ? `Postagem alterada: ${p.title}`
        : r?.overdue
          ? `Material atrasado: ${p.title}`
          : `Prazo do material: ${p.title}`
  const intro =
    kind === 'ATRIBUIDA'
      ? `${extra.by ?? 'Alguém'} criou ou passou para você a postagem "${p.title}".`
      : kind === 'ALTERADA'
        ? `${extra.by ?? 'Alguém'} alterou a postagem "${p.title}"${extra.what?.length ? ` (${extra.what.join(', ')})` : ''}.`
        : r?.overdue
          ? `O prazo do material da postagem "${p.title}" era ${fmtDay(r.due)} e ela ainda não foi para aprovação.`
          : `Prepare o material da postagem "${p.title}": o prazo é ${fmtDay(r?.due ?? due ?? '')}${r ? (r.daysToPost === 0 ? ' e a postagem é hoje' : r.daysToPost > 0 ? `, faltam ${r.daysToPost} dia(s) para a postagem` : '') : ''}.`
  const steps = 'Produza a imagem ou o vídeo conforme o briefing, anexe na postagem e mande para aprovação: depois de aprovada, ela é publicada sozinha na data marcada.'
  const lines = [intro, `Postagem: ${when} · ${p.format === 'REELS' ? 'Reels' : p.format === 'STORIES' ? 'Stories' : 'Feed'}${due ? ` · prazo do material ${fmtDay(due)}` : ''}.`]
  if (p.briefing) lines.push(`Briefing: ${p.briefing.slice(0, 1200)}`)
  const changes = lastChanges(p.history)
  if (changes.length) lines.push(`Últimas alterações: ${changes.map((h) => `${fmtDateTime(new Date(h.at))} ${h.by}: ${h.what}`).join(' | ')}`)
  lines.push(steps)
  return { subject, lines }
}
