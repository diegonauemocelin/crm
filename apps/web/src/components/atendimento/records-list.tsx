import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AlertTriangleIcon,
  ArrowLeftRightIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CircleCheckIcon,
  ClockAlertIcon,
  DownloadIcon,
  EraserIcon,
  FilterXIcon,
  HeadsetIcon,
  InboxIcon,
  ListChecksIcon,
  Loader2Icon,
  PhoneCallIcon,
  PlusIcon,
  SearchIcon,
  SearchXIcon,
  Undo2Icon,
  UploadIcon,
} from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router'
import { toast } from 'sonner'
import { dateTime, todaySP } from '@/lib/format'
import { usePersistedSearch } from '@/lib/persisted-search'
import { EmptyState, ErrorState, TableSkeleton } from '@/components/page'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { api, errorMessage } from '@/lib/api'
import {
  brl,
  FOLLOW_LABEL,
  FOLLOW_STATUSES,
  followDeadline,
  formatDay,
  formatPhone,
  int,
  type Kind,
  KIND_INFO,
  namesOf,
  REGIONS,
  RETURN_LABEL,
  type ReturnStatus,
  SALE_LABEL,
  type ServiceRecord,
  UF_LIST,
  UF_NAMES,
  useOptions,
} from '@/lib/atendimento'
import { useAuth } from '@/lib/auth'
import { cn } from '@/lib/utils'
import { useAttendanceAlerts } from '@/components/layout/alerts-bell'
import { ClearDialog } from './clear-dialog'
import { ImportDialog } from './import-dialog'
import { SellerDigestDialog } from './seller-digest'
import { SavedViews } from '@/components/saved-views'
import { ListFilters, type ListFilter } from '@/components/list-filters'
import { RecordSheet } from './record-sheet'

const ALL = '__all__'
export const FILTER_KEYS = ['search', 'from', 'to', 'unitId', 'sellerId', 'originId', 'customerTypeId', 'state', 'region', 'brandId', 'partTypeId', 'forwarded', 'returnStatus', 'saleStatus', 'lostReasonId', 'overdue', 'followStatus', 'followOverdue', 'postSaleReturned', 'waiting', 'callDue', 'adsVia'] as const

interface Page {
  total: number
  page: number
  pageSize: number
  alertHours: number
  items: ServiceRecord[]
}

const DEADLINE_TONE = {
  ok: 'text-emerald-700 dark:text-emerald-400',
  pending: 'text-muted-foreground',
  late: 'font-medium text-rose-700 dark:text-rose-400',
}

const SALE_BADGE: Record<string, string> = {
  SIM: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300',
  NAO: 'border-rose-500/40 bg-rose-500/10 text-rose-800 dark:text-rose-300',
  NEGOCIACAO: 'border-sky-500/40 bg-sky-500/10 text-sky-800 dark:text-sky-300',
}

/** Minutos esperando o primeiro atendimento (pré-venda nova que ninguém mexeu), ou null. */
function waitingMin(r: { kind?: string; firstActionAt: string | null; forwarded?: boolean; saleStatus: string; createdAt: string }) {
  if (r.kind !== 'PRE_VENDAS' || r.firstActionAt || r.forwarded || r.saleStatus !== 'NEGOCIACAO') return null
  const min = (Date.now() - Date.parse(r.createdAt)) / 60_000
  return min <= 7 * 1440 ? Math.max(0, Math.floor(min)) : null
}
const minutesLabel = (m: number) => (m < 60 ? `${m} min` : m < 1440 ? `${Math.floor(m / 60)} h` : `${Math.floor(m / 1440)} dia(s)`)

const PERSIST_IGNORE = ['page', 'abrir', 'aba', 'visao']

