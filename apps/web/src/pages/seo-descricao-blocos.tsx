import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckIcon, LayoutTemplateIcon, Loader2Icon, RotateCcwIcon, SearchIcon, SquareIcon, WandSparklesIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { useConfirm } from '@/components/confirm'
import { Can, EmptyState, ErrorState, formatDateTime, TableSkeleton } from '@/components/page'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Switch } from '@/components/ui/switch'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { api, errorMessage } from '@/lib/api'

type Status = 'PREVIA' | 'GRAVADA' | 'DESFEITA' | 'ERRO'
interface BlocosJob {
  kind: 'previa' | 'gravacao' | 'desfazer'
  total: number
  done: number
  errors: number
  lastError: string | null
  stopping: boolean
}
interface BlocosList {
  total: number
  page: number
  pageSize: number
  stats: { catalog: number; previa: number; gravadas: number; desfeitas: number; erros: number }
  job: BlocosJob | null
  settings: { autoNew: boolean }
  items: { id: string; productCode: string; derivationCode: string; name: string; brand: string | null; status: Status; message: string | null; generatedAt: string; approvedByName: string | null; writtenAt: string | null; undoneAt: string | null; updatedAt: string }[]
}
interface BlocosDetail {
  id: string
  productCode: string
  derivationCode: string
  name: string
  brand: string | null
  status: Status
  message: string | null
  original: string
  html: string
  writtenAt: string | null
  approvedByName: string | null
}

const STATUS: Record<Status, string> = { PREVIA: 'Prévia', GRAVADA: 'Gravada na loja', DESFEITA: 'Desfeita', ERRO: 'Erro' }
const JOB: Record<BlocosJob['kind'], string> = { previa: 'Gerando a prévia', gravacao: 'Gravando na loja', desfazer: 'Voltando a descrição original' }

/** HTML da descrição numa moldura isolada (sem scripts, sem acesso à página do CRM). */
function Preview({ html, title }: { html: string; title: string }) {
  const doc = `<!doctype html><html><head><meta charset="utf-8"><base target="_blank"><style>body{margin:12px;font-family:Arial,sans-serif;font-size:14px;color:#222}img{max-width:100%}</style></head><body>${html || '<p style="color:#888">(sem descrição)</p>'}</body></html>`
  return <iframe title={title} sandbox="" srcDoc={doc} className="h-[70vh] w-full rounded-md border bg-white" />
}

