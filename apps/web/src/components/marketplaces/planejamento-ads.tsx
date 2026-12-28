import { useQuery } from '@tanstack/react-query'
import { DownloadIcon, InfoIcon, Loader2Icon, SparklesIcon } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Kpi } from '@/components/marketing/ui'
import { EmptyState } from '@/components/page'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { api, errorMessage } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { dayBr, downloadCsv, money, num, pct, times } from '@/lib/marketing'

interface ProductStat {
  id: string
  title: string
  itemId: string | null
  campaign: string | null
  cost: number
  revenue: number
  clicks: number
  impressions: number
  units: number
  roas: number | null
  acos: number | null
  trend: number | null
}
interface PlanCampaign {
  key: string
  name: string
  objective: string
  rationale: string
  productIds: string[]
  dailyBudget: number
  targetRoas: number
  targetAcos: number
  historyCost: number
  historyRevenue: number
  historyRoas: number | null
  historyDailyCost: number
  estMonthlyCost: number
  estMonthlyRevenue: number
  estRoas: number | null
}
interface AdsPlan {
  days: number
  dataDays: number
  from: string
  to: string
  dailyInvestment: number
  totalCost: number
  totalRevenue: number
  roas: number | null
  acos: number | null
  products: ProductStat[]
  campaigns: PlanCampaign[]
  unassigned: string[]
  source: 'gemini' | 'base'
  note: string | null
  thumbnails: Record<string, string>
}

const PERIODS = [7, 30, 60, 90] as const
const PRODUCTS_SHOWN = 8
/** Período escolhido por último: a aba é desmontada ao trocar de aba ou de período do painel. */
let lastDays: (typeof PERIODS)[number] = 30

/**
 * Mercado Livre Ads › Planejamento com IA: sugestão de campanhas (o usuário cria no Mercado Livre).
 * O plano fica no cache do React Query (por período), então não se perde ao trocar de aba ou de filtro do painel.
 */
