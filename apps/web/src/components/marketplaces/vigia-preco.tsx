// Vigia de preço (Mercado Livre): anúncios escolhidos que o CRM confere a cada 6 horas contra o lucro mínimo, já
// descontando tarifa, frete, imposto e custo. Abaixo do mínimo, sugere o preço novo e avisa; o envio é com um clique.

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { EyeIcon, Loader2Icon, RefreshCwIcon, SendIcon, Trash2Icon } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { EmptyState, ErrorState, TableSkeleton } from '@/components/page'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { api, errorMessage } from '@/lib/api'
import { cn } from '@/lib/utils'

interface Watch {
  id: string
  itemId: string
  title: string | null
  minPct: number | null
  active: boolean
  status: 'OK' | 'ABAIXO' | 'SEM_DADO' | 'ERRO' | null
  lastPrice: number | null
  lastPct: number | null
  suggestedPrice: number | null
  suggestedPct: number | null
  note: string | null
  checkedAt: string | null
  alertedAt: string | null
}
interface View {
  defaultMinPct: number
  lastRunAt: string | null
  running: boolean
  items: Watch[]
}

const brl = (v: number | null) => (v === null ? '—' : v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }))
const pct = (v: number | null) => (v === null ? '—' : `${v.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`)
const STATUS: Record<NonNullable<Watch['status']>, { label: string; className: string }> = {
  ABAIXO: { label: 'Abaixo do mínimo', className: 'border-destructive/50 text-destructive' },
  OK: { label: 'No lucro', className: 'border-[#0ca30c]/50 text-[#006300] dark:text-[#0ca30c]' },
  SEM_DADO: { label: 'Falta dado', className: 'border-amber-500/60 text-amber-700 dark:text-amber-300' },
  ERRO: { label: 'Erro na leitura', className: 'text-muted-foreground' },
}

