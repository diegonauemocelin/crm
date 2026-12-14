// Reativação de clientes adormecidos: listas do ERP (consumidor final, revenda), envio pelo WhatsApp do vendedor de
// cada cliente, fluxos de marketing e o funil de quem recebeu, respondeu, entrou em atendimento e comprou.

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { BotIcon, DownloadIcon, FileUpIcon, Loader2Icon, PaperclipIcon, PauseIcon, PlayIcon, SearchIcon, SendIcon, ShieldCheckIcon, SquareIcon, Trash2Icon, UsersIcon, ZapIcon } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { toast } from 'sonner'
import { EmptyState, ErrorState, PageHeader, RequirePermission, TableSkeleton } from '@/components/page'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { WaImagePicker } from '@/components/wa-image-picker'
import { api, errorMessage } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { dateTime } from '@/lib/format'
import { cn } from '@/lib/utils'

type Status = 'SEM_TELEFONE' | 'NAO_ENVIADO' | 'ENVIADO' | 'RESPONDEU' | 'PRE_VENDA' | 'PERDEU' | 'VENDEU'
const STATUS: Record<Status, { label: string; cls: string }> = {
  SEM_TELEFONE: { label: 'Sem WhatsApp', cls: 'text-muted-foreground' },
  NAO_ENVIADO: { label: 'Não enviado', cls: 'border-sky-500/40 text-sky-700 dark:text-sky-300' },
  ENVIADO: { label: 'Enviado, sem resposta', cls: 'border-amber-500/50 text-amber-700 dark:text-amber-300' },
  RESPONDEU: { label: 'Respondeu', cls: 'border-violet-500/40 text-violet-700 dark:text-violet-300' },
  PRE_VENDA: { label: 'Em atendimento', cls: 'border-violet-500/40 text-violet-700 dark:text-violet-300' },
  PERDEU: { label: 'Perdida', cls: 'border-red-500/40 text-red-700 dark:text-red-400' },
  VENDEU: { label: 'Comprou', cls: 'border-[#006300]/40 text-[#006300] dark:text-[#0ca30c]' },
}
const KINDS = { CONSUMIDOR: 'Consumidor final', REVENDA: 'Revenda', OUTRO: 'Outro' } as const

interface Funnel {
  total: number
  comWhatsapp: number
  receberam: number
  responderam: number
  emAtendimento: number
  perderam: number
  compraram: number
  vendido: number
  taxaResposta: number | null
  faturamentoAnterior: number
}
interface ListRow extends Funnel {
  id: string
  name: string
  kind: keyof typeof KINDS
  kindLabel: string
  createdAt: string
  sending: { left: number; paused: boolean; startAt: string | null } | null
}
interface Overview {
  total: Funnel
  lists: ListRow[]
  sellers: (Funnel & { seller: string })[]
  nextWindow: string | null
  numbers?: { id: string; name: string; status: string }[]
  limits?: Limits
}
interface Limits {
  porDia: number
  min: number
  max: number
}
interface Member {
  id: string
  listId: string
  code: string
  name: string
  sellerName: string | null
  state: string | null
  phone: string | null
  landline?: boolean
  lastSaleAt: string | null
  daysWithoutPurchase: number | null
  revenue360: number | null
  firstSentAt: string | null
  lastSentAt: string | null
  sentCount: number
  respondedAt: string | null
  replyNote?: string | null
  recordId: string | null
  saleValue: number | null
  status: Status
}

const brl = (v: number | null | undefined) => (v ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 })
const pct = (v: number | null) => (v === null ? '—' : `${v.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`)
const phoneBr = (p: string | null) => (p ? p.replace(/^\+55(\d{2})(\d{4,5})(\d{4})$/, '($1) $2-$3') : '')

export function ReativacaoPage() {
  return (
    <RequirePermission module="reativacao">
      <Reativacao />
    </RequirePermission>
  )
}

