import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckIcon, DownloadIcon, ImageIcon, ImageOffIcon, Loader2Icon, MinusIcon, PlusIcon, RefreshCwIcon, SearchIcon, SendIcon, SparklesIcon, Trash2Icon, XIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { useConfirm } from '@/components/confirm'
import { EmptyState, ErrorState, formatDateTime, PageHeader, RequirePermission, TableSkeleton } from '@/components/page'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { api, errorMessage } from '@/lib/api'
import { money as brl } from '@/lib/format'
import { useAuth } from '@/lib/auth'
import { cn } from '@/lib/utils'

type Store = 'MAGAZORD' | 'SHOPIFY'
const STORE_LABEL: Record<Store, string> = { MAGAZORD: 'Loja Brasil (Magazord)', SHOPIFY: 'Internacional (Shopify)' }
const KINDS: [string, string][] = [
  ['', 'Todos os tipos'],
  ['COMPRADOS_JUNTOS', 'Comprados juntos'],
  ['FILTROS', 'Kit de filtros'],
  ['MANUTENCAO', 'Kit de manutenção'],
  ['REVISAO_MOTOR', 'Revisão de motor'],
  ['REPARO_BOMBA', 'Componentes de bomba'],
  ['MANUAL', 'Montados à mão'],
]

interface Item {
  code: string
  sku?: string | null
  name: string
  quantity: number
  price: number | null
  stock: number | null
  image?: string | null
  url?: string | null
}
interface Kit {
  id: string
  code: number
  kind: string
  kindLabel: string
  name: string
  machineBrand: string | null
  machineModel: string | null
  items: Item[]
  score: number
  discountPct: number | null
  status: 'SUGERIDO' | 'APROVADO' | 'DESCARTADO'
  stores: Store[]
  title: string | null
  description: string | null
  titleEs: string | null
  descriptionEs: string | null
  coverFileId: string | null
  mzCode: string | null
  mzStatus: string | null
  mzError: string | null
  shopifyStatus: string | null
  shopifyError: string | null
  approvedByName: string | null
  pricing: { full: number | null; pct: number; price: number | null; stock: number | null; missingPrice: string[] }
}
interface CatalogRow {
  code: string
  name: string
  brand: string | null
  price: number | null
  stock: number | null
  image: string | null
  url: string | null
}

const coverUrl = (id: string) => `/api/files/public/${id}`

export function KitsPage() {
  return (
    <RequirePermission module="kits">
      <Kits />
    </RequirePermission>
  )
}

function Kits() {
  const { can } = useAuth()
  const overview = useQuery({
    queryKey: ['kits', 'resumo'],
    queryFn: () => api.get<{ counts: Record<string, number>; analysis: { at: string; by: string; baskets: number; created: number; updated: number; products?: number; tcarProducts?: number; storeProducts?: number; pairs?: number; suggestions?: number; outOfStore?: number } | null; job: { running: boolean; step: string | null; error: string | null } }>('/kits/resumo'),
    refetchInterval: (q) => (q.state.data?.job.running ? 3000 : false),
  })
  const c = overview.data?.counts ?? {}
  return (
    <div>
      <PageHeader
        title="Kits e Combos"
        description="Kits sugeridos pelas vendas (peças compradas juntas) e pela máquina (cadastro das peças), montagem à mão com os produtos da Magazord, aprovação e cadastro automático na loja Brasil (Magazord) e na internacional (Shopify)."
      />
      <Tabs defaultValue="sugestoes">
        <TabsList className="flex-wrap">
          <TabsTrigger value="sugestoes">Sugestões {c.SUGERIDO ? <span className="ml-1 text-xs text-muted-foreground">{c.SUGERIDO}</span> : null}</TabsTrigger>
          {can('kits', 'create') && <TabsTrigger value="montar">Montar kit</TabsTrigger>}
          <TabsTrigger value="aprovados">Aprovados {c.APROVADO ? <span className="ml-1 text-xs text-muted-foreground">{c.APROVADO}</span> : null}</TabsTrigger>
          <TabsTrigger value="lojas">Cadastro nas lojas</TabsTrigger>
          <TabsTrigger value="descontos">Desconto progressivo</TabsTrigger>
          <TabsTrigger value="compre-junto">Compre junto</TabsTrigger>
          <TabsTrigger value="listas">Listas para anúncios</TabsTrigger>
        </TabsList>
        <TabsContent value="sugestoes" className="mt-4 space-y-3">
          <AnalysisBar data={overview.data} />
          <KitList status="SUGERIDO" />
        </TabsContent>
        <TabsContent value="montar" className="mt-4">
          <Builder />
        </TabsContent>
        <TabsContent value="aprovados" className="mt-4">
          <KitList status="APROVADO" />
        </TabsContent>
        <TabsContent value="lojas" className="mt-4">
          <PublishPanel />
        </TabsContent>
        <TabsContent value="descontos" className="mt-4">
          <Tiers />
        </TabsContent>
        <TabsContent value="compre-junto" className="mt-4">
          <Complements />
        </TabsContent>
        <TabsContent value="listas" className="mt-4">
          <Lists />
        </TabsContent>
      </Tabs>
    </div>
  )
}

