import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { CartesianGrid, Line, LineChart, XAxis, YAxis } from 'recharts'
import { toast } from 'sonner'
import { ErrorState, TableSkeleton } from '@/components/page'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { type ChartConfig, ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent } from '@/components/ui/chart'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { api, errorMessage } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { money, pct } from '@/lib/format'
import { cn } from '@/lib/utils'

// Custo do frete por canal de venda: frete pago nos CT-es de venda sobre o valor das notas transportadas, por canal,
// mês, filial e transportadora. O canal sai do vendedor da nota; aqui dá para trocar o canal de cada vendedor.

interface Agg {
  ctes: number
  frete: number
  vendas: number
  cobradoCliente: number
  pct: number | null
  absorvido: number
}
interface Split {
  total: Agg
  channels: Record<string, Agg | undefined>
}
interface Panel {
  from: string
  to: string
  withoutNotes: number
  channelsList: string[]
  total: Agg
  channels: (Agg & { name: string })[]
  months: (Split & { month: string })[]
  units: (Split & { name: string })[]
  carriers: (Split & { name: string })[]
  sellers: (Agg & { key: string; seller: string; channel: string; chosen: boolean })[]
}

const COLORS = ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)', 'var(--chart-4)', 'var(--chart-5)', '#8b5cf6', '#64748b', '#a3a3a3']
const monthLabel = (m: string) => `${m.slice(5, 7)}/${m.slice(2, 4)}`
const AUTO = '__auto__'

/** Cor do % de frete: até 5% bom, até 10% atenção, acima ruim (só para leitura rápida). */
const pctTone = (v: number | null) => (v === null ? '' : v <= 5 ? 'text-emerald-600 dark:text-emerald-400' : v <= 10 ? 'text-amber-600 dark:text-amber-400' : 'text-red-600 dark:text-red-400')

