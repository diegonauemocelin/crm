import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ExternalLinkIcon, LinkIcon, Loader2Icon, PlusIcon, RefreshCwIcon, ShieldAlertIcon, Trash2Icon } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { toast } from 'sonner'
import { useConfirm } from '@/components/confirm'
import { EmptyState, ErrorState, formatDateTime, PageHeader, RequirePermission, TableSkeleton } from '@/components/page'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Textarea } from '@/components/ui/textarea'
import { api, errorMessage } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { usePageTitle } from '@/lib/page-title'
import { cn } from '@/lib/utils'

interface Site {
  id: string
  name: string
  site: string
  platform: 'WOOCOMMERCE' | 'SITEMAP' | 'BLOQUEADO'
  platformName: string | null
  productUrls: number
  itemsRead: number
  items: number
  lastSyncAt: string | null
  lastError: string | null
  syncing: boolean
}
interface Item {
  id: string
  url: string
  name: string | null
  sku: string | null
  codes: string[]
  price: number | null
  previousPrice: number | null
  inStock: boolean | null
  followed: boolean
  linked: boolean
  store: string
  own: { sku: string; name: string; price: number | null; url: string | null; stock: number | null } | null
  diff: number | null
}

const brl = (v: number | null) => (v == null ? '—' : v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }))
const pct = (v: number) => `${v > 0 ? '+' : ''}${(v * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`
const HOW: Record<Site['platform'], string> = {
  WOOCOMMERCE: 'vitrine aberta: catálogo inteiro todo dia',
  SITEMAP: 'mapa do site + páginas de produto',
  BLOQUEADO: 'o site bloqueia a leitura automática',
}

/** Loja Virtual › Concorrentes: sites de outras lojas e o preço dos produtos deles comparado com os da loja. */
export function ConcorrentesEcommercePage() {
  usePageTitle('Concorrentes do e-commerce')
  return (
    <RequirePermission module="concorrentes_ecommerce">
      <Concorrentes />
    </RequirePermission>
  )
}