export function WatchTab({ canEdit }: { canEdit: boolean }) {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['mkt-precos', 'vigia'], queryFn: () => api.get<View>('/marketplace-precos/vigia'), refetchInterval: (x) => (x.state.data?.running ? 10_000 : false) })
  const refresh = () => void qc.invalidateQueries({ queryKey: ['mkt-precos'] })
  const run = useMutation({ mutationFn: () => api.post<{ message: string }>('/marketplace-precos/vigia/conferir', {}), onSuccess: (r) => (toast.success(r.message), setTimeout(refresh, 1500)), onError: (e) => toast.error(errorMessage(e)) })
  const send = useMutation({ mutationFn: (id: string) => api.post<{ message: string }>(`/marketplace-precos/vigia/${id}/enviar`, {}), onSuccess: (r) => (toast.success(r.message), refresh()), onError: (e) => toast.error(errorMessage(e)) })
  const remove = useMutation({ mutationFn: (id: string) => api.delete(`/marketplace-precos/vigia/${id}`), onSuccess: () => (toast.success('Anúncio fora da vigia.'), refresh()), onError: (e) => toast.error(errorMessage(e)) })
  const setMin = useMutation({ mutationFn: (v: { id: string; min: number | null }) => api.put(`/marketplace-precos/vigia/${v.id}`, { lucroMinimo: v.min }), onSuccess: () => (toast.success('Lucro mínimo salvo. Vale na próxima conferência.'), refresh()), onError: (e) => toast.error(errorMessage(e)) })
  const d = q.data
  const below = d?.items.filter((i) => i.status === 'ABAIXO').length ?? 0
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3 text-sm">
        <p className="max-w-3xl text-muted-foreground">
          O CRM confere os anúncios da vigia a cada 6 horas no Mercado Livre (preço, tarifa e frete), calcula o lucro já descontando tudo (tarifa, frete, imposto, outras taxas e custo do Tcar) e, abaixo do mínimo, sugere o preço que volta ao mínimo e avisa no celular e no computador. Nada é enviado sem você clicar em Enviar. Para incluir: marque os anúncios na aba Anúncios e clique em Vigiar preço.
        </p>
        {canEdit && (
          <Button size="sm" variant="outline" disabled={run.isPending || d?.running} onClick={() => run.mutate()}>
            {run.isPending || d?.running ? <Loader2Icon className="animate-spin" aria-hidden /> : <RefreshCwIcon aria-hidden />} Conferir agora
          </Button>
        )}
      </div>
      {q.isLoading ? (
        <TableSkeleton />
      ) : q.error || !d ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : !d.items.length ? (
        <EmptyState icon={EyeIcon} title="Nenhum anúncio na vigia" description="Na aba Anúncios, marque os produtos e clique em Vigiar preço." />
      ) : (
        <>
          <p className="text-xs text-muted-foreground">
            {d.items.length} anúncio(s) · {below} abaixo do mínimo · lucro mínimo padrão {d.defaultMinPct}% do preço de venda (a meta de margem do resultado das vendas)
            {d.lastRunAt ? ` · última conferência ${new Date(d.lastRunAt).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}` : ''}
          </p>
          <div className="overflow-x-auto rounded-md border">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-muted-foreground">
                <tr className="border-b">
                  <th className="p-2 font-medium">Anúncio</th>
                  <th className="p-2 text-right font-medium">Preço atual</th>
                  <th className="p-2 text-right font-medium">Lucro hoje</th>
                  <th className="p-2 text-right font-medium">Mínimo</th>
                  <th className="p-2 text-right font-medium">Preço sugerido</th>
                  <th className="p-2 font-medium">Situação</th>
                  <th className="p-2" />
                </tr>
              </thead>
              <tbody>
                {d.items.map((w) => (
                  <tr key={w.id} className={cn('border-b last:border-0 align-top', w.status === 'ABAIXO' && 'bg-destructive/5')}>
                    <td className="max-w-80 p-2">
                      <span className="block truncate font-medium" title={w.title ?? undefined}>
                        {w.title ?? w.itemId}
                      </span>
                      <span className="text-xs text-muted-foreground">{w.itemId}</span>
                      {w.note && <span className="block text-xs text-amber-700 dark:text-amber-300">{w.note}</span>}
                    </td>
                    <td className="p-2 text-right tabular-nums">{brl(w.lastPrice)}</td>
                    <td className={cn('p-2 text-right font-semibold tabular-nums', w.status === 'ABAIXO' && 'text-destructive')}>{pct(w.lastPct)}</td>
                    <td className="p-2 text-right">
                      <MinEditor value={w.minPct} fallback={d.defaultMinPct} disabled={!canEdit || setMin.isPending} onSave={(min) => setMin.mutate({ id: w.itemId, min })} />
                    </td>
                    <td className="p-2 text-right tabular-nums">
                      {w.suggestedPrice !== null ? (
                        <>
                          <span className="font-semibold">{brl(w.suggestedPrice)}</span>
                          <span className="block text-xs text-muted-foreground">lucro {pct(w.suggestedPct)}</span>
                        </>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="p-2">
                      {w.status ? (
                        <Badge variant="outline" className={STATUS[w.status].className}>
                          {STATUS[w.status].label}
                        </Badge>
                      ) : (
                        <span className="text-xs text-muted-foreground">Aguardando conferência</span>
                      )}
                      {w.checkedAt && <span className="block text-[11px] text-muted-foreground">{new Date(w.checkedAt).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}</span>}
                    </td>
                    <td className="p-2 text-right">
                      {canEdit && (
                        <div className="flex justify-end gap-1">
                          {w.status === 'ABAIXO' && w.suggestedPrice !== null && (
                            <Button size="sm" disabled={send.isPending} onClick={() => confirm(`Enviar ao Mercado Livre o preço ${brl(w.suggestedPrice)} para "${w.title ?? w.itemId}"? O CRM recalcula na hora (lucro mínimo de ${w.minPct ?? d.defaultMinPct}%) e envia pela fila, com histórico e desfazer.`) && send.mutate(w.itemId)}>
                              <SendIcon aria-hidden /> Enviar
                            </Button>
                          )}
                          <Button size="icon" variant="ghost" className="size-8 text-destructive" aria-label="Tirar da vigia" disabled={remove.isPending} onClick={() => confirm('Tirar este anúncio da vigia?') && remove.mutate(w.itemId)}>
                            <Trash2Icon aria-hidden />
                          </Button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  )
}

function MinEditor({ value, fallback, disabled, onSave }: { value: number | null; fallback: number; disabled: boolean; onSave: (v: number | null) => void }) {
  const [v, setV] = useState(value === null ? '' : String(value))
  const changed = v !== (value === null ? '' : String(value))
  return (
    <div className="flex items-center justify-end gap-1">
      <Input className="h-7 w-16 text-right text-xs" inputMode="decimal" placeholder={`${fallback}`} value={v} disabled={disabled} onChange={(e) => setV(e.target.value)} aria-label="Lucro mínimo (%)" />
      <span className="text-xs text-muted-foreground">%</span>
      {changed && (
        <Button size="sm" variant="ghost" className="h-7 px-1.5 text-xs" disabled={disabled} onClick={() => onSave(v.trim() ? Number(v.replace(',', '.')) : null)}>
          Salvar
        </Button>
      )}
    </div>
  )
}

/** Inclui os anúncios selecionados na vigia. */
export function WatchAddDialog({ ids, onClose, onDone }: { ids: string[]; onClose: () => void; onDone: () => void }) {
  const qc = useQueryClient()
  const [min, setMin] = useState('')
  const add = useMutation({
    mutationFn: () => api.post<{ message: string }>('/marketplace-precos/vigia', { selecao: { ids }, lucroMinimo: min.trim() ? Number(min.replace(',', '.')) : null }),
    onSuccess: (r) => (toast.success(r.message), void qc.invalidateQueries({ queryKey: ['mkt-precos'] }), onDone()),
    onError: (e) => toast.error(errorMessage(e)),
  })
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Vigiar preço de {ids.length} anúncio(s)</DialogTitle>
          <DialogDescription>A cada 6 horas o CRM confere o lucro no preço do Mercado Livre, já descontando tudo. Abaixo do mínimo, sugere o preço novo e avisa; você envia com um clique.</DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor="vigia-min">Lucro mínimo (% do preço de venda)</Label>
          <Input id="vigia-min" inputMode="decimal" placeholder="Vazio = a meta de margem (30%)" value={min} onChange={(e) => setMin(e.target.value)} />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancelar
          </Button>
          <Button disabled={add.isPending} onClick={() => add.mutate()}>
            {add.isPending && <Loader2Icon className="animate-spin" aria-hidden />} Vigiar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