function Reativacao() {
  const { can } = useAuth()
  const creatable = can('reativacao', 'create')
  const q = useQuery({ queryKey: ['reativacao'], queryFn: () => api.get<Overview>('/reativacao'), refetchInterval: 30_000 })
  const [importing, setImporting] = useState<{ listId?: string } | null>(null)
  const [sending, setSending] = useState<ListRow | null>(null)
  const [flow, setFlow] = useState<ListRow | null>(null)
  const [listFilter, setListFilter] = useState('')
  const [limitsOpen, setLimitsOpen] = useState(false)
  const d = q.data
  return (
    <div className="space-y-5">
      <PageHeader
        title="Reativação de clientes"
        description="Clientes que pararam de comprar: importe a lista do ERP, mande mensagens pelo WhatsApp do vendedor de cada um (com intervalo entre as mensagens e só em horário comercial) e acompanhe quem respondeu, entrou em atendimento e voltou a comprar."
        actions={
          <div className="flex flex-wrap gap-2">
            {can('reativacao', 'edit') && (
              <Button variant="outline" onClick={() => setLimitsOpen(true)}>
                <ShieldCheckIcon aria-hidden /> Limites de envio
              </Button>
            )}
            {creatable && (
              <Button onClick={() => setImporting({})}>
                <FileUpIcon aria-hidden /> Importar planilha
              </Button>
            )}
          </div>
        }
      />
      {q.isLoading ? (
        <TableSkeleton rows={6} />
      ) : q.error ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : !d?.lists.length ? (
        <EmptyState icon={UsersIcon} title="Nenhuma lista ainda" description="Importe a planilha de clientes sem comprar do ERP (ex.: consumidor final e revenda em listas separadas). O telefone pode vir depois: importe a mesma lista de novo com a coluna de celular." />
      ) : (
        <>
          <FunnelTiles f={d.total} />
          {d.limits && (
            <p className="text-xs text-muted-foreground">
              Proteção do número: até {d.limits.porDia} mensagens de reativação por dia em cada número, com {d.limits.min} a {d.limits.max} minutos entre elas. O anexo vai só para quem já respondeu.
            </p>
          )}
          {d.nextWindow && <p className="text-xs text-muted-foreground">Fora do horário de envio (segunda a sexta, 8h às 18h). As mensagens na fila saem a partir de {dateTime(d.nextWindow)}.</p>}
          <div className="grid gap-3 lg:grid-cols-2">
            {d.lists.map((l) => (
              <ListCard key={l.id} l={l} creatable={creatable} onSend={() => setSending(l)} onFlow={() => setFlow(l)} onImport={() => setImporting({ listId: l.id })} onOpen={() => setListFilter(l.id)} />
            ))}
          </div>
          <Tabs defaultValue="clientes">
            <TabsList>
              <TabsTrigger value="clientes">Clientes</TabsTrigger>
              <TabsTrigger value="vendedores">Por vendedor</TabsTrigger>
              <TabsTrigger value="envios">Envios</TabsTrigger>
            </TabsList>
            <TabsContent value="clientes">
              <Members lists={d.lists} sellers={d.sellers.map((s) => s.seller)} listId={listFilter} setListId={setListFilter} />
            </TabsContent>
            <TabsContent value="vendedores">
              <Sellers rows={d.sellers} />
            </TabsContent>
            <TabsContent value="envios">
              <Sends lists={d.lists} />
            </TabsContent>
          </Tabs>
        </>
      )}
      {importing && <ImportDialog lists={d?.lists ?? []} listId={importing.listId} onClose={() => setImporting(null)} />}
      {sending && <SendDialog list={sending} numbers={q.data?.numbers ?? []} onClose={() => setSending(null)} />}
      {limitsOpen && d?.limits && <LimitsDialog value={d.limits} onClose={() => setLimitsOpen(false)} />}
      {flow && <FlowDialog list={flow} onClose={() => setFlow(null)} />}
    </div>
  )
}

