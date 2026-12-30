import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckIcon, LayoutTemplateIcon, Loader2Icon, RotateCcwIcon, ScanSearchIcon, SearchIcon, SquareIcon, WandSparklesIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { useConfirm } from '@/components/confirm'
import { Can, EmptyState, ErrorState, formatDateTime, TableSkeleton } from '@/components/page'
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
import { api, errorMessage } from '@/lib/api'

type Status = 'PREVIA' | 'GRAVADA' | 'FORA_DO_PADRAO' | 'DESFEITA' | 'ERRO'
interface BlocosJob {
  kind: 'previa' | 'gravacao' | 'desfazer' | 'conferencia'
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
  stats: { catalog: number; previa: number; gravadas: number; foraDoPadrao: number; desfeitas: number; erros: number }
  job: BlocosJob | null
  settings: { autoNew: boolean; regravarForaDoPadrao: boolean }
  conferencia: { startedAt: string | null; finishedAt: string | null; auto: boolean; checked: number; found: number; changed: number; rewritten: number; errors: number; stopped: boolean; hora: number }
  items: { id: string; productCode: string; derivationCode: string; name: string; brand: string | null; status: Status; message: string | null; generatedAt: string; approvedByName: string | null; writtenAt: string | null; undoneAt: string | null; checkedAt: string | null; updatedAt: string }[]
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
  originalAnterior: string | null
  html: string
  writtenAt: string | null
  approvedByName: string | null
}

const STATUS: Record<Status, string> = { PREVIA: 'Prévia', GRAVADA: 'Gravada na loja', FORA_DO_PADRAO: 'Fora do padrão', DESFEITA: 'Desfeita', ERRO: 'Erro' }
const JOB: Record<BlocosJob['kind'], string> = { previa: 'Gerando a prévia', gravacao: 'Gravando na loja', desfazer: 'Voltando a descrição original', conferencia: 'Conferindo na loja os produtos gravados' }
const canApprove = (s: Status) => s === 'PREVIA' || s === 'ERRO' || s === 'FORA_DO_PADRAO'
const badgeVariant = (s: Status) => (s === 'ERRO' || s === 'FORA_DO_PADRAO' ? 'destructive' : s === 'GRAVADA' ? 'default' : 'secondary')