function AnalysisBar({ data }: { data?: { analysis: { at: string; by: string; baskets: number; created: number; updated: number; products?: number; tcarProducts?: number; storeProducts?: number; pairs?: number; suggestions?: number; outOfStore?: number } | null; job: { running: boolean; step: string | null; error: string | null } } }) {
  const { can } = useAuth()
  const qc = useQueryClient()
  const run = useMutation({
    mutationFn: () => api.post('/kits/analisar'),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['kits'] }),
    onError: (e) => toast.error(errorMessage(e)),
  })
  const job = data?.job
  useEffect(() => {
    if (job && !job.running && !job.error) void qc.invalidateQueries({ queryKey: ['kits', 'lista'] })
  }, [job?.running, job?.error, qc, job])
  return (
    <Card>
      <CardContent className="flex flex-wrap items-center gap-3 py-3 text-sm">
        <div className="flex-1">
          {job?.running ? (
            <span className="flex items-center gap-2">
              <Loader2Icon className="size-4 animate-spin" /> {job.step}
            </span>
          ) : job?.error ? (
            <span className="text-destructive">A análise falhou: {job.error}</span>
          ) : data?.analysis ? (
            <span className="text-muted-foreground">
              Última análise {formatDateTime(data.analysis.at)} por {data.analysis.by}: {data.analysis.baskets.toLocaleString('pt-BR')} pedidos pagos da Magazord em 2 anos, {data.analysis.created} kits novos.
              {data.analysis.suggestions !== undefined && (
                <span className="block text-xs">
                  {data.analysis.storeProducts?.toLocaleString('pt-BR')} produtos da loja, {data.analysis.tcarProducts?.toLocaleString('pt-BR')} do cadastro da Tcar, {data.analysis.pairs?.toLocaleString('pt-BR')} pares comprados juntos 2+ vezes, {data.analysis.suggestions} sugestões montadas
                  {data.analysis.outOfStore ? ` (${data.analysis.outOfStore} sem pelo menos 2 peças na loja)` : ''}, {data.analysis.updated} atualizadas.
                </span>
              )}
            </span>
          ) : (
            <span className="text-muted-foreground">Ainda sem análise: clique em "Analisar vendas" para o CRM sugerir os kits pelas vendas e pelas máquinas.</span>
          )}
        </div>
        {can('kits', 'create') && (
          <Button size="sm" onClick={() => run.mutate()} disabled={run.isPending || job?.running}>
            <RefreshCwIcon className={cn(job?.running && 'animate-spin')} /> Analisar vendas
          </Button>
        )}
      </CardContent>
    </Card>
  )
}

function Thumb({ src, alt }: { src?: string | null; alt: string }) {
  return src ? (
    <img src={src} alt={alt} className="size-12 shrink-0 rounded border bg-white object-contain" loading="lazy" />
  ) : (
    <div className="flex size-12 shrink-0 items-center justify-center rounded border text-muted-foreground">
      <ImageOffIcon className="size-4" />
    </div>
  )
}

function StoresPicker({ value, onChange }: { value: Store[]; onChange: (v: Store[]) => void }) {
  return (
    <div className="flex flex-wrap gap-3 text-sm">
      {(Object.keys(STORE_LABEL) as Store[]).map((s) => (
        <label key={s} className="flex items-center gap-2">
          <Checkbox checked={value.includes(s)} onCheckedChange={(c) => onChange(c === true ? [...value, s] : value.filter((x) => x !== s))} /> {STORE_LABEL[s]}
        </label>
      ))}
    </div>
  )
}

