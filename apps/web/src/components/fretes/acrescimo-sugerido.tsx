// Acréscimo provisório sugerido por transportadora (Diagnóstico das tabelas): quanto cada uma cobra acima da tabela nos
// CT-es e o % de uma campanha de Reajuste para o preço ao cliente ficar perto do cobrado, até a tabela correta chegar.

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronDownIcon, Loader2Icon, TrendingUpIcon } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { toast } from 'sonner'
import { ErrorState, TableSkeleton } from '@/components/page'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { api, errorMessage } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { money } from '@/lib/format'
import { cn } from '@/lib/utils'

interface Stats {
  ctes: number
  charged: number
  expected: number
  weightedPct: number
  medianPct: number
  abovePct: number
  suggestedPct: number | null
}
interface Row extends Stats {
  carrierId: string
  carrierName: string
  confidence: 'ALTA' | 'MEDIA' | 'BAIXA'
  currentPct: number | null
  ufs: (Stats & { uf: string })[]
  outliers: number
}
interface Result {
  days: number
  analyzed: number
  summary: { carriers: number; needAdjust: number; alreadyCovered: number; fewCtes: number }
  carriers: Row[]
  min: number
}

const pct = (n: number) => `${n > 0 ? '+' : ''}${n.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`
const CONFIDENCE: Record<Row['confidence'], string> = { ALTA: 'Confiança alta', MEDIA: 'Confiança média', BAIXA: 'Poucos CT-es' }

