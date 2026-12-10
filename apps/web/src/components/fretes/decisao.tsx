import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router'
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from 'recharts'
import { ErrorState, TableSkeleton } from '@/components/page'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { type ChartConfig, ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent } from '@/components/ui/chart'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { api } from '@/lib/api'
import { money, num } from '@/lib/format'
import { cn } from '@/lib/utils'

interface Totals {
  ctes: number
  frete: number
  carga: number
  medio: number | null
  pctCarga: number | null
  porKg: number | null
  kg: number
}
interface UfRow extends Totals {
  uf: string
  share: number | null
}
interface Decision {
  total: Totals
  venda: Totals
  compra: Totals
  outro: Totals
  icms: { total: number; pagoPelaEmpresa: number; ctesComIcms: number; pctFrete: number | null; credito?: number; ctesCredito?: number; ctesTomador?: number; freteTomador?: number; pctCredito?: number | null; semCredito?: number; ctesSemCredito?: number; grupos: { grupo: string; ctes: number; icms: number; frete: number }[] }
  economia: { recuperado: number; recuperadoCtes: number; pagoPeloCotado: number; pagoPeloCotadoCtes: number; realizada: number; emContestacao: number; emContestacaoCtes: number; acimaPendente: number; acimaPendenteCtes: number; acimaPago: number }
  ufVenda: UfRow[]
  ufCompra: UfRow[]
  transportadoras: (Totals & { name: string; share: number | null; divergentes: number; pctDivergentes: number | null; acima: number })[]
  meses: { month: string; venda: number; compra: number; outro: number }[]
}

const GROUP_LABEL: Record<string, string> = {
  tributado: 'Tributado (CST 00)',
  reducao: 'Base reduzida (CST 20)',
  st: 'Substituição tributária (CST 60)',
  isento: 'Isento / não tributado (40, 41, 51)',
  simples: 'Simples Nacional',
  outros: 'Outros (CST 90 ou sem ICMS no XML)',
}
const pctTxt = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `${v.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%`)
const monthLabel = (m: string) => `${m.slice(5, 7)}/${m.slice(2, 4)}`
const chart = { venda: { label: 'Vendas', color: 'var(--chart-1)' }, compra: { label: 'Compras', color: 'var(--chart-2)' }, outro: { label: 'Outros', color: 'var(--chart-4)' } } satisfies ChartConfig

