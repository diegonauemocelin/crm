import { useQuery } from '@tanstack/react-query'
import { AlertTriangleIcon, BellIcon, CalculatorIcon, MonitorIcon, TableIcon } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { FilialSwitch } from '@/components/fretes/filial-switch'
import { SefazNotice } from '@/components/fretes/aviso-sefaz'
import { ErrorState, PageHeader, RequirePermission, TableSkeleton } from '@/components/page'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { api } from '@/lib/api'
import { dayBr, money, num, pct, todaySP } from '@/lib/format'
import { useActiveUnit } from '@/lib/fretes'
import { DecisionPanel } from '@/components/fretes/decisao'
import { cn } from '@/lib/utils'
import { CarrierPicker } from '@/components/fretes/check-picker'

interface Dashboard {
  quotes: number
  chosen: number
  chosenTotal: number
  chosenAverage: number | null
  perKg: number | null
  percentOfGoods: number | null
  estimatedSavings: number
  chosenCheapest: number
  byUnit: { unitId: string; name: string; count: number; total: number }[]
  byCarrier: { carrierId: string | null; name: string; count: number; total: number; perKg: number | null }[]
  byUf: { uf: string; count: number; total: number }[]
  series: { day: string; quotes: number; chosen: number; total: number }[]
  tables: { vigentes: number; drafts: number; expiring: { id: string; name: string; carrier: string; validTo: string }[]; expired: { id: string; name: string; carrier: string; validTo: string }[] }
  activeCarriers: number
  ctes: { count: number; charged: number; expected: number; approved: number; recovered: number; byStatus: Record<string, number>; pendingDecision: number }
  invoices: { open: number; openTotal: number; paidInPeriod: number }
  deliveries: { measured: number; onTime: number; pct: number | null }
}

export interface FreightAlert {
  kind: string
  severity: 'alta' | 'media' | 'baixa'
  title: string
  detail: string
  link: string
  count: number
}