export function MlAdsPlanning() {
  const { can } = useAuth()
  const [days, setDaysState] = useState(lastDays)
  const setDays = (v: (typeof PERIODS)[number]) => {
    lastDays = v
    setDaysState(v)
  }
  const gen = useQuery({
    queryKey: ['ml-ads-planejamento', days],
    queryFn: () => api.post<AdsPlan>('/marketplaces/mercado-livre/planejamento', { dias: days, ia: true }),
    enabled: false,
    retry: false,
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 60 * 60_000,
  })
  const generate = async () => {
    const r = await gen.refetch()
    if (r.error) toast.error(errorMessage(r.error))
  }
  const pending = gen.isFetching
  const plan = gen.data
  const byId = new Map((plan?.products ?? []).map((p) => [p.id, p]))
  const est = plan?.campaigns.reduce((s, c) => ({ cost: s.cost + c.estMonthlyCost, revenue: s.revenue + c.estMonthlyRevenue }), { cost: 0, revenue: 0 })

  const exportCsv = () => {
    if (!plan) return
    const rows: (string | number | null)[][] = []
    for (const c of plan.campaigns) {
      for (const id of c.productIds) {
        const p = byId.get(id)
        rows.push([c.name, c.dailyBudget, c.targetRoas, c.targetAcos, c.estMonthlyRevenue, id, p?.itemId ?? null, p?.title ?? null, p?.cost ?? null, p?.revenue ?? null, p?.roas ?? null, p?.acos ?? null, p?.units ?? null])
      }
    }
    for (const id of plan.unassigned) {
      const p = byId.get(id)
      rows.push(['Fora do plano', null, null, null, null, id, p?.itemId ?? null, p?.title ?? null, p?.cost ?? null, p?.revenue ?? null, p?.roas ?? null, p?.acos ?? null, p?.units ?? null])
    }
    downloadCsv(
      `ml-ads-planejamento-${plan.from}-${plan.to}`,
      ['Campanha', 'Orçamento diário (R$)', 'ROAS alvo', 'ACOS alvo (%)', 'Receita mensal estimada (R$)', 'Anúncio', 'Item', 'Título', 'Investido no período (R$)', 'Receita no período (R$)', 'ROAS', 'ACOS (%)', 'Unidades'],
      rows,
    )
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <SparklesIcon className="size-4" /> Planejamento com IA
          </CardTitle>
          <CardDescription>
            O Gemini sugere como dividir o investimento diário de hoje em campanhas com objetivos diferentes (escalar, testar, rentabilizar, rever), com produtos, orçamento diário e ROAS/ACOS alvo de cada uma. O retorno é uma estimativa pelo histórico do período, não uma garantia.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <Select value={String(days)} onValueChange={(v) => setDays(Number(v) as (typeof PERIODS)[number])}>
              <SelectTrigger size="sm" className="w-44" aria-label="Período do histórico">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PERIODS.map((p) => (
                  <SelectItem key={p} value={String(p)}>
                    Últimos {p} dias
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button size="sm" onClick={() => void generate()} disabled={pending}>
              {pending ? <Loader2Icon className="animate-spin" /> : <SparklesIcon />} Gerar planejamento
            </Button>
            {plan && plan.campaigns.length > 0 && can('marketplaces', 'export') && (
              <Button size="sm" variant="outline" onClick={exportCsv}>
                <DownloadIcon /> Exportar CSV
              </Button>
            )}
          </div>
          <p className="flex items-start gap-2 text-xs text-muted-foreground">
            <InfoIcon className="mt-0.5 size-3.5 shrink-0" /> O CRM não cria nem altera campanhas na conta do Mercado Livre Ads: use o plano como roteiro e crie as campanhas no Mercado Livre.
          </p>
          {pending && <p className="text-sm text-muted-foreground">Analisando o histórico dos anúncios e consultando o Gemini (pode levar até um minuto e meio)…</p>}
        </CardContent>
      </Card>

      {plan && (
        <>
          {plan.note && (
            <Card className="border-amber-300 bg-amber-50 dark:border-amber-900 dark:bg-amber-950/30">
              <CardContent className="py-3 text-sm">{plan.note}</CardContent>
            </Card>
          )}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            <Kpi label="Investimento diário atual" value={money(plan.dailyInvestment)} hint={plan.dataDays < plan.days ? `Média dos ${plan.dataDays} dias com dados` : `Média de ${dayBr(plan.from)} a ${dayBr(plan.to)}`} />
            <Kpi label="Investido no período" value={money(plan.totalCost)} hint={`${plan.days} dias de Product Ads`} />
            <Kpi label="Receita atribuída" value={money(plan.totalRevenue)} hint={`ROAS ${times(plan.roas)} · ACOS ${pct(plan.acos)}`} />
            <Kpi label="Receita mensal (estimativa)" value={money(est?.revenue ?? 0)} hint={`Com ${money(est?.cost ?? 0)} de investimento em 30 dias`} />
            <Kpi label="Sugestão feita por" value={plan.source === 'gemini' ? 'Gemini' : 'Regra do CRM'} hint={plan.source === 'gemini' ? 'Validada e recalculada pelo CRM' : 'Divisão pelo ROAS de cada produto'} />
          </div>
          {plan.campaigns.length === 0 ? (
            <EmptyState title="Sem campanhas para sugerir" description="Não há investimento por anúncio no período escolhido." />
          ) : (
            <div className="grid gap-3 xl:grid-cols-2">
              {plan.campaigns.map((c) => (
                <CampaignCard key={c.key} c={c} byId={byId} thumbnails={plan.thumbnails} />
              ))}
            </div>
          )}
          {plan.unassigned.length > 0 && (
            <p className="text-xs text-muted-foreground">
              {num(plan.unassigned.length)} anúncio(s) com investimento ficaram fora das campanhas sugeridas (estão no CSV como "Fora do plano").
            </p>
          )}
        </>
      )}
    </div>
  )
}

function CampaignCard({ c, byId, thumbnails }: { c: PlanCampaign; byId: Map<string, ProductStat>; thumbnails: Record<string, string> }) {
  const [all, setAll] = useState(false)
  const ids = all ? c.productIds : c.productIds.slice(0, PRODUCTS_SHOWN)
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{c.name}</CardTitle>
        {c.objective && <CardDescription>{c.objective}</CardDescription>}
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label="Orçamento diário" value={money(c.dailyBudget)} />
          <Stat label="ROAS alvo" value={times(c.targetRoas)} />
          <Stat label="ACOS alvo" value={pct(c.targetAcos)} />
          <Stat label="Receita/mês" value={money(c.estMonthlyRevenue)} badge="estimativa" />
        </div>
        <p className="text-xs text-muted-foreground">
          Histórico destes produtos: investido {money(c.historyCost)} ({money(c.historyDailyCost)}/dia), receita {money(c.historyRevenue)}, ROAS {times(c.historyRoas)}.
        </p>
        {c.rationale && <p className="text-sm">{c.rationale}</p>}
        <div className="divide-y rounded-md border">
          {ids.map((id) => {
            const p = byId.get(id)
            return (
              <div key={id} className="flex items-center gap-3 px-3 py-2 text-sm">
                {thumbnails[id] ? <img src={thumbnails[id]} alt="" loading="lazy" className="size-8 shrink-0 rounded object-cover" /> : <div className="size-8 shrink-0 rounded bg-muted" aria-hidden />}
                <div className="min-w-0 flex-1">
                  <p className="truncate" title={p?.title}>
                    {p?.title ?? `Anúncio ${id}`}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {p?.itemId ?? id} · {money(p?.cost)} investido · {num(p?.units)} un.
                    {p?.trend !== null && p?.trend !== undefined ? ` · tendência ${p.trend > 0 ? '+' : ''}${pct(p.trend)}` : ''}
                  </p>
                </div>
                <div className="shrink-0 text-right text-xs">
                  <p className="font-medium">{money(p?.revenue)}</p>
                  <p className="text-muted-foreground">
                    ROAS {times(p?.roas)} · ACOS {pct(p?.acos)}
                  </p>
                </div>
              </div>
            )
          })}
        </div>
        {c.productIds.length > PRODUCTS_SHOWN && (
          <Button size="sm" variant="ghost" onClick={() => setAll((v) => !v)}>
            {all ? 'Mostrar menos' : `Ver todos os ${num(c.productIds.length)} produtos`}
          </Button>
        )}
      </CardContent>
    </Card>
  )
}

function Stat({ label, value, badge }: { label: string; value: string; badge?: string }) {
  return (
    <div className="space-y-0.5">
      <p className="flex items-center gap-1 text-xs text-muted-foreground">
        {label}
        {badge && (
          <Badge variant="outline" className="px-1 py-0 text-[10px]">
            {badge}
          </Badge>
        )}
      </p>
      <p className="font-semibold">{value}</p>
    </div>
  )
}
