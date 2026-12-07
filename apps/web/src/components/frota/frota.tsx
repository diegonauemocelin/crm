// Frota do cliente: as máquinas que o cliente tem (no chat e na ficha do lead) e os lembretes de recompra de cada uma.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { BellRingIcon, CheckIcon, Loader2Icon, PencilIcon, PlusIcon, TractorIcon, Trash2Icon } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { toast } from 'sonner'
import { useConfirm } from '@/components/confirm'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { api, errorMessage } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { dateShort } from '@/lib/format'
import { COMMON_BRANDS, DEFAULT_HOURS_PER_DAY, DUE_CLASS, DUE_LABEL, dueOf, INTERVAL_HOURS, intervalLabel, type Machine, machineLabel, type MachineReminder, useFleetBrands } from '@/lib/frota'
import { cn } from '@/lib/utils'

type Source = { conversationId: string; leadId?: undefined } | { leadId: string; conversationId?: undefined }

const keyOf = (s: Source) => (s.conversationId ? ['frota', 'conversa', s.conversationId] : ['frota', 'lead', s.leadId])

function useFleet(s: Source, enabled = true) {
  return useQuery({
    queryKey: keyOf(s),
    queryFn: async (): Promise<{ leadId: string | null; machines: Machine[]; reseller?: boolean }> => {
      if (s.conversationId) return api.get<{ leadId: string | null; machines: Machine[]; reseller?: boolean }>(`/frota/conversa/${s.conversationId}`)
      const [machines, r] = await Promise.all([api.get<Machine[]>(`/frota/leads/${s.leadId}/maquinas`), api.get<{ reseller: boolean }>(`/frota/leads/${s.leadId}/revenda`).catch(() => ({ reseller: false }))])
      return { leadId: s.leadId!, machines, reseller: r.reseller }
    },
    enabled,
    staleTime: 60_000,
  })
}

function useCanFleet() {
  const { can } = useAuth()
  return {
    view: can('chat', 'view') || can('leads', 'view') || can('pos_vendas', 'view') || can('pre_vendas', 'view'),
    edit: can('chat', 'create') || can('leads', 'edit') || can('pos_vendas', 'edit') || can('pre_vendas', 'edit'),
  }
}

/** Máquinas do cliente na linha de informações da conversa (o atendente vê sem perguntar de novo). */
export function FleetInfo({ conversationId }: { conversationId: string }) {
  const perm = useCanFleet()
  const q = useFleet({ conversationId }, perm.view)
  const machines = q.data?.machines ?? []
  if (!machines.length) return null
  const late = machines.some((m) => m.reminders.some((r) => r.active && dueOf(r.nextAt) === 'ATRASADO'))
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap text-amber-800 dark:text-amber-300" title={machines.map((m) => machineLabel(m) + (m.serial ? ` · série ${m.serial}` : '')).join('\n')}>
      <TractorIcon className="size-3" /> {machineLabel(machines[0]!)}
      {machines.length > 1 ? ` +${machines.length - 1}` : ''}
      {late && <BellRingIcon className="size-3 text-red-600" aria-label="Troca atrasada" />}
    </span>
  )
}

/** Botão "Máquinas" da conversa: abre a frota do cliente. */
export function FleetButton({ conversationId, readOnly = false }: { conversationId: string; readOnly?: boolean }) {
  const perm = useCanFleet()
  const [open, setOpen] = useState(false)
  const q = useFleet({ conversationId }, perm.view)
  if (!perm.view) return null
  const n = q.data?.machines.length ?? 0
  // Cliente de revenda não tem frota (a não ser que já tenha máquina cadastrada).
  if (q.data?.reseller && !n) return null
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)} title="Máquinas do cliente (frota) e lembretes de troca" aria-label="Máquinas">
        <TractorIcon /> <span className="hidden @4xl/head:inline">{n ? `Máquinas (${n})` : 'Máquinas'}</span>
      </Button>
      {open && (
        <Dialog open onOpenChange={(o) => !o && setOpen(false)}>
          <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-2xl">
            <DialogHeader>
              <DialogTitle>Máquinas do cliente</DialogTitle>
              <DialogDescription>Marca, modelo, série e ano de cada máquina. Ficam na ficha do cliente e aparecem na conversa da próxima vez.</DialogDescription>
            </DialogHeader>
            <FleetEditor source={{ conversationId }} readOnly={readOnly || !perm.edit} />
          </DialogContent>
        </Dialog>
      )}
    </>
  )
}

