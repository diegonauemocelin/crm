// Nota fiscal da venda no atendimento: pelo número, acha a NF-e importada (XML) e traz o valor e as peças. E o histórico
// de peças que o cliente comprou (notas ligadas aos atendimentos do mesmo lead).

import { useQuery } from '@tanstack/react-query'
import { CheckCircle2Icon, ClockIcon, Loader2Icon, PackageIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { ErrorState } from '@/components/page'
import { api } from '@/lib/api'
import { money } from '@/lib/format'

export interface NfeItem {
  code: string | null
  description: string | null
  ncm: string | null
  quantity: number | null
  unit: string | null
  unitPrice: number | null
  total: number | null
}

export type InvoiceLookup =
  | { found: false }
  | { found: true; key: string; number: number; series: string | null; issuedAt: string | null; value: number | null; destName: string | null; destCity: string | null; destUf: string | null; unitName: string | null; seller: string | null; items: NfeItem[]; others: number }

const dayBr = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : '')
const qty = (n: number | null) => (n === null ? '' : n.toLocaleString('pt-BR', { maximumFractionDigits: 3 }))

/** Busca a nota pelo número (espera parar de digitar). */
export function useInvoiceLookup(kind: string, number: string, unitId: string | null, enabled: boolean) {
  const digits = number.replace(/\D/g, '')
  const [debounced, setDebounced] = useState(digits)
  useEffect(() => {
    const t = setTimeout(() => setDebounced(digits), 500)
    return () => clearTimeout(t)
  }, [digits])
  return useQuery({
    queryKey: ['atendimentos', 'nota', kind, debounced, unitId],
    queryFn: () => api.get<InvoiceLookup>(`/atendimentos/nota?${new URLSearchParams({ tipo: kind, numero: debounced, ...(unitId ? { unidade: unitId } : {}) })}`),
    enabled: enabled && debounced.length >= 3,
    staleTime: 60_000,
  })
}

function Items({ items }: { items: NfeItem[] }) {
  if (!items.length) return <p className="text-xs text-muted-foreground">As peças desta nota aparecem quando o XML for importado de novo (notas importadas antes desta versão não guardaram os itens).</p>
  return (
    <ul className="divide-y text-xs">
      {items.map((it, i) => (
        <li key={i} className="flex gap-2 py-1">
          <span className="w-20 shrink-0 font-mono text-muted-foreground">{it.code}</span>
          <span className="min-w-0 flex-1">{it.description}</span>
          <span className="shrink-0 tabular-nums">
            {qty(it.quantity)} {it.unit?.toLowerCase()}
          </span>
          <span className="w-20 shrink-0 text-right tabular-nums">{it.total === null ? '' : money(it.total)}</span>
        </li>
      ))}
    </ul>
  )
}

/** Situação da nota digitada: achada (valor e peças) ou ainda não importada. */
export function InvoiceStatus({ q, typed }: { q: ReturnType<typeof useInvoiceLookup>; typed: string }) {
  const [open, setOpen] = useState(false)
  if (typed.replace(/\D/g, '').length < 3) return null
  if (q.isFetching && !q.data) return <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><Loader2Icon className="size-3 animate-spin" /> Procurando a nota nas NF-e importadas…</p>
  const d = q.data
  if (!d) return null
  if (!d.found)
    return (
      <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
        <ClockIcon className="mt-0.5 size-3.5 shrink-0" /> Nota ainda não importada. Pode salvar assim: quando o XML da nota for importado (Pedidos e expedição › Importar XML), o atendimento liga sozinho e o valor da venda vem da nota.
      </p>
    )
  return (
    <div className="space-y-1.5 rounded-md border border-emerald-500/30 bg-emerald-500/5 p-2 text-xs">
      <p className="flex flex-wrap items-center gap-1.5">
        <CheckCircle2Icon className="size-3.5 text-emerald-600" />
        <span className="font-medium">
          NF {d.number}
          {d.series ? `/${d.series}` : ''}
        </span>
        <span>de {dayBr(d.issuedAt)}</span>
        {d.destName && <span>· {d.destName}</span>}
        {d.unitName && <span className="text-muted-foreground">· {d.unitName}</span>}
        {d.value !== null && <span className="font-medium">· {money(d.value)}</span>}
      </p>
      {d.others > 0 && <p className="text-amber-700 dark:text-amber-300">Há {d.others} outra(s) nota(s) com este número (outra série ou filial): vale a da unidade do atendimento.</p>}
      <button type="button" className="underline underline-offset-2" onClick={() => setOpen((v) => !v)}>
        {open ? 'Esconder as peças' : `Ver as peças (${d.items.length})`}
      </button>
      {open && <Items items={d.items} />}
    </div>
  )
}

interface Purchase {
  key: string
  number: number
  series: string | null
  issuedAt: string | null
  value: number | null
  cancelled: boolean
  items: NfeItem[]
}

/** Histórico de peças compradas pelo cliente (notas ligadas aos atendimentos dele). */
export function PurchaseHistory({ recordId }: { recordId: string }) {
  const q = useQuery({ queryKey: ['atendimentos', recordId, 'pecas'], queryFn: () => api.get<Purchase[]>(`/atendimentos/${recordId}/pecas`) })
  if (q.isLoading) return <p className="text-sm text-muted-foreground">Carregando…</p>
  if (q.error) return <ErrorState error={q.error} onRetry={() => q.refetch()} />
  const list = q.data ?? []
  if (!list.length)
    return (
      <p className="flex items-start gap-2 text-sm text-muted-foreground">
        <PackageIcon className="mt-0.5 size-4 shrink-0" /> Nenhuma compra com nota ligada ainda. Ao marcar a venda com o número da nota, as peças da NF-e importada aparecem aqui.
      </p>
    )
  return (
    <div className="space-y-3">
      {list.map((n) => (
        <div key={n.key} className="rounded-md border p-2">
          <p className="mb-1 flex flex-wrap gap-1.5 text-sm">
            <span className="font-medium">
              NF {n.number}
              {n.series ? `/${n.series}` : ''}
            </span>
            <span className="text-muted-foreground">{dayBr(n.issuedAt)}</span>
            {n.value !== null && <span>· {money(n.value)}</span>}
            {n.cancelled && <span className="text-destructive">· cancelada</span>}
          </p>
          <Items items={n.items} />
        </div>
      ))}
    </div>
  )
}
