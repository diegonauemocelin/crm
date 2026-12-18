// Rastreamento: os pedidos com NF e o que as transportadoras informam (SSW, Alfa, Jadlog, Braspress, Rodonaves e Azul Cargo).

import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { RouteIcon, SearchIcon } from 'lucide-react'
import { useState } from 'react'
import { useSearchParams } from 'react-router'
import { CarrierPicker, carrierParam } from '@/components/fretes/check-picker'
import { FilialSwitch } from '@/components/fretes/filial-switch'
import { EmptyState, ErrorState, PageHeader, RequirePermission, TableSkeleton } from '@/components/page'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { api } from '@/lib/api'
import { dateTime, dayBr } from '@/lib/format'
import { SHIPMENT_STATUS, useActiveUnit } from '@/lib/fretes'
import { TrackingPanel } from './pedidos'

interface Row {
  id: string
  code: number
  unitName: string | null
  orderNumber: string | null
  invoiceNumber: string | null
  customerName: string | null
  customerDoc: string | null
  /** Vendedor escrito na nota. */
  seller?: string | null
  destCity: string | null
  destUf: string | null
  carrierName: string | null
  status: string
  shippedAt: string | null
  expectedDeliveryAt: string | null
  deliveredAt: string | null
  trackingCode: string | null
  trackingAt: string | null
  trackingLast: string | null
  createdAt: string
  late: boolean
}

const SITUATIONS: [string, string][] = [
  ['', 'Todos'],
  ['TRANSITO', 'A caminho'],
  ['ATRASADO', 'Atrasados'],
  ['OCORRENCIA', 'Com ocorrência'],
  ['ENTREGUE', 'Entregues'],
  ['SEM_RASTREIO', 'Sem rastreio'],
]
const UFS = 'AC AL AM AP BA CE DF ES GO MA MG MS MT PA PB PE PI PR RJ RN RO RR RS SC SE SP TO'.split(' ')

const CORREIOS_CODE = /^[A-Z]{2}\d{9}[A-Z]{2}$/
interface CorreiosLookup {
  valid: boolean
  code: string
  message?: string
  linked?: boolean
  shipments?: Row[]
  tracking?: { found: boolean; message: string; deliveredAt: string | null; events: { at: string | null; city: string | null; occurrence: string; description: string | null }[] }
}

/** Histórico do objeto direto nos Correios (busca por código de rastreio). */
function CorreiosResult({ code, onOpen }: { code: string; onOpen: (r: Row) => void }) {
  const q = useQuery({ queryKey: ['fretes', 'rastreamento', 'correios', code], queryFn: () => api.get<CorreiosLookup>(`/fretes/rastreamento/correios/${encodeURIComponent(code)}`) })
  const d = q.data
  return (
    <Card>
      <CardContent className="space-y-2 py-3 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium">Correios · {code}</span>
          {d?.tracking?.deliveredAt && <Badge variant="outline">entregue {dayBr(d.tracking.deliveredAt)}</Badge>}
          {d?.linked && <span className="text-xs text-emerald-700 dark:text-emerald-300">código ligado ao pedido da nota</span>}
          {d?.shipments?.[0] && (
            <Button size="sm" variant="outline" className="ml-auto" onClick={() => onOpen(d.shipments![0]!)}>
              Abrir {d.shipments[0].invoiceNumber ? `NF ${d.shipments[0].invoiceNumber}` : `pedido ${d.shipments[0].code}`}
            </Button>
          )}
        </div>
        {q.isLoading ? (
          <span className="text-muted-foreground">Consultando os Correios…</span>
        ) : q.error ? (
          <span className="text-destructive">Não deu para consultar os Correios agora.</span>
        ) : !d?.valid ? (
          <span className="text-muted-foreground">{d?.message}</span>
        ) : !d.tracking?.events.length ? (
          <span className="text-muted-foreground">{d.tracking?.message}</span>
        ) : (
          <ol className="space-y-1.5">
            {d.tracking.events.slice(0, 12).map((e, i) => (
              <li key={i} className="border-l-2 pl-2">
                <span className="font-medium">{e.occurrence}</span>
                {e.description && <span className="block text-xs">{e.description}</span>}
                <span className="block text-xs text-muted-foreground">
                  {e.at ? dateTime(e.at) : ''}
                  {e.city ? ` · ${e.city}` : ''}
                </span>
              </li>
            ))}
          </ol>
        )}
        {d?.valid && !d.shipments?.length && <span className="block text-xs text-muted-foreground">Nenhum pedido do CRM com este código (a nota não foi achada na pré-postagem dos Correios).</span>}
      </CardContent>
    </Card>
  )
}

