import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangleIcon, CalendarRangeIcon, EllipsisVerticalIcon, FilePlus2Icon, Loader2Icon, PackageIcon, PlusIcon, PowerIcon, PowerOffIcon, SearchIcon, TableIcon, Trash2Icon, UploadIcon } from 'lucide-react'
import { type FormEvent, useEffect, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import { toast } from 'sonner'
import { useConfirm } from '@/components/confirm'
import { ComponentsTab } from '@/components/fretes/componentes'
import { FilialSwitch } from '@/components/fretes/filial-switch'
import { ImportsTab } from '@/components/fretes/importar'
import { CitiesPanel } from '@/pages/fretes/cidades'
import { RulesTab } from '@/components/fretes/regras'
import { MultiSelect } from '@/components/multi-select'
import { Can, EmptyState, ErrorState, PageHeader, RequirePermission, TableSkeleton } from '@/components/page'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { api, errorMessage } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { dateTime, dayBr } from '@/lib/format'
import { fmtNum, KIND_LABEL, LOAD_LABEL, parseBr, PERSON_LABEL, STATUS_LABEL, USAGE_LABEL, useActiveUnit, useFreightContext, VALIDITY, VERSION_STATUS } from '@/lib/fretes'
import { cn } from '@/lib/utils'
import { CarrierPicker, carrierParam } from '@/components/fretes/check-picker'
import { TableCheckControl, useCheckedTables } from '@/components/fretes/tabela-conferida'

export interface FreightTable {
  id: string
  carrier: { id: string; name: string; cnpj: string; active: boolean }
  name: string
  quoteName: string | null
  kind: string
  status: string
  modal: string
  validFrom: string
  validTo: string
  validity: { state: 'VIGENTE' | 'VENCIDA' | 'FUTURA'; days: number }
  unitIds: string[]
  goodsTypes: string[]
  personType: string
  usage: string
  weightMin: number | null
  weightMax: number | null
  weightPerVolume?: boolean
  redispatch?: boolean
  valueMin: number | null
  valueMax: number | null
  loadType: string
  dispatchDays: number | null
  serviceCode: string | null
  partner: string | null
  notes: string | null
  publishedVersionId: string | null
  createdAt: string
  updatedAt: string
}
export interface VersionRow {
  id: string
  number: number
  status: string
  source: string
  note: string | null
  rulesCount: number
  createdByName: string | null
  createdAt: string
  publishedAt: string | null
  publishedByName: string | null
  /** Correção: vale na conciliação dos CT-es desde esta data. */
  ctesFrom?: string | null
  /** Cópia das regras da versão anterior em andamento (em segundo plano). */
  copying?: { done: number; total: number | null } | null
}
type TableDetail = FreightTable & { versions: VersionRow[] }
type TableListRow = FreightTable & { published: { id: string; number: number; rulesCount: number } | null; draft: { number: number } | null }

export function FretesTabelasPage() {
  return (
    <RequirePermission module="fretes_tabelas">
      <TableList />
    </RequirePermission>
  )
}

function TableList() {
  const active = useActiveUnit()
  const checked = useCheckedTables()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const [search, setSearch] = useState(params.get('busca') ?? '')
  const validity = params.get('vigencia') ?? '__all__'
  const status = params.get('situacao') ?? '__all__'
  const carrier = params.get('transportadora') ?? '__all__'
  const qs = new URLSearchParams()
  if (params.get('busca')) qs.set('busca', params.get('busca')!)
  if (validity !== '__all__') qs.set('vigencia', validity)
  if (status !== '__all__') qs.set('situacao', status)
  if (carrier !== '__all__') qs.set('transportadora', carrier)
  if (active.unitId) qs.set('filial', active.unitId)
  const list = useQuery({ queryKey: ['fretes', 'tabelas', qs.toString()], queryFn: () => api.get<TableListRow[]>(`/fretes/tabelas?${qs}`), enabled: !!active.ctx.data })
  const set = (k: string, v: string) => {
    const p = new URLSearchParams(params)
    if (v === '__all__' || !v) p.delete(k)
    else p.set(k, v)
    setParams(p, { replace: true })
  }
  const units = active.ctx.data?.units ?? []
  const { can, me } = useAuth()
  const editable = can('fretes_tabelas', 'edit')
  const admin = !!me?.role.isSystem
  const qc = useQueryClient()
  const confirm = useConfirm()
  const [selected, setSelected] = useState<Set<string>>(new Set())
  /** Tabelas da janela de vigência: as marcadas ou a de uma linha. */
  const [validityIds, setValidityIds] = useState<string[] | null>(null)
  const [goodsIds, setGoodsIds] = useState<string[] | null>(null)
  const done = () => {
    setSelected(new Set())
    void qc.invalidateQueries({ queryKey: ['fretes', 'tabelas'] })
  }
  const setStatus = useMutation({
    mutationFn: (v: { ids: string[]; status: 'ATIVA' | 'INATIVA' }) => api.post<{ updated: number; skipped: string[] }>('/fretes/tabelas/situacao', v),
    onSuccess: (r, v) => {
      toast.success(`${r.updated} tabela(s) ${v.status === 'ATIVA' ? 'ativada(s)' : 'inativada(s)'}.`)
      if (r.skipped.length) toast.warning(`Sem versão publicada, não dá para ativar: ${r.skipped.join(', ')}. Publique uma versão com regras antes.`)
      done()
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  const remove = useMutation({
    mutationFn: (ids: string[]) => api.post<{ removed: number }>('/fretes/tabelas/excluir', { ids }),
    onSuccess: (r) => {
      toast.success(`${r.removed} tabela(s) excluída(s).`)
      done()
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  const askRemove = async (ids: string[]) => {
    const names = (list.data ?? []).filter((t) => ids.includes(t.id)).map((t) => t.name)
    if (await confirm({ title: `Excluir ${ids.length} tabela(s)?`, description: `${names.slice(0, 5).join(', ')}${names.length > 5 ? '…' : ''}. Apaga as versões e as regras de frete. Cotações e CT-es já conferidos continuam guardados. Não dá para desfazer.`, confirmLabel: 'Excluir' })) remove.mutate(ids)
  }
  const busy = setStatus.isPending || remove.isPending
  const rows = list.data ?? []
  const allOn = rows.length > 0 && rows.every((t) => selected.has(t.id))
  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })
  return (
    <div className="space-y-4">
      <PageHeader
        title="Tabelas de frete"
        description="Tabelas negociadas com cada transportadora. Os valores ficam em versões: a publicada calcula; alterar cria uma nova versão e as anteriores ficam guardadas."
        actions={
          <>
            <FilialSwitch active={active} />
            {editable && !selected.size && (
              <Button variant="outline" disabled title="Marque as tabelas na lista">
                <CalendarRangeIcon aria-hidden /> Alterar vigência
              </Button>
            )}
            <Can module="fretes_tabelas" action="create">
              <Button asChild>
                <Link to="/fretes/tabelas/nova">
                  <PlusIcon aria-hidden /> Nova tabela
                </Link>
              </Button>
            </Can>
          </>
        }
      />
      <form
        className="flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          set('busca', search.trim())
        }}
      >
        <div className="relative min-w-60 flex-1">
          <SearchIcon className="absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input className="pl-8" placeholder="Nome, transportadora ou código de serviço" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <Select value={validity} onValueChange={(v) => set('vigencia', v)}>
          <SelectTrigger className="w-44" aria-label="Vigência">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="__all__">Qualquer vigência</SelectItem>
            <SelectItem value="VIGENTE">Vigentes</SelectItem>
            <SelectItem value="A_VENCER">Vencem em 30 dias</SelectItem>
            <SelectItem value="VENCIDA">Vencidas</SelectItem>
          </SelectContent>
        </Select>
        <Select value={status} onValueChange={(v) => set('situacao', v)}>
          <SelectTrigger className="w-40" aria-label="Situação">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="__all__">Toda situação</SelectItem>
            {Object.entries(STATUS_LABEL).map(([k, v]) => (
              <SelectItem key={k} value={k}>
                {v}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <CarrierPicker carriers={active.ctx.data?.carriers ?? []} value={carrier === '__all__' ? [] : carrierParam(carrier)} onChange={(v) => set('transportadora', v.join(',') || '__all__')} />
        <Button type="submit" variant="outline">
          Buscar
        </Button>
      </form>
      {editable && selected.size > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/40 p-2 text-sm">
          <span className="px-1 font-medium">{selected.size} tabela(s) marcada(s)</span>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => setStatus.mutate({ ids: [...selected], status: 'ATIVA' })}>
            <PowerIcon aria-hidden /> Ativar
          </Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => setStatus.mutate({ ids: [...selected], status: 'INATIVA' })}>
            <PowerOffIcon aria-hidden /> Inativar
          </Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => setValidityIds([...selected])}>
            <CalendarRangeIcon aria-hidden /> Alterar vigência
          </Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => setGoodsIds([...selected])}>
            <PackageIcon aria-hidden /> Tipo de mercadoria
          </Button>
          {admin && (
            <Button size="sm" variant="outline" className="text-destructive" disabled={busy} onClick={() => void askRemove([...selected])}>
              <Trash2Icon aria-hidden /> Excluir
            </Button>
          )}
          <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setSelected(new Set())}>
            Desmarcar
          </Button>
          {busy && <Loader2Icon className="size-4 animate-spin" aria-hidden />}
        </div>
      )}
      {list.isLoading || active.ctx.isLoading ? (
        <TableSkeleton />
      ) : list.error ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : !list.data?.length ? (
        <EmptyState icon={TableIcon} title="Nenhuma tabela de frete" description="Cadastre a tabela e importe a planilha que a transportadora enviou." />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              {editable && (
                <TableHead className="w-8">
                  <Checkbox aria-label="Marcar todas" checked={allOn} onCheckedChange={(v) => setSelected(v ? new Set(rows.map((t) => t.id)) : new Set())} />
                </TableHead>
              )}
              <TableHead>Tabela</TableHead>
              <TableHead>Transportadora</TableHead>
              <TableHead>Vigência</TableHead>
              <TableHead className="hidden md:table-cell">Filiais</TableHead>
              <TableHead className="hidden lg:table-cell">Versão</TableHead>
              <TableHead>Situação</TableHead>
              {editable && <TableHead className="w-10" />}
            </TableRow>
          </TableHeader>
          <TableBody>
            {list.data.map((t) => (
              <TableRow key={t.id} className="cursor-pointer" onClick={() => navigate(`/fretes/tabelas/${t.id}`)}>
                {editable && (
                  <TableCell onClick={(e) => e.stopPropagation()}>
                    <Checkbox aria-label={`Marcar ${t.name}`} checked={selected.has(t.id)} onCheckedChange={() => toggle(t.id)} />
                  </TableCell>
                )}
                <TableCell>
                  <Link to={`/fretes/tabelas/${t.id}`} className="font-medium" onClick={(e) => e.stopPropagation()}>
                    {t.name}
                  </Link>
                  <p className="text-xs text-muted-foreground">
                    {KIND_LABEL[t.kind]} · {LOAD_LABEL[t.loadType]} · {PERSON_LABEL[t.personType]}
                  </p>
                  <TableCheckControl table={t} map={checked.data} />
                </TableCell>
                <TableCell className="text-sm">{t.carrier.name}</TableCell>
                <TableCell className="text-sm">
                  {dayBr(t.validFrom)} a {dayBr(t.validTo)}
                  <Badge variant="outline" className={cn('ml-1', VALIDITY[t.validity.state].className)}>
                    {VALIDITY[t.validity.state].label}
                    {t.validity.state === 'VIGENTE' && t.validity.days <= 30 ? ` · ${t.validity.days} dias` : ''}
                  </Badge>
                </TableCell>
                <TableCell className="hidden text-sm md:table-cell">{t.unitIds.length ? t.unitIds.map((id) => units.find((u) => u.id === id)?.name ?? '—').join(', ') : 'Todas'}</TableCell>
                <TableCell className="hidden text-sm lg:table-cell">
                  {t.published ? `v${t.published.number} · ${t.published.rulesCount} regras` : 'Nenhuma publicada'}
                  {t.draft && <span className="block text-xs text-amber-700 dark:text-amber-300">Rascunho v{t.draft.number}</span>}
                </TableCell>
                <TableCell>
                  <Badge variant="outline">{STATUS_LABEL[t.status]}</Badge>
                </TableCell>
                {editable && (
                  <TableCell onClick={(e) => e.stopPropagation()}>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button size="icon" variant="ghost" className="size-8" aria-label={`Ações de ${t.name}`} disabled={busy}>
                          <EllipsisVerticalIcon aria-hidden />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        {t.status !== 'ATIVA' && (
                          <DropdownMenuItem disabled={!t.published} onSelect={() => setStatus.mutate({ ids: [t.id], status: 'ATIVA' })}>
                            <PowerIcon aria-hidden /> Ativar{!t.published ? ' (publique uma versão)' : ''}
                          </DropdownMenuItem>
                        )}
                        {t.status === 'ATIVA' && (
                          <DropdownMenuItem onSelect={() => setStatus.mutate({ ids: [t.id], status: 'INATIVA' })}>
                            <PowerOffIcon aria-hidden /> Inativar
                          </DropdownMenuItem>
                        )}
                        <DropdownMenuItem onSelect={() => setValidityIds([t.id])}>
                          <CalendarRangeIcon aria-hidden /> Alterar vigência
                        </DropdownMenuItem>
                        <DropdownMenuItem onSelect={() => setGoodsIds([t.id])}>
                          <PackageIcon aria-hidden /> Tipo de mercadoria
                        </DropdownMenuItem>
                        {admin && (
                          <DropdownMenuItem className="text-destructive" onSelect={() => void askRemove([t.id])}>
                            <Trash2Icon aria-hidden /> Excluir
                          </DropdownMenuItem>
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </TableCell>
                )}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {validityIds && <BulkValidityDialog ids={validityIds} onClose={(ok) => (setValidityIds(null), ok && done())} />}
      {goodsIds && <BulkGoodsDialog ids={goodsIds} onClose={(ok) => (setGoodsIds(null), ok && done())} />}
    </div>
  )
}

/** Tipo de mercadoria de várias tabelas de uma vez (substitui o de cada uma; vazio = qualquer mercadoria). */
function BulkGoodsDialog({ ids, onClose }: { ids: string[]; onClose: (done: boolean) => void }) {
  const qc = useQueryClient()
  const ctx = useFreightContext()
  const [goods, setGoods] = useState<string[]>([])
  const save = useMutation({
    mutationFn: () => api.post<{ updated: number }>('/fretes/tabelas/mercadoria', { ids, goodsTypes: goods }),
    onSuccess: (r) => {
      toast.success(`Tipo de mercadoria alterado em ${r.updated} tabela(s).`)
      void qc.invalidateQueries({ queryKey: ['fretes'] })
      onClose(true)
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  return (
    <Dialog open onOpenChange={(o) => !o && onClose(false)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Tipo de mercadoria de {ids.length} tabela(s)</DialogTitle>
          <DialogDescription>Os tipos escolhidos substituem os de cada tabela marcada. Sem nenhum, a tabela vale para qualquer mercadoria. Cada alteração fica na auditoria.</DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor="bg-goods">Tipo de mercadoria</Label>
          <MultiSelect id="bg-goods" items={(ctx.data?.catalog?.goodsTypes ?? []).map((g) => ({ id: g, name: g }))} value={goods} onChange={setGoods} placeholder="Qualquer" />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onClose(false)}>
            Cancelar
          </Button>
          <Button disabled={save.isPending} onClick={() => save.mutate()}>
            {save.isPending && <Loader2Icon className="animate-spin" aria-hidden />} Aplicar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Vigência de várias tabelas de uma vez. Final em branco = cada tabela mantém a sua. */
function BulkValidityDialog({ ids, onClose }: { ids: string[]; onClose: (done: boolean) => void }) {
  const qc = useQueryClient()
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const save = useMutation({
    mutationFn: () => api.post<{ updated: number }>('/fretes/tabelas/vigencia', { ids, validFrom: from, validTo: to || null }),
    onSuccess: (r) => {
      toast.success(`Vigência alterada em ${r.updated} tabela(s).`)
      void qc.invalidateQueries({ queryKey: ['fretes'] })
      onClose(true)
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  return (
    <Dialog open onOpenChange={(o) => !o && onClose(false)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Alterar vigência de {ids.length} tabela(s)</DialogTitle>
          <DialogDescription>A nova vigência vale para as tabelas marcadas. Deixe a final em branco para manter a de cada tabela. Cada alteração fica na auditoria.</DialogDescription>
        </DialogHeader>
        <form
          id="bulk-validity"
          className="grid grid-cols-2 gap-3"
          onSubmit={(e) => {
            e.preventDefault()
            if (from) save.mutate()
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="bv-from">Vigência inicial *</Label>
            <Input id="bv-from" type="date" required value={from} onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="bv-to">Vigência final</Label>
            <Input id="bv-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={() => onClose(false)}>
            Cancelar
          </Button>
          <Button type="submit" form="bulk-validity" disabled={!from || save.isPending}>
            {save.isPending && <Loader2Icon className="animate-spin" aria-hidden />} Aplicar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─────────── Detalhe ───────────

export function FretesTabelaPage() {
  return (
    <RequirePermission module="fretes_tabelas">
      <TableDetailView />
    </RequirePermission>
  )
}

function TableDetailView() {
  const { id } = useParams()
  const checked = useCheckedTables()
  const isNew = id === 'nova'
  const [params, setParams] = useSearchParams()
  const tab = params.get('aba') ?? (isNew ? 'dados' : 'regras')
  const t = useQuery({ queryKey: ['fretes', 'tabela', id], queryFn: () => api.get<TableDetail>(`/fretes/tabelas/${id}`), enabled: !isNew, refetchInterval: (q) => (q.state.data?.versions.some((v) => v.copying) ? 3000 : false) })
  const versions = t.data?.versions ?? []
  const defaultVersion = versions.find((v) => v.status === 'RASCUNHO') ?? versions.find((v) => v.id === t.data?.publishedVersionId) ?? versions[0]
  const versionId = params.get('versao') && versions.some((v) => v.id === params.get('versao')) ? params.get('versao')! : defaultVersion?.id
  const version = versions.find((v) => v.id === versionId)
  const setParam = (k: string, v: string) => {
    const p = new URLSearchParams(params)
    p.set(k, v)
    setParams(p, { replace: true })
  }

  if (isNew) {
    return (
      <div className="space-y-4">
        <PageHeader title="Nova tabela de frete" description="Preencha e salve: em seguida abre a importação da planilha da transportadora (vira a versão 1 em rascunho), e depois é só publicar." />
        <TableForm />
      </div>
    )
  }
  if (t.isLoading) return <TableSkeleton />
  if (t.error || !t.data) return <ErrorState error={t.error} onRetry={() => t.refetch()} />
  const d = t.data
  return (
    <div className="space-y-4">
      <PageHeader
        title={d.name}
        description={`${d.carrier.name} · ${dayBr(d.validFrom)} a ${dayBr(d.validTo)} · ${STATUS_LABEL[d.status]}`}
        actions={
          <>
          {versions.length > 0 && (
            <Select value={versionId} onValueChange={(v) => setParam('versao', v)}>
              <SelectTrigger className="w-72" aria-label="Versão">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {versions.map((v) => (
                  <SelectItem key={v.id} value={v.id}>
                    Versão {v.number} · {VERSION_STATUS[v.status]?.label} · {v.rulesCount} regras
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <TableCheckControl table={d} map={checked.data} />
          <DeleteTableButton id={d.id} name={d.name} />
          </>
        }
      />
      {d.validity.state === 'VENCIDA' && d.status === 'ATIVA' && (
        <p className="flex items-center gap-2 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm">
          <AlertTriangleIcon className="size-4 text-destructive" aria-hidden /> Tabela vencida há {d.validity.days} dia(s): não entra nas cotações sem liberação justificada. Atualize a vigência ou importe a tabela nova.
        </p>
      )}
      {!d.publishedVersionId && (
        <p className="rounded-md border border-amber-500/40 bg-amber-500/5 p-3 text-sm">
          Nenhuma versão publicada: a tabela ainda não entra nas cotações. Importe as regras na aba <b>Histórico de Importação</b> e publique em <b>Versões</b>.
        </p>
      )}
      {versions.filter((v) => v.copying).map((v) => (
        <p key={v.id} className="flex items-center gap-2 rounded-md border border-sky-500/40 bg-sky-500/5 p-3 text-sm">
          <Loader2Icon className="size-4 animate-spin text-sky-600" aria-hidden /> Copiando as regras para a versão {v.number}: {v.copying!.done.toLocaleString('pt-BR')}
          {v.copying!.total ? ` de ${v.copying!.total.toLocaleString('pt-BR')} (${Math.min(100, Math.round((v.copying!.done / Math.max(1, v.copying!.total)) * 100))}%)` : ''}. Pode continuar usando o sistema; a versão libera para editar quando terminar.
        </p>
      ))}
      <CarrierExtras carrierId={d.carrier.id} />
      <Tabs value={tab} onValueChange={(v) => setParam('aba', v)}>
        <TabsList className="flex-wrap">
          <TabsTrigger value="regras">
            Regras{' '}
            <Badge variant="destructive" className="ml-1">
              {version?.rulesCount ?? 0}
            </Badge>
          </TabsTrigger>
          <TabsTrigger value="importacao">Histórico de Importação</TabsTrigger>
          <TabsTrigger value="componentes">Componentes</TabsTrigger>
          <TabsTrigger value="cidades">Cidades atendidas</TabsTrigger>
          <TabsTrigger value="versoes">Versões</TabsTrigger>
          <TabsTrigger value="dados">Dados da tabela</TabsTrigger>
        </TabsList>
        <TabsContent value="regras">{version ? <RulesTab table={d} version={version} /> : <EmptyState title="Sem versão" />}</TabsContent>
        <TabsContent value="importacao">
          <ImportsTab table={d} autoOpen={params.get('importar') === '1'} onImported={(vid) => (setParam('versao', vid), setParam('aba', 'regras'))} />
        </TabsContent>
        <TabsContent value="componentes">{version ? <ComponentsTab table={d} version={version} /> : <EmptyState title="Sem versão" />}</TabsContent>
        <TabsContent value="cidades">
          <CitiesPanel carrierId={d.carrier.id} />
        </TabsContent>
        <TabsContent value="versoes">
          <VersionsTab table={d} onOpen={(vid) => setParam('versao', vid)} />
        </TabsContent>
        <TabsContent value="dados">
          <TableForm table={d} />
        </TabsContent>
      </Tabs>
    </div>
  )
}

/**
 * Listas de taxas (TDA, TDE, TDC, TVD) e regiões ficam na transportadora e valem para todas as tabelas dela: a tela da
 * tabela mostra o que já está importado, para não parecer que a importação falhou (elas não viram regras da tabela).
 */
function CarrierExtras({ carrierId }: { carrierId: string }) {
  const fees = useQuery({ queryKey: ['fretes', 'taxas', carrierId, ''], queryFn: () => api.get<{ counts: Record<string, number>; total: number }>(`/fretes/transportadoras/${carrierId}/taxas`) })
  const regions = useQuery({ queryKey: ['fretes', 'regioes', carrierId], queryFn: () => api.get<{ total: number; regions: unknown[] }>(`/fretes/transportadoras/${carrierId}/regioes`) })
  if (!fees.data && !regions.data) return null
  const f = fees.data
  const r = regions.data
  return (
    <p className="rounded-md border bg-muted/30 p-3 text-sm">
      <b>Da transportadora</b> (valem em todas as tabelas dela, não aparecem como regras):{' '}
      {f?.total ? `taxas por destinatário ${Object.entries(f.counts).filter(([, n]) => n).map(([k, n]) => `${k} ${n.toLocaleString('pt-BR')}`).join(' · ')}` : 'nenhuma lista de taxas'}
      {' · '}
      {r?.total ? `${r.regions.length} região(ões) com ${r.total.toLocaleString('pt-BR')} cidade(s)` : 'nenhuma região'}.{' '}
      <Link to={`/fretes/cidades-atendidas?transportadora=${carrierId}`} className="font-medium underline underline-offset-2">
        Ver cidades atendidas e listas
      </Link>
    </p>
  )
}

/** Excluir a tabela inteira (versões, regras e importações). Só o Administrador vê. */
function DeleteTableButton({ id, name }: { id: string; name: string }) {
  const { me } = useAuth()
  const confirm = useConfirm()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const del = useMutation({
    mutationFn: () => api.delete(`/fretes/tabelas/${id}`),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['fretes'] })
      toast.success('Tabela excluída.')
      navigate('/fretes/tabelas')
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  if (!me?.role.isSystem) return null
  return (
    <Button
      variant="outline"
      className="border-destructive/50 text-destructive hover:bg-destructive/10"
      disabled={del.isPending}
      onClick={async () => {
        if (await confirm({ title: `Excluir a tabela ${name}?`, description: 'Apaga a tabela com todas as versões, regras e o histórico de importação. As cotações já feitas continuam no histórico. Não dá para desfazer.', confirmLabel: 'Excluir tabela', destructive: true })) del.mutate()
      }}
    >
      {del.isPending ? <Loader2Icon className="animate-spin" aria-hidden /> : <Trash2Icon aria-hidden />} Excluir tabela
    </Button>
  )
}

function VersionsTab({ table, onOpen }: { table: TableDetail; onOpen: (id: string) => void }) {
  const qc = useQueryClient()
  const confirm = useConfirm()
  const { can } = useAuth()
  const refresh = () => qc.invalidateQueries({ queryKey: ['fretes'] })
  const draft = table.versions.find((v) => v.status === 'RASCUNHO')
  const [fixing, setFixing] = useState<VersionRow | null>(null)
  const act = useMutation({
    mutationFn: (a: { kind: 'publicar' | 'descartar' | 'nova'; id?: string }) =>
      a.kind === 'nova' ? api.post<{ id: string }>(`/fretes/tabelas/${table.id}/versoes`, {}) : api.post<{ id: string }>(`/fretes/tabelas/${table.id}/versoes/${a.id}/${a.kind}`),
    onSuccess: (r, a) => {
      refresh()
      toast.success(a.kind === 'publicar' ? 'Versão publicada: as próximas cotações já usam estes valores.' : a.kind === 'descartar' ? 'Rascunho descartado.' : 'Rascunho criado a partir da versão publicada.')
      if (a.kind === 'nova') onOpen(r.id)
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  return (
    <Card>
      <CardContent className="space-y-3 pt-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-muted-foreground">Versão publicada não muda. Para alterar valores, componentes ou parâmetros, crie um rascunho, confira com o simulador e publique.</p>
          {!draft && can('fretes_tabelas', 'edit') && (
            <Button variant="outline" onClick={() => act.mutate({ kind: 'nova' })} disabled={act.isPending}>
              {act.isPending && act.variables?.kind === 'nova' ? <Loader2Icon className="animate-spin" aria-hidden /> : <FilePlus2Icon aria-hidden />}
              {act.isPending && act.variables?.kind === 'nova' ? 'Copiando as regras… (tabela grande leva até alguns minutos)' : 'Nova versão (rascunho)'}
            </Button>
          )}
        </div>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Versão</TableHead>
              <TableHead>Situação</TableHead>
              <TableHead>Origem</TableHead>
              <TableHead className="text-right">Regras</TableHead>
              <TableHead>Criada</TableHead>
              <TableHead>Publicada</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {table.versions.map((v) => (
              <TableRow key={v.id}>
                <TableCell className="font-medium">
                  <button type="button" className="underline-offset-2 hover:underline" onClick={() => onOpen(v.id)}>
                    v{v.number}
                  </button>
                  {v.note && <span className="block text-xs text-muted-foreground">{v.note}</span>}
                </TableCell>
                <TableCell>
                  <Badge variant="outline" className={VERSION_STATUS[v.status]?.className}>
                    {VERSION_STATUS[v.status]?.label ?? v.status}
                  </Badge>
                </TableCell>
                <TableCell className="text-sm">{{ MANUAL: 'Cadastro', IMPORTACAO: 'Importação', COPIA: 'Cópia' }[v.source] ?? v.source}</TableCell>
                <TableCell className="text-right tabular-nums">{v.rulesCount}</TableCell>
                <TableCell className="text-sm">
                  {dateTime(v.createdAt)}
                  <span className="block text-xs text-muted-foreground">{v.createdByName}</span>
                </TableCell>
                <TableCell className="text-sm">
                  {v.publishedAt ? dateTime(v.publishedAt) : '—'}
                  {v.publishedByName && <span className="block text-xs text-muted-foreground">{v.publishedByName}</span>}
                  {v.ctesFrom && <span className="block text-xs text-sky-700 dark:text-sky-300">Corrige: vale para CT-es desde {dayBr(v.ctesFrom.slice(0, 10))}</span>}
                </TableCell>
                <TableCell className="text-right">
                  {v.status === 'PUBLICADA' && (
                    <Can module="fretes_tabelas" action="edit">
                      <Button size="sm" variant="outline" onClick={() => setFixing(v)} title="Esta versão corrige a anterior: usar também na conciliação dos CT-es já emitidos">
                        <CalendarRangeIcon aria-hidden /> Vale para CT-es desde…
                      </Button>
                    </Can>
                  )}
                  {v.status === 'RASCUNHO' && (
                    <div className="flex justify-end gap-2">
                      <Can module="fretes_tabelas" action="edit">
                        <Button
                          size="sm"
                          disabled={act.isPending || !v.rulesCount}
                          onClick={async () => {
                            if (await confirm({ title: `Publicar a versão ${v.number}?`, description: 'A versão publicada passa a calcular as cotações na hora. A anterior fica guardada como substituída e as cotações antigas continuam reproduzíveis.', confirmLabel: 'Publicar', destructive: false }))
                              act.mutate({ kind: 'publicar', id: v.id })
                          }}
                        >
                          Publicar
                        </Button>
                      </Can>
                      <Can module="fretes_tabelas" action="delete">
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={act.isPending}
                          onClick={async () => {
                            if (await confirm({ title: `Descartar o rascunho v${v.number}?`, description: 'As regras deste rascunho são apagadas. A versão publicada não muda.', confirmLabel: 'Descartar', destructive: true })) act.mutate({ kind: 'descartar', id: v.id })
                          }}
                        >
                          Descartar
                        </Button>
                      </Can>
                    </div>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
      {fixing && <CtesFromDialog tableId={table.id} version={fixing} onClose={() => setFixing(null)} onDone={refresh} />}
    </Card>
  )
}

/** Versão que corrige a anterior (valores errados, taxa que faltava): vale também para os CT-es já emitidos desde a data. */
function CtesFromDialog({ tableId, version, onClose, onDone }: { tableId: string; version: VersionRow; onClose: () => void; onDone: () => void }) {
  const [from, setFrom] = useState(version.ctesFrom?.slice(0, 10) ?? '')
  const max = version.publishedAt ? new Date(version.publishedAt).toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' }) : undefined
  const save = useMutation({
    mutationFn: (desde: string | null) => api.post(`/fretes/tabelas/${tableId}/versoes/${version.id}/ctes-desde`, { desde }),
    onSuccess: (_r, desde) => {
      onDone()
      toast.success(desde ? 'Pronto. Na Conciliação, use "Conciliar pendentes de novo" (ou "Conciliar de novo" no CT-e) para comparar com esta versão.' : 'A versão volta a valer só para os CT-es emitidos depois da publicação.')
      onClose()
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>v{version.number} corrige a versão anterior</DialogTitle>
          <DialogDescription>
            Normalmente cada CT-e é conferido com a versão publicada na data dele. Se esta versão só corrige a tabela (valor errado, taxa que faltava), marque desde quando ela vale: os CT-es emitidos a partir dessa data passam a ser conferidos com ela ao conciliar de novo. Em reajuste de preço, não use.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-1">
          <Label htmlFor="ctes-desde">Vale para os CT-es emitidos desde</Label>
          <Input id="ctes-desde" type="date" value={from} max={max} onChange={(e) => setFrom(e.target.value)} />
        </div>
        <DialogFooter>
          {version.ctesFrom && (
            <Button variant="ghost" disabled={save.isPending} onClick={() => save.mutate(null)}>
              Tirar a data
            </Button>
          )}
          <Button variant="outline" onClick={onClose}>
            Cancelar
          </Button>
          <Button disabled={!from || save.isPending} onClick={() => save.mutate(from)}>
            {save.isPending && <Loader2Icon className="animate-spin" aria-hidden />} Salvar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─────────── Formulário (como na tela de referência) ───────────

function SectionTitle({ children }: { children: string }) {
  return <h2 className="border-t pt-5 text-base font-semibold first:border-0 first:pt-0">{children}</h2>
}

function TableForm({ table }: { table?: TableDetail }) {
  const ctx = useFreightContext()
  const qc = useQueryClient()
  const navigate = useNavigate()
  const { can } = useAuth()
  const editable = table ? can('fretes_tabelas', 'edit') : can('fretes_tabelas', 'create')
  const carriers = useQuery({ queryKey: ['fretes', 'transportadoras', 'todas'], queryFn: () => api.get<{ id: string; name: string; cnpj: string; active: boolean }[]>('/fretes/transportadoras') })
  const [f, setF] = useState(() => ({
    kind: table?.kind ?? 'VENDA',
    status: table?.status ?? 'RASCUNHO',
    carrierId: table?.carrier.id ?? '',
    name: table?.name ?? '',
    quoteName: table?.quoteName ?? '',
    modal: table?.modal ?? 'RODOVIARIO',
    validFrom: table?.validFrom ?? '',
    validTo: table?.validTo ?? '',
    goodsTypes: table?.goodsTypes ?? ['Geral'],
    personType: table?.personType ?? 'AMBOS',
    usage: table?.usage ?? 'COTACAO_CONCILIACAO',
    weightMin: fmtNum(table?.weightMin ?? null),
    weightMax: fmtNum(table?.weightMax ?? null),
    weightPerVolume: table?.weightPerVolume === true,
    redispatch: table?.redispatch === true,
    valueMin: fmtNum(table?.valueMin ?? null, 2),
    valueMax: fmtNum(table?.valueMax ?? null, 2),
    loadType: table?.loadType ?? 'FRACIONADA',
    dispatchDays: table?.dispatchDays?.toString() ?? '',
    unitIds: table?.unitIds ?? [],
    partner: table?.partner ?? '',
    serviceCode: table?.serviceCode ?? '',
    notes: table?.notes ?? '',
  }))
  useEffect(() => {
    if (!table && carriers.data?.length === 1 && !f.carrierId) setF((x) => ({ ...x, carrierId: carriers.data![0]!.id }))
  }, [carriers.data, table, f.carrierId])
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }))
  const days = f.validTo ? Math.round((new Date(`${f.validTo}T00:00:00`).getTime() - new Date(new Date().toDateString()).getTime()) / 86_400_000) : null

  const save = useMutation({
    mutationFn: () => {
      const n = (s: string) => {
        const v = parseBr(s)
        if (Number.isNaN(v)) throw new Error('Confira os números de peso e valor.')
        return v
      }
      const body = {
        ...f,
        quoteName: f.quoteName || null,
        weightMin: n(f.weightMin),
        weightMax: n(f.weightMax),
        weightPerVolume: f.weightPerVolume,
        valueMin: n(f.valueMin),
        valueMax: n(f.valueMax),
        dispatchDays: f.dispatchDays ? Number(f.dispatchDays) : null,
        partner: f.partner || null,
        serviceCode: f.serviceCode || null,
        notes: f.notes || null,
      }
      return table ? api.put<TableDetail>(`/fretes/tabelas/${table.id}`, body) : api.post<TableDetail>('/fretes/tabelas', body)
    },
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ['fretes'] })
      toast.success(table ? 'Tabela salva.' : 'Tabela criada. Escolha a planilha da transportadora para importar.')
      if (!table) navigate(`/fretes/tabelas/${r.id}?aba=importacao&importar=1`)
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  const submit = (e: FormEvent) => {
    e.preventDefault()
    save.mutate()
  }
  const cat = ctx.data?.catalog
  return (
    <Card>
      <CardContent className="pt-6">
        <form onSubmit={submit} className="space-y-5">
          <fieldset disabled={!editable} className="space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1.5">
                <Label>Tipo</Label>
                <ToggleGroup type="single" variant="outline" value={f.kind} onValueChange={(v) => v && set('kind', v)}>
                  {Object.entries(KIND_LABEL).map(([k, v]) => (
                    <ToggleGroupItem key={k} value={k}>
                      {v}
                    </ToggleGroupItem>
                  ))}
                </ToggleGroup>
              </div>
              <div className="space-y-1.5">
                <Label>Situação</Label>
                <ToggleGroup type="single" variant="outline" value={f.status} onValueChange={(v) => v && set('status', v)}>
                  {Object.entries(STATUS_LABEL).map(([k, v]) => (
                    <ToggleGroupItem key={k} value={k} disabled={k === 'ATIVA' && !table?.publishedVersionId}>
                      {v}
                    </ToggleGroupItem>
                  ))}
                </ToggleGroup>
              </div>
            </div>

            <SectionTitle>Identificação</SectionTitle>
            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="t-carrier">Transportadora *</Label>
                <Select value={f.carrierId} onValueChange={(v) => set('carrierId', v)}>
                  <SelectTrigger id="t-carrier" className="w-full">
                    <SelectValue placeholder={carriers.data?.length === 0 ? 'Cadastre a transportadora antes' : 'Selecione'} />
                  </SelectTrigger>
                  <SelectContent>
                    {carriers.data?.filter((c) => c.active || c.id === f.carrierId).map((c) => (
                      <SelectItem key={c.id} value={c.id}>
                        {c.cnpj.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5')} - {c.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="t-name">Nome da tabela *</Label>
                <Input id="t-name" required value={f.name} onChange={(e) => set('name', e.target.value)} maxLength={160} placeholder="Ex.: Alfa Transportes 2026/1 (PF - Até 150 kg)" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="t-quote">Nome de apresentação na cotação</Label>
                <Input id="t-quote" value={f.quoteName} onChange={(e) => set('quoteName', e.target.value)} maxLength={120} placeholder="Vazio = nome da transportadora" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="t-modal">Modal *</Label>
                <Select value={f.modal} onValueChange={(v) => set('modal', v)}>
                  <SelectTrigger id="t-modal" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {cat?.modals.map((m) => (
                      <SelectItem key={m.value} value={m.value}>
                        {m.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <Label htmlFor="t-from">Vigência inicial *</Label>
                  <Input id="t-from" type="date" required value={f.validFrom} onChange={(e) => set('validFrom', e.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="t-to">Vigência final *</Label>
                  <Input id="t-to" type="date" required value={f.validTo} onChange={(e) => set('validTo', e.target.value)} />
                </div>
              </div>
              <div className="flex items-end">
                {days !== null && (
                  <Badge variant="outline" className={days < 0 ? VALIDITY.VENCIDA.className : VALIDITY.VIGENTE.className}>
                    {days < 0 ? `Vencida há ${-days} dias` : `Faltam ${days} dias para finalizar`}
                  </Badge>
                )}
              </div>
            </div>

            <SectionTitle>Onde a tabela vale</SectionTitle>
            <div className="grid gap-4 md:grid-cols-3">
              <div className="space-y-1.5 md:col-span-1">
                <Label htmlFor="t-goods">Tipo de mercadoria</Label>
                <MultiSelect id="t-goods" items={(cat?.goodsTypes ?? []).map((g) => ({ id: g, name: g }))} value={f.goodsTypes} onChange={(v) => set('goodsTypes', v)} placeholder="Qualquer" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="t-person">Tipo pessoa</Label>
                <Select value={f.personType} onValueChange={(v) => set('personType', v)}>
                  <SelectTrigger id="t-person" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(PERSON_LABEL).map(([k, v]) => (
                      <SelectItem key={k} value={k}>
                        {v}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <label className="flex items-start gap-2 text-sm md:col-span-2">
                <input type="checkbox" className="mt-1" checked={f.redispatch} onChange={(e) => set('redispatch', e.target.checked)} />
                <span>
                  <span className="font-medium">Tabela de redespacho (saindo do Centro Logístico SP)</span>
                  <span className="block text-xs text-muted-foreground">Só entra no 2º trecho das cotações com redespacho. Fica fora da cotação normal e da conciliação das filiais.</span>
                </span>
              </label>
              <div className="space-y-1.5">
                <Label htmlFor="t-usage">Utilizada em *</Label>
                <Select value={f.usage} onValueChange={(v) => set('usage', v)}>
                  <SelectTrigger id="t-usage" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(USAGE_LABEL).map(([k, v]) => (
                      <SelectItem key={k} value={k}>
                        {v}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Peso inicial e final (kg)</Label>
                <div className="flex items-center gap-2">
                  <Input aria-label="Peso inicial" inputMode="decimal" value={f.weightMin} onChange={(e) => set('weightMin', e.target.value)} />
                  <span className="text-sm text-muted-foreground">até</span>
                  <Input aria-label="Peso final" inputMode="decimal" value={f.weightMax} onChange={(e) => set('weightMax', e.target.value)} />
                </div>
                <label className="flex items-center gap-2 text-xs text-muted-foreground">
                  <input type="checkbox" checked={f.weightPerVolume} onChange={(e) => set('weightPerVolume', e.target.checked)} /> Limite por volume (cada volume até o peso final, não o total da carga)
                </label>
              </div>
              <div className="space-y-1.5">
                <Label>Valor inicial e final (R$)</Label>
                <div className="flex items-center gap-2">
                  <Input aria-label="Valor inicial" inputMode="decimal" value={f.valueMin} onChange={(e) => set('valueMin', e.target.value)} />
                  <span className="text-sm text-muted-foreground">até</span>
                  <Input aria-label="Valor final" inputMode="decimal" value={f.valueMax} onChange={(e) => set('valueMax', e.target.value)} />
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="t-load">Tabela de carga</Label>
                <Select value={f.loadType} onValueChange={(v) => set('loadType', v)}>
                  <SelectTrigger id="t-load" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(LOAD_LABEL).map(([k, v]) => (
                      <SelectItem key={k} value={k}>
                        {v}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="t-units">Filiais de origem</Label>
                <MultiSelect id="t-units" items={(ctx.data?.units ?? []).map((u) => ({ id: u.id, name: u.name, active: u.active }))} value={f.unitIds} onChange={(v) => set('unitIds', v)} placeholder="Todas as filiais" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="t-dispatch">Expedição (dias úteis)</Label>
                <Input id="t-dispatch" inputMode="numeric" value={f.dispatchDays} onChange={(e) => set('dispatchDays', e.target.value.replace(/\D/g, '').slice(0, 2))} placeholder="Padrão da empresa (0)" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="t-service">Código de serviço</Label>
                <Input id="t-service" value={f.serviceCode} onChange={(e) => set('serviceCode', e.target.value)} maxLength={40} />
              </div>
              <div className="space-y-1.5 md:col-span-2">
                <Label htmlFor="t-partner">Tabela exclusiva para integração/parceiro</Label>
                <Input id="t-partner" value={f.partner} onChange={(e) => set('partner', e.target.value)} maxLength={80} placeholder="Vazio = todos (ex.: Mercado Livre, loja virtual)" />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="t-notes">Observações</Label>
              <Textarea id="t-notes" rows={3} value={f.notes} onChange={(e) => set('notes', e.target.value)} maxLength={4000} />
            </div>
            <p className="text-xs text-muted-foreground">Cobrança do ICMS, fator de cubagem e componentes ficam na versão (aba Componentes): assim cada cotação guarda exatamente as regras da época.</p>
          </fieldset>
          {editable && (
            <div className="flex justify-end gap-2 border-t pt-4">
              <Button type="button" variant="outline" onClick={() => (table ? window.location.reload() : navigate('/fretes/tabelas'))}>
                Cancelar
              </Button>
              <Button type="submit" disabled={save.isPending || !f.carrierId} className="bg-[#006300] text-white hover:bg-[#006300]/90">
                {save.isPending ? <Loader2Icon className="animate-spin" aria-hidden /> : table ? null : <UploadIcon aria-hidden />} Salvar
              </Button>
            </div>
          )}
        </form>
      </CardContent>
    </Card>
  )
}