/**
 * Frota na ficha do lead. Cliente de revenda (tipo de cliente do último atendimento, ou o escolhido agora no
 * atendimento: `reseller`) não tem frota: o quadro some, a não ser que já tenha máquina cadastrada.
 */
export function LeadFleetCard({ leadId, reseller }: { leadId: string; reseller?: boolean }) {
  const perm = useCanFleet()
  const q = useFleet({ leadId }, perm.view)
  if (!perm.view) return null
  if ((reseller ?? q.data?.reseller) && !q.data?.machines.length) return null
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <TractorIcon className="size-4" /> Frota do cliente
        </CardTitle>
        <CardDescription>Máquinas do cliente e quando trocar as peças de manutenção.</CardDescription>
      </CardHeader>
      <CardContent>
        <FleetEditor source={{ leadId }} readOnly={!perm.edit} />
      </CardContent>
    </Card>
  )
}

function FleetEditor({ source, readOnly }: { source: Source; readOnly: boolean }) {
  const q = useFleet(source)
  const [editing, setEditing] = useState<Machine | 'new' | null>(null)
  if (q.isLoading) return <p className="py-6 text-center text-sm text-muted-foreground"><Loader2Icon className="inline size-4 animate-spin" /> Carregando…</p>
  if (q.isError) return <p className="text-sm text-destructive">{errorMessage(q.error)}</p>
  const machines = q.data?.machines ?? []
  return (
    <div className="space-y-3">
      {!machines.length && editing !== 'new' && <p className="rounded-md border border-dashed p-4 text-center text-sm text-muted-foreground">Nenhuma máquina cadastrada. Pergunte ao cliente uma vez e cadastre: na próxima conversa já aparece.</p>}
      {machines.map((m) => (editing !== 'new' && editing?.id === m.id ? <MachineForm key={m.id} source={source} machine={m} onDone={() => setEditing(null)} /> : <MachineCard key={m.id} source={source} machine={m} readOnly={readOnly} onEdit={() => setEditing(m)} />))}
      {editing === 'new' && <MachineForm source={source} onDone={() => setEditing(null)} />}
      {!readOnly && editing === null && (
        <Button size="sm" variant="outline" onClick={() => setEditing('new')}>
          <PlusIcon /> Cadastrar máquina
        </Button>
      )}
    </div>
  )
}

function useRefresh(source: Source) {
  const qc = useQueryClient()
  return () => {
    void qc.invalidateQueries({ queryKey: ['frota'] })
    void qc.invalidateQueries({ queryKey: keyOf(source) })
  }
}