/** HTML da descrição numa moldura isolada (sem scripts, sem acesso à página do CRM). */
function Preview({ html, title }: { html: string; title: string }) {
  const doc = `<!doctype html><html><head><meta charset="utf-8"><base target="_blank"><style>body{margin:12px;font-family:Arial,sans-serif;font-size:14px;color:#222}img{max-width:100%}</style></head><body>${html || '<p style="color:#888">(sem descrição)</p>'}</body></html>`
  return <iframe title={title} sandbox="" srcDoc={doc} className="h-[60vh] w-full rounded-md border bg-white" />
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
  const config = useMutation({ mutationFn: (b: { aplicarEmNovos?: boolean; regravarForaDoPadrao?: boolean }) => api.put<{ message: string }>('/seo-ecommerce/descricao-blocos/config', b), onSuccess: onDone, onError: onErr })
  const check = useMutation({ mutationFn: () => api.post<{ message: string }>('/seo-ecommerce/descricao-blocos/conferir'), onSuccess: onDone, onError: onErr })
  const items = d?.items ?? []
  const allOn = items.length > 0 && items.every((i) => selected.includes(i.id))
  const busy = !!job || approve.isPending || undo.isPending || generate.isPending || check.isPending
  const toApprove = (d?.stats.previa ?? 0) + (d?.stats.foraDoPadrao ?? 0)
  const conf = d?.conferencia
  const selRows = items.filter((i) => selected.includes(i.id))
  const selApprovable = selected.length - selRows.filter((i) => !canApprove(i.status)).length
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
        <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
          {(
            [
              ['Produtos da loja (SKUs)', d.stats.catalog, null],
              ['Em prévia', d.stats.previa, 'PREVIA'],
              ['Gravadas na loja', d.stats.gravadas, 'GRAVADA'],
              ['Fora do padrão', d.stats.foraDoPadrao, 'FORA_DO_PADRAO'],
              ['Com erro', d.stats.erros, 'ERRO'],
            ] as const
          ).map(([k, v, st]) => (
            <Card key={k} className={`gap-1 px-4 py-3 ${st ? 'cursor-pointer hover:bg-muted/40' : ''} ${st === 'FORA_DO_PADRAO' && v ? 'border-destructive/50' : ''}`} onClick={st ? () => (setStatus(st), setPage(1)) : undefined}>
              <p className="text-xs text-muted-foreground">{k}</p>
              <p className={`text-xl font-semibold tabular-nums ${st === 'FORA_DO_PADRAO' && v ? 'text-destructive' : ''}`}>{Number(v).toLocaleString('pt-BR')}</p>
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
              <Switch checked={!!d?.settings.autoNew} onCheckedChange={(v) => config.mutate({ aplicarEmNovos: v })} disabled={!d || config.isPending} />
              Aplicar em produtos novos (só a prévia; gravar continua dependendo da sua aprovação)
            </label>
            <div className="ml-auto flex flex-wrap gap-2">
              <Button size="sm" onClick={() => void askApprove({ todos: true }, toApprove)} disabled={busy || !toApprove}>
                <CheckIcon /> Aprovar e gravar todas as prévias ({toApprove.toLocaleString('pt-BR')})
              </Button>
              <Button size="sm" variant="outline" onClick={() => void askUndo({ todos: true }, d?.stats.gravadas ?? 0)} disabled={busy || !d?.stats.gravadas}>
                <RotateCcwIcon /> Desfazer todas
              </Button>
            </div>
          </div>
        </Card>
      </Can>
      {d && (
        <Card className="gap-3 p-4">
          <div className="flex flex-wrap items-start gap-3">
            <div className="min-w-60 flex-1 space-y-1">
              <p className="text-sm font-medium">Conferência diária</p>
              <p className="text-xs text-muted-foreground">
                Todo dia, a partir das {String(conf?.hora ?? 3).padStart(2, '0')}h, o CRM relê na loja os produtos gravados em blocos. Se a descrição foi trocada fora do CRM (por exemplo, pelo Tcar), o produto fica como "Fora do padrão": a descrição nova vira a original, a anterior fica guardada e a nova prévia em blocos já fica pronta para aprovar.
              </p>
              <p className="text-xs">
                {conf?.startedAt
                  ? conf.finishedAt
                    ? `Última conferência (${conf.auto ? 'automática' : 'pelo botão'}): ${formatDateTime(conf.finishedAt)} · ${conf.checked.toLocaleString('pt-BR')} conferido(s) · ${conf.found.toLocaleString('pt-BR')} fora do padrão${conf.changed ? ` · ${conf.changed} alterado(s) dentro dos blocos` : ''}${conf.rewritten ? ` · ${conf.rewritten} regravado(s)` : ''}${conf.errors ? ` · ${conf.errors} com erro` : ''}${conf.stopped ? ' · parada antes do fim' : ''}`
                    : `Conferência começou em ${formatDateTime(conf.startedAt)}.`
                  : 'Nenhuma conferência feita ainda.'}
              </p>
            </div>
            <Can module="seo_ecommerce" action="edit">
              <Button size="sm" variant="outline" onClick={() => check.mutate()} disabled={busy || !d.stats.gravadas}>
                {check.isPending ? <Loader2Icon className="animate-spin" /> : <ScanSearchIcon />} Conferir agora
              </Button>
            </Can>
          </div>
          <Can module="seo_ecommerce" action="edit">
            <label className="flex items-start gap-2 border-t pt-3 text-sm">
              <Switch className="mt-0.5" checked={!!d.settings.regravarForaDoPadrao} onCheckedChange={(v) => config.mutate({ regravarForaDoPadrao: v })} disabled={config.isPending} />
              <span>
                Regravar sozinho os que saírem do padrão
                <span className="block text-xs text-muted-foreground">Desligado: os produtos fora do padrão esperam a sua aprovação. Ligado: a conferência grava na loja a nova descrição em blocos logo depois de encontrar (a descrição trocada fica guardada).</span>
              </span>
            </label>
          </Can>
        </Card>
      )}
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
        <EmptyState icon={LayoutTemplateIcon} title={d.stats.previa + d.stats.gravadas + d.stats.foraDoPadrao + d.stats.erros + d.stats.desfeitas ? 'Nenhum produto com esses filtros' : 'Nenhuma prévia ainda'} description="Clique em Gerar prévia: o CRM lê cada produto na Magazord e monta a descrição em blocos, sem gravar nada na loja." />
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
                    <Badge variant={badgeVariant(p.status)}>{STATUS[p.status]}</Badge>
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
      {open && <BlocosDialog id={open} busy={busy} onClose={() => setOpen(null)} onApprove={(id) => void askApprove({ ids: [id] }, 1)} onUndo={(id) => void askUndo({ ids: [id] }, 1)} />}
    </div>
  )
}

function BlocosDialog({ id, busy, onClose, onApprove, onUndo }: { id: string; busy: boolean; onClose: () => void; onApprove: (id: string) => void; onUndo: (id: string) => void }) {
  const q = useQuery({ queryKey: ['seo-blocos', 'item', id], queryFn: () => api.get<BlocosDetail>(`/seo-ecommerce/descricao-blocos/${id}`), refetchInterval: busy ? 3000 : false })
  const r = q.data
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[94vh] flex-col gap-3 sm:max-w-[min(1400px,96vw)]">
        <DialogHeader>
          <DialogTitle className="pr-8">{r?.name ?? 'Descrição em blocos'}</DialogTitle>
          <DialogDescription>
            {r ? `${r.derivationCode}${r.brand ? ` · ${r.brand}` : ''} · ${STATUS[r.status]}${r.writtenAt ? ` · gravada em ${formatDateTime(r.writtenAt)}${r.approvedByName ? ` por ${r.approvedByName}` : ''}` : ''}` : 'Carregando…'}
          </DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto">
          {q.error ? (
            <ErrorState error={q.error} onRetry={() => void q.refetch()} />
          ) : !r ? (
            <TableSkeleton rows={4} />
          ) : (
            <>
              {r.message && <p className={`rounded-md border p-2 text-sm ${r.status === 'FORA_DO_PADRAO' ? 'border-destructive/40 bg-destructive/5' : 'bg-muted/40'}`}>{r.message}</p>}
              <div className="grid gap-3 lg:grid-cols-2">
                <div className="space-y-1">
                  <p className="text-sm font-medium">{r.status === 'FORA_DO_PADRAO' ? 'Antes (descrição que está na loja agora, trocada fora do CRM)' : 'Antes (descrição original, guardada para desfazer)'}</p>
                  <Preview html={r.original} title="Descrição antes" />
                </div>
                <div className="space-y-1">
                  <p className="text-sm font-medium">Depois (descrição em blocos)</p>
                  <Preview html={r.html} title="Descrição depois" />
                </div>
              </div>
              {r.originalAnterior !== null && (
                <details className="rounded-md border p-2">
                  <summary className="cursor-pointer text-sm font-medium">Descrição original anterior (guardada quando a loja trocou a descrição)</summary>
                  <div className="pt-2">
                    <Preview html={r.originalAnterior} title="Descrição original anterior" />
                  </div>
                </details>
              )}
            </>
          )}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Fechar
          </Button>
          {r && (
            <Can module="seo_ecommerce" action="edit">
              {r.writtenAt && (r.status === 'GRAVADA' || r.status === 'ERRO') && (
                <Button variant="outline" onClick={() => onUndo(r.id)} disabled={busy}>
                  <RotateCcwIcon /> Desfazer
                </Button>
              )}
              {canApprove(r.status) && (
                <Button onClick={() => onApprove(r.id)} disabled={busy}>
                  <CheckIcon /> Aprovar e gravar
                </Button>
              )}
            </Can>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