function Concorrentes() {
  const qc = useQueryClient()
  const { can } = useAuth()
  const edit = can('concorrentes_ecommerce', 'edit')
  const del = can('concorrentes_ecommerce', 'delete')
  const confirm = useConfirm()
  const [site, setSite] = useState('')
  const q = useQuery({ queryKey: ['concorrentes-ecommerce'], queryFn: () => api.get<{ competitors: Site[] }>('/ecommerce/concorrentes'), refetchInterval: (x) => (x.state.data?.competitors.some((c) => c.syncing) ? 10_000 : false) })
  const refresh = () => qc.invalidateQueries({ queryKey: ['concorrentes-ecommerce'] })
  const add = useMutation({
    mutationFn: () => api.post<Site>('/ecommerce/concorrentes', { site }),
    onSuccess: (c) => {
      setSite('')
      void refresh()
      toast.success(c.platform === 'BLOQUEADO' ? `${c.name} incluído, mas o site bloqueia a leitura automática.` : `${c.name} incluído: lendo os produtos (pode levar alguns minutos).`)
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  const sync = useMutation({
    mutationFn: (id: string) => api.post<{ started: boolean; platform: Site['platform'] }>(`/ecommerce/concorrentes/${id}/atualizar`, {}),
    onSuccess: (r) => {
      void refresh()
      if (r.platform === 'BLOQUEADO') toast.error('O site continua bloqueando a leitura automática.')
      else toast.success('Lendo o site de novo.')
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  const remove = useMutation({ mutationFn: (id: string) => api.delete(`/ecommerce/concorrentes/${id}`), onSuccess: () => void refresh(), onError: (e) => toast.error(errorMessage(e)) })
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (site.trim()) add.mutate()
  }
  const sites = q.data?.competitors ?? []
  return (
    <div className="space-y-4">
      <PageHeader title="Concorrentes do e-commerce" description="Sites de outras lojas e o preço dos produtos deles, comparado com os da sua loja pelo código de referência. O CRM só lê o que o site publica e o robots.txt permite; site que bloqueia não é forçado." />
      {edit && (
        <Card>
          <CardContent className="pt-6">
            <form onSubmit={submit} className="flex flex-wrap items-end gap-2">
              <div className="min-w-64 flex-1 space-y-1.5">
                <Label htmlFor="ce-site">Site do concorrente</Label>
                <Input id="ce-site" placeholder="https://loja-concorrente.com.br" value={site} onChange={(e) => setSite(e.target.value)} />
              </div>
              <Button type="submit" disabled={add.isPending || !site.trim()}>
                {add.isPending ? <Loader2Icon className="animate-spin" aria-hidden /> : <PlusIcon aria-hidden />} Incluir site
              </Button>
            </form>
          </CardContent>
        </Card>
      )}
      {q.isLoading ? (
        <TableSkeleton rows={3} />
      ) : q.error ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : !sites.length ? (
        <EmptyState title="Nenhum concorrente" description="Inclua o site de uma loja concorrente para começar a comparar preços." />
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {sites.map((c) => (
            <Card key={c.id} className="gap-2 p-4">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate font-semibold">{c.name}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {c.site.replace('https://', '')}
                    {c.platformName ? ` · ${c.platformName}` : ''}
                  </p>
                </div>
                <div className="flex shrink-0 gap-1">
                  <Button asChild size="icon" variant="ghost" aria-label="Abrir o site">
                    <a href={c.site} target="_blank" rel="noopener noreferrer">
                      <ExternalLinkIcon aria-hidden />
                    </a>
                  </Button>
                  {edit && (
                    <Button size="icon" variant="ghost" aria-label={c.platform === 'BLOQUEADO' ? 'Tentar de novo' : 'Ler de novo'} disabled={c.syncing || sync.isPending} onClick={() => sync.mutate(c.id)}>
                      <RefreshCwIcon className={cn(c.syncing && 'animate-spin')} aria-hidden />
                    </Button>
                  )}
                  {del && (
                    <Button size="icon" variant="ghost" aria-label="Tirar da lista" onClick={async () => (await confirm({ title: `Tirar ${c.name} da lista?`, description: 'Os produtos e preços lidos deste site são apagados.', confirmLabel: 'Tirar' })) && remove.mutate(c.id)}>
                      <Trash2Icon aria-hidden />
                    </Button>
                  )}
                </div>
              </div>
              <p className={cn('flex items-center gap-1 text-xs', c.platform === 'BLOQUEADO' ? 'text-destructive' : 'text-muted-foreground')}>
                {c.platform === 'BLOQUEADO' && <ShieldAlertIcon className="size-3.5" aria-hidden />}
                {HOW[c.platform]}
              </p>
              <p className="text-sm">
                {c.syncing ? (
                  <span className="flex items-center gap-1.5 text-muted-foreground">
                    <Loader2Icon className="size-3.5 animate-spin" aria-hidden /> Lendo…
                  </span>
                ) : (
                  <>
                    <b>{c.items.toLocaleString('pt-BR')}</b> produto(s) com preço{c.productUrls ? ` · ${c.productUrls.toLocaleString('pt-BR')} no site` : ''}
                  </>
                )}
              </p>
              {c.lastSyncAt && <p className="text-xs text-muted-foreground">Lido em {formatDateTime(c.lastSyncAt)}</p>}
              {c.lastError && <p className="text-xs text-destructive">{c.lastError}</p>}
            </Card>
          ))}
        </div>
      )}
      {sites.length > 0 && <Produtos sites={sites} edit={edit} />}
    </div>
  )
}

function Produtos({ sites, edit }: { sites: Site[]; edit: boolean }) {
  const qc = useQueryClient()
  const [busca, setBusca] = useState('')
  const [loja, setLoja] = useState('')
  const [onlyFollowed, setOnlyFollowed] = useState(false)
  const [onlyMatched, setOnlyMatched] = useState(true)
  const [inStock, setInStock] = useState(true)
  const [page, setPage] = useState(1)
  const [links, setLinks] = useState('')
  const [linking, setLinking] = useState<{ id: string; sku: string } | null>(null)
  const qs = new URLSearchParams({ pagina: String(page) })
  if (busca.trim()) qs.set('busca', busca.trim())
  if (loja) qs.set('loja', loja)
  if (onlyFollowed) qs.set('acompanhados', 'true')
  if (onlyMatched) qs.set('comparados', 'true')
  if (inStock) qs.set('estoque', 'true')
  const list = useQuery({ queryKey: ['concorrentes-ecommerce', 'produtos', qs.toString()], queryFn: () => api.get<{ total: number; items: Item[] }>(`/ecommerce/concorrentes/produtos?${qs}`) })
  const invalidate = () => qc.invalidateQueries({ queryKey: ['concorrentes-ecommerce'] })
  const paste = useMutation({
    mutationFn: () => api.post<{ added: number; failed: { url: string; reason: string }[] }>('/ecommerce/concorrentes/produtos', { links }),
    onSuccess: (r) => {
      setLinks('')
      void invalidate()
      if (r.added) toast.success(`${r.added} produto(s) acompanhado(s).`)
      if (r.failed.length) toast.error(`${r.failed.length} link(s) não entraram: ${r.failed.slice(0, 3).map((f) => f.reason).join('; ')}${r.failed.length > 3 ? '…' : ''}`)
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  const follow = useMutation({ mutationFn: (v: { id: string; on: boolean }) => api.put(`/ecommerce/concorrentes/produtos/${v.id}/acompanhar`, { ativo: v.on }), onSuccess: () => void invalidate(), onError: (e) => toast.error(errorMessage(e)) })
  const link = useMutation({
    mutationFn: (v: { id: string; sku: string | null }) => api.put(`/ecommerce/concorrentes/produtos/${v.id}/ligar`, { sku: v.sku }),
    onSuccess: () => (setLinking(null), void invalidate()),
    onError: (e) => toast.error(errorMessage(e)),
  })
  const items = list.data?.items ?? []
  const pages = Math.max(1, Math.ceil((list.data?.total ?? 0) / 100))
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Produtos dos concorrentes</CardTitle>
        <CardDescription>Comparados com a sua loja pelo código de referência (SKU, código no nome e referências da Magazord). Diferença negativa: o concorrente vende mais barato. Quando o código não bate, ligue à mão pelo SKU da sua loja.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {edit && (
          <div className="space-y-2">
            <Label htmlFor="ce-links">Acompanhar produtos pelo link (um por linha; o site precisa estar na lista)</Label>
            <Textarea id="ce-links" rows={2} value={links} onChange={(e) => setLinks(e.target.value)} placeholder="https://loja-concorrente.com.br/produto/…" />
            <Button type="button" size="sm" disabled={paste.isPending || links.trim().length < 8} onClick={() => paste.mutate()}>
              {paste.isPending ? <Loader2Icon className="animate-spin" aria-hidden /> : <PlusIcon aria-hidden />} Acompanhar
            </Button>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-3 border-t pt-3">
          <Input className="max-w-xs" placeholder="Código de referência, nome ou SKU" value={busca} onChange={(e) => (setBusca(e.target.value), setPage(1))} aria-label="Buscar produto do concorrente" />
          <select className="h-9 rounded-md border bg-background px-2 text-sm" value={loja} onChange={(e) => (setLoja(e.target.value), setPage(1))} aria-label="Site do concorrente">
            <option value="">Todos os sites</option>
            {sites.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
          <label className="flex items-center gap-2 text-sm">
            <Switch checked={onlyMatched} onCheckedChange={(v) => (setOnlyMatched(v), setPage(1))} /> Só os que batem com os meus
          </label>
          <label className="flex items-center gap-2 text-sm">
            <Switch checked={inStock} onCheckedChange={(v) => (setInStock(v), setPage(1))} /> Só com estoque (dele e meu)
          </label>
          <label className="flex items-center gap-2 text-sm">
            <Switch checked={onlyFollowed} onCheckedChange={(v) => (setOnlyFollowed(v), setPage(1))} /> Só os acompanhados
          </label>
          <span className="ml-auto text-sm text-muted-foreground">{(list.data?.total ?? 0).toLocaleString('pt-BR')} produto(s)</span>
        </div>
        {list.isLoading ? (
          <TableSkeleton rows={4} />
        ) : list.error ? (
          <ErrorState error={list.error} onRetry={() => list.refetch()} />
        ) : !items.length ? (
          <p className="py-6 text-center text-sm text-muted-foreground">{onlyMatched ? 'Nenhum produto dos concorrentes com o mesmo código dos seus (ainda). Desligue "Só os que batem" para ver todos os lidos.' : 'Nenhum produto lido ainda. Os sites recém-incluídos levam alguns minutos.'}</p>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Produto do concorrente</TableHead>
                  <TableHead>Seu produto</TableHead>
                  <TableHead className="text-right">Seu preço</TableHead>
                  <TableHead className="text-right">Preço dele</TableHead>
                  <TableHead className="text-right">Diferença</TableHead>
                  <TableHead className="text-center">Acompanhar</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((it) => (
                  <TableRow key={it.id}>
                    <TableCell className="max-w-96 whitespace-normal">
                      <a href={it.url} target="_blank" rel="noopener noreferrer" className="line-clamp-2 font-medium hover:underline" title={it.name ?? it.url}>
                        {it.name ?? it.url}
                      </a>
                      <p className="text-xs text-muted-foreground">
                        {it.store}
                        {it.sku ? ` · SKU ${it.sku}` : ''}
                        {it.inStock === false ? ' · sem estoque' : ''}
                      </p>
                    </TableCell>
                    <TableCell className="max-w-72 whitespace-normal text-sm">
                      {linking?.id === it.id ? (
                        <form
                          className="flex gap-1"
                          onSubmit={(e) => {
                            e.preventDefault()
                            link.mutate({ id: it.id, sku: linking.sku.trim() || null })
                          }}
                        >
                          <Input className="h-8 w-32" autoFocus placeholder="SKU da loja" value={linking.sku} onChange={(e) => setLinking({ id: it.id, sku: e.target.value })} />
                          <Button size="sm" type="submit" disabled={link.isPending}>
                            Ligar
                          </Button>
                          <Button size="sm" type="button" variant="ghost" onClick={() => setLinking(null)}>
                            Cancelar
                          </Button>
                        </form>
                      ) : it.own ? (
                        <>
                          <span className="line-clamp-2" title={it.own.name}>{it.own.name}</span>
                          <span className="text-xs text-muted-foreground">
                            SKU {it.own.sku}
                            {it.own.stock != null ? ` · estoque ${it.own.stock}` : ''}
                            {it.linked ? ' · ligado à mão' : ''}
                          </span>
                          {edit && (
                            <span className="flex gap-1">
                              <Button size="sm" variant="link" className="h-6 px-0 text-xs" onClick={() => setLinking({ id: it.id, sku: '' })}>
                                Trocar
                              </Button>
                              {it.linked && (
                                <Button size="sm" variant="link" className="h-6 px-0 text-xs" disabled={link.isPending} onClick={() => link.mutate({ id: it.id, sku: null })}>
                                  · Desfazer
                                </Button>
                              )}
                            </span>
                          )}
                        </>
                      ) : edit ? (
                        <Button size="sm" variant="ghost" onClick={() => setLinking({ id: it.id, sku: '' })}>
                          <LinkIcon aria-hidden /> Ligar ao meu
                        </Button>
                      ) : (
                        '—'
                      )}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{brl(it.own?.price ?? null)}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {brl(it.price)}
                      {it.previousPrice != null && it.price != null && it.previousPrice !== it.price && <span className={cn('block text-xs', it.price < it.previousPrice ? 'text-destructive' : 'text-muted-foreground')}>antes {brl(it.previousPrice)}</span>}
                    </TableCell>
                    <TableCell className="text-right">{it.diff == null ? '—' : <Badge variant="outline" className={cn(it.diff < 0 ? 'border-destructive/50 text-destructive' : 'border-emerald-500/50 text-emerald-700 dark:text-emerald-300')}>{pct(it.diff)}</Badge>}</TableCell>
                    <TableCell className="text-center">
                      <Switch checked={it.followed} disabled={!edit || follow.isPending} onCheckedChange={(on) => follow.mutate({ id: it.id, on })} aria-label="Acompanhar" />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
        {pages > 1 && (
          <div className="flex items-center justify-end gap-2 text-sm">
            <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>
              Anterior
            </Button>
            {page} / {pages}
            <Button size="sm" variant="outline" disabled={page >= pages} onClick={() => setPage(page + 1)}>
              Próxima
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