function MachineForm({ source, machine, onDone }: { source: Source; machine?: Machine; onDone: () => void }) {
  const refresh = useRefresh(source)
  const brands = useFleetBrands()
  const [f, setF] = useState({
    brand: machine?.brand ?? '',
    model: machine?.model ?? '',
    serial: machine?.serial ?? '',
    year: machine?.year ? String(machine.year) : '',
    hoursPerDay: machine?.hoursPerDay ? String(machine.hoursPerDay).replace('.', ',') : '',
    hourMeter: machine?.hourMeter !== null && machine?.hourMeter !== undefined ? String(machine.hourMeter) : '',
    notes: machine?.notes ?? '',
  })
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }))
  const brandList = [...new Set([...(brands.data ?? []).map((b) => b.brand), ...COMMON_BRANDS])]
  const models = (brands.data ?? []).find((b) => b.brand.toLowerCase() === f.brand.trim().toLowerCase())?.models.map((m) => m.model) ?? []
  const save = useMutation({
    mutationFn: () => {
      const body = {
        brand: f.brand,
        model: f.model,
        serial: f.serial.trim() || null,
        year: f.year ? Number(f.year) : null,
        hoursPerDay: f.hoursPerDay ? Number(f.hoursPerDay.replace(',', '.')) : null,
        hourMeter: f.hourMeter ? Number(f.hourMeter.replace(/\D/g, '')) : null,
        notes: f.notes.trim() || null,
      }
      if (machine) return api.put(`/frota/maquinas/${machine.id}`, body)
      return source.conversationId ? api.post(`/frota/conversa/${source.conversationId}/maquinas`, body) : api.post(`/frota/leads/${source.leadId}/maquinas`, body)
    },
    onSuccess: () => {
      refresh()
      toast.success(machine ? 'Máquina atualizada.' : 'Máquina cadastrada na frota do cliente.')
      onDone()
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  const id = machine?.id ?? 'nova'
  return (
    <form
      className="space-y-3 rounded-lg border bg-muted/30 p-3"
      onSubmit={(e: FormEvent) => {
        e.preventDefault()
        save.mutate()
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor={`mq-brand-${id}`}>Marca</Label>
          <Input id={`mq-brand-${id}`} required autoFocus maxLength={60} list={`mq-brands-${id}`} value={f.brand} onChange={set('brand')} placeholder="Ex.: Caterpillar" />
          <datalist id={`mq-brands-${id}`}>{brandList.map((b) => <option key={b} value={b} />)}</datalist>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`mq-model-${id}`}>Modelo</Label>
          <Input id={`mq-model-${id}`} required maxLength={80} list={`mq-models-${id}`} value={f.model} onChange={set('model')} placeholder="Ex.: 320D" />
          <datalist id={`mq-models-${id}`}>{models.map((m) => <option key={m} value={m} />)}</datalist>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`mq-serial-${id}`}>Série / chassi</Label>
          <Input id={`mq-serial-${id}`} maxLength={60} value={f.serial} onChange={set('serial')} placeholder="Opcional" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`mq-year-${id}`}>Ano</Label>
          <Input id={`mq-year-${id}`} inputMode="numeric" maxLength={4} value={f.year} onChange={(e) => setF((x) => ({ ...x, year: e.target.value.replace(/\D/g, '') }))} placeholder="Ex.: 2015" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`mq-hpd-${id}`}>Horas de uso por dia</Label>
          <Input id={`mq-hpd-${id}`} inputMode="decimal" maxLength={5} value={f.hoursPerDay} onChange={set('hoursPerDay')} placeholder={`Se vazio: ${DEFAULT_HOURS_PER_DAY} h`} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`mq-hm-${id}`}>Horímetro atual</Label>
          <Input id={`mq-hm-${id}`} inputMode="numeric" maxLength={7} value={f.hourMeter} onChange={set('hourMeter')} placeholder="Opcional" />
        </div>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`mq-notes-${id}`}>Observações</Label>
        <Textarea id={`mq-notes-${id}`} rows={2} maxLength={500} value={f.notes} onChange={set('notes')} placeholder="Ex.: motor trocado, trabalha em pedreira" />
      </div>
      <div className="flex justify-end gap-2">
        <Button type="button" size="sm" variant="ghost" onClick={onDone}>
          Cancelar
        </Button>
        <Button type="submit" size="sm" disabled={save.isPending}>
          {save.isPending && <Loader2Icon className="animate-spin" />} Salvar
        </Button>
      </div>
    </form>
  )
}