export function FreightByChannel({ from, to, unitId }: { from: string; to: string; unitId: string | null }) {
  const qs = new URLSearchParams({ de: from, ate: to })
  if (unitId) qs.set('filial', unitId)
  const q = useQuery({ queryKey: ['fretes', 'canais', qs.toString()], queryFn: () => api.get<Panel>(`/fretes/canais?${qs}`) })
  if (q.isLoading) return <TableSkeleton />
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />
  const d = q.data
  if (!d.total.ctes) return <p className="rounded-md border p-6 text-center text-sm text-muted-foreground">Nenhum CT-e de venda no período e na filial escolhidos.</p>
  const present = d.channels.map((c) => c.name)
  // Chaves sem espaço para as variáveis de cor do gráfico (ch0, ch1...).
  const keyOf = (name: string) => `ch${d.channelsList.indexOf(name)}`
  const colorOf = (name: string) => COLORS[d.channelsList.indexOf(name)] ?? COLORS[0]!
  const chart: ChartConfig = Object.fromEntries(present.map((name) => [keyOf(name), { label: name, color: colorOf(name) }]))
  const series = d.months.map((m) => ({ month: monthLabel(m.month), ...Object.fromEntries(present.map((ch) => [keyOf(ch), m.channels[ch]?.pct ?? null])) }))
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi label="Frete pago (CT-es de venda)" value={money(d.total.frete)} sub={`${d.total.ctes} CT-e(s)`} />
        <Kpi label="Valor das notas transportadas" value={money(d.total.vendas)} sub={d.withoutNotes ? `${d.withoutNotes} CT-e(s) sem nota importada: usa o valor da carga` : undefined} />
        <Kpi label="Frete sobre as notas" value={pct(d.total.pct)} valueClass={pctTone(d.total.pct)} />
        <Kpi label="Absorvido pela empresa" value={money(d.total.absorvido)} sub={`Cobrado do cliente nas notas CIF: ${money(d.total.cobradoCliente)}`} />
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {d.channels.map((c) => (
          <Card key={c.name} className="gap-2">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <span className="size-2.5 rounded-full" style={{ backgroundColor: colorOf(c.name) }} aria-hidden />
                {c.name}
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-1 text-sm">
              <div className={cn('text-2xl font-semibold tabular-nums', pctTone(c.pct))}>{pct(c.pct)}</div>
              <div className="text-muted-foreground">
                {money(c.frete)} de frete em {money(c.vendas)} de notas · {c.ctes} CT-e(s)
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                <div className="h-full rounded-full" style={{ width: `${d.total.frete ? Math.round((c.frete / d.total.frete) * 100) : 0}%`, backgroundColor: colorOf(c.name) }} />
              </div>
              <div className="text-xs text-muted-foreground">
                {d.total.frete ? Math.round((c.frete / d.total.frete) * 100) : 0}% do frete pago · absorvido {money(c.absorvido)}
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      {series.length > 1 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Frete sobre as notas, mês a mês</CardTitle>
            <CardDescription>% do valor das notas que foi para o frete, em cada canal.</CardDescription>
          </CardHeader>
          <CardContent>
            <ChartContainer config={chart} className="h-72 w-full">
              <LineChart data={series} margin={{ left: 4, right: 12 }}>
                <CartesianGrid vertical={false} />
                <XAxis dataKey="month" tickLine={false} axisLine={false} />
                <YAxis tickLine={false} axisLine={false} width={44} tickFormatter={(v: number) => `${v}%`} />
                <ChartTooltip content={<ChartTooltipContent formatter={(v, name) => `${chart[String(name)]?.label ?? name}: ${pct(Number(v))}`} />} />
                <ChartLegend content={<ChartLegendContent />} />
                {present.map((ch) => (
                  <Line key={ch} dataKey={keyOf(ch)} type="monotone" stroke={`var(--color-${keyOf(ch)})`} strokeWidth={2} dot={false} connectNulls />
                ))}
              </LineChart>
            </ChartContainer>
          </CardContent>
        </Card>
      )}

      <SplitTable title="Por mês" rows={d.months.map((m) => ({ name: monthLabel(m.month), ...m }))} channels={present} />
      <SplitTable title="Por filial" rows={d.units} channels={present} />
      <SplitTable title="Por transportadora" rows={d.carriers} channels={present} />
      <Sellers panel={d} />
    </div>
  )
}

function Kpi({ label, value, sub, valueClass }: { label: string; value: string; sub?: string; valueClass?: string }) {
  return (
    <Card className="gap-1 py-4">
      <CardContent className="space-y-0.5">
        <div className="text-xs text-muted-foreground">{label}</div>
        <div className={cn('text-2xl font-semibold tabular-nums', valueClass)}>{value}</div>
        {sub && <div className="text-xs text-muted-foreground">{sub}</div>}
      </CardContent>
    </Card>
  )
}

/** Linhas × canais: % de frete sobre as notas (e o frete pago embaixo). */
function SplitTable({ title, rows, channels }: { title: string; rows: (Split & { name: string })[]; channels: string[] }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{title}</CardTitle>
        <CardDescription>% de frete sobre as notas e o frete pago, por canal.</CardDescription>
      </CardHeader>
      <CardContent className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead />
              {channels.map((c) => (
                <TableHead key={c} className="text-right">
                  {c}
                </TableHead>
              ))}
              <TableHead className="text-right">Total</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.name}>
                <TableCell className="font-medium">{r.name}</TableCell>
                {[...channels.map((c) => r.channels[c]), r.total].map((a, i) => (
                  <TableCell key={i} className="text-right tabular-nums">
                    {a ? (
                      <>
                        <span className={cn('font-medium', pctTone(a.pct))}>{pct(a.pct)}</span>
                        <span className="block text-xs text-muted-foreground">{money(a.frete)}</span>
                      </>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  )
}

/** Vendedores das notas e o canal de cada um (automático pelo nome, ou escolhido aqui). */
function Sellers({ panel }: { panel: Panel }) {
  const { can } = useAuth()
  const qc = useQueryClient()
  const [all, setAll] = useState(false)
  const save = useMutation({
    mutationFn: (d: { seller: string; channel: string | null }) => api.put('/fretes/canais/vendedor', d),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['fretes', 'canais'] })
      toast.success('Canal do vendedor salvo.')
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  const list = all ? panel.sellers : panel.sellers.slice(0, 15)
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Vendedores das notas e o canal de cada um</CardTitle>
        <CardDescription>O canal sai do vendedor que o ERP escreve na nota (ex.: E-COMMERCE é o site). Se algum estiver no canal errado, troque aqui: vale para todo o painel.</CardDescription>
      </CardHeader>
      <CardContent className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Vendedor na nota</TableHead>
              <TableHead>Canal</TableHead>
              <TableHead className="text-right">CT-es</TableHead>
              <TableHead className="text-right">Frete pago</TableHead>
              <TableHead className="text-right">% sobre as notas</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {list.map((s) => (
              <TableRow key={s.key}>
                <TableCell className="font-medium">{s.seller}</TableCell>
                <TableCell>
                  {s.key === '-' || !can('fretes_cte', 'edit') ? (
                    <Badge variant="outline">{s.channel}</Badge>
                  ) : (
                    <Select value={s.chosen ? s.channel : AUTO} onValueChange={(v) => save.mutate({ seller: s.seller, channel: v === AUTO ? null : v })} disabled={save.isPending}>
                      <SelectTrigger size="sm" className="w-52" aria-label={`Canal de ${s.seller}`}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={AUTO}>Automático ({s.chosen ? 'pelo nome' : s.channel})</SelectItem>
                        {panel.channelsList
                          .filter((c) => c !== 'Sem vendedor na nota')
                          .map((c) => (
                            <SelectItem key={c} value={c}>
                              {c}
                            </SelectItem>
                          ))}
                      </SelectContent>
                    </Select>
                  )}
                </TableCell>
                <TableCell className="text-right tabular-nums">{s.ctes}</TableCell>
                <TableCell className="text-right tabular-nums">{money(s.frete)}</TableCell>
                <TableCell className={cn('text-right tabular-nums', pctTone(s.pct))}>{pct(s.pct)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        {panel.sellers.length > 15 && (
          <button type="button" className="mt-2 text-sm text-primary hover:underline" onClick={() => setAll(!all)}>
            {all ? 'Mostrar menos' : `Ver todos os ${panel.sellers.length} vendedores`}
          </button>
        )}
      </CardContent>
    </Card>
  )
}
