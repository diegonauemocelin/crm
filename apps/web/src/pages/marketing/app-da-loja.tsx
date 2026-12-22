import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangleIcon, CheckCircle2Icon, CopyIcon, ImageIcon, Loader2Icon, PencilIcon, PlusIcon, SendIcon, SettingsIcon, SmartphoneIcon, Trash2Icon, XCircleIcon, XIcon } from 'lucide-react'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { useConfirm } from '@/components/confirm'
import { Can, EmptyState, ErrorState, formatDateTime, PageHeader, RequirePermission, TableSkeleton } from '@/components/page'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { api, errorMessage } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { todaySP } from '@/lib/format'
import { cn } from '@/lib/utils'

const TITLE_MAX = 100
const BODY_MAX = 500
const DATA_MAX = 10
const TTL_OPTIONS = [
  { seconds: 3600, label: '1 hora' },
  { seconds: 86_400, label: '1 dia' },
  { seconds: 259_200, label: '3 dias' },
  { seconds: 604_800, label: '1 semana' },
  { seconds: 2_419_200, label: '4 semanas (padrão)' },
]
const int = new Intl.NumberFormat('pt-BR')

interface View {
  enabled: boolean
  projectId: string
  topic: string
  condition: string
  credential: 'ga4' | 'propria'
  channelId: string
  ga4PropertyId: string
  ga4SitePropertyId: string
  ga4Connected: boolean
  ownKey: boolean
  ownKeyEmail: string
  keyProjectId: string
  serviceAccount: string | null
  target: string | null
  ready: boolean
  role: string
  updatedAt: string | null
}

type Status = 'RASCUNHO' | 'AGENDADO' | 'ENVIANDO' | 'ENVIADO' | 'CANCELADO' | 'ERRO'

interface Campaign {
  id: string
  name: string
  title: string
  body: string
  imageFileId: string | null
  imageUrl: string | null
  image: string | null
  channelId: string | null
  sound: boolean
  ttlSeconds: number | null
  analyticsLabel: string | null
  data: { key: string; value: string }[]
  status: Status
  scheduledAt: string | null
  sentAt: string | null
  finishedAt: string | null
  target: string | null
  fcmMessageId: string | null
  error: string | null
  createdByName: string | null
  updatedAt: string
}

type Platform = 'Android' | 'iOS'
type Numbers =
  | { connected: false; propertyId: string | null }
  | {
      connected: true
      propertyId: string
      range: { from: string; to: string }
      totals: Record<Platform, { activeUsers: number; newUsers: number; sessions: number }>
      daily: { date: string; Android: number; iOS: number }[]
      notifications: Record<string, Record<Platform, number>>
      firstOpen: number
    }

const STATUS_LABEL: Record<Status, string> = { RASCUNHO: 'Rascunho', AGENDADO: 'Agendada', ENVIANDO: 'Enviando', ENVIADO: 'Enviada', CANCELADO: 'Cancelada', ERRO: 'Erro' }

export function AppDaLojaPage() {
  return (
    <RequirePermission module="app_loja">
      <AppDaLoja />
    </RequirePermission>
  )
}

