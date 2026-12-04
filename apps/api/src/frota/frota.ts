/**
 * Frota do cliente (funções puras): validação da máquina e do lembrete, cálculo da próxima troca (por dias ou por horas
 * de uso) e a mensagem de recompra para o WhatsApp.
 */

/** Horas de trabalho por dia quando a máquina não tem a média cadastrada (jornada comum de máquina pesada). */
export const DEFAULT_HOURS_PER_DAY = 8
export const INTERVAL_HOURS_OPTIONS = [250, 500, 1000, 2000] as const
export const DEFAULT_TEMPLATE =
  'Olá, {nome}! Aqui é da {empresa}. Pela nossa conta, está chegando a hora de {item} da sua {maquina}. Quer que a gente separe as peças? É só responder aqui.'
export const GAP_DEFAULT = { min: 2, max: 10 }

export interface MachineInput {
  brand: string
  model: string
  serial: string | null
  year: number | null
  hoursPerDay: number | null
  hourMeter: number | null
  notes: string | null
}

export interface ReminderInput {
  item: string
  sku: string | null
  intervalHours: number | null
  intervalDays: number | null
  lastDoneAt: Date
}

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, max) : '')
const optText = (v: unknown, max: number) => text(v, max) || null
const optNum = (v: unknown, min: number, max: number, round = true): number | null => {
  if (v === null || v === undefined || v === '') return null
  const n = Number(v)
  if (!Number.isFinite(n) || n < min || n > max) return null
  return round ? Math.round(n) : Math.round(n * 10) / 10
}

/** Marca com a primeira letra de cada palavra maiúscula (ex.: "caterpillar" → "Caterpillar"; "JCB" fica). */
export function brandName(v: string) {
  return v
    .split(' ')
    .map((w) => (w.length <= 3 || w === w.toUpperCase() ? w.toUpperCase() : w[0]!.toUpperCase() + w.slice(1).toLowerCase()))
    .join(' ')
}

/** Valida e normaliza a máquina. Lança Error com a mensagem para o usuário. */
export function cleanMachine(raw: Record<string, unknown>, now = new Date()): MachineInput {
  const brand = text(raw.brand, 60)
  const model = text(raw.model, 80)
  if (!brand) throw new Error('Informe a marca da máquina.')
  if (!model) throw new Error('Informe o modelo da máquina.')
  const yearMax = now.getUTCFullYear() + 1
  if (raw.year !== null && raw.year !== undefined && raw.year !== '' && optNum(raw.year, 1950, yearMax) === null) throw new Error(`Ano inválido (de 1950 a ${yearMax}).`)
  if (raw.hoursPerDay !== null && raw.hoursPerDay !== undefined && raw.hoursPerDay !== '' && optNum(raw.hoursPerDay, 0.5, 24, false) === null) throw new Error('Horas por dia: de 0,5 a 24.')
  return {
    brand: brandName(brand),
    model: model.toUpperCase(),
    serial: optText(raw.serial, 60)?.toUpperCase() ?? null,
    year: optNum(raw.year, 1950, yearMax),
    hoursPerDay: optNum(raw.hoursPerDay, 0.5, 24, false),
    hourMeter: optNum(raw.hourMeter, 0, 500_000),
    notes: optText(raw.notes, 500),
  }
}

/** Valida o lembrete: item, intervalo em horas de uso ou em dias, e a data da última troca. */
export function cleanReminder(raw: Record<string, unknown>, now = new Date()): ReminderInput {
  const item = text(raw.item, 120)
  if (!item) throw new Error('Informe o que trocar (ex.: filtros do motor).')
  const intervalHours = optNum(raw.intervalHours, 10, 20_000)
  const intervalDays = intervalHours ? null : optNum(raw.intervalDays, 7, 1095)
  if (!intervalHours && !intervalDays) throw new Error('Informe o intervalo: horas de uso (ex.: 250) ou dias (7 a 1095).')
  const last = typeof raw.lastDoneAt === 'string' && raw.lastDoneAt ? new Date(raw.lastDoneAt.length === 10 ? `${raw.lastDoneAt}T12:00:00-03:00` : raw.lastDoneAt) : now
  if (Number.isNaN(last.getTime())) throw new Error('Data da última troca inválida.')
  if (last.getTime() > now.getTime() + 86_400_000) throw new Error('A última troca não pode ser no futuro.')
  return { item, sku: optText(raw.sku, 60), intervalHours, intervalDays, lastDoneAt: last }
}