function FunnelTiles({ f }: { f: Funnel }) {
  const tiles: [string, string, string?][] = [
    ['Clientes na reativação', f.total.toLocaleString('pt-BR'), `${brl(f.faturamentoAnterior)} comprados nos 12 meses antes de parar`],
    ['Com WhatsApp', f.comWhatsapp.toLocaleString('pt-BR'), f.total ? `${Math.round((f.comWhatsapp / f.total) * 100)}% da lista` : undefined],
    ['Receberam mensagem', f.receberam.toLocaleString('pt-BR')],
    ['Responderam', f.responderam.toLocaleString('pt-BR'), `taxa de resposta ${pct(f.taxaResposta)}`],
    ['Em atendimento', f.emAtendimento.toLocaleString('pt-BR'), 'pré-vendas abertas'],
    ['Perdidas', f.perderam.toLocaleString('pt-BR'), 'pré-vendas finalizadas sem venda'],
    ['Voltaram a comprar', f.compraram.toLocaleString('pt-BR'), `${brl(f.vendido)} vendidos`],
  ]
  return (
    <div className="grid gap-3 sm:grid-cols-4 xl:grid-cols-7">
      {tiles.map(([label, value, hint], i) => (
        <div key={label} className={cn('rounded-lg border p-3', i === 6 && 'border-[#006300]/40', i === 5 && f.perderam > 0 && 'border-red-500/40')}>
          <p className="text-xs text-muted-foreground">{label}</p>
          <p className={cn('text-2xl font-semibold tabular-nums', i === 6 && 'text-[#006300] dark:text-[#0ca30c]', i === 5 && f.perderam > 0 && 'text-red-600 dark:text-red-400')}>{value}</p>
          {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
        </div>
      ))}
    </div>
  )
}

function ListCard({ l, creatable, onSend, onFlow, onImport, onOpen }: { l: ListRow; creatable: boolean; onSend: () => void; onFlow: () => void; onImport: () => void; onOpen: () => void }) {
  const qc = useQueryClient()
  const { can } = useAuth()
  const [downloading, setDownloading] = useState(false)
  const download = () => {
    setDownloading(true)
    api
      .download(`/reativacao/listas/${l.id}/exportar`, `reativacao-${l.name}.csv`)
      .catch((e: unknown) => toast.error(errorMessage(e)))
      .finally(() => setDownloading(false))
  }
  const del = useMutation({
    mutationFn: () => api.delete(`/reativacao/listas/${l.id}`),
    onSuccess: () => (toast.success('Lista apagada.'), void qc.invalidateQueries({ queryKey: ['reativacao'] })),
    onError: (e) => toast.error(errorMessage(e)),
  })
  const steps: [string, number][] = [
    ['Com WhatsApp', l.comWhatsapp],
    ['Receberam', l.receberam],
    ['Responderam', l.responderam],
    ['Em atendimento', l.emAtendimento],
    ['Perderam', l.perderam],
    ['Compraram', l.compraram],
  ]
  return (
    <div className="space-y-3 rounded-lg border p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <button type="button" className="text-left font-semibold hover:underline" onClick={onOpen}>
            {l.name}
          </button>
          <p className="text-xs text-muted-foreground">
            <Badge variant="outline" className="mr-1">
              {l.kindLabel}
            </Badge>
            {l.total} clientes · {brl(l.faturamentoAnterior)} nos 12 meses antes de parar
          </p>
        </div>
        <div className="text-right">
          <p className="text-2xl font-semibold tabular-nums">{pct(l.taxaResposta)}</p>
          <p className="text-xs text-muted-foreground">responderam</p>
        </div>
      </div>
      <div className="space-y-1">
        {steps.map(([label, n]) => (
          <div key={label} className="flex items-center gap-2 text-xs">
            <span className="w-28 shrink-0 text-muted-foreground">{label}</span>
            <div className="h-2 flex-1 overflow-hidden rounded bg-muted">
              <div className="h-full rounded bg-primary" style={{ width: `${l.total ? Math.max(n ? 2 : 0, (n / l.total) * 100) : 0}%` }} />
            </div>
            <span className="w-10 text-right tabular-nums">{n}</span>
          </div>
        ))}
        {l.vendido > 0 && <p className="text-right text-xs font-medium text-[#006300] dark:text-[#0ca30c]">{brl(l.vendido)} vendidos</p>}
      </div>
      {l.sending && <p className="rounded-md bg-muted px-2 py-1 text-xs">{l.sending.paused ? 'Envio pausado' : l.sending.startAt ? `Programado para ${dateTime(l.sending.startAt)}` : 'Enviando'}: {l.sending.left} mensagem(ns) na fila. Veja na aba Envios.</p>}
      <div className="flex flex-wrap gap-2">
        {creatable && (
          <>
            <Button size="sm" onClick={onSend} disabled={!!l.sending}>
              <SendIcon aria-hidden /> Enviar mensagem
            </Button>
            <Button size="sm" variant="outline" onClick={onFlow}>
              <BotIcon aria-hidden /> Colocar em fluxo
            </Button>
            <Button size="sm" variant="outline" onClick={onImport}>
              <FileUpIcon aria-hidden /> Atualizar pela planilha
            </Button>
          </>
        )}
        <Button size="sm" variant="outline" disabled={downloading} onClick={download}>
          {downloading ? <Loader2Icon className="animate-spin" aria-hidden /> : <DownloadIcon aria-hidden />} Baixar lista
        </Button>
        {creatable && can('reativacao', 'delete') && (
            <Button size="sm" variant="ghost" className="text-destructive" disabled={del.isPending} onClick={() => confirm(`Apagar a lista "${l.name}"? Os leads e as pré-vendas continuam no CRM.`) && del.mutate()}>
              <Trash2Icon aria-hidden />
            </Button>
          )}
      </div>
    </div>
  )
}

function Members({ lists, sellers, listId, setListId }: { lists: ListRow[]; sellers: string[]; listId: string; setListId: (v: string) => void }) {
  const [status, setStatus] = useState('')
  const [seller, setSeller] = useState('')
  const [search, setSearch] = useState('')
  const [term, setTerm] = useState('')
  const qs = new URLSearchParams()
  if (listId) qs.set('lista', listId)
  if (status) qs.set('situacao', status)
  if (seller) qs.set('vendedor', seller)
  if (term) qs.set('busca', term)
  const q = useQuery({ queryKey: ['reativacao', 'clientes', qs.toString()], queryFn: () => api.get<Member[]>(`/reativacao/clientes?${qs}`) })
  const sel = 'h-9 rounded-md border bg-transparent px-2 text-sm'
  return (
    <div className="space-y-3 pt-2">
      <div className="flex flex-wrap items-center gap-2">
        <form
          className="relative min-w-0 flex-1 sm:max-w-sm"
          onSubmit={(e) => {
            e.preventDefault()
            setTerm(search.trim())
          }}
        >
          <SearchIcon className="absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input className="pl-8" placeholder="Nome, código ou telefone" value={search} onChange={(e) => setSearch(e.target.value)} />
        </form>
        <select className={sel} aria-label="Lista" value={listId} onChange={(e) => setListId(e.target.value)}>
          <option value="">Todas as listas</option>
          {lists.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
        </select>
        <select className={sel} aria-label="Situação" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">Todas as situações</option>
          {Object.entries(STATUS).map(([k, v]) => (
            <option key={k} value={k}>
              {v.label}
            </option>
          ))}
        </select>
        <select className={sel} aria-label="Vendedor" value={seller} onChange={(e) => setSeller(e.target.value)}>
          <option value="">Todos os vendedores</option>
          {sellers.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </div>
      {q.isLoading ? (
        <TableSkeleton rows={6} />
      ) : q.error ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : !q.data?.length ? (
        <p className="py-6 text-center text-sm text-muted-foreground">Nenhum cliente nesta escolha.</p>
      ) : (
        <>
          <p className="text-xs text-muted-foreground">{q.data.length} cliente(s), os que mais compravam primeiro.</p>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Cliente</TableHead>
                <TableHead>Vendedor</TableHead>
                <TableHead className="text-right">Sem comprar</TableHead>
                <TableHead className="text-right">Comprava (12 meses)</TableHead>
                <TableHead>WhatsApp</TableHead>
                <TableHead>Situação</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {q.data.map((m) => (
                <TableRow key={m.id}>
                  <TableCell className="text-sm">
                    <span className="font-medium">{m.name}</span>
                    <span className="block text-xs text-muted-foreground">
                      cód. {m.code}
                      {m.state ? ` · ${m.state}` : ''}
                    </span>
                  </TableCell>
                  <TableCell className="text-sm">{m.sellerName ?? '—'}</TableCell>
                  <TableCell className={cn('text-right text-sm tabular-nums', (m.daysWithoutPurchase ?? 0) > 180 && 'text-destructive')}>{m.daysWithoutPurchase === null ? '—' : `${m.daysWithoutPurchase} dias`}</TableCell>
                  <TableCell className="text-right text-sm tabular-nums">{m.revenue360 === null ? '—' : brl(m.revenue360)}</TableCell>
                  <TableCell className="text-sm">
                    {m.phone ? phoneBr(m.phone) : <PhoneEdit member={m} />}
                    {m.landline && (
                      <span className="block text-xs text-amber-700 dark:text-amber-300">
                        fixo, sem WhatsApp <PhoneEdit member={m} />
                      </span>
                    )}
                  </TableCell>
                  <TableCell>
                    <Badge variant="outline" className={STATUS[m.status].cls}>
                      {STATUS[m.status].label}
                    </Badge>
                    <span className="block text-xs text-muted-foreground">
                      {m.status === 'VENDEU' && m.saleValue ? `${brl(m.saleValue)} · ` : ''}
                      {m.respondedAt ? `respondeu ${dateTime(m.respondedAt)}` : m.lastSentAt ? `${m.sentCount} mensagem(ns), última ${dateTime(m.lastSentAt)}` : ''}
                    </span>
                    {m.replyNote && !m.respondedAt && <span className="block text-xs text-amber-700 dark:text-amber-300">{m.replyNote}</span>}
                    {m.recordId && (
                      <Link className="text-xs underline underline-offset-2" to={`/pre-vendas?abrir=${m.recordId}`}>
                        ver pré-venda
                      </Link>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </>
      )}
    </div>
  )
}

function PhoneEdit({ member }: { member: Member }) {
  const qc = useQueryClient()
  const { can } = useAuth()
  const [v, setV] = useState('')
  const save = useMutation({
    mutationFn: () => api.put(`/reativacao/clientes/${member.id}/telefone`, { phone: v }),
    onSuccess: () => (toast.success('Telefone salvo.'), void qc.invalidateQueries({ queryKey: ['reativacao'] })),
    onError: (e) => toast.error(errorMessage(e)),
  })
  if (!can('reativacao', 'edit')) return <span className="text-muted-foreground">sem telefone</span>
  return (
    <form
      className="flex gap-1"
      onSubmit={(e) => {
        e.preventDefault()
        if (v.trim()) save.mutate()
      }}
    >
      <Input className="h-8 w-36" placeholder="DDD + número" value={v} onChange={(e) => setV(e.target.value)} aria-label={`WhatsApp de ${member.name}`} />
      <Button size="sm" variant="outline" type="submit" disabled={save.isPending || !v.trim()}>
        Salvar
      </Button>
    </form>
  )
}

function Sellers({ rows }: { rows: (Funnel & { seller: string })[] }) {
  return (
    <Table className="mt-2">
      <TableHeader>
        <TableRow>
          <TableHead>Vendedor</TableHead>
          <TableHead className="text-right">Clientes</TableHead>
          <TableHead className="text-right">Com WhatsApp</TableHead>
          <TableHead className="text-right">Receberam</TableHead>
          <TableHead className="text-right">Responderam</TableHead>
          <TableHead className="text-right">Taxa</TableHead>
          <TableHead className="text-right">Em atendimento</TableHead>
          <TableHead className="text-right">Perderam</TableHead>
          <TableHead className="text-right">Compraram</TableHead>
          <TableHead className="text-right">Vendido</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((s) => (
          <TableRow key={s.seller}>
            <TableCell className="text-sm font-medium">{s.seller}</TableCell>
            <TableCell className="text-right tabular-nums">{s.total}</TableCell>
            <TableCell className={cn('text-right tabular-nums', s.comWhatsapp < s.total && 'text-amber-700 dark:text-amber-300')}>{s.comWhatsapp}</TableCell>
            <TableCell className="text-right tabular-nums">{s.receberam}</TableCell>
            <TableCell className="text-right tabular-nums">{s.responderam}</TableCell>
            <TableCell className="text-right tabular-nums">{pct(s.taxaResposta)}</TableCell>
            <TableCell className="text-right tabular-nums">{s.emAtendimento}</TableCell>
            <TableCell className="text-right tabular-nums">{s.perderam}</TableCell>
            <TableCell className="text-right tabular-nums">{s.compraram}</TableCell>
            <TableCell className="text-right tabular-nums">{brl(s.vendido)}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}

interface SendRow {
  id: string
  text: string
  status: string
  total: number
  createdByName: string
  createdAt: string
  finishedAt: string | null
  startAt: string | null
  pauseReason?: string | null
  counts: Record<string, number>
}
const SEND_STATUS: Record<string, string> = { FILA: 'Enviando', PAUSADO: 'Pausado', CONCLUIDO: 'Concluído', CANCELADO: 'Cancelado' }

function Sends({ lists }: { lists: ListRow[] }) {
  const [listId, setListId] = useState(lists[0]?.id ?? '')
  const qc = useQueryClient()
  const { can } = useAuth()
  const q = useQuery({ queryKey: ['reativacao', 'envios', listId], queryFn: () => api.get<SendRow[]>(`/reativacao/listas/${listId}/envios`), enabled: !!listId, refetchInterval: 20_000 })
  const act = useMutation({
    mutationFn: ({ id, a }: { id: string; a: 'pausar' | 'retomar' | 'cancelar' }) => api.post(`/reativacao/envios/${id}/${a}`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['reativacao'] }),
    onError: (e) => toast.error(errorMessage(e)),
  })
  return (
    <div className="space-y-3 pt-2">
      <select className="h-9 rounded-md border bg-transparent px-2 text-sm" aria-label="Lista" value={listId} onChange={(e) => setListId(e.target.value)}>
        {lists.map((l) => (
          <option key={l.id} value={l.id}>
            {l.name}
          </option>
        ))}
      </select>
      {!q.data?.length ? (
        <p className="py-6 text-center text-sm text-muted-foreground">Nenhum envio nesta lista.</p>
      ) : (
        q.data.map((s) => (
          <div key={s.id} className="space-y-2 rounded-lg border p-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p>
                <Badge variant="outline">{s.status === 'FILA' && s.startAt && new Date(s.startAt) > new Date() ? `Programado para ${dateTime(s.startAt)}` : (SEND_STATUS[s.status] ?? s.status)}</Badge> <span className="text-muted-foreground">por {s.createdByName} em {dateTime(s.createdAt)}</span>
              </p>
              {can('reativacao', 'edit') && ['FILA', 'PAUSADO'].includes(s.status) && (
                <div className="flex gap-1">
                  {s.status === 'FILA' ? (
                    <Button size="sm" variant="outline" onClick={() => act.mutate({ id: s.id, a: 'pausar' })}>
                      <PauseIcon aria-hidden /> Pausar
                    </Button>
                  ) : (
                    <Button size="sm" variant="outline" onClick={() => act.mutate({ id: s.id, a: 'retomar' })}>
                      <PlayIcon aria-hidden /> Retomar
                    </Button>
                  )}
                  <Button size="sm" variant="ghost" className="text-destructive" onClick={() => confirm('Cancelar as mensagens que ainda não saíram?') && act.mutate({ id: s.id, a: 'cancelar' })}>
                    <SquareIcon aria-hidden /> Cancelar
                  </Button>
                </div>
              )}
            </div>
            {s.status === 'PAUSADO' && s.pauseReason && <p className="rounded-md border border-red-500/40 bg-red-500/10 px-2 py-1 text-xs text-red-700 dark:text-red-300">{s.pauseReason}</p>}
            <p className="line-clamp-3 whitespace-pre-wrap text-muted-foreground">{s.text}</p>
            <p className="text-xs">
              {s.counts.ENVIADO ?? 0} enviada(s) de {s.total} · {s.counts.PENDENTE ?? 0} na fila · {s.counts.PULADO ?? 0} pulada(s) · {s.counts.ERRO ?? 0} com erro
            </p>
            <SendDetails id={s.id} />
          </div>
        ))
      )}
    </div>
  )
}

function SendDetails({ id }: { id: string }) {
  const [open, setOpen] = useState(false)
  const q = useQuery({ queryKey: ['reativacao', 'envio', id], queryFn: () => api.get<{ id: string; status: string; error: string | null; sentAt: string | null; member: { name: string; sellerName: string | null } | null }[]>(`/reativacao/envios/${id}`), enabled: open })
  const problems = (q.data ?? []).filter((i) => i.status === 'PULADO' || i.status === 'ERRO')
  return (
    <div>
      <button type="button" className="text-xs underline underline-offset-2" onClick={() => setOpen((v) => !v)}>
        {open ? 'Esconder' : 'Ver os que não saíram e o motivo'}
      </button>
      {open && (
        <ul className="mt-2 space-y-1 text-xs">
          {q.isLoading ? <li>Carregando…</li> : !problems.length ? <li className="text-muted-foreground">Nenhum problema.</li> : problems.map((i) => (
            <li key={i.id}>
              <span className="font-medium">{i.member?.name ?? 'Cliente'}</span> ({i.member?.sellerName ?? 'sem vendedor'}): {i.error}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

interface ImportResult {
  listId: string
  listName: string
  total: number
  novos: number
  atualizados: number
  leadsCriados: number
  comWhatsapp: number
  semTelefone: number
  telefonesFixos: string[]
  telefonesInvalidos: string[]
  vendedoresNaoEncontrados: string[]
}

function ImportDialog({ lists, listId, onClose }: { lists: ListRow[]; listId?: string; onClose: () => void }) {
  const qc = useQueryClient()
  const [target, setTarget] = useState(listId ?? '')
  const [name, setName] = useState('')
  const [kind, setKind] = useState<keyof typeof KINDS>('CONSUMIDOR')
  const [file, setFile] = useState<File | null>(null)
  const [result, setResult] = useState<ImportResult | null>(null)
  const send = useMutation({
    mutationFn: () => {
      const form = new FormData()
      form.append('file', file!)
      if (target) form.append('listId', target)
      else {
        form.append('kind', kind)
        if (name.trim()) form.append('name', name.trim())
      }
      return api.post<ImportResult>('/reativacao/importar', form)
    },
    onSuccess: (r) => (setResult(r), void qc.invalidateQueries({ queryKey: ['reativacao'] })),
    onError: (e) => toast.error(errorMessage(e)),
  })
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Importar planilha de clientes</DialogTitle>
          <DialogDescription>
            A planilha do ERP (.xls, .xlsx ou .csv) com o código e o nome do cliente; o vendedor, o estado, a última venda, o faturamento e o celular, quando vierem. Cada cliente é ligado ao cadastro do CRM pelo código (e criado, se não existir). Importar de novo a mesma lista atualiza, por exemplo, com os telefones.
          </DialogDescription>
        </DialogHeader>
        {result ? (
          <div className="space-y-2 text-sm">
            <p className="font-medium">
              Lista "{result.listName}": {result.total} cliente(s) ({result.novos} novo(s), {result.atualizados} atualizado(s)).
            </p>
            <ul className="list-disc space-y-1 pl-5">
              <li>{result.comWhatsapp} com celular (WhatsApp) e {result.semTelefone} sem telefone.</li>
              {result.telefonesFixos.length > 0 && <li className="text-amber-700 dark:text-amber-300">{result.telefonesFixos.length} só com telefone fixo (não recebem pelo WhatsApp; digite o celular na lista de clientes): {result.telefonesFixos.slice(0, 10).join(', ')}{result.telefonesFixos.length > 10 ? '…' : ''}</li>}
              {result.leadsCriados > 0 && <li>{result.leadsCriados} cliente(s) não estavam no CRM e foram cadastrados.</li>}
              {result.vendedoresNaoEncontrados.length > 0 && <li className="text-amber-700 dark:text-amber-300">Vendedor não encontrado no CRM (sem número para enviar): {result.vendedoresNaoEncontrados.join(', ')}.</li>}
              {result.telefonesInvalidos.length > 0 && <li className="text-amber-700 dark:text-amber-300">Telefones inválidos: {result.telefonesInvalidos.slice(0, 10).join('; ')}{result.telefonesInvalidos.length > 10 ? '…' : ''}</li>}
            </ul>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="ri-list">Lista</Label>
              <select id="ri-list" className="h-9 w-full rounded-md border bg-transparent px-2 text-sm" value={target} onChange={(e) => setTarget(e.target.value)}>
                <option value="">Nova lista</option>
                {lists.map((l) => (
                  <option key={l.id} value={l.id}>
                    Atualizar "{l.name}"
                  </option>
                ))}
              </select>
            </div>
            {!target && (
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="ri-name">Nome da lista</Label>
                  <Input id="ri-name" maxLength={80} placeholder="Ex.: Consumidor final +90 dias" value={name} onChange={(e) => setName(e.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="ri-kind">Público</Label>
                  <select id="ri-kind" className="h-9 w-full rounded-md border bg-transparent px-2 text-sm" value={kind} onChange={(e) => setKind(e.target.value as keyof typeof KINDS)}>
                    {Object.entries(KINDS).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="ri-file">Planilha</Label>
              <Input id="ri-file" type="file" accept=".xls,.xlsx,.csv,.txt" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
            </div>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {result ? 'Fechar' : 'Cancelar'}
          </Button>
          {!result && (
            <Button disabled={!file || send.isPending} onClick={() => send.mutate()}>
              {send.isPending && <Loader2Icon className="animate-spin" aria-hidden />} Importar
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

const SEND_PICK: Status[] = ['NAO_ENVIADO', 'ENVIADO', 'RESPONDEU', 'PRE_VENDA', 'PERDEU', 'VENDEU']

function LimitsDialog({ value, onClose }: { value: Limits; onClose: () => void }) {
  const qc = useQueryClient()
  const [v, setV] = useState(value)
  const save = useMutation({
    mutationFn: () => api.put<Limits>('/reativacao/limites', { ...v }),
    onSuccess: () => (toast.success('Limites salvos.'), void qc.invalidateQueries({ queryKey: ['reativacao'] }), onClose()),
    onError: (e) => toast.error(errorMessage(e)),
  })
  const num = (k: keyof Limits) => (e: React.ChangeEvent<HTMLInputElement>) => setV((x) => ({ ...x, [k]: Number(e.target.value) }))
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Limites de envio da reativação</DialogTitle>
          <DialogDescription>Protege o número contra restrição do WhatsApp. Valem para cada número, só nos envios da reativação; o que passar do limite do dia fica na fila para o próximo dia útil.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="space-y-1.5">
            <Label htmlFor="lim-dia">Mensagens por dia</Label>
            <Input id="lim-dia" type="number" min={1} max={100} value={v.porDia} onChange={num('porDia')} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="lim-min">Intervalo mín. (min)</Label>
            <Input id="lim-min" type="number" min={2} max={60} value={v.min} onChange={num('min')} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="lim-max">Intervalo máx. (min)</Label>
            <Input id="lim-max" type="number" min={2} max={120} value={v.max} onChange={num('max')} />
          </div>
        </div>
        <p className="text-xs text-muted-foreground">Recomendado para número comum (não oficial): até 15 a 20 por dia, com 8 a 20 minutos entre as mensagens. Número novo ou que já foi restrito: comece com 5 a 10 por dia.</p>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancelar
          </Button>
          <Button disabled={save.isPending || !(v.porDia >= 1 && v.min >= 2 && v.max >= v.min)} onClick={() => save.mutate()}>
            {save.isPending && <Loader2Icon className="animate-spin" aria-hidden />} Salvar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

const ATTACH_LABEL = { image: 'foto', video: 'vídeo', document: 'documento' } as const
type Attachment = { id: string; fileName: string; kind: keyof typeof ATTACH_LABEL; size: number }

function SendDialog({ list, numbers, onClose }: { list: ListRow; numbers: NonNullable<Overview['numbers']>; onClose: () => void }) {
  const qc = useQueryClient()
  const [numberId, setNumberId] = useState('')
  const [startAt, setStartAt] = useState('')
  const [optOutLine, setOptOutLine] = useState(true)
  const [file, setFile] = useState<Attachment | null>(null)
  const upload = useMutation({
    mutationFn: (f: File) => {
      const form = new FormData()
      form.append('file', f)
      return api.post<Attachment>('/reativacao/anexo', form)
    },
    onSuccess: (r) => setFile(r),
    onError: (e) => toast.error(errorMessage(e)),
  })
  const [text, setText] = useState(list.kind === 'REVENDA' ? 'Olá, {nome}! Aqui é {vendedor}, da Usaparts. ' : 'Olá, {nome}! Tudo bem? Aqui é {vendedor}, da Usaparts. ')
  const [imageId, setImageId] = useState<string | null>(null)
  const [statuses, setStatuses] = useState<Status[]>(['NAO_ENVIADO'])
  const send = useMutation({
    mutationFn: () => api.post<{ total: number }>(`/reativacao/listas/${list.id}/envios`, { text, imageId: file?.id ?? imageId, fileName: file?.fileName ?? null, numberId: numberId || null, startAt: startAt ? new Date(startAt).toISOString() : null, optOutLine, statuses }),
    onSuccess: (r) => (toast.success(`${r.total} mensagem(ns) na fila${startAt ? `, começando em ${dateTime(new Date(startAt).toISOString())}` : ''}. Saem ${numberId ? 'pelo número escolhido' : 'pelo WhatsApp de cada vendedor'}, com intervalo entre elas.`), void qc.invalidateQueries({ queryKey: ['reativacao'] }), onClose()),
    onError: (e) => toast.error(errorMessage(e)),
  })
  const toggle = (s: Status) => setStatuses((v) => (v.includes(s) ? v.filter((x) => x !== s) : [...v, s]))
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[92vh] flex-col sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Enviar mensagem · {list.name}</DialogTitle>
          <DialogDescription>As mensagens saem uma por vez em cada número, respeitando os limites de envio (por dia e intervalo), de segunda a sexta, das 8h às 18h. A resposta do cliente cai no número que enviou. Se der erro 3 vezes seguidas, a fila pausa sozinha.</DialogDescription>
        </DialogHeader>
        <div className="-mx-1 min-h-0 min-w-0 flex-1 space-y-3 overflow-y-auto px-1">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="rs-number">Número que envia</Label>
              <select id="rs-number" className="h-9 w-full rounded-md border bg-transparent px-2 text-sm" value={numberId} onChange={(e) => setNumberId(e.target.value)}>
                <option value="">O número do vendedor de cada cliente</option>
                {numbers.map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.status === 'CONECTADO' ? n.name : `${n.name} (desconectado)`}
                  </option>
                ))}
              </select>
              <p className="text-xs text-muted-foreground">{numberId ? 'Todos os clientes recebem por este número, uma mensagem por vez (com muitos clientes, o envio leva mais tempo).' : 'Cada cliente recebe pelo WhatsApp do vendedor dele, e a resposta cai direto para o vendedor.'}</p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="rs-start">Início dos envios</Label>
              <div className="flex flex-wrap items-center gap-2">
                <Input id="rs-start" type="datetime-local" className="w-full sm:w-auto" value={startAt} onChange={(e) => setStartAt(e.target.value)} />
                {startAt && (
                  <Button size="sm" variant="ghost" onClick={() => setStartAt('')}>
                    Começar já
                  </Button>
                )}
              </div>
              <p className="text-xs text-muted-foreground">{startAt ? 'A fila espera até esta data e hora; depois segue o horário comercial (segunda a sexta, 8h às 18h).' : 'Em branco: começa já (dentro do horário comercial).'}</p>
            </div>
          </div>
          <div className="space-y-1.5">
            <p className="text-sm font-medium">Para quem</p>
            <div className="flex flex-wrap gap-2">
              {SEND_PICK.map((s) => (
                <label key={s} className="flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs">
                  <input type="checkbox" checked={statuses.includes(s)} onChange={() => toggle(s)} /> {STATUS[s].label}
                </label>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">{numberId ? 'Só clientes com WhatsApp recebem.' : 'Só clientes com WhatsApp e com vendedor que tem número no CRM recebem.'}</p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="rs-text">Mensagem</Label>
            <Textarea id="rs-text" rows={7} className="max-h-[40vh]" maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} />
            <p className="text-xs text-muted-foreground">Variáveis: {'{nome}'} (primeiro nome do cliente) e {'{vendedor}'} (primeiro nome do vendedor). Mensagem curta e pessoal tem mais resposta; evite muitos links.</p>
            <label className="flex items-start gap-2 text-xs">
              <input type="checkbox" className="mt-0.5" checked={optOutLine} onChange={(e) => setOptOutLine(e.target.checked)} />
              <span>
                Incluir no fim: <i>"Se não quiser mais receber estas mensagens, responda SAIR."</i> Quem responder SAIR sai da lista e não recebe mais nada (recomendado: diminui denúncias).
              </span>
            </label>
          </div>
          {!file && <WaImagePicker value={imageId} onChange={setImageId} />}
          <div className="space-y-1.5">
            <p className="text-sm font-medium">{file ? 'Anexo' : 'Ou anexe um arquivo do computador'}</p>
            {file ? (
              <div className="flex min-w-0 items-center gap-2 rounded-md border px-3 py-2 text-sm">
                <PaperclipIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                <span className="min-w-0 flex-1 truncate">{file.fileName}</span>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {ATTACH_LABEL[file.kind]} · {(file.size / 1024 / 1024).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB
                </span>
                <Button size="sm" variant="ghost" onClick={() => setFile(null)}>
                  Tirar
                </Button>
              </div>
            ) : (
              <label className="flex cursor-pointer items-center gap-2 rounded-md border border-dashed px-3 py-2 text-sm text-muted-foreground hover:bg-muted/50">
                {upload.isPending ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : <PaperclipIcon className="size-4" aria-hidden />}
                {upload.isPending ? 'Enviando o arquivo…' : 'Escolher foto, vídeo, PDF ou documento'}
                <input
                  type="file"
                  className="sr-only"
                  accept="image/jpeg,image/png,image/webp,video/mp4,application/pdf,.doc,.docx,.xls,.xlsx,.csv,.txt"
                  disabled={upload.isPending}
                  onChange={(e) => {
                    const f = e.target.files?.[0]
                    e.target.value = ''
                    if (f) upload.mutate(f)
                  }}
                />
              </label>
            )}
            {file && file.kind !== 'document' && file.size > 16 * 1024 * 1024 && <p className="text-xs text-amber-600 dark:text-amber-400">Acima de 16 MB, o WhatsApp não mostra {file.kind === 'video' ? 'o vídeo' : 'a foto'} na conversa: chega como arquivo para baixar. Para tocar direto no chat, use um {file.kind === 'video' ? 'vídeo' : 'arquivo'} de até 16 MB.</p>}
            <p className="text-xs font-medium text-amber-700 dark:text-amber-300">O anexo vai só para quem já respondeu antes. Para os outros, vai só o texto: arquivo na primeira mensagem para quem não fala com a empresa há meses é o que mais gera denúncia e bloqueio do número.</p>
            <p className="text-xs text-muted-foreground">Até 64 MB. Foto e vídeo MP4 de até 16 MB aparecem na conversa com a mensagem como legenda; PDF, documentos e arquivos maiores chegam como documento.</p>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancelar
          </Button>
          <Button disabled={!text.trim() || !statuses.length || send.isPending || upload.isPending || (!!startAt && new Date(startAt) <= new Date())} onClick={() => send.mutate()}>
            {send.isPending ? <Loader2Icon className="animate-spin" aria-hidden /> : <SendIcon aria-hidden />} Colocar na fila
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function FlowDialog({ list, onClose }: { list: ListRow; onClose: () => void }) {
  const qc = useQueryClient()
  const flows = useQuery({ queryKey: ['automacoes'], queryFn: () => api.get<{ id: string; name: string; active: boolean; trigger: { type: string } }[]>('/automacoes') })
  const [id, setId] = useState('')
  const [statuses, setStatuses] = useState<Status[]>(['NAO_ENVIADO', 'ENVIADO'])
  const active = (flows.data ?? []).filter((f) => f.active)
  const go = useMutation({
    mutationFn: () => api.post<{ total: number; entered: number; flow: string }>(`/reativacao/listas/${list.id}/fluxo`, { automationId: id, statuses }),
    onSuccess: (r) => (toast.success(`${r.entered} de ${r.total} cliente(s) entraram no fluxo "${r.flow}".`), void qc.invalidateQueries({ queryKey: ['reativacao'] }), onClose()),
    onError: (e) => toast.error(errorMessage(e)),
  })
  const toggle = (s: Status) => setStatuses((v) => (v.includes(s) ? v.filter((x) => x !== s) : [...v, s]))
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Colocar em fluxo · {list.name}</DialogTitle>
          <DialogDescription>
            O fluxo de marketing faz a sequência sozinho: por exemplo, mensagem 1; espera 3 dias; se não respondeu, mensagem 2 com a oferta do mês. Monte em Marketing › Automações com o gatilho "Manual" e o passo "Enviar WhatsApp" pelo número do vendedor do cliente.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="rf-flow">Fluxo</Label>
            <select id="rf-flow" className="h-9 w-full rounded-md border bg-transparent px-2 text-sm" value={id} onChange={(e) => setId(e.target.value)}>
              <option value="">Escolha um fluxo ligado</option>
              {active.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                  {f.trigger.type === 'manual' ? '' : ' (gatilho automático)'}
                </option>
              ))}
            </select>
            {!flows.isLoading && !active.length && <p className="text-xs text-amber-700 dark:text-amber-300">Nenhum fluxo ligado. Crie um em Marketing › Automações.</p>}
          </div>
          <div className="flex flex-wrap gap-2">
            {SEND_PICK.map((s) => (
              <label key={s} className="flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs">
                <input type="checkbox" checked={statuses.includes(s)} onChange={() => toggle(s)} /> {STATUS[s].label}
              </label>
            ))}
          </div>
          <Link to="/automacoes" className="inline-flex items-center gap-1 text-xs underline underline-offset-2">
            <ZapIcon className="size-3" aria-hidden /> Abrir as automações
          </Link>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancelar
          </Button>
          <Button disabled={!id || !statuses.length || go.isPending} onClick={() => go.mutate()}>
            {go.isPending && <Loader2Icon className="animate-spin" aria-hidden />} Colocar no fluxo
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