function Big({ label, value, hint, tone, to }: { label: string; value: string; hint?: string; tone?: 'good' | 'bad'; to?: string }) {
  const body = (
    <Card className={cn('h-full gap-1 py-4', to && 'transition-colors hover:border-primary/50')}>
      <CardContent className="space-y-1 px-4">
        <p className="text-xs text-muted-foreground">{label}</p>
        <p className={cn('text-2xl font-bold tabular-nums', tone === 'good' && 'text-emerald-600 dark:text-emerald-400', tone === 'bad' && 'text-red-600 dark:text-red-400')}>{value}</p>
        {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      </CardContent>
    </Card>
  )
  return to ? <Link to={to}>{body}</Link> : body
}

function UfTable({ title, desc, rows }: { title: string; desc: string; rows: UfRow[] }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{title}</CardTitle>
        <CardDescription>{desc}</CardDescription>
      </CardHeader>
      <CardContent>
        {rows.length ? (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>UF</TableHead>
                <TableHead className="text-right">CT-es</TableHead>
                <TableHead className="text-right">Frete</TableHead>
                <TableHead className="text-right">Médio</TableHead>
                <TableHead className="text-right">% mercad.</TableHead>
                <TableHead className="text-right">R$/kg</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.slice(0, 12).map((r) => (
                <TableRow key={r.uf}>
                  <TableCell className="font-medium">
                    {r.uf} <span className="text-xs text-muted-foreground">{pctTxt(r.share)}</span>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{num(r.ctes)}</TableCell>
                  <TableCell className="text-right tabular-nums">{money(r.frete)}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.medio === null ? '—' : money(r.medio)}</TableCell>
                  <TableCell className="text-right tabular-nums">{pctTxt(r.pctCarga)}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.porKg === null ? '—' : money(r.porKg)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : (
          <p className="py-6 text-center text-sm text-muted-foreground">Sem CT-es no período.</p>
        )}
      </CardContent>
    </Card>
  )
}

/** Painel de decisão: frete de vendas e compras, ICMS, economia, estados, transportadoras e meses (CT-es do período). */
export function DecisionPanel({ from, to, unitId, carrierIds = [], pays = '' }: { from: string; to: string; unitId: string | null; carrierIds?: string[]; pays?: '' | 'CIF' | 'FOB' }) {
  const qs = new URLSearchParams({ de: from, ate: to, ...(unitId ? { filial: unitId } : {}), ...(carrierIds.length ? { transportadora: carrierIds.join(',') } : {}), ...(pays ? { frete: pays } : {}) })
  const d = useQuery({ queryKey: ['fretes', 'painel', 'decisao', qs.toString()], queryFn: () => api.get<Decision>(`/fretes/painel/decisao?${qs}`) })
  if (d.isLoading) return <TableSkeleton />
  if (d.error || !d.data) return <ErrorState error={d.error} onRetry={() => d.refetch()} />
  const x = d.data
  const ctes = `/fretes/ctes?de=${from}&ate=${to}`
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Big label="Gasto com frete (CT-es)" value={money(x.total.frete)} hint={`${num(x.total.ctes)} CT-e(s) · ${pctTxt(x.total.pctCarga)} da mercadoria`} to={ctes} />
        <Big label="Frete nas vendas" value={money(x.venda.frete)} hint={`${num(x.venda.ctes)} CT-e(s) · ${pctTxt(x.venda.pctCarga)} das notas · médio ${x.venda.medio === null ? '—' : money(x.venda.medio)}`} />
        <Big label="Frete nas compras" value={money(x.compra.frete)} hint={`${num(x.compra.ctes)} CT-e(s) · ${pctTxt(x.compra.pctCarga)} da mercadoria · médio ${x.compra.medio === null ? '—' : money(x.compra.medio)}`} />
        <Big label="Custo por kg" value={x.total.porKg === null ? '—' : money(x.total.porKg)} hint={`${num(x.total.kg)} kg transportados`} />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Economia e dinheiro em jogo</CardTitle>
            <CardDescription>Da conciliação dos CT-es com a tabela ou a cotação.</CardDescription>
          </CardHeader>
          <CardContent className="grid grid-cols-2 gap-3">
            <Big label="Economia realizada" tone="good" value={money(x.economia.realizada)} hint="Contestações aceitas + pago pelo valor cotado" />
            <Big label="Restituído pelas transportadoras" tone="good" value={money(x.economia.recuperado)} hint={`${num(x.economia.recuperadoCtes)} contestação(ões) aceita(s)`} />
            <Big label="Pago pelo cotado (não pelo cobrado)" tone="good" value={money(x.economia.pagoPeloCotado)} hint={`${num(x.economia.pagoPeloCotadoCtes)} CT-e(s)`} />
            <Big label="Em contestação" value={money(x.economia.emContestacao)} hint={`${num(x.economia.emContestacaoCtes)} CT-e(s) esperando a transportadora`} />
            <Big label="Cobrado acima, sem decisão" tone="bad" value={money(x.economia.acimaPendente)} hint={`${num(x.economia.acimaPendenteCtes)} CT-e(s) na Conciliação`} to="/fretes/conciliacao" />
            <Big label="Pago acima do esperado" tone="bad" value={money(x.economia.acimaPago)} hint="Aprovado mesmo com diferença" />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">ICMS nos CT-es</CardTitle>
            <CardDescription>A empresa se credita só do ICMS dos CT-es em que ela é a tomadora do serviço (paga o frete). O destacado nos CT-es pagos por outros (cliente, fornecedor) não gera crédito. Confirme as regras com a contabilidade.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <Big label="ICMS a creditar (empresa tomadora)" tone="good" value={money(x.icms.credito ?? x.icms.pagoPelaEmpresa)} hint={`${num(x.icms.ctesCredito ?? 0)} CT-e(s) com ICMS · ${pctTxt(x.icms.pctCredito ?? null)} do frete que a empresa pagou (${money(x.icms.freteTomador ?? 0)})`} />
              <Big label="Destacado nos CT-es pagos por outros" value={money(x.icms.semCredito ?? x.icms.total - x.icms.pagoPelaEmpresa)} hint={`${num(x.icms.ctesSemCredito ?? 0)} CT-e(s) · sem crédito para a empresa`} />
            </div>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Tributação (só CT-es em que a empresa é tomadora)</TableHead>
                  <TableHead className="text-right">CT-es</TableHead>
                  <TableHead className="text-right">Frete</TableHead>
                  <TableHead className="text-right">ICMS</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {x.icms.grupos.map((g) => (
                  <TableRow key={g.grupo}>
                    <TableCell>{GROUP_LABEL[g.grupo] ?? g.grupo}</TableCell>
                    <TableCell className="text-right tabular-nums">{num(g.ctes)}</TableCell>
                    <TableCell className="text-right tabular-nums">{money(g.frete)}</TableCell>
                    <TableCell className="text-right tabular-nums">{money(g.icms)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Frete por mês</CardTitle>
          <CardDescription>Cobrado nos CT-es: vendas (a empresa envia) e compras (a empresa recebe).</CardDescription>
        </CardHeader>
        <CardContent>
          {x.meses.length ? (
            <ChartContainer config={chart} className="h-64 w-full">
              <BarChart data={x.meses.map((m) => ({ ...m, label: monthLabel(m.month) }))}>
                <CartesianGrid vertical={false} />
                <XAxis dataKey="label" tickLine={false} axisLine={false} />
                <YAxis tickLine={false} axisLine={false} width={80} tickFormatter={(v: number) => money(v).replace(',00', '')} />
                <ChartTooltip content={<ChartTooltipContent />} />
                <ChartLegend content={<ChartLegendContent />} />
                <Bar dataKey="venda" stackId="a" fill="var(--color-venda)" />
                <Bar dataKey="compra" stackId="a" fill="var(--color-compra)" />
                <Bar dataKey="outro" stackId="a" fill="var(--color-outro)" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ChartContainer>
          ) : (
            <p className="py-8 text-center text-sm text-muted-foreground">Sem CT-es no período.</p>
          )}
        </CardContent>
      </Card>

      <div className="grid gap-4 xl:grid-cols-2">
        <UfTable title="Estados de venda" desc="CT-es de venda por UF de destino (mais CT-es primeiro)." rows={x.ufVenda} />
        <UfTable title="Estados de compra" desc="CT-es de compra por UF de origem (de onde vem a mercadoria)." rows={x.ufCompra} />
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Transportadoras</CardTitle>
          <CardDescription>Participação no gasto, custo e quanto cobram acima do esperado.</CardDescription>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Transportadora</TableHead>
                <TableHead className="text-right">CT-es</TableHead>
                <TableHead className="text-right">Frete</TableHead>
                <TableHead className="text-right">Part.</TableHead>
                <TableHead className="text-right">% mercad.</TableHead>
                <TableHead className="text-right">R$/kg</TableHead>
                <TableHead className="text-right">Divergentes</TableHead>
                <TableHead className="text-right">Acima do esperado</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {x.transportadoras.slice(0, 15).map((t) => (
                <TableRow key={t.name}>
                  <TableCell className="max-w-56 truncate font-medium">{t.name}</TableCell>
                  <TableCell className="text-right tabular-nums">{num(t.ctes)}</TableCell>
                  <TableCell className="text-right tabular-nums">{money(t.frete)}</TableCell>
                  <TableCell className="text-right tabular-nums">{pctTxt(t.share)}</TableCell>
                  <TableCell className="text-right tabular-nums">{pctTxt(t.pctCarga)}</TableCell>
                  <TableCell className="text-right tabular-nums">{t.porKg === null ? '—' : money(t.porKg)}</TableCell>
                  <TableCell className={cn('text-right tabular-nums', (t.pctDivergentes ?? 0) >= 20 && 'text-red-600 dark:text-red-400')}>
                    {num(t.divergentes)} <span className="text-xs text-muted-foreground">{pctTxt(t.pctDivergentes)}</span>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{money(t.acima)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  )
}
