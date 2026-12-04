// Pós-Vendas › Garantia e devoluções: chamados por etapa, relatório de defeitos e os avisos ao cliente.
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Loader2Icon, PlusIcon, ShieldAlertIcon } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { ClaimSheet, CreateClaimDialog } from '@/components/garantia/garantia'
import { EmptyState, ErrorState, PageHeader, RequirePermission, TableSkeleton } from '@/components/page'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { api, errorMessage } from '@/lib/api'
import { formatPhone } from '@/lib/atendimento'
import { useAuth } from '@/lib/auth'
import { dateShort, money, todaySP } from '@/lib/format'
import { type ClaimPage, type ClaimReport, type GarantiaConfig, KIND_LABEL, OUTCOME_LABEL, type ReportGroup, type Stage, STAGE_CLASS, STAGE_LABEL, STAGES } from '@/lib/garantia'
import { cn } from '@/lib/utils'

export function GarantiaPage() {
  return (
    <RequirePermission module="garantia">
      <Garantia />
    </RequirePermission>
  )
}

function Garantia() {
  const { can } = useAuth()
  const [creating, setCreating] = useState(false)
  const [openId, setOpenId] = useState<string | null>(null)
  return (
    <div className="space-y-4">
      <PageHeader
        title="Garantia e devoluções"
        description="Chamados abertos pela conversa do cliente (botão Garantia no chat): análise, fornecedor, troca ou reembolso e encerramento, com aviso ao cliente a cada etapa."
        actions={
          can('garantia', 'create') && (
            <Button onClick={() => setCreating(true)}>
              <PlusIcon /> Chamado sem conversa
            </Button>
          )
        }
      />
      <Tabs defaultValue="chamados">
        <TabsList>
          <TabsTrigger value="chamados">Chamados</TabsTrigger>
          <TabsTrigger value="relatorio">Relatório de defeitos</TabsTrigger>
          {can('garantia', 'edit') && <TabsTrigger value="avisos">Avisos ao cliente</TabsTrigger>}
        </TabsList>
        <TabsContent value="chamados">
          <ClaimList onOpen={setOpenId} />
        </TabsContent>
        <TabsContent value="relatorio">
          <Report />
        </TabsContent>
        {can('garantia', 'edit') && (
          <TabsContent value="avisos">
            <Notices />
          </TabsContent>
        )}
      </Tabs>
      {creating && <CreateClaimDialog onClose={() => setCreating(false)} onCreated={setOpenId} />}
      {openId && <ClaimSheet id={openId} onClose={() => setOpenId(null)} />}
    </div>
  )
}