function KitList({ status }: { status: 'SUGERIDO' | 'APROVADO' }) {
  const { can } = useAuth()
  const qc = useQueryClient()
  const [kind, setKind] = useState('')
  const [brand, setBrand] = useState('')
  const [search, setSearch] = useState('')
  const [q, setQ] = useState('')
  const [page, setPage] = useState(1)
  const [sel, setSel] = useState<Set<string>>(new Set())
  const [stores, setStores] = useState<Store[]>(['MAGAZORD'])
  const [open, setOpen] = useState<Kit | null>(null)
  const params = new URLSearchParams({ status, page: String(page) })
  if (kind) params.set('kind', kind)
  if (brand) params.set('brand', brand)
  if (q) params.set('search', q)
  const list = useQuery({ queryKey: ['kits', 'lista', params.toString()], queryFn: () => api.get<{ total: number; pageSize: number; items: Kit[]; brands: { name: string; count: number }[] }>(`/kits?${params}`), placeholderData: keepPreviousData })
  const bulk = useMutation({
    mutationFn: (d: { status: 'APROVADO' | 'DESCARTADO'; ids: string[] }) => api.post<{ count: number }>('/kits/lote', { ...d, stores }),
    onSuccess: (r, d) => {
      toast.success(`${r.count} kit(s) ${d.status === 'APROVADO' ? 'aprovado(s)' : 'descartado(s)'}.`)
      setSel(new Set())
      void qc.invalidateQueries({ queryKey: ['kits'] })
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  const pages = list.data ? Math.max(1, Math.ceil(list.data.total / list.data.pageSize)) : 1
  const editable = can('kits', 'edit')
  return (
    <div className="space-y-3">
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          setQ(search.trim())
          setPage(1)
        }}
      >
        <div className="relative min-w-56 flex-1">
          <SearchIcon className="absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input className="pl-8" placeholder="Nome, modelo da máquina ou código da peça" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <select className="h-9 rounded-md border bg-transparent px-2 text-sm" aria-label="Tipo de kit" value={kind} onChange={(e) => (setKind(e.target.value), setPage(1))}>
          {KINDS.map(([k, l]) => (
            <option key={k} value={k}>
              {l}
            </option>
          ))}
        </select>
        <select className="h-9 rounded-md border bg-transparent px-2 text-sm" aria-label="Marca da máquina" value={brand} onChange={(e) => (setBrand(e.target.value), setPage(1))}>
          <option value="">Todas as marcas</option>
          {list.data?.brands.map((b) => (
            <option key={b.name} value={b.name}>
              {b.name} ({b.count})
            </option>
          ))}
        </select>
      </form>
      {editable && sel.size > 0 && (
        <Card>
          <CardContent className="flex flex-wrap items-center gap-3 py-3 text-sm">
            <span className="font-medium">{sel.size} selecionado(s)</span>
            {status === 'SUGERIDO' && <StoresPicker value={stores} onChange={setStores} />}
            <div className="ml-auto flex gap-2">
              {status === 'SUGERIDO' && (
                <Button size="sm" disabled={bulk.isPending || !stores.length} onClick={() => bulk.mutate({ status: 'APROVADO', ids: [...sel] })}>
                  <CheckIcon /> Aprovar
                </Button>
              )}
              <Button size="sm" variant="outline" disabled={bulk.isPending} onClick={() => bulk.mutate({ status: 'DESCARTADO', ids: [...sel] })}>
                <XIcon /> Descartar
              </Button>
            </div>
          </CardContent>
        </Card>
      )}
      {list.isLoading ? (
        <TableSkeleton rows={6} />
      ) : list.error ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : !list.data?.items.length ? (
        <EmptyState title={status === 'SUGERIDO' ? 'Nenhuma sugestão' : 'Nenhum kit aprovado'} description={status === 'SUGERIDO' ? 'Rode a análise das vendas ou monte um kit à mão.' : 'Aprove sugestões ou monte um kit.'} />
      ) : (
        <div className="grid gap-3 lg:grid-cols-2">
          {list.data.items.map((k) => (
            <Card key={k.id} className="cursor-pointer hover:border-primary/50" onClick={() => setOpen(k)}>
              <CardContent className="space-y-2 py-3">
                <div className="flex items-start gap-2">
                  {editable && (
                    <span onClick={(e) => e.stopPropagation()}>
                      <Checkbox
                        aria-label={`Selecionar ${k.name}`}
                        checked={sel.has(k.id)}
                        onCheckedChange={(v) =>
                          setSel((s) => {
                            const n = new Set(s)
                            if (v) n.add(k.id)
                            else n.delete(k.id)
                            return n
                          })
                        }
                      />
                    </span>
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="font-medium leading-tight">{k.name}</p>
                    <p className="text-xs text-muted-foreground">
                      Kit nº {k.code} · {k.kindLabel}
                      {k.kind === 'COMPRADOS_JUNTOS' ? ` · saíram juntas ${k.score} vez(es)` : k.score ? ` · ${k.score} venda(s) das peças` : ''}
                    </p>
                  </div>
                  {k.coverFileId && <img src={coverUrl(k.coverFileId)} alt="Capa do kit" className="size-14 rounded border object-cover" />}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {k.items.map((i) => (
                    <div key={i.code} className="flex w-full items-center gap-2 text-xs sm:w-[calc(50%-0.2rem)]">
                      <Thumb src={i.image} alt={i.name} />
                      <span className="min-w-0">
                        <span className="line-clamp-2">
                          {i.quantity > 1 ? `${i.quantity}× ` : ''}
                          {i.name}
                        </span>
                        <span className="text-muted-foreground">
                          {i.sku ?? i.code} · {i.price !== null ? brl(i.price) : 'sem preço'} · estoque {i.stock ?? '—'}
                        </span>
                      </span>
                    </div>
                  ))}
                </div>
                <PricingLine k={k} />
                {status === 'APROVADO' && <StoreChips k={k} />}
              </CardContent>
            </Card>
          ))}
        </div>
      )}
      {pages > 1 && (
        <div className="flex items-center justify-end gap-2 text-sm">
          <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            Anterior
          </Button>
          {page} de {pages}
          <Button size="sm" variant="outline" disabled={page >= pages} onClick={() => setPage(page + 1)}>
            Próxima
          </Button>
        </div>
      )}
      {open && <KitDialog kit={open} onClose={() => setOpen(null)} />}
    </div>
  )
}

function PricingLine({ k }: { k: Kit }) {
  const p = k.pricing
  return (
    <p className="text-sm">
      {p.full === null ? (
        <span className="text-amber-700 dark:text-amber-300">Peças sem preço no cadastro: {p.missingPrice.join(', ')}</span>
      ) : (
        <>
          <span className="text-muted-foreground line-through">{brl(p.full)}</span> <span className="font-semibold">{brl(p.price!)}</span>
          {p.pct > 0 && (
            <span className="text-muted-foreground">
              {' '}
              ({p.pct}% de desconto{k.discountPct === null ? ' pela faixa' : ''})
            </span>
          )}
        </>
      )}
      <span className="text-muted-foreground"> · {p.stock === null ? 'estoque desconhecido' : `${p.stock} kit(s) em estoque`}</span>
    </p>
  )
}

const STATUS_CLASS: Record<string, string> = { CADASTRADO: 'border-emerald-500/50 text-emerald-700 dark:text-emerald-300', ERRO: 'border-destructive/50 text-destructive', CADASTRANDO: 'border-sky-500/50 text-sky-700 dark:text-sky-300' }
function StoreChips({ k }: { k: Kit }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {k.stores.includes('MAGAZORD') && (
        <Badge variant="outline" className={STATUS_CLASS[k.mzStatus ?? ''] ?? ''} title={k.mzError ?? undefined}>
          Magazord: {k.mzStatus === 'CADASTRADO' ? `cadastrado ${k.mzCode ?? ''}` : k.mzStatus === 'ERRO' ? 'erro' : k.mzStatus === 'CADASTRANDO' ? 'cadastrando' : 'na fila'}
        </Badge>
      )}
      {k.stores.includes('SHOPIFY') && (
        <Badge variant="outline" className={STATUS_CLASS[k.shopifyStatus ?? ''] ?? ''} title={k.shopifyError ?? undefined}>
          Shopify: {k.shopifyStatus === 'CADASTRADO' ? 'cadastrado' : k.shopifyStatus === 'ERRO' ? 'erro' : 'na fila'}
        </Badge>
      )}
      {!k.stores.length && <Badge variant="outline">Sem loja escolhida</Badge>}
    </div>
  )
}

function KitDialog({ kit, onClose }: { kit: Kit; onClose: () => void }) {
  const { can } = useAuth()
  const qc = useQueryClient()
  const confirm = useConfirm()
  const editable = can('kits', 'edit')
  const [k, setK] = useState<Kit>(kit)
  const [items, setItems] = useState<Item[]>(kit.items)
  const [adding, setAdding] = useState(false)
  const refresh = (n: Kit) => {
    setK(n)
    setItems(n.items)
    void qc.invalidateQueries({ queryKey: ['kits'] })
  }
  const save = useMutation({
    mutationFn: (d: Partial<Omit<Kit, 'items'>> & { items?: { code: string; quantity: number }[] }) => api.patch<Kit>(`/kits/${k.id}`, d),
    onSuccess: (n) => {
      refresh(n)
      toast.success('Kit salvo.')
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  const texts = useMutation({
    mutationFn: () => api.post<{ title: string; description: string; titleEs: string; descriptionEs: string }>(`/kits/${k.id}/textos`),
    onSuccess: (t) => {
      setK({ ...k, ...t })
      void qc.invalidateQueries({ queryKey: ['kits'] })
      toast.success('Textos escritos pela IA: confira antes de cadastrar.')
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  const cover = useMutation({
    mutationFn: () => api.post<{ coverFileId: string }>(`/kits/${k.id}/capa`),
    onSuccess: (r) => {
      setK({ ...k, coverFileId: r.coverFileId })
      void qc.invalidateQueries({ queryKey: ['kits'] })
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  const publish = useMutation({
    mutationFn: () => api.post<{ done: number; failed: number }>(`/kits/${k.id}/cadastrar`),
    onSuccess: async (r) => {
      toast[r.failed ? 'error' : 'success'](r.failed ? 'O cadastro deu erro: veja o motivo no kit.' : 'Kit cadastrado nas lojas.')
      refresh(await api.get<Kit>(`/kits/${k.id}`))
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  const remove = useMutation({
    mutationFn: () => api.delete(`/kits/${k.id}`),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['kits'] })
      onClose()
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  const itemsChanged = JSON.stringify(items.map((i) => [i.code, i.quantity])) !== JSON.stringify(k.items.map((i) => [i.code, i.quantity]))
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>
            Kit nº {k.code} · {k.kindLabel}
          </DialogTitle>
          <DialogDescription>Confira as peças, o desconto, as lojas e os textos. Aprovado, o kit vai sozinho para as lojas escolhidas (a cada 10 minutos) ou pelo botão "Cadastrar agora".</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-[1fr_8rem]">
            <div className="space-y-1.5">
              <Label htmlFor="k-name">Nome do kit</Label>
              <Input id="k-name" value={k.name} disabled={!editable} maxLength={160} onChange={(e) => setK({ ...k, name: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="k-pct">Desconto (%)</Label>
              <Input
                id="k-pct"
                inputMode="decimal"
                placeholder="da faixa"
                disabled={!editable}
                value={k.discountPct ?? ''}
                onChange={(e) => setK({ ...k, discountPct: e.target.value.trim() === '' ? null : Number(e.target.value.replace(',', '.')) || 0 })}
              />
            </div>
          </div>
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label>Peças</Label>
              {editable && (
                <Button size="sm" variant="outline" onClick={() => setAdding(true)}>
                  <PlusIcon /> Adicionar peça
                </Button>
              )}
            </div>
            <ItemsEditor items={items} onChange={setItems} editable={editable} />
            {adding && (
              <CatalogPicker
                onPick={(p) => {
                  setItems((l) => (l.some((x) => x.code === p.code) ? l : [...l, { ...p, sku: p.code, quantity: 1 }]))
                  setAdding(false)
                }}
                onClose={() => setAdding(false)}
              />
            )}
            <PricingLine k={k} />
          </div>
          <div className="space-y-1.5">
            <Label>Lojas</Label>
            <StoresPicker value={k.stores} onChange={(v) => setK({ ...k, stores: v })} />
          </div>
          <div className="flex flex-wrap items-start gap-3">
            {k.coverFileId ? (
              <img src={coverUrl(k.coverFileId)} alt="Capa do kit" className="size-40 rounded border object-cover" />
            ) : (
              <div className="flex size-40 items-center justify-center rounded border text-center text-xs text-muted-foreground">Sem capa</div>
            )}
            <div className="flex-1 space-y-2 text-sm text-muted-foreground">
              <p>A capa é uma montagem com as fotos das peças (da Magazord) e o nome do kit: é a primeira foto do kit na loja. Depois dela vão as fotos de cada peça do kit. Se não montar aqui, o CRM monta sozinho no cadastro.</p>
              {editable && (
                <Button size="sm" variant="outline" disabled={cover.isPending || itemsChanged} onClick={() => cover.mutate()} title={itemsChanged ? 'Salve as peças antes' : undefined}>
                  {cover.isPending ? <Loader2Icon className="animate-spin" /> : <ImageIcon />} {k.coverFileId ? 'Montar a capa de novo' : 'Montar a capa'}
                </Button>
              )}
            </div>
          </div>
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label>Textos da loja</Label>
              {editable && (
                <Button size="sm" variant="outline" disabled={texts.isPending} onClick={() => texts.mutate()}>
                  {texts.isPending ? <Loader2Icon className="animate-spin" /> : <SparklesIcon />} Escrever textos com IA
                </Button>
              )}
            </div>
            <div className="grid gap-3 md:grid-cols-2">
              <div className="space-y-1.5">
                <Label className="text-xs text-muted-foreground">Português (Magazord)</Label>
                <Input placeholder="Título" value={k.title ?? ''} maxLength={100} disabled={!editable} onChange={(e) => setK({ ...k, title: e.target.value })} />
                <Textarea placeholder="Descrição" rows={7} value={k.description ?? ''} disabled={!editable} onChange={(e) => setK({ ...k, description: e.target.value })} />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs text-muted-foreground">Espanhol (Shopify)</Label>
                <Input placeholder="Título" value={k.titleEs ?? ''} maxLength={160} disabled={!editable} onChange={(e) => setK({ ...k, titleEs: e.target.value })} />
                <Textarea placeholder="Descripción" rows={7} value={k.descriptionEs ?? ''} disabled={!editable} onChange={(e) => setK({ ...k, descriptionEs: e.target.value })} />
              </div>
            </div>
          </div>
          {k.status === 'APROVADO' && (
            <div className="space-y-1 text-sm">
              <StoreChips k={k} />
              {k.mzError && <p className="text-destructive">Magazord: {k.mzError}</p>}
              {k.shopifyError && <p className="text-destructive">Shopify: {k.shopifyError}</p>}
            </div>
          )}
        </div>
        {editable && (
          <DialogFooter className="flex-wrap gap-2">
            {can('kits', 'delete') && k.mzStatus !== 'CADASTRADO' && k.shopifyStatus !== 'CADASTRADO' && (
              <Button
                variant="ghost"
                className="mr-auto text-destructive"
                onClick={async () => (await confirm({ title: 'Excluir este kit?', description: 'Some da lista (não estava cadastrado nas lojas).', confirmLabel: 'Excluir' })) && remove.mutate()}
              >
                <Trash2Icon /> Excluir
              </Button>
            )}
            {k.status !== 'DESCARTADO' && (
              <Button variant="outline" onClick={() => save.mutate({ status: 'DESCARTADO' })}>
                <XIcon /> Descartar
              </Button>
            )}
            <Button
              variant="outline"
              disabled={save.isPending}
              onClick={() =>
                save.mutate({
                  name: k.name,
                  discountPct: k.discountPct,
                  stores: k.stores,
                  title: k.title,
                  description: k.description,
                  titleEs: k.titleEs,
                  descriptionEs: k.descriptionEs,
                  ...(itemsChanged ? { items: items.map((i) => ({ code: i.sku ?? i.code, quantity: i.quantity })) } : {}),
                })
              }
            >
              Salvar
            </Button>
            {k.status !== 'APROVADO' ? (
              <Button
                disabled={save.isPending || !k.stores.length}
                onClick={() =>
                  save.mutate({
                    name: k.name,
                    discountPct: k.discountPct,
                    stores: k.stores,
                    title: k.title,
                    description: k.description,
                    titleEs: k.titleEs,
                    descriptionEs: k.descriptionEs,
                    status: 'APROVADO',
                    ...(itemsChanged ? { items: items.map((i) => ({ code: i.sku ?? i.code, quantity: i.quantity })) } : {}),
                  })
                }
              >
                <CheckIcon /> Aprovar
              </Button>
            ) : (
              <Button disabled={publish.isPending} onClick={() => publish.mutate()}>
                {publish.isPending ? <Loader2Icon className="animate-spin" /> : <SendIcon />} Cadastrar agora
              </Button>
            )}
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  )
}

function ItemsEditor({ items, onChange, editable }: { items: Item[]; onChange: (v: Item[]) => void; editable: boolean }) {
  return (
    <div className="divide-y rounded-md border">
      {items.map((i, n) => (
        <div key={i.code} className="flex items-center gap-2 p-2 text-sm">
          <Thumb src={i.image} alt={i.name} />
          <div className="min-w-0 flex-1">
            <p className="line-clamp-2">{i.name}</p>
            <p className="text-xs text-muted-foreground">
              {i.sku ?? i.code} · {i.price !== null ? brl(i.price) : 'sem preço'} · estoque {i.stock ?? '—'}
            </p>
          </div>
          {editable ? (
            <div className="flex items-center gap-1">
              <Button size="icon" variant="ghost" className="size-7" aria-label="Menos" onClick={() => onChange(items.map((x, j) => (j === n ? { ...x, quantity: Math.max(1, x.quantity - 1) } : x)))}>
                <MinusIcon />
              </Button>
              <span className="w-6 text-center tabular-nums">{i.quantity}</span>
              <Button size="icon" variant="ghost" className="size-7" aria-label="Mais" onClick={() => onChange(items.map((x, j) => (j === n ? { ...x, quantity: x.quantity + 1 } : x)))}>
                <PlusIcon />
              </Button>
              <Button size="icon" variant="ghost" className="size-7 text-muted-foreground hover:text-destructive" aria-label="Tirar do kit" onClick={() => onChange(items.filter((_, j) => j !== n))}>
                <Trash2Icon />
              </Button>
            </div>
          ) : (
            <span className="tabular-nums">{i.quantity}×</span>
          )}
        </div>
      ))}
      {!items.length && <p className="p-3 text-sm text-muted-foreground">Nenhuma peça.</p>}
    </div>
  )
}

/** Busca na Magazord (produtos copiados no CRM): SKU, código, nome ou referência. */
function useCatalog(term: string) {
  const [q, setQ] = useState('')
  useEffect(() => {
    const t = setTimeout(() => setQ(term.trim()), 350)
    return () => clearTimeout(t)
  }, [term])
  return useQuery({ queryKey: ['kits', 'catalogo', q], queryFn: () => api.get<CatalogRow[]>(`/kits/catalogo?q=${encodeURIComponent(q)}`), enabled: q.length >= 2, placeholderData: keepPreviousData })
}

function CatalogResults({ term, onPick, picked }: { term: string; onPick: (p: CatalogRow) => void; picked?: Set<string> }) {
  const r = useCatalog(term)
  if (term.trim().length < 2) return <p className="text-sm text-muted-foreground">Digite o SKU, o código de referência ou o nome do produto.</p>
  if (r.isLoading) return <TableSkeleton rows={4} />
  if (!r.data?.length) return <p className="text-sm text-muted-foreground">Nenhum produto ativo da Magazord com esse SKU, referência ou nome.</p>
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      {r.data.map((p) => {
        const on = picked?.has(p.code)
        return (
          <button key={p.code} type="button" onClick={() => onPick(p)} className={cn('flex items-center gap-2 rounded-md border p-2 text-left text-sm hover:border-primary/60', on && 'border-primary bg-primary/5')}>
            <Thumb src={p.image} alt={p.name} />
            <span className="min-w-0 flex-1">
              <span className="line-clamp-2">{p.name}</span>
              <span className="text-xs text-muted-foreground">
                {p.code} · {p.price !== null ? brl(p.price) : 'sem preço'} · estoque {p.stock ?? '—'}
              </span>
            </span>
            {on ? <CheckIcon className="size-4 text-primary" /> : <PlusIcon className="size-4 text-muted-foreground" />}
          </button>
        )
      })}
    </div>
  )
}

function CatalogPicker({ onPick, onClose }: { onPick: (p: CatalogRow) => void; onClose: () => void }) {
  const [term, setTerm] = useState('')
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Adicionar peça</DialogTitle>
        </DialogHeader>
        <Input autoFocus placeholder="SKU, referência ou nome" value={term} onChange={(e) => setTerm(e.target.value)} />
        <CatalogResults term={term} onPick={onPick} />
      </DialogContent>
    </Dialog>
  )
}

/** Montar kit: digita o SKU ou a referência, vai escolhendo os produtos da Magazord e salva o kit (já aprovado). */
function Builder() {
  const qc = useQueryClient()
  const [term, setTerm] = useState('')
  const [items, setItems] = useState<Item[]>([])
  const [name, setName] = useState('')
  const [pct, setPct] = useState('')
  const [stores, setStores] = useState<Store[]>(['MAGAZORD'])
  const tiers = useQuery({ queryKey: ['kits', 'descontos'], queryFn: () => api.get<{ minItems: number; pct: number }[]>('/kits/descontos') })
  const create = useMutation({
    mutationFn: () => api.post<Kit>('/kits', { name, items: items.map((i) => ({ code: i.code, quantity: i.quantity })), discountPct: pct.trim() === '' ? null : Number(pct.replace(',', '.')), stores }),
    onSuccess: (k) => {
      toast.success(`Kit nº ${k.code} criado e aprovado. Monte a capa e confira os textos na aba Aprovados.`)
      setItems([])
      setName('')
      setPct('')
      void qc.invalidateQueries({ queryKey: ['kits'] })
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  const picked = new Set(items.map((i) => i.code))
  const full = items.every((i) => i.price !== null) ? items.reduce((s, i) => s + (i.price ?? 0) * i.quantity, 0) : null
  const tierPct = (tiers.data ?? []).filter((t) => items.length >= t.minItems).reduce((m, t) => Math.max(m, t.pct), 0)
  const usePct = pct.trim() === '' ? tierPct : Number(pct.replace(',', '.')) || 0
  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_24rem]">
      <div className="space-y-3">
        <div className="relative">
          <SearchIcon className="absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input className="pl-8" autoFocus placeholder="Digite o SKU, o código de referência ou o nome do produto" value={term} onChange={(e) => setTerm(e.target.value)} />
        </div>
        <CatalogResults term={term} picked={picked} onPick={(p) => setItems((l) => (l.some((x) => x.code === p.code) ? l.filter((x) => x.code !== p.code) : [...l, { ...p, sku: p.code, quantity: 1 }]))} />
      </div>
      <Card className="h-fit lg:sticky lg:top-4">
        <CardContent className="space-y-3 py-4">
          <p className="font-medium">Kit em montagem</p>
          <Input placeholder="Nome do kit (ex.: Kit de Filtros JCB 3CX)" value={name} maxLength={160} onChange={(e) => setName(e.target.value)} />
          <ItemsEditor items={items} onChange={setItems} editable />
          <div className="flex items-center gap-2 text-sm">
            <Label htmlFor="b-pct" className="shrink-0">
              Desconto (%)
            </Label>
            <Input id="b-pct" className="w-24" inputMode="decimal" placeholder={tierPct ? `${tierPct} (faixa)` : 'nenhum'} value={pct} onChange={(e) => setPct(e.target.value)} />
          </div>
          {full !== null && items.length > 0 && (
            <p className="text-sm">
              <span className="text-muted-foreground line-through">{brl(full)}</span> <span className="font-semibold">{brl(Math.round(full * (1 - usePct / 100) * 100) / 100)}</span>
              {usePct > 0 && <span className="text-muted-foreground"> ({usePct}%)</span>}
            </p>
          )}
          <StoresPicker value={stores} onChange={setStores} />
          <Button className="w-full" disabled={create.isPending || items.length < 2 || !name.trim() || !stores.length} onClick={() => create.mutate()}>
            {create.isPending ? <Loader2Icon className="animate-spin" /> : <CheckIcon />} Criar kit
          </Button>
          <p className="text-xs text-muted-foreground">O kit nasce aprovado. Na aba Aprovados você monta a capa, escreve os textos (ou pede à IA) e ele vai para as lojas escolhidas.</p>
        </CardContent>
      </Card>
    </div>
  )
}

interface PublishCfg {
  marcaId: number | null
  categoriaIds: number[]
  derivacaoId: number | null
  derivacaoItemId: number | null
  derivacaoValor: string
  tabelaPrecoId: number | null
  ativo: boolean
  codePrefix: string
  auto: boolean
}
type Opt = { ok: boolean; error?: string; items: { id: number; name: string }[] }

function PublishPanel() {
  const { can } = useAuth()
  const qc = useQueryClient()
  const panel = useQuery({
    queryKey: ['kits', 'publicacao'],
    queryFn: () =>
      api.get<{
        config: PublishCfg
        totals: { aprovados: number; magazord: Record<string, number>; shopify: Record<string, number> }
        items: (Pick<Kit, 'id' | 'code' | 'name' | 'stores' | 'mzCode' | 'mzStatus' | 'mzError' | 'shopifyStatus' | 'shopifyError' | 'approvedByName'> & {
          mzAt: string | null
          shopifyAt: string | null
          approvedAt: string | null
          mzSteps: string[]
        })[]
      }>('/kits/publicacao'),
    refetchInterval: 30_000,
  })
  const all = useMutation({
    mutationFn: () => api.post<{ done: number; failed: number }>('/kits/publicacao/cadastrar'),
    onSuccess: (r) => {
      toast[r.failed ? 'error' : 'success'](`${r.done} kit(s) cadastrado(s)${r.failed ? `, ${r.failed} com erro` : ''}.`)
      void qc.invalidateQueries({ queryKey: ['kits'] })
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  if (panel.isLoading) return <TableSkeleton rows={6} />
  if (panel.error) return <ErrorState error={panel.error} onRetry={() => panel.refetch()} />
  const t = panel.data!.totals
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <Card>
          <CardContent className="py-3">
            <p className="text-sm text-muted-foreground">Kits aprovados</p>
            <p className="text-2xl font-semibold">{t.aprovados}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="py-3 text-sm">
            <p className="text-muted-foreground">Loja Brasil (Magazord)</p>
            <p>
              <b>{t.magazord.cadastrados}</b> cadastrados · {t.magazord.pendentes} na fila · <span className={cn(t.magazord.erros && 'text-destructive')}>{t.magazord.erros} com erro</span>
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="py-3 text-sm">
            <p className="text-muted-foreground">Internacional (Shopify)</p>
            <p>
              <b>{t.shopify.cadastrados}</b> cadastrados · {t.shopify.pendentes} na fila · <span className={cn(t.shopify.erros && 'text-destructive')}>{t.shopify.erros} com erro</span>
            </p>
          </CardContent>
        </Card>
      </div>
      {can('kits', 'edit') && <PublishConfig cfg={panel.data!.config} />}
      <div className="flex items-center justify-between">
        <p className="font-medium">Cadastrados e na fila</p>
        {can('kits', 'edit') && (
          <Button size="sm" disabled={all.isPending} onClick={() => all.mutate()}>
            {all.isPending ? <Loader2Icon className="animate-spin" /> : <SendIcon />} Cadastrar agora
          </Button>
        )}
      </div>
      <div className="overflow-x-auto rounded-md border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Kit</TableHead>
              <TableHead>Aprovado</TableHead>
              <TableHead>Magazord</TableHead>
              <TableHead>Shopify</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {panel.data!.items.map((r) => (
              <TableRow key={r.id}>
                <TableCell className="text-sm">
                  <span className="font-medium">{r.name}</span>
                  <span className="block text-xs text-muted-foreground">
                    nº {r.code}
                    {r.mzCode ? ` · SKU ${r.mzCode}` : ''}
                  </span>
                </TableCell>
                <TableCell className="text-xs">
                  {r.approvedAt ? formatDateTime(r.approvedAt) : '—'}
                  <span className="block text-muted-foreground">{r.approvedByName}</span>
                </TableCell>
                <TableCell className="text-xs">
                  {!r.stores.includes('MAGAZORD') ? (
                    <span className="text-muted-foreground">não vai</span>
                  ) : (
                    <>
                      <Badge variant="outline" className={STATUS_CLASS[r.mzStatus ?? ''] ?? ''}>
                        {r.mzStatus === 'CADASTRADO' ? 'Cadastrado' : r.mzStatus === 'ERRO' ? 'Erro' : r.mzStatus === 'CADASTRANDO' ? 'Cadastrando' : 'Na fila'}
                      </Badge>
                      {r.mzAt && <span className="block text-muted-foreground">{formatDateTime(r.mzAt)}</span>}
                      {r.mzError && <span className="block max-w-xs text-destructive">{r.mzError}</span>}
                    </>
                  )}
                </TableCell>
                <TableCell className="text-xs">
                  {!r.stores.includes('SHOPIFY') ? (
                    <span className="text-muted-foreground">não vai</span>
                  ) : (
                    <>
                      <Badge variant="outline" className={STATUS_CLASS[r.shopifyStatus ?? ''] ?? ''}>
                        {r.shopifyStatus === 'CADASTRADO' ? 'Cadastrado' : r.shopifyStatus === 'ERRO' ? 'Erro' : 'Na fila'}
                      </Badge>
                      {r.shopifyAt && <span className="block text-muted-foreground">{formatDateTime(r.shopifyAt)}</span>}
                      {r.shopifyError && <span className="block max-w-xs text-destructive">{r.shopifyError}</span>}
                    </>
                  )}
                </TableCell>
              </TableRow>
            ))}
            {!panel.data!.items.length && (
              <TableRow>
                <TableCell colSpan={4} className="text-sm text-muted-foreground">
                  Nenhum kit aprovado ainda.
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>
    </div>
  )
}

function PublishConfig({ cfg }: { cfg: PublishCfg }) {
  const qc = useQueryClient()
  const [c, setC] = useState<PublishCfg>(cfg)
  const [marca, setMarca] = useState('')
  const [categoria, setCategoria] = useState('')
  const [load, setLoad] = useState(false)
  const opts = useQuery({
    queryKey: ['kits', 'mz-opcoes', marca, categoria],
    queryFn: () => api.get<{ marcas: Opt; categorias: Opt; tabelas: Opt; derivacoes: Opt }>(`/kits/publicacao/magazord?marca=${encodeURIComponent(marca)}&categoria=${encodeURIComponent(categoria)}`),
    enabled: load,
  })
  const save = useMutation({
    mutationFn: () => api.put<PublishCfg>('/kits/publicacao/config', { ...c }),
    onSuccess: (n) => {
      setC(n)
      toast.success('Configuração salva.')
      void qc.invalidateQueries({ queryKey: ['kits', 'publicacao'] })
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  const ready = !!(c.marcaId && c.categoriaIds.length && c.derivacaoId && c.tabelaPrecoId)
  const sel = (label: string, o: Opt | undefined, value: number | null, onChange: (v: number | null) => void) => (
    <div className="space-y-1.5">
      <Label>{label}</Label>
      {o && !o.ok ? (
        <p className="text-xs text-destructive">{o.error}</p>
      ) : (
        <select className="h-9 w-full rounded-md border bg-transparent px-2 text-sm" value={value ?? ''} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)} disabled={!o}>
          <option value="">{o ? 'Escolha' : value ? `id ${value}` : 'Carregue as opções'}</option>
          {o?.items.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name} (id {x.id})
            </option>
          ))}
        </select>
      )}
    </div>
  )
  return (
    <Card>
      <CardContent className="space-y-3 py-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="font-medium">Cadastro na Magazord</p>
            <p className="text-sm text-muted-foreground">
              O kit é criado como produto do tipo Kit, com a marca, a categoria, a derivação e a tabela de preço escolhidas aqui. O preço é o automático da Magazord (soma das peças) com o desconto do kit.{' '}
              {ready ? '' : 'Falta configurar para cadastrar.'}
            </p>
          </div>
          <Button size="sm" variant="outline" onClick={() => setLoad(true)} disabled={opts.isFetching}>
            {opts.isFetching ? <Loader2Icon className="animate-spin" /> : <RefreshCwIcon />} Carregar opções da Magazord
          </Button>
        </div>
        {load && (
          <div className="grid gap-2 sm:grid-cols-2">
            <Input placeholder="Filtrar marcas pelo nome" value={marca} onChange={(e) => setMarca(e.target.value)} />
            <Input placeholder="Filtrar categorias pelo nome (ex.: Kit)" value={categoria} onChange={(e) => setCategoria(e.target.value)} />
          </div>
        )}
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {sel('Marca do kit', opts.data?.marcas, c.marcaId, (v) => setC({ ...c, marcaId: v }))}
          {sel('Categoria principal', opts.data?.categorias, c.categoriaIds[0] ?? null, (v) => setC({ ...c, categoriaIds: v ? [v, ...c.categoriaIds.slice(1).filter((x) => x !== v)] : c.categoriaIds.slice(1) }))}
          {sel('Derivação (ex.: Padrão)', opts.data?.derivacoes, c.derivacaoId, (v) => setC({ ...c, derivacaoId: v }))}
          {sel('Tabela de preço', opts.data?.tabelas, c.tabelaPrecoId, (v) => setC({ ...c, tabelaPrecoId: v }))}
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="space-y-1.5">
            <Label htmlFor="c-valor">Valor da derivação</Label>
            <Input id="c-valor" placeholder="Kit" value={c.derivacaoValor} maxLength={60} onChange={(e) => setC({ ...c, derivacaoValor: e.target.value })} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="c-prefixo">Começo do código do kit</Label>
            <Input id="c-prefixo" value={c.codePrefix} maxLength={10} onChange={(e) => setC({ ...c, codePrefix: e.target.value.toUpperCase() })} />
            <p className="text-xs text-muted-foreground">Ex.: {c.codePrefix || 'KIT-'}000123</p>
          </div>
          <div className="space-y-2 pt-6 text-sm">
            <label className="flex items-center gap-2">
              <Switch checked={c.ativo} onCheckedChange={(v) => setC({ ...c, ativo: v })} /> Kit já nasce ativo na loja
            </label>
            <label className="flex items-center gap-2">
              <Switch checked={c.auto} onCheckedChange={(v) => setC({ ...c, auto: v })} /> Cadastrar sozinho os aprovados
            </label>
          </div>
        </div>
        <Button size="sm" disabled={save.isPending} onClick={() => save.mutate()}>
          Salvar configuração
        </Button>
      </CardContent>
    </Card>
  )
}

function Tiers() {
  const { can } = useAuth()
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['kits', 'descontos'], queryFn: () => api.get<{ minItems: number; pct: number }[]>('/kits/descontos') })
  const [rows, setRows] = useState<{ minItems: string; pct: string }[] | null>(null)
  const list = rows ?? (q.data ?? []).map((t) => ({ minItems: String(t.minItems), pct: String(t.pct).replace('.', ',') }))
  const save = useMutation({
    mutationFn: () => api.put('/kits/descontos', { tiers: list.map((r) => ({ minItems: Number(r.minItems), pct: Number(r.pct.replace(',', '.')) })).filter((r) => r.minItems >= 2 && r.pct > 0) }),
    onSuccess: () => {
      setRows(null)
      toast.success('Faixas salvas.')
      void qc.invalidateQueries({ queryKey: ['kits'] })
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  const editable = can('kits', 'edit')
  return (
    <Card className="max-w-xl">
      <CardContent className="space-y-3 py-4">
        <p className="text-sm text-muted-foreground">
          Quanto mais peças diferentes o kit tem, maior o desconto. Vale para os kits sem desconto próprio. Na Magazord vai como desconto do preço automático do kit. As faixas são decisão da empresa: o CRM não sugere percentuais.
        </p>
        {list.map((r, n) => (
          <div key={n} className="flex items-center gap-2 text-sm">
            A partir de
            <Input className="w-16" inputMode="numeric" value={r.minItems} disabled={!editable} onChange={(e) => setRows(list.map((x, j) => (j === n ? { ...x, minItems: e.target.value } : x)))} />
            peças:
            <Input className="w-20" inputMode="decimal" value={r.pct} disabled={!editable} onChange={(e) => setRows(list.map((x, j) => (j === n ? { ...x, pct: e.target.value } : x)))} />%
            {editable && (
              <Button size="icon" variant="ghost" className="size-8" aria-label="Tirar faixa" onClick={() => setRows(list.filter((_, j) => j !== n))}>
                <Trash2Icon />
              </Button>
            )}
          </div>
        ))}
        {!list.length && <p className="text-sm text-muted-foreground">Nenhuma faixa: os kits ficam sem desconto, a não ser o que cada kit tiver.</p>}
        {editable && (
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={() => setRows([...list, { minItems: String((Number(list[list.length - 1]?.minItems) || 1) + 1), pct: '' }])}>
              <PlusIcon /> Faixa
            </Button>
            <Button size="sm" disabled={!rows || save.isPending} onClick={() => save.mutate()}>
              Salvar
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

function Complements() {
  const [term, setTerm] = useState('')
  const [code, setCode] = useState('')
  const r = useQuery({
    queryKey: ['kits', 'compre-junto', code],
    queryFn: () => api.get<{ at: string | null; product: CatalogRow | null; items: (CatalogRow & { times: number })[] }>(`/kits/compre-junto?codigo=${encodeURIComponent(code)}`),
    enabled: !!code,
  })
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">O que mais sai junto com cada peça (pedidos pagos da Magazord nos últimos 2 anos). Serve para o "compre junto" do site e para os vendedores oferecerem no atendimento.</p>
      <div className="relative max-w-xl">
        <SearchIcon className="absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input className="pl-8" placeholder="SKU, referência ou nome da peça" value={term} onChange={(e) => (setTerm(e.target.value), setCode(''))} />
      </div>
      {!code ? (
        <CatalogResults term={term} onPick={(p) => setCode(p.code)} />
      ) : r.isLoading ? (
        <TableSkeleton rows={4} />
      ) : (
        <div className="space-y-2">
          <Button size="sm" variant="ghost" onClick={() => setCode('')}>
            ← Escolher outra peça
          </Button>
          {r.data?.product && (
            <p className="font-medium">
              {r.data.product.name} <span className="text-sm text-muted-foreground">({r.data.product.code})</span>
            </p>
          )}
          {!r.data?.items.length ? (
            <p className="text-sm text-muted-foreground">{r.data?.at ? 'Nenhuma peça saiu junto com esta pelo menos 2 vezes.' : 'Rode a análise das vendas na aba Sugestões.'}</p>
          ) : (
            <div className="grid gap-2 sm:grid-cols-2">
              {r.data.items.map((p) => (
                <div key={p.code} className="flex items-center gap-2 rounded-md border p-2 text-sm">
                  <Thumb src={p.image} alt={p.name} />
                  <span className="min-w-0 flex-1">
                    <span className="line-clamp-2">{p.name}</span>
                    <span className="text-xs text-muted-foreground">
                      {p.code} · {p.price !== null ? brl(p.price) : 'sem preço'} · juntas {p.times}×
                    </span>
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function Lists() {
  const { can } = useAuth()
  const dl = (tipo: string, name: string) => api.download(`/kits/listas/${tipo}`, name).catch((e: unknown) => toast.error(errorMessage(e)))
  return (
    <div className="grid max-w-3xl gap-3 sm:grid-cols-2">
      <Card>
        <CardContent className="space-y-2 py-4 text-sm">
          <p className="font-medium">Kits aprovados</p>
          <p className="text-muted-foreground">Nome, tipo, máquina, peças, preço cheio, desconto, preço do kit, estoque e a situação em cada loja. Para montar campanhas do Google Ads e remarketing dos kits com estoque.</p>
          <Button size="sm" variant="outline" disabled={!can('kits', 'export')} onClick={() => void dl('kits', 'kits-aprovados.csv')}>
            <DownloadIcon /> Baixar (CSV)
          </Button>
        </CardContent>
      </Card>
      <Card>
        <CardContent className="space-y-2 py-4 text-sm">
          <p className="font-medium">Compre junto</p>
          <p className="text-muted-foreground">Cada peça com as que mais saem junto com ela (SKU e vezes). Para o "compre junto" do site, para os vendedores e para listas de remarketing por produto.</p>
          <Button size="sm" variant="outline" disabled={!can('kits', 'export')} onClick={() => void dl('compre-junto', 'compre-junto.csv')}>
            <DownloadIcon /> Baixar (CSV)
          </Button>
        </CardContent>
      </Card>
      <p className="text-xs text-muted-foreground sm:col-span-2">As integrações de anúncios do CRM só leem as contas: as listas são para vocês usarem nas campanhas; o CRM não cria nem altera campanhas.</p>
    </div>
  )
}
