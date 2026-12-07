// Pós-Vendas › Recompra: lembretes de troca das máquinas dos clientes que estão vencendo, com o aviso pelo WhatsApp.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { BellRingIcon, CheckIcon, Loader2Icon, MessageCircleIcon, SettingsIcon, TractorIcon } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { toast } from 'sonner'
import { EmptyState, ErrorState, PageHeader, RequirePermission, TableSkeleton } from '@/components/page'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Textarea } from '@/components/ui/textarea'
import { api, errorMessage } from '@/lib/api'
import { formatPhone } from '@/lib/atendimento'
import { useAuth } from '@/lib/auth'
import { dateShort } from '@/lib/format'
import { DUE_CLASS, DUE_LABEL, type DueReminder, intervalLabel, machineLabel, type RecompraConfig } from '@/lib/frota'
import { cn } from '@/lib/utils'

interface WaNumber {
  id: string
  name: string
  phone: string | null
  status?: string
}

const ALL = '__todos__'

export function RecompraPage() {
  return (
    <RequirePermission module="pos_vendas">
      <Recompra />
    </RequirePermission>
  )
}

function Recompra() {
  const { can } = useAuth()
  const qc = useQueryClient()
  const [days, setDays] = useState('30')
  const [status, setStatus] = useState(ALL)
  const [search, setSearch] = useState('')
  const [sending, setSending] = useState<DueReminder | null>(null)
  const [config, setConfig] = useState(false)
  const qs = new URLSearchParams({ days, ...(status !== ALL ? { status } : {}), ...(search.trim() ? { search: search.trim() } : {}) })
  const q = useQuery({ queryKey: ['frota', 'recompra', qs.toString()], queryFn: () => api.get<DueReminder[]>(`/frota/recompra?${qs}`) })
  const done = useMutation({
    mutationFn: (id: string) => api.post(`/frota/lembretes/${id}/feito`, {}),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['frota'] })
      toast.success('Troca registrada: a próxima data foi recalculada.')
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  const rows = q.data ?? []
  const late = rows.filter((r) => r.status === 'ATRASADO').length
  return (
    <div className="space-y-4">
      <PageHeader
        title="Recompra"
        description="Peças de manutenção das máquinas dos clientes que estão na hora de trocar (cadastre a máquina e o lembrete no chat ou na ficha do lead)."
        actions={
          can('pos_vendas', 'edit') && (
            <Button variant="outline" onClick={() => setConfig(true)}>
              <SettingsIcon /> Envio automático
            </Button>
          )
        }
      />
      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1.5">
          <Label htmlFor="rc-days">Vence em até</Label>
          <Select value={days} onValueChange={setDays}>
            <SelectTrigger id="rc-days" className="w-36">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {['7', '15', '30', '60', '90', '180'].map((d) => (
                <SelectItem key={d} value={d}>
                  {d} dias
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="rc-status">Situação</Label>
          <Select value={status} onValueChange={setStatus}>
            <SelectTrigger id="rc-status" className="w-44">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>Todas</SelectItem>
              <SelectItem value="ATRASADO">Atrasadas</SelectItem>
              <SelectItem value="PROXIMO">Vencem logo</SelectItem>
              <SelectItem value="NAO_ENVIADO">Aviso não enviado</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="rc-search">Buscar</Label>
          <Input id="rc-search" className="w-64" placeholder="Cliente, marca ou modelo" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        {rows.length > 0 && (
          <p className="ml-auto text-sm text-muted-foreground">
            {rows.length} lembrete{rows.length === 1 ? '' : 's'}
            {late ? `, ${late} atrasado${late === 1 ? '' : 's'}` : ''}
          </p>
        )}
      </div>
      {q.isLoading ? (
        <TableSkeleton />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : !rows.length ? (
        <EmptyState icon={TractorIcon} title="Nenhuma troca para estes filtros" description="Na conversa do cliente, use o botão Máquinas para cadastrar a frota e um lembrete (ex.: filtros a cada 250 h). Ele aparece aqui perto da data." />
      ) : (
        <Card>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Cliente</TableHead>
                  <TableHead>Máquina</TableHead>
                  <TableHead>Troca</TableHead>
                  <TableHead>Data</TableHead>
                  <TableHead>Aviso</TableHead>
                  <TableHead className="text-right">Ações</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell>
                      <Link to={`/leads/${r.machine.lead.id}`} className="font-medium hover:underline">
                        {r.machine.lead.name || formatPhone(r.machine.lead.phone) || 'Cliente'}
                      </Link>
                      <p className="text-xs text-muted-foreground">{[formatPhone(r.machine.lead.phone), r.machine.lead.owner?.name, r.sellerNumber ? `sai pelo número ${r.sellerNumber.name}` : null].filter(Boolean).join(' · ')}</p>
                    </TableCell>
                    <TableCell>
                      {machineLabel(r.machine)}
                      {r.machine.serial && <p className="text-xs text-muted-foreground">Série {r.machine.serial}</p>}
                    </TableCell>
                    <TableCell>
                      {r.item}
                      <p className="text-xs text-muted-foreground">
                        {intervalLabel(r)} · última {dateShort(r.lastDoneAt)}
                      </p>
                    </TableCell>
                    <TableCell>
                      <span className={cn('rounded px-1.5 py-0.5 text-xs font-medium', DUE_CLASS[r.status])}>{DUE_LABEL[r.status]}</span>
                      <p className="mt-0.5 text-xs">{dateShort(r.nextAt)}</p>
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">{r.lastSentAt ? `Enviado ${dateShort(r.lastSentAt)}` : 'Não enviado'}</TableCell>
                    <TableCell className="text-right">
                      {can('pos_vendas', 'edit') && (
                        <div className="flex justify-end gap-1">
                          <Button size="sm" variant="outline" disabled={!r.machine.lead.phone} onClick={() => setSending(r)} title={r.machine.lead.phone ? 'Avisar o cliente pelo WhatsApp' : 'Cliente sem telefone'}>
                            <MessageCircleIcon /> Avisar
                          </Button>
                          <Button size="sm" variant="ghost" disabled={done.isPending} onClick={() => done.mutate(r.id)} title="O cliente trocou: conta de novo a partir de hoje">
                            <CheckIcon /> Trocou
                          </Button>
                        </div>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}
      {sending && <SendDialog reminder={sending} onClose={() => setSending(null)} />}
      {config && <ConfigDialog onClose={() => setConfig(false)} />}
    </div>
  )
}

function useNumbers() {
  return useQuery({ queryKey: ['frota', 'numeros'], queryFn: () => api.get<WaNumber[]>('/frota/recompra/numeros'), staleTime: 5 * 60_000 })
}

function SendDialog({ reminder: r, onClose }: { reminder: DueReminder; onClose: () => void }) {
  const qc = useQueryClient()
  const numbers = useNumbers()
  const [numberId, setNumberId] = useState<string | null>(null)
  const [text, setText] = useState<string | null>(null)
  const preview = useQuery({ queryKey: ['frota', 'mensagem', r.id], queryFn: () => api.get<{ text: string }>(`/frota/recompra/${r.id}/mensagem`) })
  // Cliente com vendedor: sai pelo número do vendedor (se a pessoa pode usar esse número).
  const sellerNumber = r.sellerNumber && numbers.data?.some((n) => n.id === r.sellerNumber!.id) ? r.sellerNumber.id : null
  const chosen = numberId ?? sellerNumber ?? numbers.data?.[0]?.id ?? null
  const body = text ?? preview.data?.text ?? ''
  const send = useMutation({
    mutationFn: () => api.post(`/frota/recompra/${r.id}/enviar`, { numberId: chosen, text: body }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['frota'] })
      toast.success('Aviso enviado. A conversa continua no chat.')
      onClose()
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Avisar {r.machine.lead.name || formatPhone(r.machine.lead.phone)}</DialogTitle>
          <DialogDescription>
            {r.item} · {machineLabel(r.machine)}. Revise o texto antes de enviar.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="rc-number">Enviar pelo número</Label>
            <Select value={chosen ?? undefined} onValueChange={setNumberId}>
              <SelectTrigger id="rc-number">
                <SelectValue placeholder={numbers.isLoading ? 'Carregando…' : 'Nenhum número seu'} />
              </SelectTrigger>
              <SelectContent>
                {(numbers.data ?? []).map((n) => (
                  <SelectItem key={n.id} value={n.id}>
                    {n.name}
                    {n.phone ? ` · ${formatPhone(n.phone)}` : ''}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="rc-text">Mensagem</Label>
            <Textarea id="rc-text" rows={5} maxLength={1500} value={body} onChange={(e) => setText(e.target.value)} disabled={preview.isLoading} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancelar
          </Button>
          <Button disabled={!chosen || body.trim().length < 5 || send.isPending} onClick={() => send.mutate()}>
            {send.isPending ? <Loader2Icon className="animate-spin" /> : <MessageCircleIcon />} Enviar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function ConfigDialog({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient()
  const numbers = useNumbers()
  const q = useQuery({ queryKey: ['frota', 'config'], queryFn: () => api.get<RecompraConfig>('/frota/recompra/config') })
  const [f, setF] = useState<RecompraConfig | null>(null)
  const c = f ?? q.data ?? null
  const set = <K extends keyof RecompraConfig>(k: K, v: RecompraConfig[K]) => c && setF({ ...c, [k]: v })
  const save = useMutation({
    mutationFn: () => api.put('/frota/recompra/config', { ...c }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['frota', 'config'] })
      toast.success('Envio automático salvo.')
      onClose()
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <BellRingIcon className="size-4" /> Envio automático do aviso
          </DialogTitle>
          <DialogDescription>Quando a troca está perto, o CRM avisa o cliente pelo WhatsApp, um de cada vez, com intervalo aleatório entre as mensagens e só no horário comercial.</DialogDescription>
        </DialogHeader>
        {!c ? (
          <p className="py-6 text-center text-sm text-muted-foreground">
            <Loader2Icon className="inline size-4 animate-spin" /> Carregando…
          </p>
        ) : (
          <div className="space-y-3">
            <label className="flex items-center justify-between gap-3 rounded-md border p-3">
              <span className="text-sm font-medium">Enviar sozinho</span>
              <Switch checked={c.enabled} onCheckedChange={(v) => set('enabled', v)} />
            </label>
            <div className="space-y-1.5">
              <Label htmlFor="rcc-number">Número padrão</Label>
              <Select value={c.numberId ?? undefined} onValueChange={(v) => set('numberId', v)}>
                <SelectTrigger id="rcc-number">
                  <SelectValue placeholder="Escolha o número" />
                </SelectTrigger>
                <SelectContent>
                  {(numbers.data ?? []).map((n) => (
                    <SelectItem key={n.id} value={n.id}>
                      {n.name}
                      {n.phone ? ` · ${formatPhone(n.phone)}` : ''}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">Cliente com vendedor: o aviso sai pelo número de WhatsApp do vendedor. Este número vale para quem não tem vendedor (ou cujo vendedor não tem número conectado).</p>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="rcc-days">Dias antes</Label>
                <Input id="rcc-days" type="number" min={0} max={60} value={c.daysBefore} onChange={(e) => set('daysBefore', Number(e.target.value))} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="rcc-gmin">Intervalo mín. (min)</Label>
                <Input id="rcc-gmin" type="number" min={1} max={120} value={c.gapMin} onChange={(e) => set('gapMin', Number(e.target.value))} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="rcc-gmax">Intervalo máx. (min)</Label>
                <Input id="rcc-gmax" type="number" min={1} max={120} value={c.gapMax} onChange={(e) => set('gapMax', Number(e.target.value))} />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="rcc-template">Mensagem</Label>
              <Textarea id="rcc-template" rows={4} maxLength={1000} value={c.template} onChange={(e) => set('template', e.target.value)} />
              <p className="text-xs text-muted-foreground">Variáveis: {'{nome}'} (primeiro nome), {'{empresa}'}, {'{maquina}'}, {'{item}'} e {'{serie}'}.</p>
            </div>
          </div>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancelar
          </Button>
          <Button disabled={!c || save.isPending} onClick={() => save.mutate()}>
            {save.isPending && <Loader2Icon className="animate-spin" />} Salvar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
