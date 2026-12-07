// Frota do cliente: máquinas de cada cliente e os lembretes de recompra.
import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'

export interface MachineReminder {
  id: string
  item: string
  sku: string | null
  intervalHours: number | null
  intervalDays: number | null
  lastDoneAt: string
  nextAt: string
  active: boolean
  lastSentAt: string | null
}

export interface Machine {
  id: string
  leadId: string
  brand: string
  model: string
  serial: string | null
  year: number | null
  hoursPerDay: number | null
  hourMeter: number | null
  hourMeterAt: string | null
  notes: string | null
  createdAt: string
  reminders: MachineReminder[]
}

export interface FleetBrand {
  brand: string
  total: number
  models: { model: string; total: number }[]
}

export type DueStatus = 'ATRASADO' | 'PROXIMO' | 'EM_DIA'

export interface DueReminder extends MachineReminder {
  status: DueStatus
  /** Número de WhatsApp do vendedor do cliente (o aviso sai por ele). */
  sellerNumber?: { id: string; name: string; seller: string } | null
  machine: { id: string; brand: string; model: string; year: number | null; serial: string | null; hoursPerDay: number | null; lead: { id: string; name: string | null; phone: string | null; owner: { name: string } | null } }
}

export interface RecompraConfig {
  enabled: boolean
  numberId: string | null
  daysBefore: number
  template: string
  gapMin: number
  gapMax: number
}

/** Marcas atendidas (sugestões ao cadastrar; as já cadastradas na frota entram também). */
export const COMMON_BRANDS = ['Caterpillar', 'Komatsu', 'Volvo', 'Hyundai', 'JCB', 'John Deere', 'Case', 'New Holland', 'XCMG', 'Liugong', 'Sany', 'Kawasaki', 'Doosan', 'Randon', 'Bobcat']
export const INTERVAL_HOURS = [250, 500, 1000, 2000]
export const DEFAULT_HOURS_PER_DAY = 8

export function machineLabel(m: { brand: string; model: string; year?: number | null }) {
  return `${m.brand} ${m.model}${m.year ? ` (${m.year})` : ''}`
}

export function intervalLabel(r: { intervalHours: number | null; intervalDays: number | null }) {
  return r.intervalHours ? `a cada ${r.intervalHours.toLocaleString('pt-BR')} h` : `a cada ${r.intervalDays} dias`
}

export const DUE_LABEL: Record<DueStatus, string> = { ATRASADO: 'Atrasado', PROXIMO: 'Vence logo', EM_DIA: 'Em dia' }
export const DUE_CLASS: Record<DueStatus, string> = {
  ATRASADO: 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-200',
  PROXIMO: 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200',
  EM_DIA: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200',
}

export function dueOf(nextAt: string, now = Date.now()): DueStatus {
  const diff = new Date(nextAt).getTime() - now
  return diff < 0 ? 'ATRASADO' : diff <= 15 * 86_400_000 ? 'PROXIMO' : 'EM_DIA'
}

export function useFleetBrands(enabled = true) {
  return useQuery({ queryKey: ['frota', 'marcas'], queryFn: () => api.get<FleetBrand[]>('/frota/marcas'), enabled, staleTime: 5 * 60_000 })
}