function ClaimList({ onOpen }: { onOpen: (id: string) => void }) {
  const [stage, setStage] = useState<Stage | 'ABERTOS' | 'TODOS'>('ABERTOS')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const qs = new URLSearchParams({ page: String(page), ...(stage === 'ABERTOS' ? { open: 'true' } : stage !== 'TODOS' ? { stage } : {}), ...(search.trim() ? { search: search.trim() } : {}) })
  const q = useQuery({ queryKey: ['garantia', 'lista', qs.toString()], queryFn: () => api.get<ClaimPage>(`/garantia?${qs}`), placeholderData: keepPreviousData })
  const d = q.data
  const openCount = d ? STAGES.filter((s) => s !== 'ENCERRADO').reduce((s, k) => s + d.byStage[k], 0) : 0
  const chip = (key: typeof stage, label: string, n?: number) => (
    <Button
      key={key}
      size="sm"
      variant={stage === key ? 'default' : 'outline'}
      onClick={() => {
        setStage(key)
        setPage(1)
      }}
    >
      {label}
      {n !== undefined && <span className="ml-1 rounded bg-background/20 px-1 text-xs">{n}</span>}
    </Button>
  )
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-1.5">
        {chip('ABERTOS', 'Em aberto', d ? openCount : undefined)}
        {STAGES.map((s) => chip(s, STAGE_LABEL[s], d?.byStage[s]))}
        {chip('TODOS', 'Todos')}
        <Input
          className="ml-auto w-64"
          placeholder="Nº, cliente, peça, pedido, NF…"
          aria-label="Buscar chamado"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value)
            setPage(1)
          }}
        />
      </div>
      {q.isLoading ? (
        <TableSkeleton />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : !d?.items.length ? (
        <EmptyState icon={ShieldAlertIcon} title="Nenhum chamado aqui" description="Na conversa do cliente, clique em Garantia para abrir um chamado com o pedido, a NF, a peça, as fotos e o defeito." />
      ) : (
        <Card>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Nº</TableHead>
                  <TableHead>Cliente</TableHead>
                  <TableHead>Peça</TableHead>
                  <TableHead>Pedido / NF</TableHead>
                  <TableHead>Etapa</TableHead>
                  <TableHead>Aberto</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {d.items.map((c) => (
                  <TableRow key={c.id} className="cursor-pointer" onClick={() => onOpen(c.id)}>
                    <TableCell className="font-medium">
                      #{c.number}
                      <p className="text-xs font-normal text-muted-foreground">{KIND_LABEL[c.kind]}</p>
                    </TableCell>
                    <TableCell>
                      {c.customerName ?? '—'}
                      <p className="text-xs text-muted-foreground">{formatPhone(c.phone)}</p>
                    </TableCell>
                    <TableCell>
                      {c.partName}
                      <p className="text-xs text-muted-foreground">{[c.sku, c.partBrand, c.supplier].filter(Boolean).join(' · ')}</p>
                    </TableCell>
                    <TableCell className="text-sm">{[c.orderCode, c.invoiceNumber && `NF ${c.invoiceNumber}`].filter(Boolean).join(' · ') || '—'}</TableCell>
                    <TableCell>
                      <span className={cn('rounded px-1.5 py-0.5 text-xs font-medium', STAGE_CLASS[c.stage])}>{STAGE_LABEL[c.stage]}</span>
                      {c.outcome && <p className="mt-0.5 text-xs text-muted-foreground">{OUTCOME_LABEL[c.outcome]}</p>}
                    </TableCell>
                    <TableCell className="text-sm">
                      {dateShort(c.createdAt)}
                      {c.createdByName && <p className="text-xs text-muted-foreground">{c.createdByName}</p>}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}
      {d && d.total > d.pageSize && (
        <div className="flex items-center justify-end gap-2 text-sm">
          <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>Anterior</Button>
          <span>
            Página {page} de {Math.ceil(d.total / d.pageSize)}
          </span>
          <Button size="sm" variant="outline" disabled={page * d.pageSize >= d.total} onClick={() => setPage(page + 1)}>Próxima</Button>
        </div>
      )}
    </div>
  )
}

function Report() {
  const [from, setFrom] = useState(todaySP(-365))
  const [to, setTo] = useState(todaySP())
  const q = useQuery({ queryKey: ['garantia', 'relatorio', from, to], queryFn: () => api.get<ClaimReport>(`/garantia/relatorio?from=${from}&to=${to}`) })
  const r = q.data
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1.5">
          <Label htmlFor="gr-from">De</Label>
          <Input id="gr-from" type="date" value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="gr-to">Até</Label>
          <Input id="gr-to" type="date" value={to} onChange={(e) => e.target.value && setTo(e.target.value)} />
        </div>
      </div>
      {q.isLoading ? (
        <TableSkeleton />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : !r?.total ? (
        <EmptyState icon={ShieldAlertIcon} title="Nenhum chamado no período" />
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Stat label="Chamados" value={String(r.total)} hint={`${r.garantias} garantia${r.garantias === 1 ? '' : 's'} · ${r.devolucoes} devoluç${r.devolucoes === 1 ? 'ão' : 'ões'}`} />
            <Stat label="Em aberto" value={String(r.open)} />
            <Stat label="Tempo médio até encerrar" value={r.avgDaysToClose === null ? '—' : `${r.avgDaysToClose.toLocaleString('pt-BR')} dias`} />
            <Stat label="Reembolsos e frete de volta" value={money(r.refunds + r.freight)} hint={`${money(r.refunds)} reembolso · ${money(r.freight)} frete`} />
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <GroupTable title="Por marca da peça" rows={r.byBrand} />
            <GroupTable title="Por fornecedor" rows={r.bySupplier} />
            <GroupTable title="Por peça" rows={r.byPart} />
            <GroupTable title="Por motivo" rows={r.byReason} />
          </div>
        </>
      )}
    </div>
  )
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <Card>
      <CardContent className="py-4">
        <p className="text-xs text-muted-foreground">{label}</p>
        <p className="text-2xl font-semibold tabular-nums">{value}</p>
        {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      </CardContent>
    </Card>
  )
}

function GroupTable({ title, rows }: { title: string; rows: ReportGroup[] }) {
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base">{title}</CardTitle>
        <CardDescription>Procedente = o cliente teve troca, reembolso, conserto ou crédito.</CardDescription>
      </CardHeader>
      <CardContent className="p-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead></TableHead>
              <TableHead className="text-right">Chamados</TableHead>
              <TableHead className="text-right">Procedentes</TableHead>
              <TableHead className="text-right">Negados</TableHead>
              <TableHead className="text-right">Abertos</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((g) => (
              <TableRow key={g.key}>
                <TableCell className="max-w-56 truncate">{g.key}</TableCell>
                <TableCell className="text-right tabular-nums">{g.total}</TableCell>
                <TableCell className="text-right tabular-nums">{g.procedentes}</TableCell>
                <TableCell className="text-right tabular-nums">{g.negados}</TableCell>
                <TableCell className="text-right tabular-nums">{g.abertos}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  )
}

function Notices() {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['garantia', 'config'], queryFn: () => api.get<GarantiaConfig>('/garantia/config') })
  const [f, setF] = useState<GarantiaConfig | null>(null)
  const c = f ?? q.data ?? null
  const save = useMutation({
    mutationFn: () => api.put<GarantiaConfig>('/garantia/config', { ...c }),
    onSuccess: (r) => {
      qc.setQueryData(['garantia', 'config'], r)
      setF(null)
      toast.success('Avisos salvos.')
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />
  if (!c) return <TableSkeleton />
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Avisos ao cliente pelo WhatsApp</CardTitle>
        <CardDescription>Saem pelo número da conversa do chamado, quando a etapa muda. Variáveis: {'{nome}'}, {'{numero}'}, {'{peca}'}, {'{tipo}'}, {'{solucao}'} e {'{empresa}'}.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <label className="flex items-center gap-3 text-sm">
          <Switch checked={c.notify} onCheckedChange={(v) => setF({ ...c, notify: v })} /> Avisar por padrão (cada chamado pode desligar)
        </label>
        {STAGES.map((s) => (
          <div key={s} className="space-y-1.5">
            <Label htmlFor={`gn-${s}`}>{STAGE_LABEL[s]}</Label>
            <Textarea id={`gn-${s}`} rows={3} maxLength={1000} value={c.notices[s]} onChange={(e) => setF({ ...c, notices: { ...c.notices, [s]: e.target.value } })} />
          </div>
        ))}
        <Button disabled={!f || save.isPending} onClick={() => save.mutate()}>
          {save.isPending && <Loader2Icon className="animate-spin" />} Salvar avisos
        </Button>
      </CardContent>
    </Card>
  )
}
