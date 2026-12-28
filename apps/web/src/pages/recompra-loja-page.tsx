// Pós-Vendas › Recompra (loja): avisos de troca pelo histórico de compras da loja virtual (Magazord, sem marketplaces).
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Loader2Icon, PlusIcon, RefreshCcwIcon, SettingsIcon, Trash2Icon } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Can, EmptyState, ErrorState, PageHeader, RequirePermission, TableSkeleton } from '@/components/page'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Textarea } from '@/components/ui/textarea'
import { api, errorMessage } from '@/lib/api'
import { formatPhone } from '@/lib/atendimento'
import { dateShort } from '@/lib/format'
import { cn } from '@/lib/utils'

interface Line {
  key: string
  label: string
  keywords: string[]
  defaultDays: number | null
}
interface Config {
  enabled: boolean
  numberId: string | null
  daysBefore: number
  template: string
  gapMin: number
  gapMax: number
  lines: Line[]
}
interface Overview {
  config: Config
  purchases: number
  cycles: { key: string; label: string; samples: number; learned: number | null; days: number | null }[]
  notices: { id: string; leadId: string; name: string | null; phone: string | null; line: string; item: string; lastAt: string; dueAt: string; status: 'PENDENTE' | 'ENVIADO' | 'FALHOU' | 'IGNORADO'; sentAt: string | null; error: string | null }[]
}

