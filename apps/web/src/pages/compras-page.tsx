import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2Icon, DownloadIcon, ExternalLinkIcon, ImageOffIcon, Loader2Icon, PackageSearchIcon, PencilIcon, PlusIcon, SearchIcon, SendIcon, Trash2Icon, TruckIcon, UploadIcon, XIcon } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { AvisosTab } from '@/components/compras/avisos'
import { useCloseGuard, useConfirm, isDirty } from '@/components/confirm'
import { EmptyState, ErrorState, formatDateTime, PageHeader, RequirePermission, TableSkeleton } from '@/components/page'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { api, errorMessage } from '@/lib/api'
import { brl, int } from '@/lib/atendimento'
import { useAuth } from '@/lib/auth'
import { cn } from '@/lib/utils'

/**
 * Planilha modelo da tabela do fornecedor (CSV com ponto e vírgula, abre no Excel): os títulos são os que o CRM
 * reconhece sozinho na importação. Qualquer outra planilha também serve: na importação dá para escolher as colunas.
 */
function downloadTemplate() {
  const rows = [
    ['Código', 'Referência', 'Referência 2', 'Referência 3', 'Descrição', 'Marca', 'Unidade', 'Preço', 'Foto'],
    ['ABC-123', '1R-0750', 'P551808', '', 'FILTRO DE COMBUSTÍVEL', 'MARCA', 'UN', '89,90', 'https://exemplo.com/foto.jpg'],
  ]
  const csv = '\ufeff' + rows.map((r) => r.map((c) => (/[;"\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(';')).join('\r\n')
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = 'modelo-tabela-fornecedor.csv'
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 5_000)
}

interface Supplier {
  id: string
  name: string
  document: string | null
  contactName: string | null
  phone: string | null
  email: string | null
  city: string | null
  notes: string | null
  active: boolean
  itemCount: number
  importedAt: string | null
  quotes: number
  lastQuoteAt: string | null
}
interface SupplierRef {
  id: string
  name: string
  phone: string | null
  contactName: string | null
  city?: string | null
}
interface Item {
  id: string
  supplierId: string
  code: string
  refs: string[]
  name: string
  brand: string | null
  unit: string | null
  price: number | null
  photoUrl: string | null
  updatedAt: string
  supplier: SupplierRef
}
interface StoreMatch {
  id: string
  code: string
  name: string
  image: string | null
  url: string | null
  active: boolean
  price: number | null
  stock: number | null
}
interface TcarMatch {
  code: string
  name: string
  photo: string | null
}
interface Group {
  key: string
  name: string
  refs: string[]
  photo: string | null
  magazord: StoreMatch | null
  tcar: TcarMatch | null
  offers: Item[]
  exact: boolean
}
interface ItemsPage {
  total: number
  page: number
  pageSize: number
  items: (Item & { magazord: StoreMatch | null; tcar: TcarMatch | null; photo: string | null })[]
}
interface Preview {
  headerRow: number
  map: Record<string, number>
  columns: Record<string, string>
  header: string[]
  sample: string[][]
  rows: number
  width: number
}
interface Quote {
  id: string
  createdAt: string
  createdByName: string
  text: string
  link: string | null
  items: { code: string; name: string; qty: number }[]
  supplier: { id: string; name: string }
}

/** Peça escolhida para cotar (fica guardada enquanto a pessoa busca outras). */
interface Picked {
  item: Item
  qty: number
}

const money = (v: number | null) => (v === null ? '—' : brl.format(v))

export function ComprasPage() {
  return (
    <RequirePermission module="compras">
      <Compras />
    </RequirePermission>
  )
}

function Compras() {
  const { can } = useAuth()
  const [picked, setPicked] = useState<Map<string, Picked>>(new Map())
  const toggle = (item: Item, on: boolean) =>
    setPicked((cur) => {
      const next = new Map(cur)
      if (on) next.set(item.id, next.get(item.id) ?? { item, qty: 1 })
      else next.delete(item.id)
      return next
    })
  return (
    <div>
      <PageHeader title="Compras" description="Busque a peça em todas as tabelas dos fornecedores, marque o que quer cotar e envie a cotação pelo seu WhatsApp Web." />
      {picked.size > 0 && <Selection picked={picked} setPicked={setPicked} />}
      <Tabs defaultValue="cotar">
        <TabsList className="flex-wrap">
          <TabsTrigger value="cotar">Cotar peças</TabsTrigger>
          <TabsTrigger value="pecas">Peças dos fornecedores</TabsTrigger>
          <TabsTrigger value="fornecedores">Fornecedores</TabsTrigger>
          {can('compras', 'create') && <TabsTrigger value="importar">Importar tabela</TabsTrigger>}
          <TabsTrigger value="cotacoes">Cotações enviadas</TabsTrigger>
          <TabsTrigger value="avisos">Avisos (ruptura e perdas)</TabsTrigger>
        </TabsList>
        <TabsContent value="cotar" className="mt-4">
          <SearchTab picked={picked} toggle={toggle} />
        </TabsContent>
        <TabsContent value="pecas" className="mt-4">
          <ItemsTab picked={picked} toggle={toggle} />
        </TabsContent>
        <TabsContent value="fornecedores" className="mt-4">
          <SuppliersTab />
        </TabsContent>
        {can('compras', 'create') && (
          <TabsContent value="importar" className="mt-4">
            <ImportTab />
          </TabsContent>
        )}
        <TabsContent value="cotacoes" className="mt-4">
          <QuotesTab />
        </TabsContent>
        <TabsContent value="avisos" className="mt-4">
          <AvisosTab />
        </TabsContent>
      </Tabs>
    </div>
  )
}

// ---------- Peças escolhidas e envio pelo WhatsApp ----------

function Selection({ picked, setPicked }: { picked: Map<string, Picked>; setPicked: (fn: (cur: Map<string, Picked>) => Map<string, Picked>) => void }) {
  const { can } = useAuth()
  const qc = useQueryClient()
  const [notes, setNotes] = useState<Record<string, string>>({})
  const bySupplier = useMemo(() => {
    const m = new Map<string, { supplier: SupplierRef; lines: Picked[] }>()
    for (const p of picked.values()) {
      const g = m.get(p.item.supplierId) ?? { supplier: p.item.supplier, lines: [] }
      g.lines.push(p)
      m.set(p.item.supplierId, g)
    }
    return [...m.values()].sort((a, b) => a.supplier.name.localeCompare(b.supplier.name, 'pt-BR'))
  }, [picked])
  const send = useMutation({
    mutationFn: ({ supplierId, lines }: { supplierId: string; lines: Picked[]; win: Window | null }) =>
      api.post<{ id: string; text: string; link: string }>('/compras/cotacoes', { supplierId, lines: lines.map((l) => ({ itemId: l.item.id, qty: l.qty })), note: notes[supplierId] || null }),
    onSuccess: (r, v) => {
      // A janela é aberta no clique (antes da resposta) para o navegador não bloquear.
      if (v.win) v.win.location.href = r.link
      else window.open(r.link, '_blank', 'noopener')
      setPicked((cur) => {
        const next = new Map(cur)
        for (const l of v.lines) next.delete(l.item.id)
        return next
      })
      void qc.invalidateQueries({ queryKey: ['compras-cotacoes'] })
      void qc.invalidateQueries({ queryKey: ['compras-fornecedores'] })
      toast.success('Cotação aberta no WhatsApp Web: confira e envie.')
    },
    onError: (e, v) => {
      v.win?.close()
      toast.error(errorMessage(e))
    },
  })
  const setQty = (id: string, qty: number) =>
    setPicked((cur) => {
      const next = new Map(cur)
      const p = next.get(id)
      if (p) next.set(id, { ...p, qty: Math.max(1, Math.min(100_000, Math.round(qty) || 1)) })
      return next
    })
  const remove = (id: string) =>
    setPicked((cur) => {
      const next = new Map(cur)
      next.delete(id)
      return next
    })
  return (
    <Card className="mb-4 gap-3 border-primary/40 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-medium">
          Para cotar: {int.format(picked.size)} peça(s) em {bySupplier.length} fornecedor(es)
        </p>
        <Button variant="ghost" size="sm" onClick={() => setPicked(() => new Map())}>
          <XIcon /> Limpar
        </Button>
      </div>
      <div className="grid gap-3 lg:grid-cols-2">
        {bySupplier.map(({ supplier, lines }) => (
          <div key={supplier.id} className="rounded-lg border p-3">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate font-medium">{supplier.name}</p>
                <p className="text-xs text-muted-foreground">{supplier.phone ? `WhatsApp ${supplier.phone}${supplier.contactName ? ` · ${supplier.contactName}` : ''}` : 'Sem WhatsApp cadastrado'}</p>
              </div>
              {can('compras', 'create') && (
                <Button
                  size="sm"
                  disabled={!supplier.phone || send.isPending}
                  title={supplier.phone ? 'Abre o WhatsApp Web com a mensagem pronta' : 'Cadastre o WhatsApp do fornecedor'}
                  onClick={() => send.mutate({ supplierId: supplier.id, lines, win: window.open('about:blank', '_blank') })}
                >
                  {send.isPending && send.variables?.supplierId === supplier.id ? <Loader2Icon className="animate-spin" /> : <SendIcon />} Cotar pelo WhatsApp
                </Button>
              )}
            </div>
            <ul className="space-y-1.5">
              {lines.map((l) => (
                <li key={l.item.id} className="flex items-center gap-2 text-sm">
                  <Input type="number" min={1} className="h-8 w-20" value={l.qty} onChange={(e) => setQty(l.item.id, Number(e.target.value))} aria-label="Quantidade" />
                  <span className="min-w-0 flex-1 truncate" title={l.item.name}>
                    <span className="font-mono text-xs">{l.item.code}</span> · {l.item.name}
                  </span>
                  <Button variant="ghost" size="icon" className="size-7" onClick={() => remove(l.item.id)} aria-label="Tirar da cotação">
                    <XIcon />
                  </Button>
                </li>
              ))}
            </ul>
            <Input className="mt-2 h-8" placeholder="Observação na mensagem (opcional)" value={notes[supplier.id] ?? ''} maxLength={500} onChange={(e) => setNotes({ ...notes, [supplier.id]: e.target.value })} />
          </div>
        ))}
      </div>
    </Card>
  )
}

function Photo({ src, alt, className }: { src: string | null; alt: string; className?: string }) {
  const [bad, setBad] = useState(false)
  if (!src || bad)
    return (
      <div className={cn('flex items-center justify-center rounded-md border bg-muted/40 text-muted-foreground', className)}>
        <ImageOffIcon className="size-5" aria-label="Sem foto" />
      </div>
    )
  return <img src={src} alt={alt} loading="lazy" className={cn('rounded-md border bg-white object-contain', className)} onError={() => setBad(true)} />
}

function MagazordBadge({ m }: { m: StoreMatch | null }) {
  if (!m)
    return (
      <Badge variant="outline" className="border-amber-500/50 text-amber-700 dark:text-amber-400">
        Não cadastrado na Magazord
      </Badge>
    )
  const body = (
    <>
      <CheckCircle2Icon /> Na Magazord · {m.code}
      {!m.active && ' (inativo)'}
      {m.stock !== null && ` · estoque ${int.format(m.stock)}`}
    </>
  )
  return m.url ? (
    <a href={m.url} target="_blank" rel="noreferrer">
      <Badge variant="outline" className="border-emerald-500/50 text-emerald-700 hover:bg-emerald-500/10 dark:text-emerald-400">
        {body} <ExternalLinkIcon />
      </Badge>
    </a>
  ) : (
    <Badge variant="outline" className="border-emerald-500/50 text-emerald-700 dark:text-emerald-400">
      {body}
    </Badge>
  )
}

// ---------- Cotar (busca em todos os fornecedores) ----------

function SearchTab({ picked, toggle }: { picked: Map<string, Picked>; toggle: (item: Item, on: boolean) => void }) {
  const [text, setText] = useState('')
  const [term, setTerm] = useState('')
  useEffect(() => {
    const t = setTimeout(() => setTerm(text.trim()), 350)
    return () => clearTimeout(t)
  }, [text])
  const q = useQuery({ queryKey: ['compras-busca', term], queryFn: () => api.get<{ groups: Group[]; expanded: string[] }>(`/compras/busca?q=${encodeURIComponent(term)}`), enabled: term.length >= 2, placeholderData: keepPreviousData })
  return (
    <div className="space-y-4">
      <div className="relative max-w-2xl">
        <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input className="pl-8" autoFocus placeholder="Título, código do fornecedor, código original ou código da Usaparts…" value={text} onChange={(e) => setText(e.target.value)} aria-label="Buscar peça" />
      </div>
      {term.length < 2 && <EmptyState icon={PackageSearchIcon} title="Busque a peça" description="Pelo título, pelo código do fornecedor ou por uma referência. O código da Usaparts também acha a peça pelas referências cadastradas na Tcar." />}
      {term.length >= 2 && q.isLoading && <TableSkeleton rows={4} />}
      {q.error && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {term.length >= 2 && q.data && !q.data.groups.length && <EmptyState icon={PackageSearchIcon} title="Nenhum fornecedor tem esta peça" description="Confira o código ou importe a tabela de mais fornecedores." />}
      {term.length >= 2 &&
        q.data?.groups.map((g) => (
          <Card key={g.key} className="gap-3 p-4">
            <div className="flex gap-3">
              <Photo src={g.photo} alt={g.name} className="size-20 shrink-0" />
              <div className="min-w-0 flex-1 space-y-1.5">
                <p className="font-medium">{g.name}</p>
                <div className="flex flex-wrap gap-1">
                  {g.refs.map((r) => (
                    <Badge key={r} variant="secondary" className="font-mono text-[11px]">
                      {r}
                    </Badge>
                  ))}
                </div>
                <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                  <MagazordBadge m={g.magazord} />
                  {g.tcar && <span>Tcar: {g.tcar.code}</span>}
                  <span>
                    · {g.offers.length} fornecedor{g.offers.length === 1 ? '' : 'es'}
                  </span>
                </div>
              </div>
            </div>
            <OffersTable offers={g.offers} picked={picked} toggle={toggle} />
          </Card>
        ))}
    </div>
  )
}

function OffersTable({ offers, picked, toggle }: { offers: Item[]; picked: Map<string, Picked>; toggle: (item: Item, on: boolean) => void }) {
  return (
    <div className="overflow-x-auto">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="w-8" />
            <TableHead>Fornecedor</TableHead>
            <TableHead>Código</TableHead>
            <TableHead>Descrição</TableHead>
            <TableHead>Marca</TableHead>
            <TableHead className="text-right">Preço</TableHead>
            <TableHead>Tabela de</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {offers.map((o) => (
            <TableRow key={o.id} className={cn(picked.has(o.id) && 'bg-primary/5')}>
              <TableCell>
                <Checkbox checked={picked.has(o.id)} onCheckedChange={(v) => toggle(o, v === true)} aria-label={`Cotar com ${o.supplier.name}`} />
              </TableCell>
              <TableCell className="font-medium">{o.supplier.name}</TableCell>
              <TableCell className="font-mono text-xs">{o.code}</TableCell>
              <TableCell className="max-w-md truncate" title={o.name}>
                {o.name}
              </TableCell>
              <TableCell>{o.brand ?? '—'}</TableCell>
              <TableCell className="text-right tabular-nums">{money(o.price)}</TableCell>
              <TableCell className="text-xs text-muted-foreground">{formatDateTime(o.updatedAt).split(' ')[0]}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}

// ---------- Peças dos fornecedores ----------

function useSuppliers() {
  return useQuery({ queryKey: ['compras-fornecedores'], queryFn: () => api.get<Supplier[]>('/compras/fornecedores') })
}

function ItemsTab({ picked, toggle }: { picked: Map<string, Picked>; toggle: (item: Item, on: boolean) => void }) {
  const suppliers = useSuppliers()
  const [supplierId, setSupplierId] = useState('todos')
  const [text, setText] = useState('')
  const [term, setTerm] = useState('')
  const [page, setPage] = useState(1)
  useEffect(() => {
    const t = setTimeout(() => (setTerm(text.trim()), setPage(1)), 350)
    return () => clearTimeout(t)
  }, [text])
  const qs = new URLSearchParams({ ...(supplierId !== 'todos' ? { supplierId } : {}), ...(term ? { search: term } : {}), page: String(page) }).toString()
  const q = useQuery({ queryKey: ['compras-pecas', qs], queryFn: () => api.get<ItemsPage>(`/compras/pecas?${qs}`), placeholderData: keepPreviousData })
  const pages = q.data ? Math.max(1, Math.ceil(q.data.total / q.data.pageSize)) : 1
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Select value={supplierId} onValueChange={(v) => (setSupplierId(v), setPage(1))}>
          <SelectTrigger className="w-64" aria-label="Fornecedor">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="todos">Todos os fornecedores</SelectItem>
            {suppliers.data?.map((s) => (
              <SelectItem key={s.id} value={s.id}>
                {s.name} ({int.format(s.itemCount)})
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div className="relative min-w-60 flex-1">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input className="pl-8" placeholder="Filtrar por título ou código…" value={text} onChange={(e) => setText(e.target.value)} aria-label="Filtrar peças" />
        </div>
      </div>
      {q.isLoading && <TableSkeleton rows={8} />}
      {q.error && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {q.data && !q.data.total && <EmptyState icon={PackageSearchIcon} title="Nenhuma peça" description="Importe a tabela de um fornecedor na aba “Importar tabela”." />}
      {q.data && q.data.total > 0 && (
        <>
          <div className="overflow-x-auto rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-8" />
                  <TableHead className="w-14">Foto</TableHead>
                  <TableHead>Peça</TableHead>
                  <TableHead>Fornecedor</TableHead>
                  <TableHead className="text-right">Preço</TableHead>
                  <TableHead>Magazord</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {q.data.items.map((it) => (
                  <TableRow key={it.id} className={cn(picked.has(it.id) && 'bg-primary/5')}>
                    <TableCell>
                      <Checkbox checked={picked.has(it.id)} onCheckedChange={(v) => toggle(it, v === true)} aria-label="Cotar" />
                    </TableCell>
                    <TableCell>
                      <Photo src={it.photo} alt={it.name} className="size-11" />
                    </TableCell>
                    <TableCell className="max-w-md">
                      <p className="truncate font-medium" title={it.name}>
                        {it.name}
                      </p>
                      <p className="truncate font-mono text-xs text-muted-foreground">{[it.code, ...it.refs].join(' · ')}</p>
                    </TableCell>
                    <TableCell>{it.supplier.name}</TableCell>
                    <TableCell className="text-right tabular-nums">{money(it.price)}</TableCell>
                    <TableCell>
                      <MagazordBadge m={it.magazord} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <div className="flex items-center justify-between text-sm text-muted-foreground">
            <span>{int.format(q.data.total)} peça(s)</span>
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                Anterior
              </Button>
              <span>
                {page} de {pages}
              </span>
              <Button variant="outline" size="sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>
                Próxima
              </Button>
            </div>
          </div>
        </>
      )}
    </div>
  )
}

// ---------- Fornecedores ----------

function SuppliersTab() {
  const { can } = useAuth()
  const qc = useQueryClient()
  const confirm = useConfirm()
  const q = useSuppliers()
  const [edit, setEdit] = useState<Supplier | 'novo' | null>(null)
  const del = useMutation({
    mutationFn: (id: string) => api.delete(`/compras/fornecedores/${id}`),
    onSuccess: () => (void qc.invalidateQueries({ queryKey: ['compras-fornecedores'] }), toast.success('Fornecedor excluído.')),
    onError: (e) => toast.error(errorMessage(e)),
  })
  return (
    <div className="space-y-4">
      {can('compras', 'create') && (
        <Button onClick={() => setEdit('novo')}>
          <PlusIcon /> Novo fornecedor
        </Button>
      )}
      {q.isLoading && <TableSkeleton rows={5} />}
      {q.error && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {q.data && !q.data.length && <EmptyState icon={TruckIcon} title="Nenhum fornecedor" description="Cadastre o fornecedor com o WhatsApp do vendedor dele e importe a tabela de peças." />}
      {q.data && q.data.length > 0 && (
        <div className="overflow-x-auto rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Fornecedor</TableHead>
                <TableHead>Contato</TableHead>
                <TableHead className="text-right">Peças</TableHead>
                <TableHead>Tabela importada</TableHead>
                <TableHead className="text-right">Cotações</TableHead>
                <TableHead className="w-24" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {q.data.map((s) => (
                <TableRow key={s.id} className={cn(!s.active && 'opacity-60')}>
                  <TableCell>
                    <p className="font-medium">
                      {s.name} {!s.active && <Badge variant="outline">Inativo</Badge>}
                    </p>
                    <p className="text-xs text-muted-foreground">{[s.city, s.document].filter(Boolean).join(' · ')}</p>
                  </TableCell>
                  <TableCell className="text-sm">
                    {s.contactName ?? '—'}
                    <p className="text-xs text-muted-foreground">{s.phone ? `WhatsApp ${s.phone}` : 'Sem WhatsApp'}</p>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{int.format(s.itemCount)}</TableCell>
                  <TableCell className="text-sm text-muted-foreground">{s.importedAt ? formatDateTime(s.importedAt) : '—'}</TableCell>
                  <TableCell className="text-right tabular-nums">{int.format(s.quotes)}</TableCell>
                  <TableCell className="text-right">
                    {can('compras', 'edit') && (
                      <Button variant="ghost" size="icon" onClick={() => setEdit(s)} aria-label="Editar">
                        <PencilIcon />
                      </Button>
                    )}
                    {can('compras', 'delete') && (
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label="Excluir"
                        onClick={async () => {
                          if (await confirm({ title: `Excluir ${s.name}?`, description: `As ${int.format(s.itemCount)} peças da tabela e o histórico de cotações deste fornecedor também são apagados.`, confirmLabel: 'Excluir' })) del.mutate(s.id)
                        }}
                      >
                        <Trash2Icon />
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {edit && <SupplierDialog supplier={edit === 'novo' ? null : edit} onClose={() => setEdit(null)} />}
    </div>
  )
}

function SupplierDialog({ supplier, onClose }: { supplier: Supplier | null; onClose: () => void }) {
  const qc = useQueryClient()
  const initial = {
    name: supplier?.name ?? '',
    contactName: supplier?.contactName ?? '',
    phone: supplier?.phone ?? '',
    email: supplier?.email ?? '',
    document: supplier?.document ?? '',
    city: supplier?.city ?? '',
    notes: supplier?.notes ?? '',
    active: supplier?.active ?? true,
  }
  const [f, setF] = useState(initial)
  const guard = useCloseGuard(isDirty(initial, f), onClose, 'o fornecedor')
  const save = useMutation({
    mutationFn: () => (supplier ? api.put(`/compras/fornecedores/${supplier.id}`, f) : api.post('/compras/fornecedores', f)),
    onSuccess: () => (void qc.invalidateQueries({ queryKey: ['compras-fornecedores'] }), toast.success('Fornecedor salvo.'), onClose()),
    onError: (e) => toast.error(errorMessage(e)),
  })
  const field = (k: keyof typeof f, label: string, props: React.ComponentProps<typeof Input> = {}) => (
    <div className="space-y-1.5">
      <Label htmlFor={`f-${k}`}>{label}</Label>
      <Input id={`f-${k}`} value={String(f[k])} onChange={(e) => setF({ ...f, [k]: e.target.value })} {...props} />
    </div>
  )
  return (
    <Dialog open onOpenChange={(o) => !o && void guard()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{supplier ? 'Editar fornecedor' : 'Novo fornecedor'}</DialogTitle>
          <DialogDescription>O WhatsApp é para onde vão as cotações.</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-3 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault()
            save.mutate()
          }}
        >
          <div className="sm:col-span-2">{field('name', 'Nome', { required: true, maxLength: 160, autoFocus: true })}</div>
          {field('contactName', 'Vendedor (contato)', { maxLength: 120 })}
          {field('phone', 'WhatsApp', { maxLength: 30, placeholder: '(49) 99999-9999', inputMode: 'tel' })}
          {field('email', 'E-mail', { maxLength: 160, type: 'email' })}
          {field('document', 'CNPJ', { maxLength: 20 })}
          {field('city', 'Cidade/UF', { maxLength: 120 })}
          <label className="flex items-center gap-2 self-end pb-2 text-sm">
            <Switch checked={f.active} onCheckedChange={(v) => setF({ ...f, active: v })} /> Ativo (aparece na busca)
          </label>
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="f-notes">Observações</Label>
            <Textarea id="f-notes" rows={2} maxLength={1000} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
          </div>
          <DialogFooter className="sm:col-span-2">
            <Button type="button" variant="outline" onClick={() => void guard()}>
              Cancelar
            </Button>
            <Button type="submit" disabled={save.isPending}>
              {save.isPending && <Loader2Icon className="animate-spin" />} Salvar
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

// ---------- Importar tabela ----------

function ImportTab() {
  const qc = useQueryClient()
  const suppliers = useSuppliers()
  const [supplierId, setSupplierId] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [map, setMap] = useState<Record<string, number>>({})
  const [headerRow, setHeaderRow] = useState(0)
  const [replace, setReplace] = useState(true)
  const imports = useQuery({ queryKey: ['compras-importacoes'], queryFn: () => api.get<{ id: string; fileName: string; rows: number; created: number; updated: number; removed: number; createdByName: string; createdAt: string; supplier: { name: string } }[]>('/compras/importacoes') })
  const read = useMutation({
    mutationFn: (f: File) => {
      const form = new FormData()
      form.append('file', f)
      return api.post<Preview>('/compras/importar/previa', form)
    },
    onSuccess: (p) => (setPreview(p), setMap(p.map), setHeaderRow(p.headerRow)),
    onError: (e) => (toast.error(errorMessage(e)), setPreview(null)),
  })
  const run = useMutation({
    mutationFn: () => {
      const form = new FormData()
      form.append('file', file!)
      form.append('supplierId', supplierId)
      form.append('headerRow', String(headerRow))
      form.append('map', JSON.stringify(map))
      form.append('replace', String(replace))
      return api.post<{ rows: number; created: number; updated: number; removed: number; skipped: number; repeated: number }>('/compras/importar', form)
    },
    onSuccess: (r) => {
      toast.success(`Tabela importada: ${int.format(r.rows)} peças (${int.format(r.created)} novas, ${int.format(r.updated)} atualizadas${r.removed ? `, ${int.format(r.removed)} removidas` : ''}).${r.skipped || r.repeated ? ` Ficaram de fora ${int.format(r.skipped)} linha(s) sem código ou descrição e ${int.format(r.repeated)} código(s) repetido(s).` : ''}`)
      setFile(null)
      setPreview(null)
      void qc.invalidateQueries({ queryKey: ['compras-fornecedores'] })
      void qc.invalidateQueries({ queryKey: ['compras-importacoes'] })
      void qc.invalidateQueries({ queryKey: ['compras-pecas'] })
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  const colName = (i: number) => (preview?.header[i]?.trim() ? `${preview.header[i]}` : `Coluna ${i + 1}`)
  return (
    <div className="space-y-4">
      <Card className="gap-4 p-4">
        <div className="grid gap-3 md:grid-cols-2">
          <div className="space-y-1.5">
            <Label>Fornecedor</Label>
            <Select value={supplierId} onValueChange={setSupplierId}>
              <SelectTrigger aria-label="Fornecedor">
                <SelectValue placeholder="Escolha o fornecedor" />
              </SelectTrigger>
              <SelectContent>
                {suppliers.data?.map((s) => (
                  <SelectItem key={s.id} value={s.id}>
                    {s.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {suppliers.data && !suppliers.data.length && <p className="text-xs text-muted-foreground">Cadastre o fornecedor na aba “Fornecedores” antes.</p>}
          </div>
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor="tabela">Tabela (Excel .xlsx ou CSV, até 500 mil linhas e 100 MB)</Label>
              <button type="button" className="flex items-center gap-1 text-xs text-primary hover:underline" onClick={downloadTemplate} title="Planilha com as colunas que o CRM reconhece sozinho">
                <DownloadIcon className="size-3.5" /> Baixar planilha modelo
              </button>
            </div>
            <Input
              id="tabela"
              type="file"
              accept=".xlsx,.xls,.csv,.txt"
              onChange={(e) => {
                const f = e.target.files?.[0] ?? null
                setFile(f)
                setPreview(null)
                if (f) read.mutate(f)
              }}
            />
          </div>
        </div>
        {read.isPending && (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2Icon className="size-4 animate-spin" /> Lendo a tabela…
          </p>
        )}
        {preview && (
          <>
            <p className="text-sm text-muted-foreground">
              {int.format(preview.rows)} linhas. Confira qual coluna é cada informação (código e descrição são obrigatórias).
            </p>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {Object.entries(preview.columns).map(([k, label]) => (
                <div key={k} className="space-y-1">
                  <Label className="text-xs">
                    {label}
                    {(k === 'code' || k === 'name') && ' *'}
                  </Label>
                  <Select value={map[k] === undefined ? 'nenhuma' : String(map[k])} onValueChange={(v) => setMap(v === 'nenhuma' ? Object.fromEntries(Object.entries(map).filter(([x]) => x !== k)) : { ...map, [k]: Number(v) })}>
                    <SelectTrigger className="h-8" aria-label={label}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="nenhuma">— Não tem —</SelectItem>
                      {Array.from({ length: preview.width }, (_, i) => (
                        <SelectItem key={i} value={String(i)}>
                          {colName(i)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              ))}
            </div>
            <div className="overflow-x-auto rounded-md border">
              <Table>
                <TableHeader>
                  <TableRow>
                    {Array.from({ length: preview.width }, (_, i) => (
                      <TableHead key={i} className={cn('whitespace-nowrap text-xs', Object.values(map).includes(i) && 'bg-primary/10 text-foreground')}>
                        {colName(i)}
                      </TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {preview.sample.map((r, i) => (
                    <TableRow key={i}>
                      {Array.from({ length: preview.width }, (_, j) => (
                        <TableCell key={j} className="max-w-48 truncate text-xs">
                          {r[j] ?? ''}
                        </TableCell>
                      ))}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <label className="flex items-center gap-2 text-sm">
                <Switch checked={replace} onCheckedChange={setReplace} />
                {replace ? 'Substituir a tabela (peças que não vieram são apagadas)' : 'Só incluir e atualizar (mantém as peças que não vieram)'}
              </label>
              <Button disabled={!supplierId || !file || map.code === undefined || map.name === undefined || run.isPending} onClick={() => run.mutate()}>
                {run.isPending ? <Loader2Icon className="animate-spin" /> : <UploadIcon />} Importar
              </Button>
            </div>
          </>
        )}
      </Card>
      {imports.data && imports.data.length > 0 && (
        <div>
          <p className="mb-2 text-sm font-medium">Últimas importações</p>
          <div className="overflow-x-auto rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Quando</TableHead>
                  <TableHead>Fornecedor</TableHead>
                  <TableHead>Arquivo</TableHead>
                  <TableHead className="text-right">Peças</TableHead>
                  <TableHead className="text-right">Novas</TableHead>
                  <TableHead className="text-right">Atualizadas</TableHead>
                  <TableHead className="text-right">Removidas</TableHead>
                  <TableHead>Por</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {imports.data.map((i) => (
                  <TableRow key={i.id}>
                    <TableCell className="text-sm">{formatDateTime(i.createdAt)}</TableCell>
                    <TableCell>{i.supplier.name}</TableCell>
                    <TableCell className="max-w-56 truncate text-sm">{i.fileName}</TableCell>
                    <TableCell className="text-right tabular-nums">{int.format(i.rows)}</TableCell>
                    <TableCell className="text-right tabular-nums">{int.format(i.created)}</TableCell>
                    <TableCell className="text-right tabular-nums">{int.format(i.updated)}</TableCell>
                    <TableCell className="text-right tabular-nums">{int.format(i.removed)}</TableCell>
                    <TableCell className="text-sm">{i.createdByName}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </div>
      )}
    </div>
  )
}

// ---------- Cotações enviadas ----------

function QuotesTab() {
  const q = useQuery({ queryKey: ['compras-cotacoes'], queryFn: () => api.get<Quote[]>('/compras/cotacoes') })
  if (q.isLoading) return <TableSkeleton rows={5} />
  if (q.error) return <ErrorState error={q.error} onRetry={() => q.refetch()} />
  if (!q.data?.length) return <EmptyState icon={SendIcon} title="Nenhuma cotação enviada" description="Marque as peças na busca e use “Cotar pelo WhatsApp”." />
  return (
    <div className="overflow-x-auto rounded-lg border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Quando</TableHead>
            <TableHead>Fornecedor</TableHead>
            <TableHead>Peças</TableHead>
            <TableHead>Por</TableHead>
            <TableHead className="w-32" />
          </TableRow>
        </TableHeader>
        <TableBody>
          {q.data.map((x) => (
            <TableRow key={x.id}>
              <TableCell className="text-sm whitespace-nowrap">{formatDateTime(x.createdAt)}</TableCell>
              <TableCell className="font-medium">{x.supplier.name}</TableCell>
              <TableCell className="max-w-lg text-sm">
                <p className="truncate" title={x.items.map((i) => `${i.qty} × ${i.code} - ${i.name}`).join('\n')}>
                  {x.items.map((i) => `${i.qty} × ${i.code}`).join(', ')}
                </p>
              </TableCell>
              <TableCell className="text-sm">{x.createdByName}</TableCell>
              <TableCell className="text-right">
                {x.link && (
                  <Button asChild variant="outline" size="sm">
                    <a href={x.link} target="_blank" rel="noreferrer">
                      <ExternalLinkIcon /> Abrir de novo
                    </a>
                  </Button>
                )}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}