export function DescricaoBlocosTab() {
  const qc = useQueryClient()
  const confirm = useConfirm()
  const [search, setSearch] = useState('')
  const [q, setQ] = useState('')
  const [status, setStatus] = useState<'todos' | Status>('todos')
  const [page, setPage] = useState(1)
  const [selected, setSelected] = useState<string[]>([])
  const [open, setOpen] = useState<string | null>(null)
  const [filter, setFilter] = useState('')
  const [redo, setRedo] = useState(false)
  useEffect(() => {
    const t = setTimeout(() => (setQ(search), setPage(1)), 350)
    return () => clearTimeout(t)
  }, [search])
  const params = new URLSearchParams({ pagina: String(page), ...(q ? { busca: q } : {}), ...(status !== 'todos' ? { status } : {}) })
  const list = useQuery({
    queryKey: ['seo-blocos', params.toString()],
    queryFn: () => api.get<BlocosList>(`/seo-ecommerce/descricao-blocos?${params}`),
    placeholderData: keepPreviousData,
    refetchInterval: (query) => (query.state.data?.job ? 3000 : false),
  })
  const d = list.data
  const job = d?.job
  const refresh = () => void qc.invalidateQueries({ queryKey: ['seo-blocos'] })
  const onDone = (r: { message: string }) => (toast.success(r.message), setSelected([]), refresh())
  const onErr = (err: unknown) => toast.error(errorMessage(err), { duration: 8000 })
  const generate = useMutation({ mutationFn: () => api.post<{ message: string }>('/seo-ecommerce/descricao-blocos/gerar', { busca: filter.trim() || undefined, incluirGravadas: redo }), onSuccess: onDone, onError: onErr })
  const approve = useMutation({ mutationFn: (b: { ids?: string[]; todos?: boolean }) => api.post<{ message: string }>('/seo-ecommerce/descricao-blocos/aprovar', b), onSuccess: onDone, onError: onErr })
  const undo = useMutation({ mutationFn: (b: { ids?: string[]; todos?: boolean }) => api.post<{ message: string }>('/seo-ecommerce/descricao-blocos/desfazer', b), onSuccess: onDone, onError: onErr })
  const stop = useMutation({ mutationFn: () => api.post<{ message: string }>('/seo-ecommerce/descricao-blocos/parar'), onSuccess: onDone, onError: onErr })
  const config = useMutation({ mutationFn: (v: boolean) => api.put<{ message: string }>('/seo-ecommerce/descricao-blocos/config', { aplicarEmNovos: v }), onSuccess: onDone, onError: onErr })
  const items = d?.items ?? []
  const allOn = items.length > 0 && items.every((i) => selected.includes(i.id))
  const busy = !!job || approve.isPending || undo.isPending || generate.isPending
  const selRows = items.filter((i) => selected.includes(i.id))
  const selApprovable = selected.length - selRows.filter((i) => i.status !== 'PREVIA' && i.status !== 'ERRO').length
  const selUndoable = selRows.filter((i) => i.writtenAt && (i.status === 'GRAVADA' || i.status === 'ERRO')).length

  const askApprove = async (b: { ids?: string[]; todos?: boolean }, n: number) => {
    if (await confirm({ title: `Gravar a descrição em blocos de ${n.toLocaleString('pt-BR')} produto(s) na loja?`, description: 'A Descrição Geral de cada produto é trocada na Magazord, um produto por vez. A descrição anterior fica guardada aqui para desfazer. Nome, preço, estoque e subtítulo não mudam.', confirmLabel: `Gravar ${n.toLocaleString('pt-BR')}` })) approve.mutate(b)
  }
  const askUndo = async (b: { ids?: string[]; todos?: boolean }, n: number) => {
    if (await confirm({ title: `Desfazer ${n.toLocaleString('pt-BR')} produto(s)?`, description: 'A descrição original guardada volta para a loja. Produtos cuja descrição foi alterada na loja depois da gravação ficam como estão.', confirmLabel: 'Desfazer' })) undo.mutate(b)
  }

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        Reescreve a Descrição Geral dos produtos da loja no layout padrão (marca, nome, código, part number, foto principal, a descrição atual em "Detalhes do produto" e o aviso para conferir a aplicação), só com os dados do cadastro da Magazord. Primeiro a prévia; só vai para a loja o que você aprovar.
      </p>
      {d && (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {[
            ['Produtos da loja (SKUs)', d.stats.catalog],
            ['Em prévia', d.stats.previa],
            ['Gravadas na loja', d.stats.gravadas],
            ['Com erro', d.stats.erros],
          ].map(([k, v]) => (
            <Card key={k} className="gap-1 px-4 py-3">
              <p className="text-xs text-muted-foreground">{k}</p>
              <p className="text-xl font-semibold tabular-nums">{Number(v).toLocaleString('pt-BR')}</p>
            </Card>
          ))}
        </div>
      )}
      {job && (
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-primary/30 bg-primary/5 p-3 text-sm" role="status">
          <Loader2Icon className="size-4 shrink-0 animate-spin" />
          <span className="flex-1">
            {JOB[job.kind]}: {job.done} de {job.total}
            {job.errors ? ` · ${job.errors} com erro (${job.lastError ?? ''})` : ''}
            {job.stopping ? ' · parando…' : ''}
          </span>
          <div className="h-1.5 w-40 overflow-hidden rounded bg-muted">
            <div className="h-full bg-primary transition-all" style={{ width: `${job.total ? Math.round((job.done / job.total) * 100) : 0}%` }} />
          </div>
          <Can module="seo_ecommerce" action="edit">
            <Button size="sm" variant="outline" onClick={() => stop.mutate()} disabled={job.stopping}>
              <SquareIcon /> Parar
            </Button>
          </Can>
        </div>
      )}
      <Can module="seo_ecommerce" action="edit">
        <Card className="gap-3 p-4">
          <div className="flex flex-wrap items-end gap-2">
            <div className="min-w-60 flex-1 space-y-1">
              <Label htmlFor="blocos-filtro">Gerar prévia de</Label>
              <Input id="blocos-filtro" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Todos os produtos da loja, ou filtre por nome, código ou marca" />
            </div>
            <label className="flex items-center gap-2 pb-2 text-sm">
              <Checkbox checked={redo} onCheckedChange={(v) => setRedo(!!v)} /> Refazer também as já gravadas
            </label>
            <Button onClick={() => generate.mutate()} disabled={busy}>
              {generate.isPending ? <Loader2Icon className="animate-spin" /> : <WandSparklesIcon />} Gerar prévia
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 border-t pt-3 text-sm">
            <label className="flex items-center gap-2">
              <Switch checked={!!d?.settings.autoNew} onCheckedChange={(v) => config.mutate(v)} disabled={!d || config.isPending} />
              Aplicar em produtos novos (só a prévia; gravar continua dependendo da sua aprovação)
            </label>
            <div className="ml-auto flex flex-wrap gap-2">
              <Button size="sm" onClick={() => void askApprove({ todos: true }, d?.stats.previa ?? 0)} disabled={busy || !d?.stats.previa}>
                <CheckIcon /> Aprovar e gravar todas as prévias ({(d?.stats.previa ?? 0).toLocaleString('pt-BR')})
              </Button>
              <Button size="sm" variant="outline" onClick={() => void askUndo({ todos: true }, d?.stats.gravadas ?? 0)} disabled={busy || !d?.stats.gravadas}>
                <RotateCcwIcon /> Desfazer todas
              </Button>
            </div>
          </div>
        </Card>
      </Can>
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-60 flex-1">
          <SearchIcon className="absolute top-2.5 left-2.5 size-4 text-muted-foreground" />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Nome, código ou marca" className="pl-8" aria-label="Buscar na descrição em blocos" />
        </div>
        <Select value={status} onValueChange={(v) => (setStatus(v as typeof status), setPage(1))}>
          <SelectTrigger className="w-48" aria-label="Situação">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="todos">Todas as situações</SelectItem>
            {(Object.keys(STATUS) as Status[]).map((s) => (
              <SelectItem key={s} value={s}>
                {STATUS[s]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {selected.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-md border bg-muted/40 p-2 text-sm">
          <span>{selected.length} selecionado(s)</span>
          <Can module="seo_ecommerce" action="edit">
            <Button size="sm" onClick={() => void askApprove({ ids: selected }, selApprovable)} disabled={busy || !selApprovable}>
              <CheckIcon /> Aprovar e gravar ({selApprovable})
            </Button>
            <Button size="sm" variant="outline" onClick={() => void askUndo({ ids: selected }, selUndoable)} disabled={busy || !selUndoable}>
              <RotateCcwIcon /> Desfazer ({selUndoable})
            </Button>
          </Can>
          <Button size="sm" variant="ghost" onClick={() => setSelected([])}>
            Limpar seleção
          </Button>
        </div>
      )}
      {list.error ? (
        <ErrorState error={list.error} onRetry={() => void list.refetch()} />
      ) : !d ? (
        <TableSkeleton rows={6} />
      ) : !items.length ? (
        <EmptyState icon={LayoutTemplateIcon} title={d.stats.previa + d.stats.gravadas + d.stats.erros + d.stats.desfeitas ? 'Nenhum produto com esses filtros' : 'Nenhuma prévia ainda'} description="Clique em Gerar prévia: o CRM lê cada produto na Magazord e monta a descrição em blocos, sem gravar nada na loja." />
      ) : (
        <Card className="py-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-10 pl-4">
                  <Checkbox checked={allOn} onCheckedChange={(v) => setSelected(v ? [...new Set([...selected, ...items.map((i) => i.id)])] : selected.filter((s) => !items.some((i) => i.id === s)))} aria-label="Selecionar todos da página" />
                </TableHead>
                <TableHead>Produto</TableHead>
                <TableHead>Situação</TableHead>
                <TableHead>Atualizado</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((p) => (
                <TableRow key={p.id} className="cursor-pointer" onClick={() => setOpen(p.id)}>
                  <TableCell className="pl-4" onClick={(e) => e.stopPropagation()}>
                    <Checkbox checked={selected.includes(p.id)} onCheckedChange={(v) => setSelected(v ? [...selected, p.id] : selected.filter((s) => s !== p.id))} aria-label={`Selecionar ${p.name}`} />
                  </TableCell>
                  <TableCell>
                    <span className="line-clamp-1 font-medium">{p.name}</span>
                    <span className="text-xs text-muted-foreground">
                      {p.derivationCode}
                      {p.brand ? ` · ${p.brand}` : ''}
                    </span>
                  </TableCell>
                  <TableCell className="max-w-sm">
                    <Badge variant={p.status === 'ERRO' ? 'destructive' : p.status === 'GRAVADA' ? 'default' : 'secondary'}>{STATUS[p.status]}</Badge>
                    {p.message && <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">{p.message}</p>}
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">{formatDateTime(p.updatedAt)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      )}
      {d && d.total > d.pageSize && (
        <div className="flex items-center justify-end gap-2 text-sm">
          <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            Anterior
          </Button>
          <span>
            Página {page} de {Math.ceil(d.total / d.pageSize)}
          </span>
          <Button size="sm" variant="outline" disabled={page * d.pageSize >= d.total} onClick={() => setPage(page + 1)}>
            Próxima
          </Button>
        </div>
      )}
      {open && <BlocosSheet id={open} busy={busy} onClose={() => setOpen(null)} onApprove={(id) => void askApprove({ ids: [id] }, 1)} onUndo={(id) => void askUndo({ ids: [id] }, 1)} />}
    </div>
  )
}

function BlocosSheet({ id, busy, onClose, onApprove, onUndo }: { id: string; busy: boolean; onClose: () => void; onApprove: (id: string) => void; onUndo: (id: string) => void }) {
  const q = useQuery({ queryKey: ['seo-blocos', 'item', id], queryFn: () => api.get<BlocosDetail>(`/seo-ecommerce/descricao-blocos/${id}`) })
  const r = q.data
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-[min(1400px,96vw)]">
        <SheetHeader>
          <SheetTitle>{r?.name ?? 'Descrição em blocos'}</SheetTitle>
          <SheetDescription>
            {r ? `${r.derivationCode}${r.brand ? ` · ${r.brand}` : ''} · ${STATUS[r.status]}${r.writtenAt ? ` · gravada em ${formatDateTime(r.writtenAt)}${r.approvedByName ? ` por ${r.approvedByName}` : ''}` : ''}` : 'Carregando…'}
          </SheetDescription>
        </SheetHeader>
        <div className="space-y-3 px-4 pb-6">
          {q.error ? (
            <ErrorState error={q.error} onRetry={() => void q.refetch()} />
          ) : !r ? (
            <TableSkeleton rows={4} />
          ) : (
            <>
              {r.message && <p className="rounded-md border bg-muted/40 p-2 text-sm">{r.message}</p>}
              <Can module="seo_ecommerce" action="edit">
                <div className="flex flex-wrap gap-2">
                  {(r.status === 'PREVIA' || r.status === 'ERRO') && (
                    <Button size="sm" onClick={() => onApprove(r.id)} disabled={busy}>
                      <CheckIcon /> Aprovar e gravar
                    </Button>
                  )}
                  {r.writtenAt && (r.status === 'GRAVADA' || r.status === 'ERRO') && (
                    <Button size="sm" variant="outline" onClick={() => onUndo(r.id)} disabled={busy}>
                      <RotateCcwIcon /> Desfazer
                    </Button>
                  )}
                </div>
              </Can>
              <div className="grid gap-3 lg:grid-cols-2">
                <div className="space-y-1">
                  <p className="text-sm font-medium">Antes (descrição original, guardada para desfazer)</p>
                  <Preview html={r.original} title="Descrição antes" />
                </div>
                <div className="space-y-1">
                  <p className="text-sm font-medium">Depois (descrição em blocos)</p>
                  <Preview html={r.html} title="Descrição depois" />
                </div>
              </div>
            </>
          )}
        </div>
      </SheetContent>
    </Sheet>
  )
}
