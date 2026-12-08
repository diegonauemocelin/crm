// Resultado das vendas de todos os canais: o valor vendido, o valor limpo (o que sobra depois de tarifas, frete, Ads,
// impostos e custo das peças) e a porcentagem exata, contra a meta de margem.

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronDownIcon, Loader2Icon, PiggyBankIcon } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { ErrorState, TableSkeleton } from '@/components/page'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { api, errorMessage } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { money } from '@/lib/marketing'
import { cn } from '@/lib/utils'

interface Result {
  sold: number
  net: number
  pct: number | null
  targetPct: number | null
  targetValue: number | null
  gap: number | null
  status: 'ACIMA' | 'PERTO' | 'ABAIXO' | null
  shippingRealPct: number | null
}
interface Row {
  key: string
  label: string
  gross: number
  fees: number
  shipping: number
  shippingReal: number
  ads: number
  taxes: number
  extra: number
  cogs: number
  fixed: number
  contribution: number
  contributionPct: number | null
  orders: number
  units: number
  result: Result
  feeSource?: 'real' | 'configurada' | 'manual' | 'nao_informada'
  manualFees?: ManualFee | null
}
interface ManualFee {
  feePct: number | null
  feeFixed: number
  shipping: number
}
interface View {
  period: { key: string; label: string }
  target: number | null
  total: Row
  channels: Row[]
  excluded: { revenue: number; units: number; lines: number }
  below: { key: string; label: string; gross: number; net: number; pct: number | null; units: number }[]
}

const PERIODS = [
  { key: 'mes', label: 'Mês atual' },
  { key: 'mes_anterior', label: 'Mês anterior' },
  { key: '30d', label: '30 dias' },
  { key: '7d', label: '7 dias' },
]
const pct2 = (v: number | null) => (v === null ? '—' : `${v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`)
const STATUS: Record<NonNullable<Result['status']>, { label: string; className: string }> = {
  ACIMA: { label: 'Na meta', className: 'border-[#0ca30c]/50 text-[#006300] dark:text-[#0ca30c]' },
  PERTO: { label: 'Perto da meta', className: 'border-amber-500/60 text-amber-700 dark:text-amber-300' },
  ABAIXO: { label: 'Abaixo da meta', className: 'border-destructive/50 text-destructive' },
}