const doc = (d: string | null) => {
  const x = (d ?? '').replace(/\D/g, '')
  if (x.length === 14) return x.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5')
  if (x.length === 11) return x.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4')
  return d ?? ''
}

export function FretesRastreamentoPage() {
  return (
    <RequirePermission module="fretes_pedidos">
      <TrackingList />
    </RequirePermission>
  )
}

function TrackingList() {
  const active = useActiveUnit()
  const qc = useQueryClient()
  const [params, setParams] = useSearchParams()
  const [search, setSearch] = useState(params.get('busca') ?? '')
  const [page, setPage] = useState(1)
  const [open, setOpen] = useState<Row | null>(null)
  const get = (k: string) => params.get(k) ?? ''
  const setParam = (k: string, v: string) => {
    const next = new URLSearchParams(params)
    if (v) next.set(k, v)
    else next.delete(k)
    setParams(next)
    setPage(1)
  }
  const qs = new URLSearchParams({ pagina: String(page) })
  for (const [k, p] of [['busca', 'busca'], ['situacao', 'situacao'], ['transportadora', 'transportadora'], ['uf', 'uf'], ['de', 'de'], ['ate', 'ate'], ['vendedor', 'vendedor']] as const) if (get(p)) qs.set(k, get(p))
  if (active.unitId) qs.set('filial', active.unitId)
  const list = useQuery({
    queryKey: ['fretes', 'rastreamento', qs.toString()],
    queryFn: () => api.get<{ total: number; pageSize: number; ownOnly?: boolean; counts: Record<string, number>; items: Row[] }>(`/fretes/rastreamento?${qs}`),
    placeholderData: keepPreviousData,
    enabled: !!active.ctx.data,
  })
  const carriers = active.ctx.data?.carriers ?? []
  // Vendedores das notas (quem só vê os próprios recebe só os nomes dele).
  const sellers = useQuery({ queryKey: ['fretes', 'pedidos', 'vendedores'], queryFn: () => api.get<{ name: string; count: number }[]>('/fretes/pedidos/vendedores'), staleTime: 300_000 })
  const pages = list.data ? Math.max(1, Math.ceil(list.data.total / list.data.pageSize)) : 1
  return (
    <div className="space-y-4">
      <PageHeader
        title="Rastreamento"
        description="Pedidos com nota fiscal e o que a transportadora informa: última ocorrência, previsão e entrega. Consultado sozinho a cada 30 minutos (SSW, Alfa, Jadlog, Braspress, Rodonaves e Azul Cargo); clique no pedido para ver o histórico completo e consultar na hora."
        actions={<FilialSwitch active={active} />}
      />
      <div className="flex flex-wrap gap-1.5">
        {SITUATIONS.map(([k, label]) => (
          <Button key={k || 'todos'} size="sm" variant={get('situacao') === k ? 'secondary' : 'ghost'} onClick={() => setParam('situacao', k)}>
            {label}
            <span className="ml-1 text-xs text-muted-foreground">{list.data?.counts[k || 'TODOS'] ?? 0}</span>
          </Button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <form
          className="relative max-w-xl min-w-0 flex-1"
          onSubmit={(e) => {
            e.preventDefault()
            setParam('busca', search.trim())
          }}
        >
          <SearchIcon className="absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input className="pl-8" placeholder="NF, chave da NF-e, pedido, cliente, cidade, ocorrência ou código dos Correios" value={search} onChange={(e) => setSearch(e.target.value)} />
        </form>
        <CarrierPicker carriers={carriers} value={carrierParam(get('transportadora'))} onChange={(v) => setParam('transportadora', v.join(','))} />
        {(sellers.data?.length ?? 0) > 1 && (
          <select className="h-9 max-w-56 rounded-md border bg-transparent px-2 text-sm" aria-label="Vendedor" value={get('vendedor')} onChange={(e) => setParam('vendedor', e.target.value)}>
            <option value="">{list.data?.ownOnly ? 'Meus pedidos' : 'Todos os vendedores'}</option>
            {sellers.data!.map((x) => (
              <option key={x.name} value={x.name}>
                {x.name}
              </option>
            ))}
          </select>
        )}
        <select className="h-9 rounded-md border bg-transparent px-2 text-sm" aria-label="Estado de destino" value={get('uf')} onChange={(e) => setParam('uf', e.target.value)}>
          <option value="">Todos os estados</option>
          {UFS.map((u) => (
            <option key={u} value={u}>
              {u}
            </option>
          ))}
        </select>
        <Input type="date" className="w-40" aria-label="Pedidos desde" value={get('de')} onChange={(e) => setParam('de', e.target.value)} />
        <span className="text-sm text-muted-foreground">até</span>
        <Input type="date" className="w-40" aria-label="Pedidos até" value={get('ate')} onChange={(e) => setParam('ate', e.target.value)} />
      </div>
      {CORREIOS_CODE.test(get('busca').replace(/\s+/g, '').toUpperCase()) && <CorreiosResult code={get('busca').replace(/\s+/g, '').toUpperCase()} onOpen={setOpen} />}
      {list.isLoading ? (
        <TableSkeleton rows={8} />
      ) : list.error ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : !list.data?.items.length ? (
        <EmptyState icon={RouteIcon} title="Nenhum pedido encontrado" description="Os pedidos entram pela importação dos XMLs das notas (Pedidos e expedição). Ajuste a busca ou os filtros." />
      ) : (
        <>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>NF / pedido</TableHead>
                <TableHead>Cliente</TableHead>
                <TableHead>Destino</TableHead>
                <TableHead>Transportadora</TableHead>
                <TableHead>Última ocorrência</TableHead>
                <TableHead>Situação</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.data.items.map((r) => (
                <TableRow key={r.id} className="cursor-pointer" onClick={() => setOpen(r)}>
                  <TableCell className="text-sm">
                    <span className="font-medium">{r.invoiceNumber ? `NF ${r.invoiceNumber}` : `Pedido ${r.code}`}</span>
                    <span className="block text-xs text-muted-foreground">
                      nº {r.code}
                      {r.orderNumber ? ` · pedido ${r.orderNumber}` : ''} · {dayBr(r.createdAt)}
                      {r.unitName ? ` · ${r.unitName}` : ''}
                    </span>
                  </TableCell>
                  <TableCell className="text-sm">
                    {r.customerName ?? '—'}
                    {r.customerDoc && <span className="block text-xs text-muted-foreground">{doc(r.customerDoc)}</span>}
                    {r.seller && <span className="block text-xs text-muted-foreground">Vendedor: {r.seller}</span>}
                  </TableCell>
                  <TableCell className="text-sm">{r.destCity ? `${r.destCity}/${r.destUf ?? ''}` : '—'}</TableCell>
                  <TableCell className="text-sm">
                    {r.carrierName ?? '—'}
                    {r.trackingCode && <span className="block text-xs text-muted-foreground">rastreio {r.trackingCode}</span>}
                  </TableCell>
                  <TableCell className="max-w-72 text-sm">
                    {r.trackingLast ? <span className="line-clamp-2 text-sky-700 dark:text-sky-300">{r.trackingLast}</span> : <span className="text-muted-foreground">Sem informação da transportadora</span>}
                    {r.trackingAt && <span className="block text-xs text-muted-foreground">consultado {dateTime(r.trackingAt)}</span>}
                  </TableCell>
                  <TableCell>
                    <Badge variant="outline" className={SHIPMENT_STATUS[r.status]?.className}>
                      {SHIPMENT_STATUS[r.status]?.label ?? r.status}
                    </Badge>
                    {r.deliveredAt ? (
                      <span className="block text-xs text-[#006300] dark:text-[#0ca30c]">entregue {dayBr(r.deliveredAt)}</span>
                    ) : r.expectedDeliveryAt ? (
                      <span className={r.late ? 'block text-xs font-medium text-destructive' : 'block text-xs text-muted-foreground'}>
                        {r.late ? 'atrasado · ' : ''}previsão {dayBr(r.expectedDeliveryAt)}
                      </span>
                    ) : null}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <div className="flex items-center justify-between text-sm text-muted-foreground">
            <span>{list.data.total} pedido(s)</span>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                Anterior
              </Button>
              <span className="self-center">
                {page} de {pages}
              </span>
              <Button size="sm" variant="outline" disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>
                Próxima
              </Button>
            </div>
          </div>
        </>
      )}
      <Sheet open={!!open} onOpenChange={(o) => !o && setOpen(null)}>
        <SheetContent className="w-full overflow-y-auto sm:max-w-lg">
          {open && (
            <>
              <SheetHeader>
                <SheetTitle>{open.invoiceNumber ? `NF ${open.invoiceNumber}` : `Pedido ${open.code}`}</SheetTitle>
                <SheetDescription>
                  {open.customerName ?? 'Cliente'}
                  {open.destCity ? ` · ${open.destCity}/${open.destUf ?? ''}` : ''}
                  {open.carrierName ? ` · ${open.carrierName}` : ''}
                </SheetDescription>
              </SheetHeader>
              <div className="px-4 pb-4">
                <TrackingPanel id={open.id} onDelivered={() => void qc.invalidateQueries({ queryKey: ['fretes', 'rastreamento'] })} />
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>
    </div>
  )
}
