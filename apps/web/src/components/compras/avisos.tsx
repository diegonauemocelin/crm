import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckIcon, Loader2Icon, PackageXIcon, SettingsIcon, TrendingDownIcon, Undo2Icon } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { toast } from 'sonner'
import { EmptyState, ErrorState, TableSkeleton } from '@/components/page'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { api, errorMessage } from '@/lib/api'
import { int } from '@/lib/atendimento'
import { useAuth } from '@/lib/auth'

interface Resolved {
  by: string
  at: string
}
interface RuptureCfg {
  windowDays: number
  minSold: number
  alertDays: number
  targetDays: number
}
interface Avisos {
  config: RuptureCfg
  month: string
  hidden: number
  ruptures: { key: string; sku: string; name: string; stock: number; sold: number; channels: Record<string, number>; perDay: number; coverDays: number | null; suggested: number; resolved: Resolved | null }[]
  losses: { key: string; label: string; category: string; brand: string; part: string; count: number; records: { id: string; name: string; notes: string | null; at: string }[]; resolved: Resolved | null }[]
}

const monthLabel = (m: string) => new Date(`${m}-15T12:00:00Z`).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' })

/** Compras › Avisos: ruptura (vende bem, estoque para poucos dias) e pré-vendas perdidas por estoque, preço ou prazo. */
export function AvisosTab() {
  const { can } = useAuth()
  const qc = useQueryClient()
  const [showResolved, setShowResolved] = useState(false)
  const [config, setConfig] = useState(false)
  const q = useQuery({ queryKey: ['compras-avisos', showResolved], queryFn: () => api.get<Avisos>(`/compras/avisos${showResolved ? '?resolvidos=true' : ''}`) })
  const resolve = useMutation({
    mutationFn: (d: { key: string; undo?: boolean }) => api.post('/compras/avisos/resolver', d),
    onSuccess: (_r, d) => {
      toast.success(d.undo ? 'Aviso de volta na lista.' : 'Marcado como resolvido: some por 15 dias (volta se continuar).')
      void qc.invalidateQueries({ queryKey: ['compras-avisos'] })
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  if (q.isLoading) return <TableSkeleton />
  if (q.isError || !q.data) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />
  const d = q.data
  const editable = can('compras', 'edit')
  const action = (key: string, r: Resolved | null) =>
    !editable ? null : r ? (
      <Button size="sm" variant="ghost" onClick={() => resolve.mutate({ key, undo: true })} title={`Resolvido por ${r.by}`}>
        <Undo2Icon aria-hidden /> Reabrir
      </Button>
    ) : (
      <Button size="sm" variant="outline" disabled={resolve.isPending} onClick={() => resolve.mutate({ key })}>
        <CheckIcon aria-hidden /> Resolvido
      </Button>
    )

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <label className="flex items-center gap-2 text-sm">
          <Switch checked={showResolved} onCheckedChange={setShowResolved} /> Mostrar os resolvidos{d.hidden > 0 && !showResolved ? ` (${d.hidden})` : ''}
        </label>
        {editable && (
          <Button size="sm" variant="outline" onClick={() => setConfig(true)}>
            <SettingsIcon aria-hidden /> Regra da ruptura
          </Button>
        )}
      </div>

      <section className="space-y-2">
        <h2 className="flex items-center gap-2 font-semibold">
          <PackageXIcon className="size-4 text-rose-600" aria-hidden /> Ruptura de estoque
        </h2>
        <p className="text-sm text-muted-foreground">
          Vendeu {d.config.minSold} ou mais nos últimos {d.config.windowDays} dias (pedidos pagos da Magazord: site, Mercado Livre e outros canais) e o estoque cobre menos de {d.config.alertDays} dias. Quantidade sugerida = o que cobre {d.config.targetDays} dias de venda, menos o estoque.
        </p>
        {!d.ruptures.length ? (
          <EmptyState icon={PackageXIcon} title="Nenhum produto em ruptura" description="Os produtos que vendem bem têm estoque para os próximos dias." />
        ) : (
          <Card className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Produto</TableHead>
                  <TableHead className="text-right">Estoque</TableHead>
                  <TableHead className="text-right">Vendas ({d.config.windowDays} dias)</TableHead>
                  <TableHead className="text-right">Cobre</TableHead>
                  <TableHead className="text-right">Comprar</TableHead>
                  <TableHead className="w-0" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {d.ruptures.map((r) => (
                  <TableRow key={r.key} className={r.resolved ? 'opacity-60' : undefined}>
                    <TableCell className="max-w-80">
                      <span className="block truncate font-medium">{r.name}</span>
                      <span className="text-xs text-muted-foreground">
                        {r.sku} ·{' '}
                        {Object.entries(r.channels)
                          .sort((a, b) => b[1] - a[1])
                          .map(([c, n]) => `${c} ${n}`)
                          .join(' · ')}
                      </span>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{int.format(r.stock)}</TableCell>
                    <TableCell className="text-right tabular-nums">{int.format(r.sold)}</TableCell>
                    <TableCell className="text-right tabular-nums">{r.coverDays === 0 ? <span className="font-medium text-rose-600">sem estoque</span> : `${r.coverDays} dias`}</TableCell>
                    <TableCell className="text-right font-semibold tabular-nums">{int.format(r.suggested)}</TableCell>
                    <TableCell>{action(r.key, r.resolved)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>
        )}
      </section>

      <section className="space-y-2">
        <h2 className="flex items-center gap-2 font-semibold">
          <TrendingDownIcon className="size-4 text-amber-600" aria-hidden /> Vendas perdidas por estoque, preço ou prazo · {monthLabel(d.month)}
        </h2>
        <p className="text-sm text-muted-foreground">
          Pré-vendas perdidas no mês, juntas pela marca e pelo tipo de peça. Relatório completo em <Link to="/pre-vendas/perdas" className="text-primary hover:underline">Perdas do mês</Link>.
        </p>
        {!d.losses.length ? (
          <EmptyState icon={TrendingDownIcon} title="Nenhuma venda perdida por estoque, preço ou prazo neste mês" />
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {d.losses.map((g) => (
              <Card key={g.key} className={g.resolved ? 'gap-2 p-4 opacity-60' : 'gap-2 p-4'}>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-xs font-medium text-muted-foreground uppercase">{g.label}</p>
                    <p className="font-medium">
                      {g.part} · {g.brand}
                    </p>
                  </div>
                  <span className="rounded-full bg-amber-100 px-2 py-0.5 text-sm font-semibold text-amber-800 tabular-nums dark:bg-amber-950 dark:text-amber-200">{g.count}</span>
                </div>
                <ul className="space-y-0.5 text-xs text-muted-foreground">
                  {g.records.slice(0, 4).map((r) => (
                    <li key={r.id} className="truncate">
                      <Link to={`/pre-vendas?abrir=${r.id}`} className="font-medium text-foreground hover:underline">
                        {r.name}
                      </Link>
                      {r.notes ? ` · ${r.notes}` : ''}
                    </li>
                  ))}
                  {g.records.length > 4 && <li>e mais {g.records.length - 4}</li>}
                </ul>
                <div className="flex justify-end">{action(g.key, g.resolved)}</div>
              </Card>
            ))}
          </div>
        )}
      </section>
      {config && <ConfigDialog cfg={d.config} onClose={() => setConfig(false)} />}
    </div>
  )
}

function ConfigDialog({ cfg, onClose }: { cfg: RuptureCfg; onClose: () => void }) {
  const qc = useQueryClient()
  const [c, setC] = useState(cfg)
  const save = useMutation({
    mutationFn: () => api.put('/compras/avisos/ruptura', { ...c }),
    onSuccess: () => {
      toast.success('Regra da ruptura salva.')
      void qc.invalidateQueries({ queryKey: ['compras-avisos'] })
      onClose()
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  const num = (k: keyof RuptureCfg, label: string, min: number, max: number, hint: string) => (
    <div className="space-y-1">
      <Label htmlFor={`rp-${k}`}>{label}</Label>
      <Input id={`rp-${k}`} type="number" min={min} max={max} value={c[k]} onChange={(e) => setC({ ...c, [k]: Math.max(min, Math.min(max, Number(e.target.value) || min)) })} />
      <p className="text-xs text-muted-foreground">{hint}</p>
    </div>
  )
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Regra da ruptura</DialogTitle>
          <DialogDescription>Ajuste ao prazo de reposição dos fornecedores.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          {num('windowDays', 'Olhar as vendas dos últimos', 7, 180, 'dias')}
          {num('minSold', 'Vende bem a partir de', 1, 1000, 'unidades nesse período')}
          {num('alertDays', 'Avisar quando o estoque cobrir menos de', 1, 180, 'dias de venda (use o prazo de reposição)')}
          {num('targetDays', 'Sugerir compra para cobrir', 1, 365, 'dias de venda')}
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