/** Dias até a próxima troca: o intervalo em dias, ou as horas divididas pelas horas de uso por dia. */
export function intervalDaysOf(r: { intervalHours: number | null; intervalDays: number | null }, hoursPerDay: number | null) {
  if (r.intervalHours) return Math.max(1, Math.ceil(r.intervalHours / (hoursPerDay && hoursPerDay > 0 ? hoursPerDay : DEFAULT_HOURS_PER_DAY)))
  return Math.max(1, r.intervalDays ?? 30)
}

export function nextDue(r: { intervalHours: number | null; intervalDays: number | null; lastDoneAt: Date }, hoursPerDay: number | null) {
  return new Date(r.lastDoneAt.getTime() + intervalDaysOf(r, hoursPerDay) * 86_400_000)
}

/** Situação do lembrete para a tela: atrasado, vence nos próximos dias ou em dia. */
export function dueStatus(nextAt: Date, now = new Date(), soonDays = 15): 'ATRASADO' | 'PROXIMO' | 'EM_DIA' {
  const diff = nextAt.getTime() - now.getTime()
  if (diff < 0) return 'ATRASADO'
  return diff <= soonDays * 86_400_000 ? 'PROXIMO' : 'EM_DIA'
}

export function machineLabel(m: { brand: string; model: string; year?: number | null }) {
  return `${m.brand} ${m.model}${m.year ? ` (${m.year})` : ''}`
}

/** Item como entra na frase ("trocar os filtros do motor"): o item sem ponto final, com a primeira letra minúscula. */
function itemPhrase(item: string) {
  const t = item.trim().replace(/[.!]+$/, '')
  const lower = t[0] && t.slice(0, 2) !== t.slice(0, 2).toUpperCase() ? t[0].toLowerCase() + t.slice(1) : t
  return /^(trocar|revisar|fazer|substituir|verificar|limpar)\b/i.test(lower) ? lower : `trocar ${lower}`
}

/** Mensagem de recompra: variáveis {nome}, {empresa}, {maquina}, {item} e {serie}. */
export function renderReminder(template: string, v: { nome: string | null; empresa: string; maquina: string; item: string; serie: string | null }) {
  const first = (v.nome ?? '').trim().split(/\s+/)[0] ?? ''
  return (template.trim() || DEFAULT_TEMPLATE)
    .replace(/\{nome\}/g, first || 'tudo bem')
    .replace(/\{empresa\}/g, v.empresa.trim() || 'nossa equipe')
    .replace(/\{maquina\}/g, v.maquina)
    .replace(/\{item\}/g, itemPhrase(v.item))
    .replace(/\{serie\}/g, v.serie ?? '')
    .replace(/Olá, tudo bem!/, 'Olá, tudo bem?')
    .replace(/ {2,}/g, ' ')
    .trim()
}

export interface RecompraConfig {
  /** Envio automático do aviso pelo WhatsApp quando o lembrete vence. */
  enabled: boolean
  numberId: string | null
  /** Quantos dias antes da data o aviso sai. */
  daysBefore: number
  template: string
  gapMin: number
  gapMax: number
}

export const RECOMPRA_DEFAULTS: RecompraConfig = { enabled: false, numberId: null, daysBefore: 7, template: DEFAULT_TEMPLATE, gapMin: GAP_DEFAULT.min, gapMax: GAP_DEFAULT.max }

export function cleanRecompra(raw: Partial<RecompraConfig>, base: RecompraConfig = RECOMPRA_DEFAULTS): RecompraConfig {
  const int = (v: unknown, min: number, max: number, d: number) => {
    const n = Math.round(Number(v))
    return Number.isFinite(n) && n >= min && n <= max ? n : d
  }
  let gapMin = int(raw.gapMin ?? base.gapMin, 1, 120, GAP_DEFAULT.min)
  let gapMax = int(raw.gapMax ?? base.gapMax, 1, 120, GAP_DEFAULT.max)
  if (gapMax < gapMin) [gapMin, gapMax] = [gapMax, gapMin]
  const template = typeof raw.template === 'string' ? raw.template.trim().slice(0, 1000) : base.template
  return {
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : base.enabled,
    numberId: raw.numberId === null ? null : typeof raw.numberId === 'string' && raw.numberId ? raw.numberId : base.numberId,
    daysBefore: int(raw.daysBefore ?? base.daysBefore, 0, 60, 7),
    template: template.length >= 10 ? template : DEFAULT_TEMPLATE,
    gapMin,
    gapMax,
  }
}