const STATUS: Record<Overview['notices'][number]['status'], { label: string; cls: string }> = {
  PENDENTE: { label: 'A enviar', cls: 'bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-200' },
  ENVIADO: { label: 'Enviado', cls: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200' },
  FALHOU: { label: 'Não enviado', cls: 'bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-200' },
  IGNORADO: { label: 'Ignorado', cls: 'bg-muted text-muted-foreground' },
}

export function RecompraLojaPage() {
  return (
    <RequirePermission module="pos_vendas">
      <Content />
    </RequirePermission>
  )
}

function Content() {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['recompra-loja'], queryFn: () => api.get<Overview>('/recompra-loja') })
  const [editing, setEditing] = useState(false)
  const ignore = useMutation({
    mutationFn: (id: string) => api.post(`/recompra-loja/${id}/ignorar`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['recompra-loja'] }),
    onError: (e) => toast.error(errorMessage(e)),
  })
  const d = q.data
  return (
    <div>
      <PageHeader
        title="Recompra (loja)"
        description="Pelo histórico de compras da loja virtual (Magazord, sem os pedidos de marketplace), o CRM aprende de quanto em quanto tempo cada cliente troca filtros, FPS e vedações, e avisa pelo WhatsApp quando chega a época."
        actions={
          <Can module="pos_vendas" action="edit">
            <Button variant="outline" onClick={() => setEditing(true)} disabled={!d}>
              <SettingsIcon aria-hidden /> Configurar
            </Button>
          </Can>
        }
      />
      {q.isLoading ? (
        <TableSkeleton />
      ) : q.isError || !d ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      ) : (
        <div className="space-y-5">
          <div className={cn('rounded-lg border px-4 py-3 text-sm', d.config.enabled ? 'border-emerald-300 bg-emerald-50 text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200' : 'bg-muted/40')}>
            {d.config.enabled ? `Envio automático ligado: até ${d.config.daysBefore} dias antes da troca, no horário comercial, com ${d.config.gapMin} a ${d.config.gapMax} minutos entre um cliente e outro.` : 'Envio automático desligado. Os avisos ficam na lista abaixo; ligue em Configurar.'}
          </div>
          <section className="space-y-2">
            <h2 className="font-semibold">Ciclo de troca de cada linha</h2>
            <p className="text-sm text-muted-foreground">Mediana do tempo entre duas compras da mesma linha pelo mesmo cliente ({d.purchases.toLocaleString('pt-BR')} compras da loja nos últimos 2 anos). Precisa de 3 recompras para valer; sem isso, usa o ciclo que você informar.</p>
            <div className="grid gap-3 sm:grid-cols-3">
              {d.cycles.map((c) => (
                <Card key={c.key} className="gap-1 p-4">
                  <p className="text-sm text-muted-foreground">{c.label}</p>
                  <p className="text-2xl font-semibold tabular-nums">{c.days ? `${c.days} dias` : '—'}</p>
                  <p className="text-xs text-muted-foreground">{c.learned ? `aprendido de ${c.samples} recompras` : c.days ? 'ciclo informado (histórico ainda pequeno)' : `histórico pequeno (${c.samples} recompras): informe o ciclo em Configurar`}</p>
                </Card>
              ))}
            </div>
          </section>
          <section className="space-y-2">
            <h2 className="font-semibold">Avisos</h2>
            {!d.notices.length ? (
              <EmptyState icon={RefreshCcwIcon} title="Nenhum cliente na época da troca" description="Quando a última compra de uma linha chegar perto do ciclo, o cliente aparece aqui." />
            ) : (
              <Card className="p-0">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Cliente</TableHead>
                      <TableHead>Última compra</TableHead>
                      <TableHead>Troca prevista</TableHead>
                      <TableHead>Situação</TableHead>
                      <TableHead className="w-0" />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {d.notices.map((n) => (
                      <TableRow key={n.id}>
                        <TableCell>
                          <span className="block font-medium">{n.name ?? 'Sem nome'}</span>
                          <span className="text-xs text-muted-foreground">{n.phone ? formatPhone(n.phone) : 'sem WhatsApp'}</span>
                        </TableCell>
                        <TableCell className="max-w-72">
                          <span className="block truncate text-sm">{n.item}</span>
                          <span className="text-xs text-muted-foreground">
                            {n.line} · {dateShort(n.lastAt)}
                          </span>
                        </TableCell>
                        <TableCell className="text-sm">{dateShort(n.dueAt)}</TableCell>
                        <TableCell>
                          <Badge variant="outline" className={cn('border-0', STATUS[n.status].cls)}>
                            {STATUS[n.status].label}
                          </Badge>
                          {(n.sentAt || n.error) && <span className="block text-xs text-muted-foreground">{n.error ?? `em ${dateShort(n.sentAt!)}`}</span>}
                        </TableCell>
                        <TableCell>
                          {(n.status === 'PENDENTE' || n.status === 'FALHOU') && (
                            <Can module="pos_vendas" action="edit">
                              <Button size="sm" variant="ghost" disabled={ignore.isPending} onClick={() => ignore.mutate(n.id)}>
                                Ignorar
                              </Button>
                            </Can>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </Card>
            )}
          </section>
        </div>
      )}
      {editing && d && <ConfigDialog cfg={d.config} onClose={() => setEditing(false)} />}
    </div>
  )
}

function ConfigDialog({ cfg, onClose }: { cfg: Config; onClose: () => void }) {
  const qc = useQueryClient()
  const [c, setC] = useState<Config>(cfg)
  const numbers = useQuery({ queryKey: ['frota', 'numeros'], queryFn: () => api.get<{ id: string; name: string; phone: string | null }[]>('/frota/recompra/numeros'), staleTime: 5 * 60_000 })
  const save = useMutation({
    mutationFn: () => api.put('/recompra-loja/config', { ...c, lines: c.lines.map((l) => ({ ...l })) }),
    onSuccess: () => {
      toast.success('Recompra (loja) salva.')
      void qc.invalidateQueries({ queryKey: ['recompra-loja'] })
      onClose()
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  const setLine = (i: number, patch: Partial<Line>) => setC({ ...c, lines: c.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) })
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Recompra (loja)</DialogTitle>
          <DialogDescription>Avisos pelo WhatsApp com intervalo sorteado entre um cliente e outro, no horário comercial.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <label className="flex items-center justify-between gap-3 rounded-md border p-3 text-sm">
            <span className="font-medium">Envio automático</span>
            <Switch checked={c.enabled} onCheckedChange={(v) => setC({ ...c, enabled: v })} />
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label>Número que envia</Label>
              <Select value={c.numberId ?? ''} onValueChange={(v) => setC({ ...c, numberId: v })}>
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="Escolha o número" />
                </SelectTrigger>
                <SelectContent>
                  {(numbers.data ?? []).map((n) => (
                    <SelectItem key={n.id} value={n.id}>
                      {n.name}
                      {n.phone ? ` · ${n.phone}` : ''}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="rl-days">Avisar quantos dias antes da troca</Label>
              <Input id="rl-days" type="number" min={0} max={60} value={c.daysBefore} onChange={(e) => setC({ ...c, daysBefore: Math.max(0, Math.min(60, Number(e.target.value) || 0)) })} />
            </div>
            <div className="space-y-1">
              <Label>Intervalo entre clientes (minutos)</Label>
              <div className="flex items-center gap-2 text-sm">
                de <Input type="number" className="w-20" min={1} max={120} value={c.gapMin} onChange={(e) => setC({ ...c, gapMin: Number(e.target.value) || 1 })} aria-label="Intervalo mínimo" /> a{' '}
                <Input type="number" className="w-20" min={1} max={120} value={c.gapMax} onChange={(e) => setC({ ...c, gapMax: Number(e.target.value) || 1 })} aria-label="Intervalo máximo" />
              </div>
            </div>
          </div>
          <div className="space-y-1">
            <Label htmlFor="rl-msg">Mensagem</Label>
            <Textarea id="rl-msg" rows={4} maxLength={1000} value={c.template} onChange={(e) => setC({ ...c, template: e.target.value })} />
            <p className="text-xs text-muted-foreground">Use {'{nome}'}, {'{empresa}'}, {'{data}'} (da última compra) e {'{item}'} (o produto comprado).</p>
          </div>
          <div className="space-y-2">
            <Label>Linhas de reposição</Label>
            {c.lines.map((l, i) => (
              <div key={i} className="grid gap-2 rounded-md border p-3 sm:grid-cols-[1fr_2fr_auto_auto] sm:items-end">
                <div className="space-y-1">
                  <span className="text-xs text-muted-foreground">Nome</span>
                  <Input value={l.label} onChange={(e) => setLine(i, { label: e.target.value })} aria-label="Nome da linha" />
                </div>
                <div className="space-y-1">
                  <span className="text-xs text-muted-foreground">Palavras no nome do produto (separe por vírgula)</span>
                  <Input defaultValue={l.keywords.join(', ')} onBlur={(e) => setLine(i, { keywords: e.target.value.split(',').map((k) => k.trim()).filter(Boolean) })} aria-label="Palavras da linha" />
                </div>
                <div className="space-y-1">
                  <span className="text-xs text-muted-foreground">Ciclo se faltar histórico</span>
                  <Input type="number" className="w-28" min={7} max={730} placeholder="dias" value={l.defaultDays ?? ''} onChange={(e) => setLine(i, { defaultDays: e.target.value ? Number(e.target.value) : null })} aria-label="Ciclo em dias" />
                </div>
                <Button type="button" size="icon" variant="ghost" aria-label={`Tirar ${l.label}`} onClick={() => setC({ ...c, lines: c.lines.filter((_, j) => j !== i) })}>
                  <Trash2Icon aria-hidden />
                </Button>
              </div>
            ))}
            {c.lines.length < 12 && (
              <Button type="button" size="sm" variant="outline" onClick={() => setC({ ...c, lines: [...c.lines, { key: `linha${Date.now() % 100000}`, label: 'Nova linha', keywords: [], defaultDays: null }] })}>
                <PlusIcon aria-hidden /> Adicionar linha
              </Button>
            )}
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancelar
          </Button>
          <Button disabled={save.isPending} onClick={() => save.mutate()}>
            {save.isPending && <Loader2Icon className="animate-spin" aria-hidden />} Salvar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