function Kpi({ label, value, hint, to }: { label: string; value: string; hint?: string; to?: string }) {
  const body = (
    <Card className="h-full transition-colors hover:bg-muted/30">
      <CardContent className="py-4">
        <p className="text-xs text-muted-foreground">{label}</p>
        <p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p>
        {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
      </CardContent>
    </Card>
  )
  return to ? <Link to={to}>{body}</Link> : body
}

export function FretesPainelPage() {
  return (
    <RequirePermission module="fretes_painel">
      <Painel />
    </RequirePermission>
  )
}

function Painel() {
  const active = useActiveUnit()
  const [from, setFrom] = useState(todaySP(-29))
  const [to, setTo] = useState(todaySP())
  const [carriersSel, setCarriersSel] = useState<string[]>([])
  const [pays, setPays] = useState<'' | 'CIF' | 'FOB'>('')
  const qs = new URLSearchParams({ de: from, ate: to, ...(active.unitId ? { filial: active.unitId } : {}), ...(carriersSel.length ? { transportadora: carriersSel.join(',') } : {}) })
  const d = useQuery({ queryKey: ['fretes', 'painel', qs.toString()], queryFn: () => api.get<Dashboard>(`/fretes/painel?${qs}`), enabled: !!active.ctx.data })
  const alerts = useQuery({ queryKey: ['fretes', 'alertas'], queryFn: () => api.get<FreightAlert[]>('/fretes/alertas') })
  return (
    <div className="space-y-5">
      <PageHeader
        title="Painel de fretes"
        description="Quanto a empresa gasta com frete nas vendas e nas compras, o imposto, o que economizou e onde agir. Tudo dos CT-es do período."
        actions={
          <>
            <Input type="date" className="w-40" aria-label="De" value={from} onChange={(e) => setFrom(e.target.value)} />
            <Input type="date" className="w-40" aria-label="Até" value={to} onChange={(e) => setTo(e.target.value)} />
            <FilialSwitch active={active} />
            <CarrierPicker carriers={active.ctx.data?.carriers ?? []} value={carriersSel} onChange={setCarriersSel} />
            <select className="h-9 rounded-md border bg-transparent px-2 text-sm" aria-label="Quem é o tomador do frete" value={pays} onChange={(e) => setPays(e.target.value as '' | 'CIF' | 'FOB')}>
              <option value="">Qualquer tomador</option>
              <option value="CIF">Empresa é a tomadora (paga o frete)</option>
              <option value="FOB">Outro é o tomador (FOB)</option>
            </select>
            <Button asChild variant="outline">
              <Link to="/fretes/painel-tv">
                <MonitorIcon aria-hidden /> Painel de coletas (TV)
              </Link>
            </Button>
          </>
        }
      />
      <SefazNotice />
      {d.isLoading || active.ctx.isLoading ? (
        <TableSkeleton />
      ) : d.error || !d.data ? (
        <ErrorState error={d.error} onRetry={() => d.refetch()} />
      ) : (
        <>
          <DecisionPanel from={from} to={to} unitId={active.unitId ?? null} carrierIds={carriersSel} pays={pays} />

          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Kpi label="Aguardando decisão" value={num(d.data.ctes.pendingDecision)} hint={`${num(d.data.ctes.byStatus.DIVERGENTE ?? 0)} divergente(s) no período`} to="/fretes/conciliacao" />
            <Kpi label="Entregas no prazo" value={pct(d.data.deliveries.pct)} hint={d.data.deliveries.measured ? `${num(d.data.deliveries.onTime)} de ${num(d.data.deliveries.measured)} entregas` : 'Sem entregas com previsão no período'} to="/fretes/pedidos?situacao=ENTREGUE" />
            <Kpi label="Faturas em aberto" value={money(d.data.invoices.openTotal)} hint={`${num(d.data.invoices.open)} fatura(s)`} to="/fretes/faturas?situacao=ABERTA" />
            <Kpi label="Pago no período" value={money(d.data.invoices.paidInPeriod)} to="/fretes/faturas?situacao=PAGA" />
          </div>

          {!!alerts.data?.length && <AlertList alerts={alerts.data} />}

          {(d.data.tables.expired.length > 0 || d.data.tables.expiring.length > 0) && (
            <Card className="border-amber-500/40">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <AlertTriangleIcon className="size-4 text-amber-600" aria-hidden /> Vigência das tabelas
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-1 text-sm">
                {d.data.tables.expired.map((t) => (
                  <p key={t.id}>
                    <Link className="underline underline-offset-2" to={`/fretes/tabelas/${t.id}`}>
                      {t.name}
                    </Link>{' '}
                    ({t.carrier}) <span className="text-destructive">venceu em {dayBr(t.validTo)}</span>
                  </p>
                ))}
                {d.data.tables.expiring.map((t) => (
                  <p key={t.id}>
                    <Link className="underline underline-offset-2" to={`/fretes/tabelas/${t.id}`}>
                      {t.name}
                    </Link>{' '}
                    ({t.carrier}) vence em {dayBr(t.validTo)}
                  </p>
                ))}
              </CardContent>
            </Card>
          )}

          <div className="flex flex-wrap gap-2">
            <Button asChild>
              <Link to="/fretes/cotacao">
                <CalculatorIcon aria-hidden /> Nova cotação
              </Link>
            </Button>
            <Button variant="outline" asChild>
              <Link to="/fretes/tabelas">
                <TableIcon aria-hidden /> Tabelas de frete
              </Link>
            </Button>
          </div>
        </>
      )}
    </div>
  )
}

export function AlertList({ alerts }: { alerts: FreightAlert[] }) {
  return (
    <Card className="border-amber-500/40">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <BellIcon className="size-4 text-amber-600" aria-hidden /> Alertas
        </CardTitle>
      </CardHeader>
      <CardContent className="grid gap-2 sm:grid-cols-2">
        {alerts.map((a) => (
          <Link key={a.kind} to={a.link} className="flex items-start gap-3 rounded-md border p-3 text-sm transition-colors hover:bg-muted/40">
            <span className={cn('min-w-8 rounded-md px-2 py-0.5 text-center font-semibold tabular-nums', a.severity === 'alta' ? 'bg-destructive/10 text-destructive' : 'bg-amber-500/10 text-amber-700 dark:text-amber-300')}>{a.count}</span>
            <span>
              <span className="font-medium">{a.title}</span>
              <span className="block text-muted-foreground">{a.detail}</span>
            </span>
          </Link>
        ))}
      </CardContent>
    </Card>
  )
}