export function RecordsList({ kind }: { kind: Kind }) {
  const info = KIND_INFO[kind]
  const newMinutes = useAttendanceAlerts().data?.newRecordMinutes ?? 10
  const qc = useQueryClient()
  const { can, me } = useAuth()
  const options = useOptions()
  const names = useMemo(() => namesOf(options.data), [options.data])
  // Voltando pelo menu, reaplica os filtros da última visita (o atendimento aberto e a aba não contam).
  usePersistedSearch(`atendimentos:${kind}`, PERSIST_IGNORE)
  const [params, setParams] = useSearchParams()
  const [searchText, setSearchText] = useState(params.get('search') ?? '')
  // Busca reaplicada de fora (filtro lembrado, visão salva): o campo acompanha.
  const searchParam = params.get('search') ?? ''
  const [lastSearchParam, setLastSearchParam] = useState(searchParam)
  if (searchParam !== lastSearchParam) {
    setLastSearchParam(searchParam)
    if (searchParam !== searchText.trim()) setSearchText(searchParam)
  }
  const [open, setOpen] = useState<ServiceRecord | 'new' | null>(null)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [importing, setImporting] = useState(false)
  const [digest, setDigest] = useState(false)
  const [clearing, setClearing] = useState(false)
  const page = Number(params.get('page') ?? '1')
  const openId = params.get('abrir')

  // Link direto para um atendimento (ex.: da pré-venda para o pós-venda gerado).
  useEffect(() => {
    if (!openId) return
    let cancelled = false
    api
      .get<ServiceRecord>(`/atendimentos/${openId}`)
      .then((r) => !cancelled && setOpen(r))
      .catch((err) => toast.error(errorMessage(err)))
    const next = new URLSearchParams(params)
    next.delete('abrir')
    setParams(next, { replace: true })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openId])

  const setFilters = (updates: Record<string, string | null>) => {
    const next = new URLSearchParams(params)
    for (const [key, value] of Object.entries(updates)) {
      if (value) next.set(key, value)
      else next.delete(key)
    }
    next.delete('page')
    setParams(next, { replace: true })
    setSelected(new Set())
  }
  const setFilter = (key: string, value: string | null) => setFilters({ [key]: value })
  const clearFilters = () => {
    setSearchText('')
    setParams(new URLSearchParams(), { replace: true })
  }

  useEffect(() => {
    const t = setTimeout(() => {
      if ((params.get('search') ?? '') !== searchText.trim()) setFilter('search', searchText.trim() || null)
    }, 350)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchText])

  const query = new URLSearchParams({ kind, page: String(page), pageSize: '50' })
  for (const k of FILTER_KEYS) {
    const v = params.get(k)
    if (v) query.set(k, v)
  }
  const activeFilters = FILTER_KEYS.filter((k) => params.get(k)).length

  const list = useQuery({
    queryKey: ['atendimentos', query.toString()],
    queryFn: () => api.get<Page>(`/atendimentos?${query}`),
    placeholderData: keepPreviousData,
  })

  const quick = useMutation({
    mutationFn: ({ id, data }: { id: string; data: Record<string, unknown> }) => api.patch<ServiceRecord>(`/atendimentos/${id}`, data),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['atendimentos'] })
      void qc.invalidateQueries({ queryKey: ['atendimento-alertas'] })
    },
    onError: (err) => toast.error(errorMessage(err)),
  })

  const move = useMutation({
    mutationFn: () => api.post<{ moved: number }>('/atendimentos/mover', { ids: [...selected], kind: info.other }),
    onSuccess: (r) => {
      toast.success(
        kind === 'PRE_VENDAS'
          ? `${int.format(r.moved)} pós-venda(s) aberto(s). Quem já tinha pós-venda não ganha outro.`
          : `${int.format(r.moved)} atendimento(s) movido(s) para ${KIND_INFO[info.other].title}.`,
      )
      setSelected(new Set())
      void qc.invalidateQueries({ queryKey: ['atendimentos'] })
    },
    onError: (err) => toast.error(errorMessage(err)),
  })

  /** Fechar em massa: pré-venda encerrada ou pós-venda resolvido, e o chat do cliente finalizado. */
  const close = useMutation({
    mutationFn: () => api.post<{ closed: number; chats: number }>('/atendimentos/fechar', { ids: [...selected] }),
    onSuccess: (r) => {
      toast.success(`${int.format(r.closed)} atendimento(s) fechado(s)${r.chats ? `, ${int.format(r.chats)} conversa(s) finalizada(s)` : ''}.`)
      setSelected(new Set())
      void qc.invalidateQueries({ queryKey: ['atendimentos'] })
      void qc.invalidateQueries({ queryKey: ['atendimento-alertas'] })
      void qc.invalidateQueries({ queryKey: ['chat-conversas'] })
    },
    onError: (err) => toast.error(errorMessage(err)),
  })

  const exportCsv = async () => {
    const q = new URLSearchParams(query)
    q.delete('page')
    q.delete('pageSize')
    try {
      await api.download(`/atendimentos/exportar?${q}`, `${kind === 'PRE_VENDAS' ? 'pre-vendas' : 'pos-vendas'}-${todaySP()}.csv`)
    } catch (err) {
      toast.error(errorMessage(err))
    }
  }

  const o = options.data
  const canEdit = can(info.module, 'edit')
  const canMove = canEdit && can(KIND_INFO[info.other].module, 'edit')
  const data = list.data
  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1
  const allOnPage = !!data?.items.length && data.items.every((r) => selected.has(r.id))

  // Filtros da lista (mesmas chaves do endereço e da API de antes); os que não ficam à vista vão para "Mais filtros".
  const filterDefs: ListFilter[] = [
    { key: 'unitId', label: 'Unidade', type: 'select', items: o?.units ?? [], withNone: true },
    { key: 'sellerId', label: 'Vendedor', type: 'select', items: o?.sellers ?? [], withNone: true },
    { key: 'originId', label: 'Origem', type: 'select', items: o?.origins ?? [], withNone: true },
    { key: 'customerTypeId', label: 'Tipo de cliente', type: 'select', items: o?.customerTypes ?? [], withNone: true },
    { key: 'state', label: 'Estado', type: 'select', items: [...UF_LIST.map((uf) => ({ id: uf, name: `${UF_NAMES[uf]} (${uf})` })), { id: 'EX', name: 'Exterior' }] },
    { key: 'region', label: 'Região', type: 'select', items: REGIONS.map((r) => ({ id: r, name: r })) },
    { key: 'brandId', label: 'Marca', type: 'select', items: o?.brands ?? [] },
    { key: 'partTypeId', label: 'Tipo de peça', type: 'select', items: o?.partTypes ?? [] },
    { key: 'forwarded', label: 'Repassou', type: 'select', items: [{ id: 'true', name: 'Sim' }, { id: 'false', name: 'Não' }] },
    { key: 'returnStatus', label: 'Retorno', type: 'select', items: (['SIM', 'NAO', 'PENDENTE'] as const).map((s) => ({ id: s, name: RETURN_LABEL[s] })) },
    { key: 'saleStatus', label: 'Venda', type: 'select', items: (['SIM', 'NAO', 'NEGOCIACAO'] as const).map((s) => ({ id: s, name: SALE_LABEL[s] })) },
    { key: 'lostReasonId', label: 'Motivo de perda', type: 'multi', items: (o?.lostReasons ?? []).map((i) => ({ id: i.id, name: i.name })), plural: 'motivos de perda', searchPlaceholder: 'Buscar motivo' },
    ...(kind === 'PRE_VENDAS' ? [{ key: 'waiting', label: 'Aguardando atendimento', type: 'toggle', icon: <HeadsetIcon />, hint: 'Pré-vendas novas que ninguém atendeu ainda' } as const] : []),
    { key: 'overdue', label: 'Sem retorno', type: 'toggle', icon: <AlertTriangleIcon />, hint: 'Vendedor sem retorno além do prazo' },
    ...(kind === 'PRE_VENDAS' ? [{ key: 'callDue', label: 'Chamar cliente', type: 'toggle', icon: <PhoneCallIcon />, hint: 'Em negociação e passou do prazo para chamar o cliente' } as const] : []),
    { key: 'adsVia', label: 'Google Ads', type: 'select', items: [{ id: 'ads', name: 'Veio do Google Ads' }, { id: 'nao', name: 'Fora do Google Ads' }] },
    ...(kind === 'POS_VENDAS'
      ? ([
          { key: 'followStatus', label: 'Pós-venda', type: 'select', items: FOLLOW_STATUSES.map((s) => ({ id: s, name: FOLLOW_LABEL[s] })) },
          { key: 'followOverdue', label: 'Fora do prazo', type: 'toggle', icon: <ClockAlertIcon /> },
        ] as const)
      : []),
    ...(kind === 'PRE_VENDAS' ? [{ key: 'postSaleReturned', label: 'Voltou do pós-venda', type: 'toggle', icon: <Undo2Icon /> } as const] : []),
  ]

  return (
    <>
      {me?.screens === 'NOVO' && kind === 'PRE_VENDAS' && (
        <SavedViews
          screen="pre-vendas"
          builtIn={[...(me.seller ? [{ name: 'Meus', query: `sellerId=${me.seller.id}` }] : []), { name: 'Esperando atendimento', query: 'waiting=true' }, { name: 'Vendedor sem retorno', query: 'overdue=true' }]}
        />
      )}
      <div className="mb-3 flex flex-wrap items-center justify-end gap-2">
        {kind === 'PRE_VENDAS' && (
          <Button size="sm" variant="outline" onClick={() => setDigest(true)} title="Clientes repassados a cada vendedor no dia, para copiar e colar no WhatsApp dele">
            <ListChecksIcon /> Resumo do dia
          </Button>
        )}
        {can(info.module, 'export') && (
          <Button size="sm" variant="outline" onClick={exportCsv}>
            <DownloadIcon /> Exportar
          </Button>
        )}
        {me?.role.isSystem && (
          <Button size="sm" variant="outline" onClick={() => setImporting(true)}>
            <UploadIcon /> Importar planilha
          </Button>
        )}
        {me?.role.isSystem && kind === 'PRE_VENDAS' && (
          <Button size="sm" variant="outline" onClick={() => setClearing(true)}>
            <EraserIcon /> Limpar e recomeçar
          </Button>
        )}
        {can(info.module, 'create') && (
          <Button size="sm" onClick={() => setOpen('new')}>
            <PlusIcon /> Novo atendimento
          </Button>
        )}
      </div>

      <ListFilters
        params={params}
        filters={filterDefs}
        primary={kind === 'PRE_VENDAS' ? ['sellerId', 'saleStatus', 'waiting'] : ['sellerId', 'followStatus', 'followOverdue']}
        period={{ from: 'from', to: 'to' }}
        activeCount={activeFilters}
        onChange={setFilters}
        onClear={clearFilters}
        search={
          <div className="relative">
            <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="Buscar por nome, telefone, código, NF ou observação"
              className="h-8 pl-8"
              aria-label="Buscar atendimentos"
            />
          </div>
        }
      />

      {selected.size > 0 && (
        <div className="mb-3 flex flex-wrap items-center gap-2 rounded-md border bg-muted/50 px-3 py-2 text-sm">
          <span>{int.format(selected.size)} selecionado(s)</span>
          {canMove && (
            <Button size="sm" variant="outline" onClick={() => move.mutate()} disabled={move.isPending}>
              {move.isPending ? <Loader2Icon className="animate-spin" /> : <ArrowLeftRightIcon />}
              {kind === 'PRE_VENDAS' ? 'Enviar para Pós-Vendas' : `Mover para ${KIND_INFO[info.other].title}`}
            </Button>
          )}
          {canEdit && (
            <Button
              size="sm"
              variant="outline"
              disabled={close.isPending}
              onClick={() => {
                const what = kind === 'PRE_VENDAS' ? 'pré-venda(s)' : 'pós-venda(s)'
                if (window.confirm(`Fechar ${int.format(selected.size)} ${what}? ${kind === 'POS_VENDAS' ? 'Ficam como Resolvido e a' : 'A'}s conversas abertas desses clientes são finalizadas (nada é enviado a eles).`)) close.mutate()
              }}
            >
              {close.isPending ? <Loader2Icon className="animate-spin" /> : <CircleCheckIcon />}
              Fechar {kind === 'PRE_VENDAS' ? 'pré-venda' : 'pós-venda'}
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>
            Limpar seleção
          </Button>
        </div>
      )}

      {list.isLoading && <TableSkeleton />}
      {list.error && <ErrorState error={list.error} onRetry={() => list.refetch()} />}
      {data && data.items.length === 0 && (
        <EmptyState
          icon={activeFilters ? SearchXIcon : InboxIcon}
          title={activeFilters ? 'Nenhum atendimento com esses filtros' : 'Nenhum atendimento ainda'}
          description={activeFilters ? 'Tire um dos filtros acima ou limpe todos para ver a lista inteira.' : 'Registre o primeiro atendimento ou importe a planilha atual.'}
          action={
            activeFilters || can(info.module, 'create') || me?.role.isSystem ? (
              <div className="flex flex-wrap justify-center gap-2">
                {activeFilters > 0 && (
                  <Button size="sm" variant="outline" onClick={clearFilters}>
                    <FilterXIcon /> Limpar filtros
                  </Button>
                )}
                {!activeFilters && me?.role.isSystem && (
                  <Button size="sm" variant="outline" onClick={() => setImporting(true)}>
                    <UploadIcon /> Importar planilha
                  </Button>
                )}
                {can(info.module, 'create') && (
                  <Button size="sm" onClick={() => setOpen('new')}>
                    <PlusIcon /> Novo atendimento
                  </Button>
                )}
              </div>
            ) : undefined
          }
        />
      )}

      {data && data.items.length > 0 && (
        <Card className="overflow-hidden py-0">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  {canEdit && (
                    <TableHead className="w-10">
                      <Checkbox
                        checked={allOnPage}
                        onCheckedChange={(c) => setSelected(new Set(c ? data.items.map((r) => r.id) : []))}
                        aria-label="Selecionar todos desta página"
                      />
                    </TableHead>
                  )}
                  <TableHead className="w-24">Data</TableHead>
                  <TableHead>Cliente</TableHead>
                  <TableHead className="hidden lg:table-cell">Origem</TableHead>
                  <TableHead className="hidden xl:table-cell">Interesse</TableHead>
                  <TableHead className="hidden md:table-cell">UF</TableHead>
                  <TableHead className="hidden 2xl:table-cell">Unidade</TableHead>
                  <TableHead className="min-w-36">Vendedor</TableHead>
                  <TableHead className="w-20 text-center">Repassou</TableHead>
                  <TableHead className="w-28">Retorno</TableHead>
                  <TableHead className="w-32">Venda</TableHead>
                  {kind === 'POS_VENDAS' && <TableHead className="w-40">Pós-venda</TableHead>}
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((r) => (
                  <TableRow key={r.id} className={cn('cursor-pointer', r.overdue && 'bg-amber-500/5', waitingMin(r) !== null && waitingMin(r)! >= newMinutes && 'bg-rose-500/5')} onClick={() => setOpen(r)}>
                    {canEdit && (
                      <TableCell onClick={(e) => e.stopPropagation()}>
                        <Checkbox
                          checked={selected.has(r.id)}
                          onCheckedChange={(c) =>
                            setSelected((s) => {
                              const n = new Set(s)
                              if (c) n.add(r.id)
                              else n.delete(r.id)
                              return n
                            })
                          }
                          aria-label={`Selecionar ${r.name}`}
                        />
                      </TableCell>
                    )}
                    <TableCell className="text-sm whitespace-nowrap tabular-nums">{formatDay(r.leadAt)}</TableCell>
                    <TableCell className="max-w-64">
                      <p className="flex items-center gap-1.5 font-medium">
                        <span className="truncate">{r.name}</span>
                        {waitingMin(r) !== null && (
                          <Badge variant="outline" className={cn('shrink-0 font-normal', waitingMin(r)! >= newMinutes ? 'border-rose-500/50 text-rose-700 dark:text-rose-300' : 'border-sky-500/50 text-sky-700 dark:text-sky-300')} title="Ninguém atendeu ainda">
                            {waitingMin(r)! >= newMinutes ? `aguardando há ${minutesLabel(waitingMin(r)!)}` : 'nova'}
                          </Badge>
                        )}
                        {r.callOverdue && (
                          <Badge variant="outline" className="shrink-0 gap-1 border-violet-500/50 font-normal text-violet-700 dark:text-violet-300" title={`Prazo para chamar o cliente: ${r.callDueAt ? dateTime(r.callDueAt) : '—'}`}>
                            <PhoneCallIcon className="size-3" /> chamar cliente
                          </Badge>
                        )}
                      </p>
                      <p className="truncate text-xs text-muted-foreground">
                        {[r.customerCode && `Cód. ${r.customerCode}`, formatPhone(r.phone)].filter(Boolean).join(' · ') || '—'}
                      </p>
                    </TableCell>
                    <TableCell className="hidden max-w-48 text-sm lg:table-cell">
                      <p className="truncate">{r.originId ? names.get(r.originId) : '—'}</p>
                      {r.adsLabel && (
                        <p className="truncate text-xs text-sky-700 dark:text-sky-300" title={`Google Ads: ${r.adsLabel}`}>
                          Google Ads · {r.adsLabel}
                        </p>
                      )}
                      {r.entryPage && (
                        <p className="truncate text-xs text-muted-foreground" title={`Página de entrada: ${r.entryPage}${r.entryChannel ? ` · pelo ${r.entryChannel}` : ''}`}>
                          {r.entryPage}
                        </p>
                      )}
                    </TableCell>
                    <TableCell className="hidden max-w-48 truncate text-sm xl:table-cell">
                      {[...r.brandIds, ...r.partTypeIds].map((id) => names.get(id)).filter(Boolean).join(', ') || '—'}
                    </TableCell>
                    <TableCell className="hidden text-sm md:table-cell">{r.country !== 'BR' ? r.country : (r.state ?? '—')}</TableCell>
                    <TableCell className="hidden text-sm whitespace-nowrap 2xl:table-cell">{r.unitId ? names.get(r.unitId) : '—'}</TableCell>
                    <TableCell onClick={(e) => e.stopPropagation()}>
                      {canEdit ? (
                        <Select
                          value={r.sellerId ?? ALL}
                          onValueChange={(v) => quick.mutate({ id: r.id, data: { sellerId: v === ALL ? null : v } })}
                        >
                          <SelectTrigger size="sm" className="h-7 w-full border-transparent bg-transparent px-1.5 shadow-none hover:border-input" aria-label={`Vendedor de ${r.name}`}>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value={ALL}>
                              <span className="text-muted-foreground">Sem vendedor</span>
                            </SelectItem>
                            {o?.sellers.filter((s) => s.active || s.id === r.sellerId).map((s) => (
                              <SelectItem key={s.id} value={s.id}>
                                {s.name}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      ) : (
                        <span className="text-sm">{r.sellerId ? names.get(r.sellerId) : '—'}</span>
                      )}
                    </TableCell>
                    <TableCell className="text-center" onClick={(e) => e.stopPropagation()}>
                      <Switch
                        checked={r.forwarded}
                        disabled={!canEdit}
                        onCheckedChange={(c) => quick.mutate({ id: r.id, data: { forwarded: c } })}
                        aria-label={`Repassou ${r.name} ao vendedor`}
                      />
                    </TableCell>
                    <TableCell onClick={(e) => e.stopPropagation()}>
                      {r.forwarded ? (
                        <Select
                          value={r.returnStatus ?? 'PENDENTE'}
                          disabled={!canEdit}
                          onValueChange={(v) => quick.mutate({ id: r.id, data: { returnStatus: v as ReturnStatus } })}
                        >
                          <SelectTrigger
                            size="sm"
                            className={cn('h-7 w-full border-transparent bg-transparent px-1.5 shadow-none hover:border-input', r.overdue && 'font-medium text-amber-700 dark:text-amber-400')}
                            aria-label={`Retorno do vendedor para ${r.name}`}
                          >
                            {r.overdue && <AlertTriangleIcon className="size-3.5" aria-label="Sem retorno além do prazo" />}
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {(['SIM', 'NAO', 'PENDENTE'] as const).map((s) => (
                              <SelectItem key={s} value={s}>
                                {RETURN_LABEL[s]}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      ) : (
                        <span className="px-1.5 text-sm text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline" className={SALE_BADGE[r.saleStatus]}>
                        {SALE_LABEL[r.saleStatus]}
                      </Badge>
                      {r.saleStatus === 'SIM' && r.saleValue !== null && <p className="mt-0.5 text-xs text-muted-foreground tabular-nums">{brl.format(r.saleValue)}</p>}
                      {r.saleStatus === 'NAO' && r.lostReasonId && <p className="mt-0.5 truncate text-xs text-muted-foreground">{names.get(r.lostReasonId)}</p>}
                      {r.closedAt && kind === 'PRE_VENDAS' && (
                        <p className="mt-0.5 text-xs text-muted-foreground" title={`Fechada em ${dateTime(r.closedAt)}`}>
                          Fechada
                        </p>
                      )}
                    </TableCell>
                    {kind === 'POS_VENDAS' && (
                      <TableCell>
                        {r.followStatus ? (
                          <>
                            <p className="text-sm">{FOLLOW_LABEL[r.followStatus]}</p>
                            <FollowDeadline r={r} />
                          </>
                        ) : (
                          <span className="text-sm text-muted-foreground">—</span>
                        )}
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <div className="flex items-center justify-between border-t px-4 py-2 text-sm text-muted-foreground">
            <span>
              {int.format(data.total)} atendimento(s) · página {page} de {totalPages}
            </span>
            <div className="flex gap-1">
              <Button variant="ghost" size="icon" className="size-8" disabled={page <= 1} onClick={() => setFilterPage(page - 1)} aria-label="Página anterior">
                <ChevronLeftIcon />
              </Button>
              <Button variant="ghost" size="icon" className="size-8" disabled={page >= totalPages} onClick={() => setFilterPage(page + 1)} aria-label="Próxima página">
                <ChevronRightIcon />
              </Button>
            </div>
          </div>
        </Card>
      )}

      {open && <RecordSheet kind={kind} record={open === 'new' ? null : open} onClose={() => setOpen(null)} />}
      {importing && <ImportDialog kind={kind} onClose={() => setImporting(false)} />}
      {digest && <SellerDigestDialog onClose={() => setDigest(false)} />}
      {clearing && (
        <ClearDialog
          onClose={() => setClearing(false)}
          onImport={() => {
            setClearing(false)
            setImporting(true)
          }}
        />
      )}
    </>
  )

  function setFilterPage(p: number) {
    const next = new URLSearchParams(params)
    next.set('page', String(p))
    setParams(next, { replace: true })
  }
}

/** Prazo do primeiro contato do pós-venda, recalculado a cada minuto. */
function FollowDeadline({ r }: { r: ServiceRecord }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(t)
  }, [])
  const d = followDeadline(r, now)
  if (!d) return null
  return <p className={cn('text-xs', DEADLINE_TONE[d.tone])}>{d.text}</p>
}