export function SalesResultCard() {
  const { can } = useAuth()
  const [period, setPeriod] = useState('mes')
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState<string | null>(null)
  const qc = useQueryClient()
  const enabled = can('marketplace_planejamento', 'view')
  const q = useQuery({ queryKey: ['mktp-resultado', period], queryFn: () => api.get<View>(`/marketplace-planejamento/resultado?periodo=${period}`), enabled })
  const [target, setTarget] = useState('')
  const saveTarget = useMutation({
    mutationFn: (v: number | null) => api.put('/marketplace-planejamento/configuracao', { targetMarginPct: v }),
    onSuccess: () => (toast.success('Meta de margem salva.'), setTarget(''), void qc.invalidateQueries({ queryKey: ['mktp-resultado'] })),
    onError: (e) => toast.error(errorMessage(e)),
  })
  if (!enabled) return null
  const d = q.data
  const r = d?.total.result
  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2">
        <div className="space-y-1.5">
          <CardTitle className="flex items-center gap-2 text-base">
            <PiggyBankIcon className="size-4" aria-hidden /> Resultado das vendas: quanto sobra
            {r?.status && (
              <Badge variant="outline" className={STATUS[r.status].className}>
                {STATUS[r.status].label}
              </Badge>
            )}
          </CardTitle>
          <CardDescription>Venda menos tarifas, frete, Ads, impostos e custo das peças (custo da planilha do Tcar). Produto sem custo informado fica fora da conta. O operacional da empresa não entra aqui.</CardDescription>
        </div>
        <div className="flex flex-wrap gap-1">
          {PERIODS.map((p) => (
            <Button key={p.key} size="sm" variant={period === p.key ? 'secondary' : 'ghost'} onClick={() => setPeriod(p.key)}>
              {p.label}
            </Button>
          ))}
        </div>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        {q.isLoading ? (
          <TableSkeleton rows={3} />
        ) : q.error || !d || !r ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="rounded-lg border p-3">
                <p className="text-xs text-muted-foreground">Valor vendido</p>
                <p className="text-2xl font-bold tabular-nums">{money(r.sold)}</p>
                <p className="text-xs text-muted-foreground">
                  {d.total.orders} pedido(s) · {d.total.units} unidade(s)
                </p>
              </div>
              <div className="rounded-lg border p-3">
                <p className="text-xs text-muted-foreground">Valor limpo (sobra)</p>
                <p className={cn('text-2xl font-bold tabular-nums', r.net < 0 && 'text-destructive')}>{money(r.net)}</p>
                {r.gap !== null && r.gap > 0 ? <p className="text-xs text-destructive">Faltam {money(r.gap)} para a meta</p> : r.targetValue !== null && <p className="text-xs text-muted-foreground">Meta: {money(r.targetValue)}</p>}
              </div>
              <div className="rounded-lg border p-3">
                <p className="text-xs text-muted-foreground">Porcentagem que sobra</p>
                <p className={cn('text-2xl font-bold tabular-nums', r.status === 'ABAIXO' ? 'text-destructive' : r.status === 'ACIMA' ? 'text-[#006300] dark:text-[#0ca30c]' : '')}>{pct2(r.pct)}</p>
                <div className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
                  Meta: {pct2(d.target)}
                  {can('marketplace_planejamento', 'edit') && (
                    <span className="flex items-center gap-1">
                      ·
                      <Input className="h-6 w-14 px-1 text-xs" inputMode="decimal" placeholder={d.target === null ? '%' : String(d.target)} value={target} onChange={(e) => setTarget(e.target.value)} aria-label="Meta de margem (%)" />
                      <Button size="sm" variant="ghost" className="h-6 px-1.5 text-xs" disabled={!target.trim() || saveTarget.isPending} onClick={() => saveTarget.mutate(Number(target.replace(',', '.')))}>
                        {saveTarget.isPending ? <Loader2Icon className="animate-spin" aria-hidden /> : 'Salvar'}
                      </Button>
                    </span>
                  )}
                </div>
              </div>
            </div>
            <Breakdown row={d.total} />
            {d.excluded.revenue > 0 && (
              <p className="text-xs text-amber-700 dark:text-amber-300">
                Fora da conta (produto sem custo): {money(d.excluded.revenue)} em {d.excluded.units} unidade(s). Informe o custo em Preços e promoções (planilha do Tcar) para entrarem.
              </p>
            )}
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-muted-foreground">
                  <tr className="border-b">
                    <th className="py-2 pr-3 font-medium">Canal</th>
                    <th className="py-2 pr-3 text-right font-medium">Vendido</th>
                    <th className="py-2 pr-3 text-right font-medium">Valor limpo</th>
                    <th className="py-2 pr-3 text-right font-medium">%</th>
                    <th className="py-2 font-medium">Observação</th>
                  </tr>
                </thead>
                <tbody>
                  {d.channels.map((c) => (
                    <tr key={c.key} className="border-b last:border-0">
                      <td className="py-2 pr-3 font-medium">{c.label}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">{money(c.gross)}</td>
                      <td className={cn('py-2 pr-3 text-right tabular-nums', c.contribution < 0 && 'text-destructive')}>{money(c.contribution)}</td>
                      <td className={cn('py-2 pr-3 text-right font-semibold tabular-nums', c.result.status === 'ABAIXO' && 'text-destructive', c.result.status === 'ACIMA' && 'text-[#006300] dark:text-[#0ca30c]')}>{pct2(c.contributionPct)}</td>
                      <td className="py-2 text-xs text-muted-foreground">
                        {note(c)}
                        {c.key !== 'mercadolivre' && can('marketplace_planejamento', 'edit') && (
                          <button type="button" className="ml-2 font-medium text-foreground underline-offset-2 hover:underline" onClick={() => setEditing(editing === c.label ? null : c.label)}>
                            {c.feeSource === 'manual' ? 'Editar tarifa' : 'Informar tarifa'}
                          </button>
                        )}
                        {editing === c.label && <FeeEditor channel={c.label} current={c.manualFees ?? null} onDone={() => setEditing(null)} />}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {d.below.length > 0 && (
              <div className="space-y-2">
                <button type="button" className="flex items-center gap-1 text-sm font-medium" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
                  <ChevronDownIcon className={cn('size-4 transition-transform', !open && '-rotate-90')} aria-hidden /> Produtos abaixo da meta ({d.below.length})
                </button>
                {open && (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead className="text-left text-muted-foreground">
                        <tr className="border-b">
                          <th className="py-1.5 pr-3 font-medium">Produto</th>
                          <th className="py-1.5 pr-3 text-right font-medium">Un.</th>
                          <th className="py-1.5 pr-3 text-right font-medium">Vendido</th>
                          <th className="py-1.5 pr-3 text-right font-medium">Sobra</th>
                          <th className="py-1.5 text-right font-medium">%</th>
                        </tr>
                      </thead>
                      <tbody>
                        {d.below.map((p) => (
                          <tr key={p.key} className="border-b last:border-0">
                            <td className="max-w-72 truncate py-1.5 pr-3" title={p.label}>
                              {p.label} <span className="text-muted-foreground">({p.key})</span>
                            </td>
                            <td className="py-1.5 pr-3 text-right tabular-nums">{p.units}</td>
                            <td className="py-1.5 pr-3 text-right tabular-nums">{money(p.gross)}</td>
                            <td className={cn('py-1.5 pr-3 text-right tabular-nums', p.net < 0 && 'text-destructive')}>{money(p.net)}</td>
                            <td className="py-1.5 text-right font-medium tabular-nums text-destructive">{pct2(p.pct)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    <p className="mt-1 text-[11px] text-muted-foreground">Por produto, sem os Ads (que não são separados por produto). Ajuste o preço em Preços e promoções, que calcula o preço para a margem alvo.</p>
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  )
}

function note(c: Row) {
  const parts: string[] = []
  if (c.key === 'mercadolivre') {
    parts.push('tarifa real')
    parts.push(c.result.shippingRealPct === null ? 'sem frete pago' : `frete real em ${c.result.shippingRealPct}%`)
    if (c.ads) parts.push(`Ads ${money(c.ads)}`)
  } else if (c.feeSource === 'manual') parts.push(`tarifa informada: ${c.manualFees?.feePct ?? 0}%${c.manualFees?.feeFixed ? ` + ${money(c.manualFees.feeFixed)}/item` : ''}${c.manualFees?.shipping ? ` · frete ${money(c.manualFees.shipping)}/venda` : ''}`)
  else if (c.feeSource === 'configurada') parts.push('tarifa e frete médio configurados no marketplace')
  else parts.push('sem tarifa informada (canal próprio ou não configurado)')
  return parts.join(' · ')
}

function Breakdown({ row }: { row: Row }) {
  const items = [
    { label: 'Tarifas', value: row.fees },
    { label: 'Frete', value: row.shipping },
    { label: 'Ads', value: row.ads },
    { label: 'Impostos', value: row.taxes },
    { label: 'Outras taxas', value: row.extra },
    { label: 'Custo das peças', value: row.cogs },
    { label: 'Custo fixo', value: row.fixed },
  ].filter((i) => i.value)
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
      {items.map((i) => (
        <span key={i.label}>
          {i.label}: <span className="font-medium text-foreground tabular-nums">{money(i.value)}</span>
          {row.gross > 0 && <span> ({((i.value / row.gross) * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%)</span>}
        </span>
      ))}
    </div>
  )
}

/** Tarifa informada à mão para um canal (comissão %, taxa fixa por item e frete médio por venda). */
function FeeEditor({ channel, current, onDone }: { channel: string; current: ManualFee | null; onDone: () => void }) {
  const qc = useQueryClient()
  const [pct, setPct] = useState(current?.feePct === null || current?.feePct === undefined ? '' : String(current.feePct))
  const [fixed, setFixed] = useState(current?.feeFixed ? String(current.feeFixed) : '')
  const [ship, setShip] = useState(current?.shipping ? String(current.shipping) : '')
  const save = useMutation({
    mutationFn: async (remove: boolean) => {
      const cfg = await api.get<{ manualFees?: Record<string, ManualFee> }>('/marketplace-planejamento/configuracao')
      const all = { ...(cfg.manualFees ?? {}) }
      const n = (v: string) => Number(v.replace(',', '.')) || 0
      if (remove) delete all[channel]
      else all[channel] = { feePct: pct.trim() ? n(pct) : null, feeFixed: n(fixed), shipping: n(ship) }
      return api.put('/marketplace-planejamento/configuracao', { manualFees: all })
    },
    onSuccess: () => (toast.success('Tarifa do canal salva.'), void qc.invalidateQueries({ queryKey: ['mktp-resultado'] }), onDone()),
    onError: (e) => toast.error(errorMessage(e)),
  })
  return (
    <div className="mt-2 flex flex-wrap items-end gap-2 rounded-md border p-2 text-foreground">
      <label className="space-y-0.5">
        <span className="block text-[11px] text-muted-foreground">Comissão (%)</span>
        <Input className="h-7 w-20 text-xs" inputMode="decimal" value={pct} onChange={(e) => setPct(e.target.value)} />
      </label>
      <label className="space-y-0.5">
        <span className="block text-[11px] text-muted-foreground">Taxa fixa por item (R$)</span>
        <Input className="h-7 w-24 text-xs" inputMode="decimal" value={fixed} onChange={(e) => setFixed(e.target.value)} />
      </label>
      <label className="space-y-0.5">
        <span className="block text-[11px] text-muted-foreground">Frete médio por venda (R$)</span>
        <Input className="h-7 w-24 text-xs" inputMode="decimal" value={ship} onChange={(e) => setShip(e.target.value)} />
      </label>
      <Button size="sm" className="h-7" disabled={save.isPending} onClick={() => save.mutate(false)}>
        {save.isPending && <Loader2Icon className="animate-spin" aria-hidden />} Salvar
      </Button>
      {current && (
        <Button size="sm" variant="ghost" className="h-7 text-destructive" disabled={save.isPending} onClick={() => save.mutate(true)}>
          Tirar
        </Button>
      )}
    </div>
  )
}