function AppDaLoja() {
  const qc = useQueryClient()
  const { can } = useAuth()
  const confirm = useConfirm()
  const view = useQuery({ queryKey: ['app-loja'], queryFn: () => api.get<View>('/marketing/app-loja') })
  const list = useQuery({
    queryKey: ['app-loja', 'campanhas'],
    queryFn: () => api.get<Campaign[]>('/marketing/app-loja/campanhas'),
    refetchInterval: (q) => (q.state.data?.some((c) => c.status === 'AGENDADO' || c.status === 'ENVIANDO') ? 15_000 : false),
  })
  const [configuring, setConfiguring] = useState(false)
  const [editing, setEditing] = useState<Campaign | 'novo' | null>(null)
  const refresh = () => qc.invalidateQueries({ queryKey: ['app-loja'] })

  const test = useMutation({
    mutationFn: () => api.post<{ ok: boolean; message: string }>('/marketing/app-loja/testar'),
    onSuccess: (r) => (r.ok ? toast.success(r.message) : toast.error(r.message, { duration: 12_000 })),
    onError: (err) => toast.error(errorMessage(err)),
  })
  const act = useMutation({
    mutationFn: ({ id, what }: { id: string; what: 'duplicar' | 'cancelar' | 'excluir' }) =>
      what === 'excluir' ? api.delete(`/marketing/app-loja/campanhas/${id}`) : api.post<Campaign>(`/marketing/app-loja/campanhas/${id}/${what}`),
    onSuccess: (_r, v) => {
      toast.success(v.what === 'duplicar' ? 'Cópia criada nos rascunhos.' : v.what === 'cancelar' ? 'Agendamento cancelado: voltou para os rascunhos.' : 'Rascunho excluído.')
      void refresh()
    },
    onError: (err) => toast.error(errorMessage(err)),
  })

  if (view.isError) return <ErrorState error={view.error} onRetry={() => view.refetch()} />
  const v = view.data
  const rows = list.data ?? []
  const sent = rows.filter((c) => ['ENVIADO', 'ENVIANDO', 'ERRO'].includes(c.status))
  const drafts = rows.filter((c) => c.status === 'RASCUNHO' || c.status === 'CANCELADO')
  const scheduled = rows.filter((c) => c.status === 'AGENDADO')

  return (
    <div className="space-y-4">
      <PageHeader
        title="App da loja"
        description="Números do app (Android e iPhone) e notificações para quem tem o app da loja instalado, enviadas pelo Firebase."
        actions={
          <>
            <Can module="app_loja" action="edit">
              <Button variant="outline" onClick={() => setConfiguring(true)} disabled={!v}>
                <SettingsIcon /> Configurar
              </Button>
            </Can>
            <Can module="app_loja" action="create">
              <Button onClick={() => setEditing('novo')}>
                <PlusIcon /> Nova notificação
              </Button>
            </Can>
          </>
        }
      />

      {v && <StatusCard v={v} onConfigure={() => setConfiguring(true)} onTest={() => test.mutate()} testing={test.isPending} canEdit={can('app_loja', 'edit')} />}

      <Tabs defaultValue="enviadas">
        <TabsList>
          <TabsTrigger value="enviadas">Enviadas ({sent.length})</TabsTrigger>
          <TabsTrigger value="rascunhos">Rascunhos ({drafts.length})</TabsTrigger>
          <TabsTrigger value="agendadas">Agendadas ({scheduled.length})</TabsTrigger>
          <TabsTrigger value="numeros">Números do app</TabsTrigger>
        </TabsList>
        {(['enviadas', 'rascunhos', 'agendadas'] as const).map((tab) => {
          const items = tab === 'enviadas' ? sent : tab === 'rascunhos' ? drafts : scheduled
          return (
            <TabsContent key={tab} value={tab}>
              <Card className="p-0">
                {list.isLoading ? (
                  <TableSkeleton />
                ) : list.isError ? (
                  <ErrorState error={list.error} onRetry={() => list.refetch()} />
                ) : !items.length ? (
                  <EmptyState
                    icon={SmartphoneIcon}
                    title={tab === 'enviadas' ? 'Nenhuma notificação enviada' : tab === 'rascunhos' ? 'Nenhum rascunho' : 'Nenhuma notificação agendada'}
                    description={tab === 'enviadas' ? 'Crie a primeira em Nova notificação.' : undefined}
                  />
                ) : (
                  <Table className="table-fixed">
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-[45%]">Notificação</TableHead>
                        <TableHead className="w-28">Situação</TableHead>
                        <TableHead className="w-40">{tab === 'agendadas' ? 'Sai em' : tab === 'enviadas' ? 'Enviada em' : 'Alterada em'}</TableHead>
                        <TableHead className="hidden md:table-cell">Destino</TableHead>
                        <TableHead className="w-28" />
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {items.map((c) => (
                        <TableRow key={c.id}>
                          <TableCell className="whitespace-normal">
                            <p className="truncate font-medium" title={c.name}>
                              {c.name}
                            </p>
                            <p className="truncate text-xs text-muted-foreground" title={c.title}>
                              {c.title || 'Sem título'}
                            </p>
                            {c.error && (
                              <p className="mt-1 line-clamp-2 text-xs break-words text-destructive" title={c.error}>
                                {c.error}
                              </p>
                            )}
                          </TableCell>
                          <TableCell>
                            <StatusBadge s={c.status} />
                          </TableCell>
                          <TableCell className="whitespace-nowrap tabular-nums">{formatDateTime(tab === 'agendadas' ? c.scheduledAt : tab === 'enviadas' ? c.sentAt : c.updatedAt)}</TableCell>
                          <TableCell className="hidden truncate text-xs text-muted-foreground md:table-cell" title={c.target ?? ''}>
                            {c.target ?? '—'}
                          </TableCell>
                          <TableCell className="text-right whitespace-nowrap">
                            {(c.status === 'RASCUNHO' || c.status === 'CANCELADO' || c.status === 'AGENDADO') && can('app_loja', 'create') && (
                              <Button size="icon-sm" variant="ghost" aria-label={`Editar ${c.name}`} title="Editar" onClick={() => setEditing(c)}>
                                <PencilIcon />
                              </Button>
                            )}
                            {can('app_loja', 'create') && (
                              <Button size="icon-sm" variant="ghost" aria-label={`Duplicar ${c.name}`} title="Duplicar" onClick={() => act.mutate({ id: c.id, what: 'duplicar' })}>
                                <CopyIcon />
                              </Button>
                            )}
                            {c.status === 'AGENDADO' && can('app_loja', 'edit') && (
                              <Button size="icon-sm" variant="ghost" aria-label={`Cancelar agendamento de ${c.name}`} title="Cancelar agendamento" onClick={() => act.mutate({ id: c.id, what: 'cancelar' })}>
                                <XCircleIcon />
                              </Button>
                            )}
                            {(c.status === 'RASCUNHO' || c.status === 'CANCELADO') && can('app_loja', 'delete') && (
                              <Button
                                size="icon-sm"
                                variant="ghost"
                                aria-label={`Excluir ${c.name}`}
                                title="Excluir rascunho"
                                onClick={async () => {
                                  if (await confirm({ title: 'Excluir rascunho?', description: `"${c.name}" será apagado.`, confirmLabel: 'Excluir rascunho' })) act.mutate({ id: c.id, what: 'excluir' })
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
                )}
              </Card>
            </TabsContent>
          )
        })}
        <TabsContent value="numeros">
          <NumbersTab />
        </TabsContent>
      </Tabs>

      {configuring && v && <ConfigDialog v={v} onClose={() => setConfiguring(false)} onSaved={() => void refresh()} />}
      {editing && v && <EditorDialog campaign={editing === 'novo' ? null : editing} v={v} onClose={() => setEditing(null)} onSaved={() => void refresh()} />}
    </div>
  )
}

function StatusBadge({ s }: { s: Status }) {
  return (
    <Badge variant={s === 'ERRO' ? 'destructive' : s === 'ENVIADO' ? 'default' : 'secondary'} className={cn(s === 'ENVIADO' && 'bg-success text-success-foreground')}>
      {s === 'ENVIANDO' && <Loader2Icon className="animate-spin" />}
      {STATUS_LABEL[s]}
    </Badge>
  )
}

function StatusCard({ v, onConfigure, onTest, testing, canEdit }: { v: View; onConfigure: () => void; onTest: () => void; testing: boolean; canEdit: boolean }) {
  const missing: string[] = []
  if (!v.projectId) missing.push('o ID do projeto do Firebase')
  if (!v.serviceAccount) missing.push(v.credential === 'propria' ? 'a chave própria da conta de serviço' : 'a conta de serviço do Google Analytics (Configurações › Google Analytics)')
  if (!v.target) missing.push('o tópico do app')
  return (
    <Card>
      <CardContent className="grid gap-4 md:grid-cols-[1fr_auto] md:items-center">
        <div className="space-y-2 text-sm">
          <p className="flex items-center gap-2 font-medium">
            {v.ready ? <CheckCircle2Icon className="size-4 text-success" aria-hidden /> : <AlertTriangleIcon className="size-4 text-warning" aria-hidden />}
            {v.ready ? 'Pronto para enviar' : v.enabled ? 'Configuração incompleta' : 'Envio desligado'}
          </p>
          <dl className="grid gap-x-6 gap-y-1 text-muted-foreground sm:grid-cols-3">
            <div>
              <dt className="text-xs">Projeto do Firebase</dt>
              <dd className="truncate text-foreground">{v.projectId || '—'}</dd>
            </div>
            <div>
              <dt className="text-xs">Conta de serviço</dt>
              <dd className="truncate text-foreground" title={v.serviceAccount ?? ''}>
                {v.serviceAccount ?? '—'}
              </dd>
            </div>
            <div>
              <dt className="text-xs">Destino</dt>
              <dd className="truncate text-foreground">{v.target ?? '—'}</dd>
            </div>
          </dl>
          {!v.target && (
            <p className="rounded-md border border-warning/40 bg-warning/10 p-2 text-xs text-foreground">
              A API do Firebase não envia para "todos que têm o app" (essa opção existe só no console do Firebase). Ela envia para um <strong>tópico</strong> em que o app inscreve os celulares. Confirme o nome do tópico com quem fez o app (Magazord) ou no console do Firebase, em Messaging › Nova campanha › Segmentação › Tópico.
            </p>
          )}
          {!!missing.length && v.enabled && <p className="text-xs text-muted-foreground">Falta: {missing.join(', ')}.</p>}
        </div>
        {canEdit && (
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={onTest} disabled={testing || !v.projectId}>
              {testing ? <Loader2Icon className="animate-spin" /> : <CheckCircle2Icon />} Testar conexão
            </Button>
            {!v.ready && (
              <Button variant="secondary" onClick={onConfigure}>
                <SettingsIcon /> Configurar
              </Button>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  )
}

// ---------- Configuração ----------

function ConfigDialog({ v, onClose, onSaved }: { v: View; onClose: () => void; onSaved: () => void }) {
  const { can } = useAuth()
  const [f, setF] = useState({ enabled: v.enabled, projectId: v.projectId, topic: v.topic, condition: v.condition, credential: v.credential, ga4PropertyId: v.ga4PropertyId, channelId: v.channelId })
  const [keyFile, setKeyFile] = useState<{ name: string; text: string } | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const set = <K extends keyof typeof f>(k: K, value: (typeof f)[K]) => setF((p) => ({ ...p, [k]: value }))
  const save = useMutation({
    mutationFn: () => api.put<View>('/marketing/app-loja/configuracao', { ...f, ...(keyFile ? { keyFile: keyFile.text } : {}) }),
    onSuccess: () => {
      toast.success('Configuração salva.')
      onSaved()
      onClose()
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  const canKey = can('configuracoes', 'edit')

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Configurar o envio pelo Firebase</DialogTitle>
          <DialogDescription>O CRM envia pela API oficial do Firebase (Cloud Messaging v1), com uma conta de serviço do Google. Nenhuma senha fica na tela.</DialogDescription>
        </DialogHeader>
        <div className="space-y-5 text-sm">
          <label className="flex items-start justify-between gap-4 rounded-md border p-3">
            <span>
              <span className="font-medium">Envio ligado</span>
              <span className="block text-muted-foreground">Desligado, nada sai (nem os agendados).</span>
            </span>
            <Switch checked={f.enabled} onCheckedChange={(x) => set('enabled', x)} aria-label="Envio ligado" />
          </label>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="al-projeto">ID do projeto do Firebase</Label>
              <Input id="al-projeto" value={f.projectId} onChange={(e) => set('projectId', e.target.value)} placeholder="ex.: meu-projeto-123" />
              <p className="text-xs text-muted-foreground">Em Configurações do projeto › Geral (é o "ID do projeto", não o nome).</p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="al-topico">Tópico do app</Label>
              <Input id="al-topico" value={f.topic} onChange={(e) => set('topic', e.target.value)} placeholder="ex.: todos" />
              <p className="text-xs text-muted-foreground">O tópico em que o app inscreve os celulares. Sem ele, o envio fica bloqueado.</p>
            </div>
          </div>

          <details className="rounded-md border p-3">
            <summary className="cursor-pointer font-medium">Avançado: condição com vários tópicos</summary>
            <div className="mt-3 space-y-1.5">
              <Label htmlFor="al-condicao">Condição (usada só sem tópico)</Label>
              <Input id="al-condicao" value={f.condition} onChange={(e) => set('condition', e.target.value)} placeholder="'android' in topics || 'ios' in topics" />
              <p className="text-xs text-muted-foreground">Até 5 tópicos, ligados por &amp;&amp; (e) ou || (ou).</p>
            </div>
          </details>

          <div className="space-y-2">
            <p className="font-medium">Conta de serviço</p>
            <RadioGroup value={f.credential} onValueChange={(x) => set('credential', x as 'ga4' | 'propria')} className="space-y-2">
              <label className="flex items-start gap-2">
                <RadioGroupItem value="ga4" className="mt-0.5" />
                <span>
                  A mesma do Google Analytics{v.ga4Connected ? '' : ' (ainda não conectada em Configurações › Google Analytics)'}
                  <span className="block text-xs text-muted-foreground">Não precisa de chave nova.</span>
                </span>
              </label>
              <label className="flex items-start gap-2">
                <RadioGroupItem value="propria" className="mt-0.5" />
                <span>
                  Uma chave própria para o Firebase
                  <span className="block text-xs text-muted-foreground">Arquivo .json de Configurações do projeto › Contas de serviço › Gerar nova chave privada.</span>
                </span>
              </label>
            </RadioGroup>
            {f.credential === 'propria' && (
              <div className="rounded-md border p-3">
                {v.ownKey && !keyFile && <p className="text-xs">Chave guardada: {v.ownKeyEmail}</p>}
                {keyFile && <p className="text-xs">Arquivo escolhido: {keyFile.name}</p>}
                <input
                  ref={fileRef}
                  type="file"
                  accept="application/json,.json"
                  className="hidden"
                  onChange={async (e) => {
                    const file = e.target.files?.[0]
                    if (!file) return
                    if (file.size > 20_000) return void toast.error('Arquivo grande demais: use o .json da conta de serviço.')
                    setKeyFile({ name: file.name, text: await file.text() })
                  }}
                />
                <Button type="button" size="sm" variant="outline" className="mt-2" disabled={!canKey} onClick={() => fileRef.current?.click()}>
                  {v.ownKey ? 'Trocar o arquivo da chave' : 'Escolher o arquivo .json'}
                </Button>
                {!canKey && <p className="mt-1 text-xs text-muted-foreground">Só quem edita as Configurações pode enviar a chave.</p>}
                <p className="mt-2 text-xs text-muted-foreground">A chave fica criptografada no CRM e não volta para a tela.</p>
              </div>
            )}
            <p className="rounded-md bg-muted p-2 text-xs">
              No projeto do Firebase, dê a essa conta de serviço{v.serviceAccount ? ` (${v.serviceAccount})` : ''} o papel <strong>{v.role}</strong>: Google Cloud do projeto › IAM e administrador › IAM › Conceder acesso. E deixe a "Firebase Cloud Messaging API" ativada no projeto da conta de serviço{v.keyProjectId ? ` (${v.keyProjectId})` : ''}.
            </p>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="al-ga4">Propriedade do GA4 do app</Label>
              <Input id="al-ga4" value={f.ga4PropertyId} onChange={(e) => set('ga4PropertyId', e.target.value)} placeholder={v.ga4SitePropertyId ? `vazio = a do site (${v.ga4SitePropertyId})` : 'só números'} inputMode="numeric" />
              <p className="text-xs text-muted-foreground">Firebase › Configurações do projeto › Integrações › Google Analytics. A conta de serviço precisa ser Leitor nela.</p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="al-canal">Canal do Android (opcional)</Label>
              <Input id="al-canal" value={f.channelId} onChange={(e) => set('channelId', e.target.value)} placeholder="vazio = o padrão do app" />
              <p className="text-xs text-muted-foreground">Precisa existir no app; se não existir, vale o canal padrão dele.</p>
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancelar
          </Button>
          <Button onClick={() => save.mutate()} disabled={save.isPending}>
            {save.isPending && <Loader2Icon className="animate-spin" />} Salvar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ---------- Editor ----------

interface Draft {
  name: string
  title: string
  body: string
  imageFileId: string | null
  imageUrl: string
  image: string | null
  channelId: string
  sound: boolean
  ttlSeconds: number | null
  analyticsLabel: string
  data: { key: string; value: string }[]
}

function draftOf(c: Campaign | null): Draft {
  return {
    name: c?.name ?? '',
    title: c?.title ?? '',
    body: c?.body ?? '',
    imageFileId: c?.imageFileId ?? null,
    imageUrl: c?.imageUrl ?? '',
    image: c?.image ?? null,
    channelId: c?.channelId ?? '',
    sound: c?.sound ?? true,
    ttlSeconds: c?.ttlSeconds ?? null,
    analyticsLabel: c?.analyticsLabel ?? '',
    data: c?.data ?? [],
  }
}

function EditorDialog({ campaign, v, onClose, onSaved }: { campaign: Campaign | null; v: View; onClose: () => void; onSaved: () => void }) {
  const { can } = useAuth()
  const confirm = useConfirm()
  const [d, setD] = useState<Draft>(() => draftOf(campaign))
  const [id, setId] = useState(campaign?.id ?? null)
  const [when, setWhen] = useState({ date: todaySP(), time: '10:00' })
  const fileRef = useRef<HTMLInputElement>(null)
  const set = <K extends keyof Draft>(k: K, value: Draft[K]) => setD((p) => ({ ...p, [k]: value }))

  const upload = useMutation({
    mutationFn: async (file: File) => {
      const form = new FormData()
      form.append('file', file)
      return api.post<{ id: string; url: string }>('/marketing/app-loja/imagens', form)
    },
    onSuccess: (r) => setD((p) => ({ ...p, imageFileId: r.id, image: r.url, imageUrl: '' })),
    onError: (err) => toast.error(errorMessage(err)),
  })

  const payload = () => ({
    name: d.name.trim(),
    title: d.title.trim(),
    body: d.body.trim(),
    imageFileId: d.imageFileId,
    imageUrl: d.imageFileId ? null : d.imageUrl.trim() || null,
    channelId: d.channelId.trim() || null,
    sound: d.sound,
    ttlSeconds: d.ttlSeconds,
    analyticsLabel: d.analyticsLabel.trim() || null,
    data: d.data.filter((p) => p.key.trim() || p.value),
  })
  const persist = async () => {
    const saved = id ? await api.put<Campaign>(`/marketing/app-loja/campanhas/${id}`, payload()) : await api.post<Campaign>('/marketing/app-loja/campanhas', payload())
    setId(saved.id)
    return saved
  }
  const run = useMutation({
    mutationFn: async (what: 'salvar' | 'enviar' | 'agendar') => {
      const saved = await persist()
      if (what === 'enviar') await api.post(`/marketing/app-loja/campanhas/${saved.id}/enviar`)
      if (what === 'agendar') await api.post(`/marketing/app-loja/campanhas/${saved.id}/agendar`, when)
      return what
    },
    onSuccess: (what) => {
      toast.success(what === 'enviar' ? 'Enviando: em instantes aparece em Enviadas.' : what === 'agendar' ? 'Notificação agendada.' : 'Rascunho salvo.')
      onSaved()
      onClose()
    },
    onError: (err) => {
      toast.error(errorMessage(err))
      onSaved()
    },
  })
  const imagePreview = d.imageFileId ? d.image : /^https:\/\//.test(d.imageUrl.trim()) ? d.imageUrl.trim() : null
  const canSend = can('app_loja', 'edit')
  const blocked = !v.ready ? (v.target ? 'Termine a configuração (Configurar) para enviar.' : 'Falta o tópico do app em Configurar: sem ele não dá para enviar.') : null
  const incomplete = !d.title.trim() || !d.body.trim() || !d.name.trim()

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>{campaign ? 'Editar notificação' : 'Nova notificação'}</DialogTitle>
          <DialogDescription>Vai para quem tem o app instalado e está inscrito no {v.target ?? 'tópico do app'}.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-6 md:grid-cols-[minmax(0,1fr)_280px]">
          <div className="space-y-4 text-sm">
            <div className="space-y-1.5">
              <Label htmlFor="al-nome">Nome (só no CRM)</Label>
              <Input id="al-nome" value={d.name} maxLength={80} onChange={(e) => set('name', e.target.value)} placeholder="ex.: Promoção de filtros" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="al-titulo">
                Título <span className="text-xs text-muted-foreground tabular-nums">({d.title.length}/{TITLE_MAX})</span>
              </Label>
              <Input id="al-titulo" value={d.title} maxLength={TITLE_MAX} onChange={(e) => set('title', e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="al-texto">
                Texto <span className="text-xs text-muted-foreground tabular-nums">({d.body.length}/{BODY_MAX})</span>
              </Label>
              <Textarea id="al-texto" value={d.body} maxLength={BODY_MAX} rows={3} onChange={(e) => set('body', e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="al-imagem">Imagem (opcional)</Label>
              <div className="flex flex-wrap items-center gap-2">
                <Input id="al-imagem" className="min-w-48 flex-1" value={d.imageFileId ? '' : d.imageUrl} disabled={!!d.imageFileId} placeholder={d.imageFileId ? 'Imagem enviada pelo CRM' : 'https://… (PNG ou JPG)'} onChange={(e) => set('imageUrl', e.target.value)} />
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/png,image/jpeg"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0]
                    if (f) upload.mutate(f)
                    e.target.value = ''
                  }}
                />
                <Button type="button" variant="outline" size="sm" onClick={() => fileRef.current?.click()} disabled={upload.isPending}>
                  {upload.isPending ? <Loader2Icon className="animate-spin" /> : <ImageIcon />} Enviar imagem
                </Button>
                {(d.imageFileId || d.imageUrl) && (
                  <Button type="button" variant="ghost" size="sm" onClick={() => setD((p) => ({ ...p, imageFileId: null, image: null, imageUrl: '' }))}>
                    <XIcon /> Tirar
                  </Button>
                )}
              </div>
              <p className="text-xs text-muted-foreground">PNG ou JPG até 1 MB. No iPhone, a imagem só aparece se o app tiver suporte (extensão de notificação).</p>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="al-expira">Expira em</Label>
                <Select value={String(d.ttlSeconds ?? '')} onValueChange={(x) => set('ttlSeconds', x ? Number(x) : null)}>
                  <SelectTrigger id="al-expira" className="w-full">
                    <SelectValue placeholder="4 semanas (padrão)" />
                  </SelectTrigger>
                  <SelectContent>
                    {TTL_OPTIONS.map((o) => (
                      <SelectItem key={o.seconds} value={String(o.seconds)}>
                        {o.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">Celular desligado até lá não recebe mais.</p>
              </div>
              <label className="flex items-center justify-between gap-3 self-start rounded-md border p-3">
                <span>Som</span>
                <Switch checked={d.sound} onCheckedChange={(x) => set('sound', x)} aria-label="Som" />
              </label>
            </div>

            <details className="rounded-md border p-3">
              <summary className="cursor-pointer font-medium">Outras opções</summary>
              <div className="mt-3 space-y-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="al-canal-c">Canal do Android</Label>
                    <Input id="al-canal-c" value={d.channelId} onChange={(e) => set('channelId', e.target.value)} placeholder={v.channelId || 'o padrão do app'} />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="al-rotulo">Rótulo de análise</Label>
                    <Input id="al-rotulo" value={d.analyticsLabel} maxLength={50} onChange={(e) => set('analyticsLabel', e.target.value)} placeholder="vazio = gerado pelo nome" />
                    <p className="text-xs text-muted-foreground">Aparece nos relatórios do Firebase (Messaging › Relatórios).</p>
                  </div>
                </div>
                <div className="space-y-2">
                  <p className="font-medium">Dados personalizados</p>
                  <p className="text-xs text-muted-foreground">Chave e valor enviados ao app (ex.: para abrir uma tela). Use só as chaves que o app da loja conhece.</p>
                  {d.data.map((p, i) => (
                    <div key={i} className="flex items-center gap-2">
                      <Input aria-label={`Chave ${i + 1}`} value={p.key} placeholder="chave" onChange={(e) => set('data', d.data.map((x, j) => (j === i ? { ...x, key: e.target.value } : x)))} />
                      <Input aria-label={`Valor ${i + 1}`} value={p.value} placeholder="valor" onChange={(e) => set('data', d.data.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))} />
                      <Button type="button" size="icon-sm" variant="ghost" aria-label={`Tirar o dado ${i + 1}`} onClick={() => set('data', d.data.filter((_, j) => j !== i))}>
                        <XIcon />
                      </Button>
                    </div>
                  ))}
                  {d.data.length < DATA_MAX && (
                    <Button type="button" size="sm" variant="outline" onClick={() => set('data', [...d.data, { key: '', value: '' }])}>
                      <PlusIcon /> Adicionar dado
                    </Button>
                  )}
                </div>
              </div>
            </details>

            {canSend && (
              <div className="flex flex-wrap items-end gap-2 rounded-md border p-3">
                <div className="space-y-1.5">
                  <Label htmlFor="al-data">Agendar para (horário de Brasília)</Label>
                  <div className="flex gap-2">
                    <Input id="al-data" type="date" className="w-40" value={when.date} onChange={(e) => setWhen((p) => ({ ...p, date: e.target.value }))} />
                    <Input aria-label="Hora" type="time" className="w-28" value={when.time} onChange={(e) => setWhen((p) => ({ ...p, time: e.target.value }))} />
                  </div>
                </div>
                <Button type="button" variant="outline" disabled={run.isPending || !!blocked || incomplete} onClick={() => run.mutate('agendar')}>
                  Agendar
                </Button>
              </div>
            )}
            {blocked && canSend && <p className="text-xs text-warning">{blocked}</p>}
          </div>

          <Preview title={d.title} body={d.body} image={imagePreview} />
        </div>
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => run.mutate('salvar')} disabled={run.isPending || !d.name.trim()}>
            Salvar rascunho
          </Button>
          {canSend && (
            <Button
              disabled={run.isPending || !!blocked || incomplete}
              onClick={async () => {
                if (await confirm({ title: 'Enviar agora?', description: `A notificação "${d.title}" vai para todos os celulares inscritos no ${v.target}. Depois de enviada, o Firebase não deixa cancelar.`, confirmLabel: 'Enviar agora' })) run.mutate('enviar')
              }}
            >
              {run.isPending ? <Loader2Icon className="animate-spin" /> : <SendIcon />} Enviar agora
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Prévia aproximada (cada celular mostra do seu jeito). */
function Preview({ title, body, image }: { title: string; body: string; image: string | null }) {
  return (
    <div className="space-y-3" aria-label="Prévia">
      <p className="text-xs font-medium text-muted-foreground">Prévia (aproximada)</p>
      {(['Android', 'iPhone'] as const).map((p) => (
        <div key={p} className={cn('rounded-2xl border bg-muted/40 p-3 shadow-sm', p === 'iPhone' && 'rounded-3xl')}>
          <p className="mb-1 text-[11px] text-muted-foreground">{p}</p>
          <div className="flex gap-2">
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold">{title || 'Título da notificação'}</p>
              <p className="line-clamp-3 text-xs text-muted-foreground">{body || 'Texto da notificação'}</p>
            </div>
            {image && <img src={image} alt="" className="size-12 shrink-0 rounded-md object-cover" />}
          </div>
        </div>
      ))}
    </div>
  )
}

// ---------- Números do app ----------

const RANGES = [
  { days: 7, label: '7 dias' },
  { days: 30, label: '30 dias' },
  { days: 90, label: '90 dias' },
]

function NumbersTab() {
  const [days, setDays] = useState(30)
  const from = todaySP(-(days - 1))
  const to = todaySP()
  const q = useQuery({ queryKey: ['app-loja', 'numeros', from, to], queryFn: () => api.get<Numbers>(`/marketing/app-loja/numeros?de=${from}&ate=${to}`), retry: false })
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {RANGES.map((r) => (
          <Button key={r.days} size="sm" variant={days === r.days ? 'default' : 'outline'} aria-pressed={days === r.days} onClick={() => setDays(r.days)}>
            {r.label}
          </Button>
        ))}
      </div>
      {q.isLoading ? (
        <TableSkeleton rows={3} />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : !q.data?.connected ? (
        <EmptyState icon={SmartphoneIcon} title="Google Analytics não conectado" description="Conecte a conta de serviço em Configurações › Google Analytics e informe a propriedade do GA4 ligada ao Firebase em Configurar." />
      ) : (
        <NumbersView n={q.data} />
      )}
    </div>
  )
}

function NumbersView({ n }: { n: Extract<Numbers, { connected: true }> }) {
  const sum = (k: 'activeUsers' | 'newUsers' | 'sessions') => n.totals.Android[k] + n.totals.iOS[k]
  const opens = (n.notifications.notification_open?.Android ?? 0) + (n.notifications.notification_open?.iOS ?? 0)
  const received = n.notifications.notification_receive?.Android ?? 0
  const max = Math.max(1, ...n.daily.map((d) => d.Android + d.iOS))
  const stats = [
    { label: 'Usuários ativos', value: sum('activeUsers'), hint: `Android ${int.format(n.totals.Android.activeUsers)} · iPhone ${int.format(n.totals.iOS.activeUsers)}` },
    { label: 'Usuários novos', value: sum('newUsers'), hint: `primeira abertura: ${int.format(n.firstOpen)}` },
    { label: 'Sessões', value: sum('sessions'), hint: `Android ${int.format(n.totals.Android.sessions)} · iPhone ${int.format(n.totals.iOS.sessions)}` },
    { label: 'Notificações abertas', value: opens, hint: `recebidas no Android: ${int.format(received)}` },
  ]
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {stats.map((s) => (
          <Card key={s.label}>
            <CardHeader className="pb-1">
              <CardDescription>{s.label}</CardDescription>
              <CardTitle className="text-2xl tabular-nums">{int.format(s.value)}</CardTitle>
            </CardHeader>
            <CardContent className="text-xs text-muted-foreground">{s.hint}</CardContent>
          </Card>
        ))}
      </div>
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Usuários ativos por dia</CardTitle>
          <CardDescription>
            <span className="mr-3 inline-flex items-center gap-1">
              <span className="inline-block size-2.5 rounded-sm bg-[color:var(--brand)]" aria-hidden /> Android
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="inline-block size-2.5 rounded-sm bg-success" aria-hidden /> iPhone
            </span>
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex h-40 items-end gap-px" role="img" aria-label="Usuários ativos por dia, Android e iPhone">
            {n.daily.map((d) => (
              <div key={d.date} className="flex h-full min-w-0 flex-1 flex-col justify-end" title={`${d.date.split('-').reverse().join('/')}: Android ${d.Android}, iPhone ${d.iOS}`}>
                <div className="bg-success" style={{ height: `${(d.iOS / max) * 100}%` }} />
                <div className="bg-[color:var(--brand)]" style={{ height: `${(d.Android / max) * 100}%` }} />
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
      <p className="text-xs text-muted-foreground">
        Propriedade do GA4: {n.propertyId}. "Recebidas" só existe no Android, com o app em segundo plano; "abertas" conta Android e iPhone. Os números dependem do Google Analytics dentro do app da loja.
      </p>
    </div>
  )
}
