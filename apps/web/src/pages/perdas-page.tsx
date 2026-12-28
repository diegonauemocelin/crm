import { useQuery } from '@tanstack/react-query'
import { ArrowDownIcon, ArrowUpIcon, TrendingDownIcon } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { EmptyState, ErrorState, PageHeader, RequirePermission, TableSkeleton } from '@/components/page'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { api } from '@/lib/api'
import { int } from '@/lib/atendimento'
import { cn } from '@/lib/utils'

interface CountItem {
  name: string
  count: number
  prev: number
}
interface Report {
  month: string
  total: number
  prevTotal: number
  lossRate: number
  byReason: CountItem[]
  byCategory: (CountItem & { label: string; category: string })[]
  byBrand: CountItem[]
  byPart: CountItem[]
  bySeller: CountItem[]
  purchase: { key: string; category: string; brand: string; part: string; count: number }[]
}

function Delta({ cur, prev }: { cur: number; prev: number }) {
  if (cur === prev) return <span className="text-xs text-muted-foreground">=</span>
  const up = cur > prev
  // Perda subir é ruim (vermelho); cair é bom (verde).
  return (
    <span className={cn('inline-flex items-center text-xs tabular-nums', up ? 'text-rose-600' : 'text-emerald-600')}>
      {up ? <ArrowUpIcon className="size-3" aria-hidden /> : <ArrowDownIcon className="size-3" aria-hidden />}
      {Math.abs(cur - prev)}
    </span>
  )
}

function CountTable({ title, rows, total }: { title: string; rows: CountItem[]; total: number }) {
  return (
    <Card className="gap-0 p-0">
      <h3 className="border-b px-4 py-3 text-sm font-semibold">{title}</h3>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Item</TableHead>
            <TableHead className="text-right">Perdas</TableHead>
            <TableHead className="text-right">% do mês</TableHead>
            <TableHead className="text-right">vs. mês anterior</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r) => (
            <TableRow key={r.name}>
              <TableCell className="max-w-56 truncate">{r.name}</TableCell>
              <TableCell className="text-right tabular-nums">{int.format(r.count)}</TableCell>
              <TableCell className="text-right text-muted-foreground tabular-nums">{total ? Math.round((r.count / total) * 100) : 0}%</TableCell>
              <TableCell className="text-right">
                <Delta cur={r.count} prev={r.prev} />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Card>
  )
}

/** Pré-Vendas › Perdas do mês: por que as vendas não saíram, comparado com o mês anterior, e o que foi para Compras. */
export function PerdasPage() {
  return (
    <RequirePermission module="pre_vendas">
      <Content />
    </RequirePermission>
  )
}

function Content() {
  const [month, setMonth] = useState('')
  const q = useQuery({ queryKey: ['perdas', month], queryFn: () => api.get<Report>(`/atendimentos/perdas${month ? `?mes=${month}` : ''}`) })
  const d = q.data
  return (
    <div>
      <PageHeader
        title="Perdas do mês"
        description="Pré-vendas marcadas como venda perdida, pelo motivo. Falta de estoque, preço e prazo também aparecem em Compras › Avisos."
        actions={
          <div className="flex items-center gap-2">
            <Label htmlFor="pd-mes" className="text-sm">
              Mês
            </Label>
            <Input id="pd-mes" type="month" className="w-44" value={month || d?.month || ''} onChange={(e) => setMonth(e.target.value)} />
          </div>
        }
      />
      {q.isLoading ? (
        <TableSkeleton />
      ) : q.isError || !d ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      ) : !d.total ? (
        <EmptyState icon={TrendingDownIcon} title="Nenhuma venda perdida neste mês" description="As pré-vendas marcadas como venda não realizada aparecem aqui, pelo motivo." />
      ) : (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <Card className="gap-1 p-4">
              <p className="text-sm text-muted-foreground">Vendas perdidas</p>
              <p className="text-3xl font-semibold tabular-nums">
                {int.format(d.total)} <Delta cur={d.total} prev={d.prevTotal} />
              </p>
              <p className="text-xs text-muted-foreground">{int.format(d.prevTotal)} no mês anterior</p>
            </Card>
            <Card className="gap-1 p-4">
              <p className="text-sm text-muted-foreground">Taxa de perda</p>
              <p className="text-3xl font-semibold tabular-nums">{Math.round(d.lossRate * 100)}%</p>
              <p className="text-xs text-muted-foreground">das pré-vendas com resultado no mês</p>
            </Card>
            <Card className="gap-1 p-4">
              <p className="text-sm text-muted-foreground">Para Compras (estoque, preço, prazo)</p>
              <p className="text-3xl font-semibold tabular-nums">{int.format(d.purchase.reduce((s, g) => s + g.count, 0))}</p>
              <Link to="/compras" className="text-xs text-primary hover:underline">
                Ver em Compras › Avisos
              </Link>
            </Card>
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <CountTable title="Por motivo" rows={d.byReason} total={d.total} />
            <CountTable title="Por tipo de motivo" rows={d.byCategory.map((c) => ({ ...c, name: c.label }))} total={d.total} />
            <CountTable title="Por marca" rows={d.byBrand} total={d.total} />
            <CountTable title="Por tipo de peça" rows={d.byPart} total={d.total} />
            <CountTable title="Por vendedor" rows={d.bySeller} total={d.total} />
          </div>
        </div>
      )}
    </div>
  )
}