export function SurchargeSuggestions({ qs }: { qs: string }) {
  const { can } = useAuth()
  const qc = useQueryClient()
  const [open, setOpen] = useState(true)
  const [showAll, setShowAll] = useState(false)
  // Campanha nova já se atualiza sozinha (o CRM recalcula o % todo dia e desliga quando a tabela correta chegar).
  const [auto, setAuto] = useState(true)
  const q = useQuery({ queryKey: ['fretes', 'acrescimos', qs], queryFn: () => api.get<Result>(`/fretes/ctes/diagnostico/acrescimos?${qs}`) })
  const create = useMutation({
    mutationFn: (b: { transportadora: string; pct: number; uf?: string; auto: boolean }) => api.post<{ name: string; pct: number; updated: boolean; auto: boolean }>('/fretes/ctes/diagnostico/acrescimos', b),
    onSuccess: (r) => {
      toast.success(`${r.updated ? 'Campanha atualizada' : 'Campanha criada'}: "${r.name}" com ${r.pct.toLocaleString('pt-BR')}%${r.auto ? ', atualizando sozinha todo dia' : ''}. Já vale na cotação.`)
      void qc.invalidateQueries({ queryKey: ['fretes'] })
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  const canEdit = can('fretes_tabelas', 'edit')
  const d = q.data
  const rows = (d?.carriers ?? []).filter((r) => showAll || (r.suggestedPct ?? 0) > 0 || r.ufs.some((u) => (u.suggestedPct ?? 0) > 0))
  return (
    <Card>
      <CardHeader className="pb-3">
        <button type="button" className="flex w-full items-start justify-between gap-2 text-left" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
          <div className="space-y-1">
            <CardTitle className="flex items-center gap-2 text-base">
              <TrendingUpIcon className="size-4" aria-hidden /> Acréscimo provisório sugerido (campanha)
            </CardTitle>
            <CardDescription>
              Quanto cada transportadora cobra nos CT-es acima do que a tabela do CRM previa, e o % de uma campanha de Reajuste para o preço ao cliente ficar perto do cobrado, até ela mandar a tabela correta. A conta é pelo dinheiro (total cobrado ÷ total da tabela), arredondada para cima de 0,5 em 0,5.
            </CardDescription>
          </div>
          <ChevronDownIcon className={cn('mt-1 size-4 shrink-0 transition-transform', open && 'rotate-180')} aria-hidden />
        </button>
      </CardHeader>
      {open && (
        <CardContent className="space-y-3 text-sm">
          {q.isLoading ? (
            <TableSkeleton rows={3} />
          ) : q.error || !d ? (
            <ErrorState error={q.error} onRetry={() => q.refetch()} />
          ) : (
            <>
              <div className="grid gap-2 sm:grid-cols-4">
                <div className="rounded-md border p-3">
                  <p className="text-2xl font-semibold">{d.summary.needAdjust}</p>
                  <p className="text-xs text-muted-foreground">transportadora(s) precisam de ajuste</p>
                </div>
                <div className="rounded-md border p-3">
                  <p className="text-2xl font-semibold">{d.summary.alreadyCovered}</p>
                  <p className="text-xs text-muted-foreground">já cobertas por campanha ativa</p>
                </div>
                <div className="rounded-md border p-3">
                  <p className="text-2xl font-semibold">{d.summary.carriers - d.summary.needAdjust - d.summary.fewCtes}</p>
                  <p className="text-xs text-muted-foreground">cobrando perto da tabela</p>
                </div>
                <div className="rounded-md border p-3">
                  <p className="text-2xl font-semibold">{d.summary.fewCtes}</p>
                  <p className="text-xs text-muted-foreground">com menos de {d.min} CT-es (sem sugestão)</p>
                </div>
              </div>
              {canEdit && (
                <label className="flex items-start gap-2 rounded-md border p-3">
                  <input type="checkbox" className="mt-0.5" checked={auto} onChange={(e) => setAuto(e.target.checked)} />
                  <span>
                    <span className="font-medium">Atualizar o % sozinho</span>
                    <span className="block text-xs text-muted-foreground">
                      A campanha criada aqui é recalculada todo dia (a partir das 6h) com os CT-es dos últimos 30 dias, até no máximo 50%. Quando a transportadora passa a cobrar perto da tabela (tabela corrigida), a campanha é desligada sozinha. Com poucos CT-es no período, o % fica como está. Cada ajuste aparece em Campanhas de frete e no registro de auditoria.
                    </span>
                  </span>
                </label>
              )}
              {!rows.length ? (
                <p className="text-muted-foreground">Nenhuma transportadora cobrando acima da tabela no período.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="text-left text-xs text-muted-foreground">
                      <tr className="border-b">
                        <th className="py-2 pr-3 font-medium">Transportadora</th>
                        <th className="py-2 pr-3 text-right font-medium">CT-es</th>
                        <th className="py-2 pr-3 text-right font-medium">Cobrado × tabela</th>
                        <th className="py-2 pr-3 text-right font-medium">Diferença</th>
                        <th className="py-2 pr-3 text-right font-medium">Acima da tabela</th>
                        <th className="py-2 pr-3 text-right font-medium">Sugestão</th>
                        <th className="py-2 font-medium" />
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((r) => (
                        <RowView key={r.carrierId} r={r} canEdit={canEdit} busy={create.isPending} onCreate={(p, uf) => confirm(`Criar a campanha de Reajuste de ${p.toLocaleString('pt-BR')}% para ${r.carrierName}${uf ? ` (só ${uf})` : ''}? Vale na cotação a partir de agora; ${auto ? 'o % se atualiza sozinho todo dia e a campanha desliga quando a transportadora cobrar perto da tabela.' : 'desative quando a tabela correta chegar.'}`) && create.mutate({ transportadora: r.carrierId, pct: p, auto, ...(uf ? { uf } : {}) })} />
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                <button type="button" className="font-medium underline" onClick={() => setShowAll((v) => !v)}>
                  {showAll ? 'Mostrar só as que precisam de ajuste' : 'Mostrar todas as transportadoras'}
                </button>
                <span>
                  {d.analyzed} CT-e(s) dos últimos {d.days} dias. A campanha só muda o preço ao cliente: a conferência continua comparando o CT-e com a tabela (bom para cobrar a transportadora). Campanhas em{' '}
                  <Link to="/fretes/campanhas" className="underline">
                    Campanhas de frete
                  </Link>
                  .
                </span>
              </div>
            </>
          )}
        </CardContent>
      )}
    </Card>
  )
}

function RowView({ r, canEdit, busy, onCreate }: { r: Row; canEdit: boolean; busy: boolean; onCreate: (pct: number, uf?: string) => void }) {
  const covered = r.currentPct !== null && r.suggestedPct !== null && r.currentPct >= r.suggestedPct
  return (
    <>
      <tr className="border-b align-top">
        <td className="py-2 pr-3">
          <span className="font-medium">{r.carrierName}</span>
          <span className="block text-xs text-muted-foreground">
            {CONFIDENCE[r.confidence]}
            {r.outliers ? ` · ${r.outliers} CT-e(s) fora da conta (valor estranho)` : ''}
          </span>
        </td>
        <td className="py-2 pr-3 text-right tabular-nums">{r.ctes}</td>
        <td className="py-2 pr-3 text-right tabular-nums">
          {money(r.charged)}
          <span className="block text-xs text-muted-foreground">tabela {money(r.expected)}</span>
        </td>
        <td className={cn('py-2 pr-3 text-right tabular-nums font-medium', r.weightedPct > 1 ? 'text-destructive' : r.weightedPct < -1 ? 'text-[#006300] dark:text-[#0ca30c]' : '')}>
          {pct(r.weightedPct)}
          <span className="block text-xs font-normal text-muted-foreground">típico {pct(r.medianPct)}</span>
        </td>
        <td className="py-2 pr-3 text-right tabular-nums">{r.abovePct}%</td>
        <td className="py-2 pr-3 text-right">
          {r.suggestedPct === null ? (
            <span className="text-xs text-muted-foreground">poucos CT-es</span>
          ) : r.suggestedPct === 0 ? (
            <span className="text-xs text-muted-foreground">não precisa</span>
          ) : (
            <Badge variant="outline" className="border-destructive/50 text-destructive tabular-nums">
              +{r.suggestedPct.toLocaleString('pt-BR')}%
            </Badge>
          )}
          {r.currentPct !== null && <span className="block text-xs text-muted-foreground">ativa hoje: +{r.currentPct.toLocaleString('pt-BR')}%</span>}
        </td>
        <td className="py-2 text-right">
          {canEdit && (r.suggestedPct ?? 0) > 0 && !covered && (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => onCreate(r.suggestedPct!)}>
              {busy && <Loader2Icon className="animate-spin" aria-hidden />} Criar campanha
            </Button>
          )}
          {covered && <span className="text-xs text-muted-foreground">coberta</span>}
        </td>
      </tr>
      {r.ufs.map((u) => (
        <tr key={u.uf} className="border-b bg-muted/30 text-xs">
          <td className="py-1.5 pr-3 pl-4 text-muted-foreground">só para {u.uf}</td>
          <td className="py-1.5 pr-3 text-right tabular-nums">{u.ctes}</td>
          <td className="py-1.5 pr-3 text-right tabular-nums">
            {money(u.charged)} <span className="text-muted-foreground">/ {money(u.expected)}</span>
          </td>
          <td className={cn('py-1.5 pr-3 text-right tabular-nums font-medium', u.weightedPct > 1 && 'text-destructive')}>{pct(u.weightedPct)}</td>
          <td className="py-1.5 pr-3 text-right tabular-nums">{u.abovePct}%</td>
          <td className="py-1.5 pr-3 text-right tabular-nums">{(u.suggestedPct ?? 0) > 0 ? `+${u.suggestedPct!.toLocaleString('pt-BR')}%` : 'não precisa'}</td>
          <td className="py-1.5 text-right">
            {canEdit && (u.suggestedPct ?? 0) > 0 && (
              <Button size="sm" variant="ghost" className="h-7" disabled={busy} onClick={() => onCreate(u.suggestedPct!, u.uf)}>
                Campanha só {u.uf}
              </Button>
            )}
          </td>
        </tr>
      ))}
    </>
  )
}