function MachineCard({ source, machine: m, readOnly, onEdit }: { source: Source; machine: Machine; readOnly: boolean; onEdit: () => void }) {
  const refresh = useRefresh(source)
  const confirm = useConfirm()
  const [addReminder, setAddReminder] = useState(false)
  const del = useMutation({
    mutationFn: () => api.delete(`/frota/maquinas/${m.id}`),
    onSuccess: () => {
      refresh()
      toast.success('Máquina excluída.')
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  const info = [m.serial && `Série ${m.serial}`, m.hourMeter !== null && `${m.hourMeter.toLocaleString('pt-BR')} h${m.hourMeterAt ? ` em ${dateShort(m.hourMeterAt)}` : ''}`, m.hoursPerDay && `${String(m.hoursPerDay).replace('.', ',')} h/dia`].filter(Boolean)
  return (
    <div className="rounded-lg border p-3">
      <div className="flex items-start gap-2">
        <TractorIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1">
          <p className="font-medium">{machineLabel(m)}</p>
          {info.length > 0 && <p className="text-xs text-muted-foreground">{info.join(' · ')}</p>}
          {m.notes && <p className="mt-0.5 text-xs text-muted-foreground">{m.notes}</p>}
        </div>
        {!readOnly && (
          <div className="flex shrink-0 gap-1">
            <Button size="icon" variant="ghost" className="size-7" onClick={onEdit} aria-label={`Editar ${machineLabel(m)}`}>
              <PencilIcon className="size-3.5" />
            </Button>
            <Button
              size="icon"
              variant="ghost"
              className="size-7"
              aria-label={`Excluir ${machineLabel(m)}`}
              onClick={async () => {
                if (await confirm({ title: `Excluir ${machineLabel(m)}?`, description: 'A máquina e os lembretes de troca dela saem da frota do cliente.', confirmLabel: 'Excluir máquina' })) del.mutate()
              }}
            >
              <Trash2Icon className="size-3.5" />
            </Button>
          </div>
        )}
      </div>
      {(m.reminders.length > 0 || !readOnly) && (
        <div className="mt-2 space-y-1.5 border-t pt-2">
          {m.reminders.map((r) => <ReminderRow key={r.id} source={source} reminder={r} readOnly={readOnly} />)}
          {addReminder ? (
            <ReminderForm source={source} machine={m} onDone={() => setAddReminder(false)} />
          ) : (
            !readOnly && (
              <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => setAddReminder(true)}>
                <BellRingIcon /> Lembrete de troca (recompra)
              </Button>
            )
          )}
        </div>
      )}
    </div>
  )
}

function ReminderRow({ source, reminder: r, readOnly }: { source: Source; reminder: MachineReminder; readOnly: boolean }) {
  const refresh = useRefresh(source)
  const confirm = useConfirm()
  const status = dueOf(r.nextAt)
  const done = useMutation({
    mutationFn: () => api.post(`/frota/lembretes/${r.id}/feito`, {}),
    onSuccess: () => {
      refresh()
      toast.success('Troca registrada: a próxima data foi recalculada.')
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  const del = useMutation({
    mutationFn: () => api.delete(`/frota/lembretes/${r.id}`),
    onSuccess: refresh,
    onError: (err) => toast.error(errorMessage(err)),
  })
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span className={cn('rounded px-1.5 py-0.5 text-[11px] font-medium', r.active ? DUE_CLASS[status] : 'bg-muted text-muted-foreground')}>{r.active ? DUE_LABEL[status] : 'Pausado'}</span>
      <span className="min-w-0 flex-1">
        {r.item} <span className="text-xs text-muted-foreground">· {intervalLabel(r)} · próxima {dateShort(r.nextAt)}{r.lastSentAt ? ` · aviso enviado ${dateShort(r.lastSentAt)}` : ''}</span>
      </span>
      {!readOnly && (
        <span className="flex gap-1">
          <Button size="sm" variant="outline" className="h-7 px-2 text-xs" disabled={done.isPending} onClick={() => done.mutate()} title="O cliente trocou (comprou ou avisou): conta de novo a partir de hoje">
            <CheckIcon /> Trocou
          </Button>
          <Button
            size="icon"
            variant="ghost"
            className="size-7"
            aria-label={`Excluir lembrete ${r.item}`}
            onClick={async () => {
              if (await confirm({ title: `Excluir o lembrete “${r.item}”?`, confirmLabel: 'Excluir lembrete' })) del.mutate()
            }}
          >
            <Trash2Icon className="size-3.5" />
          </Button>
        </span>
      )}
    </div>
  )
}

function ReminderForm({ source, machine, onDone }: { source: Source; machine: Machine; onDone: () => void }) {
  const refresh = useRefresh(source)
  const [item, setItem] = useState('')
  const [mode, setMode] = useState<'horas' | 'dias'>('horas')
  const [hours, setHours] = useState('250')
  const [days, setDays] = useState('90')
  const [last, setLast] = useState(() => new Date(Date.now() - 3 * 3_600_000).toISOString().slice(0, 10))
  const save = useMutation({
    mutationFn: () => api.post(`/frota/maquinas/${machine.id}/lembretes`, { item, intervalHours: mode === 'horas' ? Number(hours) : null, intervalDays: mode === 'dias' ? Number(days) : null, lastDoneAt: last }),
    onSuccess: () => {
      refresh()
      toast.success('Lembrete criado. Ele aparece em Pós-Vendas › Recompra quando estiver perto da data.')
      onDone()
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  const hpd = machine.hoursPerDay ?? DEFAULT_HOURS_PER_DAY
  return (
    <form
      className="space-y-2 rounded-md bg-muted/40 p-2"
      onSubmit={(e: FormEvent) => {
        e.preventDefault()
        save.mutate()
      }}
    >
      <div className="grid gap-2 sm:grid-cols-[1fr_auto_auto]">
        <div className="space-y-1">
          <Label htmlFor={`lb-item-${machine.id}`} className="text-xs">O que trocar</Label>
          <Input id={`lb-item-${machine.id}`} required autoFocus maxLength={120} list="lb-items" value={item} onChange={(e) => setItem(e.target.value)} placeholder="Ex.: filtros do motor" className="h-8" />
          <datalist id="lb-items">
            {['filtro de óleo do motor', 'filtros de combustível', 'filtro de ar', 'filtros hidráulicos', 'óleo do motor e filtros', 'dentes da caçamba', 'material rodante'].map((x) => <option key={x} value={x} />)}
          </datalist>
        </div>
        <div className="space-y-1">
          <Label htmlFor={`lb-int-${machine.id}`} className="text-xs">Intervalo</Label>
          <div className="flex gap-1">
            {mode === 'horas' ? (
              <Input id={`lb-int-${machine.id}`} className="h-8 w-20" inputMode="numeric" list="lb-hours" value={hours} onChange={(e) => setHours(e.target.value.replace(/\D/g, ''))} />
            ) : (
              <Input id={`lb-int-${machine.id}`} className="h-8 w-20" inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value.replace(/\D/g, ''))} />
            )}
            <datalist id="lb-hours">{INTERVAL_HOURS.map((h) => <option key={h} value={h} />)}</datalist>
            <Button type="button" size="sm" variant="outline" className="h-8 px-2" onClick={() => setMode(mode === 'horas' ? 'dias' : 'horas')} title="Trocar entre horas de uso e dias">
              {mode === 'horas' ? 'horas' : 'dias'}
            </Button>
          </div>
        </div>
        <div className="space-y-1">
          <Label htmlFor={`lb-last-${machine.id}`} className="text-xs">Última troca</Label>
          <Input id={`lb-last-${machine.id}`} type="date" className="h-8" value={last} onChange={(e) => setLast(e.target.value)} />
        </div>
      </div>
      {mode === 'horas' && Number(hours) > 0 && <p className="text-xs text-muted-foreground">Com {String(hpd).replace('.', ',')} h de uso por dia, dá cerca de {Math.ceil(Number(hours) / hpd)} dias entre as trocas.</p>}
      <DialogFooter className="gap-2 sm:justify-end">
        <Button type="button" size="sm" variant="ghost" onClick={onDone}>
          Cancelar
        </Button>
        <Button type="submit" size="sm" disabled={save.isPending}>
          {save.isPending && <Loader2Icon className="animate-spin" />} Criar lembrete
        </Button>
      </DialogFooter>
    </form>
  )
}
