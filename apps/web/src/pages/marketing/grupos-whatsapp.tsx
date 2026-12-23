import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CopyIcon, EyeIcon, FileIcon, Loader2Icon, PaperclipIcon, PauseIcon, PencilIcon, PlayIcon, PlusIcon, Trash2Icon, UsersIcon, XCircleIcon, XIcon } from 'lucide-react'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { useConfirm } from '@/components/confirm'
import { Can, EmptyState, ErrorState, formatDateTime, PageHeader, RequirePermission, TableSkeleton } from '@/components/page'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { type GroupTarget, GroupsPicker } from '@/components/whatsapp/grupos-picker'
import { api, errorMessage } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { todaySP } from '@/lib/format'
import { cn } from '@/lib/utils'

type Status = 'ATIVO' | 'PAUSADO' | 'CONCLUIDO' | 'CANCELADO'
interface BFile {
  fileId: string
  fileName: string
  mime: string
}
interface Broadcast {
  id: string
  name: string
  numberId: string
  numberName: string
  text: string
  files: BFile[]
  groups: GroupTarget[]
  runs: string[]
  nextRunAt: string | null
  gapMin: number
  gapMax: number
  status: Status
  postId: string | null
  createdByName: string | null
  createdAt: string
  counts: { aguardando: number; enviado: number; falhou: number }
}
interface Send {
  id: string
  runAt: string
  jid: string
  name: string | null
  status: 'AGUARDANDO' | 'ENVIADO' | 'FALHOU' | 'CANCELADO'
  dueAt: string
  sentAt: string | null
  error: string | null
}

const STATUS: Record<Status, { label: string; cls: string }> = {
  ATIVO: { label: 'Programado', cls: 'bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-200' },
  PAUSADO: { label: 'Pausado', cls: 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200' },
  CONCLUIDO: { label: 'Concluído', cls: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200' },
  CANCELADO: { label: 'Cancelado', cls: 'bg-muted text-muted-foreground' },
}
const SEND_STATUS: Record<Send['status'], { label: string; cls: string }> = {
  AGUARDANDO: { label: 'Aguardando', cls: 'text-muted-foreground' },
  ENVIADO: { label: 'Enviado', cls: 'text-emerald-700 dark:text-emerald-400' },
  FALHOU: { label: 'Falhou', cls: 'text-destructive' },
  CANCELADO: { label: 'Cancelado', cls: 'text-muted-foreground' },
}
const WEEKDAYS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb']

export function GruposWhatsappPage() {
  return (
    <RequirePermission module="whatsapp_grupos">
      <Content />
    </RequirePermission>
  )
}

function Content() {
  const qc = useQueryClient()
  const confirm = useConfirm()
  const { can } = useAuth()
  const list = useQuery({ queryKey: ['whatsapp-grupos', 'lista'], queryFn: () => api.get<Broadcast[]>('/whatsapp-grupos'), refetchInterval: 30_000 })
  const [editing, setEditing] = useState<{ base: Broadcast | null; copy: boolean } | null>(null)
  const [viewing, setViewing] = useState<string | null>(null)
  const refresh = () => qc.invalidateQueries({ queryKey: ['whatsapp-grupos', 'lista'] })
  const status = useMutation({
    mutationFn: (d: { id: string; action: 'pausar' | 'continuar' | 'cancelar' }) => api.post(`/whatsapp-grupos/${d.id}/situacao`, { action: d.action }),
    onSuccess: (_r, d) => {
      toast.success(d.action === 'pausar' ? 'Envio pausado.' : d.action === 'continuar' ? 'Envio retomado.' : 'Envio cancelado.')
      void refresh()
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/whatsapp-grupos/${id}`),
    onSuccess: () => {
      toast.success('Envio apagado.')
      void refresh()
    },
    onError: (e) => toast.error(errorMessage(e)),
  })

  return (
    <div>
      <PageHeader
        title="Grupos do WhatsApp"
        description="Programe material (texto, foto, vídeo, PDF ou áudio) para os grupos de que um número participa. Os grupos recebem um por vez, com um intervalo sorteado entre eles, para não parecer spam."
        actions={
          <Can module="whatsapp_grupos" action="create">
            <Button onClick={() => setEditing({ base: null, copy: false })}>
              <PlusIcon aria-hidden /> Novo envio
            </Button>
          </Can>
        }
      />
      {list.isLoading ? (
        <TableSkeleton />
      ) : list.isError ? (
        <ErrorState error={list.error} onRetry={() => void list.refetch()} />
      ) : !list.data?.length ? (
        <EmptyState icon={UsersIcon} title="Nenhum envio programado" description="Escolha o número, os grupos, o material e quando enviar. Postagens com “também no WhatsApp” aparecem aqui quando saem." />
      ) : (
        <Card>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Envio</TableHead>
                  <TableHead>Número</TableHead>
                  <TableHead className="text-right">Grupos</TableHead>
                  <TableHead>Próximo envio</TableHead>
                  <TableHead>Resultado</TableHead>
                  <TableHead>Situação</TableHead>
                  <TableHead className="w-0" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {list.data.map((b) => {
                  const open = b.status === 'ATIVO' || b.status === 'PAUSADO'
                  return (
                    <TableRow key={b.id}>
                      <TableCell className="max-w-72">
                        <button type="button" className="block max-w-full truncate text-left font-medium hover:underline" onClick={() => setViewing(b.id)}>
                          {b.name}
                        </button>
                        <span className="text-xs text-muted-foreground">
                          {b.postId ? 'Da postagem · ' : ''}
                          {b.runs.length > 1 ? `${b.runs.length} dias` : '1 envio'} · {b.createdByName ?? '—'}
                        </span>
                      </TableCell>
                      <TableCell className="text-sm">{b.numberName}</TableCell>
                      <TableCell className="text-right tabular-nums">{b.groups.length}</TableCell>
                      <TableCell className="text-sm">{b.status === 'ATIVO' || b.status === 'PAUSADO' ? formatDateTime(b.nextRunAt) : '—'}</TableCell>
                      <TableCell className="text-xs whitespace-nowrap">
                        <span className="text-emerald-700 dark:text-emerald-400">{b.counts.enviado} enviado{b.counts.enviado === 1 ? '' : 's'}</span>
                        {b.counts.aguardando > 0 && <span className="text-muted-foreground"> · {b.counts.aguardando} aguardando</span>}
                        {b.counts.falhou > 0 && <span className="text-destructive"> · {b.counts.falhou} {b.counts.falhou === 1 ? 'falhou' : 'falharam'}</span>}
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className={cn('border-0', STATUS[b.status].cls)}>
                          {STATUS[b.status].label}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <div className="flex justify-end gap-1">
                          <Button size="icon" variant="ghost" aria-label="Ver os envios por grupo" title="Ver os envios por grupo" onClick={() => setViewing(b.id)}>
                            <EyeIcon aria-hidden />
                          </Button>
                          {open && can('whatsapp_grupos', 'edit') && (
                            <>
                              <Button size="icon" variant="ghost" aria-label="Editar" title="Editar" onClick={() => setEditing({ base: b, copy: false })}>
                                <PencilIcon aria-hidden />
                              </Button>
                              <Button size="icon" variant="ghost" aria-label={b.status === 'PAUSADO' ? 'Continuar' : 'Pausar'} title={b.status === 'PAUSADO' ? 'Continuar' : 'Pausar'} disabled={status.isPending} onClick={() => status.mutate({ id: b.id, action: b.status === 'PAUSADO' ? 'continuar' : 'pausar' })}>
                                {b.status === 'PAUSADO' ? <PlayIcon aria-hidden /> : <PauseIcon aria-hidden />}
                              </Button>
                              <Button
                                size="icon"
                                variant="ghost"
                                aria-label="Cancelar"
                                title="Cancelar os envios que faltam"
                                onClick={async () => {
                                  if (await confirm({ title: 'Cancelar este envio?', description: 'Os grupos que ainda não receberam não recebem mais. O que já saiu continua no WhatsApp.', confirmLabel: 'Cancelar envio' })) status.mutate({ id: b.id, action: 'cancelar' })
                                }}
                              >
                                <XCircleIcon aria-hidden />
                              </Button>
                            </>
                          )}
                          {can('whatsapp_grupos', 'create') && (
                            <Button size="icon" variant="ghost" aria-label="Duplicar" title="Duplicar (novo envio com o mesmo material)" onClick={() => setEditing({ base: b, copy: true })}>
                              <CopyIcon aria-hidden />
                            </Button>
                          )}
                          {can('whatsapp_grupos', 'delete') && (
                            <Button
                              size="icon"
                              variant="ghost"
                              aria-label="Apagar"
                              title="Apagar"
                              onClick={async () => {
                                if (await confirm({ title: 'Apagar este envio?', description: 'Some da lista com o resultado de cada grupo. As mensagens que já saíram continuam no WhatsApp.', confirmLabel: 'Apagar' })) remove.mutate(b.id)
                              }}
                            >
                              <Trash2Icon aria-hidden />
                            </Button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}
      {editing && <EditDialog base={editing.base} copy={editing.copy} onClose={() => setEditing(null)} onSaved={() => void refresh()} />}
      {viewing && <DetailDialog id={viewing} onClose={() => setViewing(null)} />}
    </div>
  )
}

/** "AAAA-MM-DDTHH:MM" em Brasília, para o campo de data e hora. */
function brLocal(iso: string | null) {
  if (!iso) return ''
  return new Date(new Date(iso).getTime() - 3 * 3_600_000).toISOString().slice(0, 16)
}

function EditDialog({ base, copy, onClose, onSaved }: { base: Broadcast | null; copy: boolean; onClose: () => void; onSaved: () => void }) {
  const editing = !!base && !copy
  const [name, setName] = useState(base ? (copy ? `${base.name} (cópia)` : base.name) : '')
  const [numberId, setNumberId] = useState(base?.numberId ?? '')
  const [groups, setGroups] = useState<GroupTarget[]>(base?.groups ?? [])
  const [text, setText] = useState(base?.text ?? '')
  const [files, setFiles] = useState<BFile[]>(base?.files ?? [])
  const [mode, setMode] = useState<'AGORA' | 'UMA_VEZ' | 'REPETIR'>(editing ? 'UMA_VEZ' : 'AGORA')
  const [at, setAt] = useState(editing ? brLocal(base.nextRunAt) : '')
  const [repeat, setRepeat] = useState<'semana' | 'dias'>('semana')
  const [weekdays, setWeekdays] = useState<number[]>([])
  const [until, setUntil] = useState('')
  const [dates, setDates] = useState<string[]>([])
  const [dayInput, setDayInput] = useState('')
  const [time, setTime] = useState('08:00')
  const [gapMin, setGapMin] = useState(base?.gapMin ?? 2)
  const [gapMax, setGapMax] = useState(base?.gapMax ?? 10)
  const [uploading, setUploading] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const today = todaySP()

  const upload = async (list: FileList | null) => {
    if (!list?.length) return
    setUploading(true)
    try {
      for (const f of Array.from(list).slice(0, 10 - files.length)) {
        const fd = new FormData()
        fd.append('file', f)
        const r = await api.post<BFile>('/whatsapp-grupos/arquivos', fd)
        setFiles((x) => [...x, { fileId: r.fileId, fileName: r.fileName, mime: r.mime }])
      }
    } catch (e) {
      toast.error(errorMessage(e))
    } finally {
      setUploading(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  const save = useMutation({
    mutationFn: () => {
      const body = {
        name,
        numberId,
        text,
        fileIds: files.map((f) => f.fileId),
        fileNames: Object.fromEntries(files.map((f) => [f.fileId, f.fileName])),
        groups,
        mode,
        at: mode === 'UMA_VEZ' ? at : null,
        ...(mode === 'REPETIR' ? (repeat === 'semana' ? { weekdays, until } : { dates }) : {}),
        time: mode === 'REPETIR' ? time : null,
        gapMin,
        gapMax,
      }
      return editing ? api.put(`/whatsapp-grupos/${base.id}`, body) : api.post('/whatsapp-grupos', body)
    },
    onSuccess: () => {
      toast.success(mode === 'AGORA' ? 'Envio começando: os grupos recebem um por vez.' : 'Envio programado.')
      onSaved()
      onClose()
    },
    onError: (e) => toast.error(errorMessage(e)),
  })

  const scheduleOk = mode === 'AGORA' || (mode === 'UMA_VEZ' ? !!at : /^\d{2}:\d{2}$/.test(time) && (repeat === 'semana' ? weekdays.length > 0 && !!until : dates.length > 0))
  const ready = !!numberId && groups.length > 0 && (!!text.trim() || files.length > 0) && scheduleOk && !uploading

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{editing ? 'Editar envio' : 'Novo envio para grupos'}</DialogTitle>
          <DialogDescription>Os grupos recebem um por vez, com um intervalo sorteado entre eles. Fica registrado na conversa de cada grupo no chat.</DialogDescription>
        </DialogHeader>
        <div className="space-y-5">
          <div className="space-y-1.5">
            <Label htmlFor="b-name">Nome do envio (só no CRM)</Label>
            <Input id="b-name" value={name} maxLength={120} placeholder="Ex.: Ofertas da semana" onChange={(e) => setName(e.target.value)} />
          </div>
          <GroupsPicker numberId={numberId} groups={groups} onNumber={setNumberId} onGroups={setGroups} />
          <div className="space-y-1.5">
            <Label htmlFor="b-text">Texto</Label>
            <Textarea id="b-text" rows={5} maxLength={4000} value={text} placeholder="Texto da mensagem (vai na legenda do primeiro arquivo, quando houver)." onChange={(e) => setText(e.target.value)} />
            <p className="text-right text-xs text-muted-foreground tabular-nums">{text.length}/4000</p>
          </div>
          <div className="space-y-2">
            <Label>Material</Label>
            {files.length > 0 && (
              <ul className="space-y-1.5">
                {files.map((f, i) => (
                  <li key={f.fileId} className="flex items-center gap-2 rounded-md border px-3 py-2 text-sm">
                    <FileIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                    <span className="min-w-0 flex-1 truncate">{f.fileName}</span>
                    {i === files.findIndex((x) => !x.mime.startsWith('audio/')) && text.trim() && <span className="text-xs text-muted-foreground">com o texto</span>}
                    <Button size="icon" variant="ghost" className="size-7" aria-label={`Tirar ${f.fileName}`} onClick={() => setFiles(files.filter((x) => x.fileId !== f.fileId))}>
                      <XIcon aria-hidden />
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            <input ref={fileRef} type="file" multiple hidden accept="image/jpeg,image/png,image/webp,video/mp4,audio/*,application/pdf,.doc,.docx,.xls,.xlsx,.csv,.txt,.xml" onChange={(e) => void upload(e.target.files)} />
            <Button type="button" variant="outline" size="sm" disabled={uploading || files.length >= 10} onClick={() => fileRef.current?.click()}>
              {uploading ? <Loader2Icon className="animate-spin" aria-hidden /> : <PaperclipIcon aria-hidden />} Anexar foto, vídeo, PDF ou áudio
            </Button>
            <p className="text-xs text-muted-foreground">Até 10 arquivos de até 64 MB, enviados na ordem da lista.</p>
          </div>
          <div className="space-y-2">
            <Label>Quando enviar</Label>
            <Tabs value={mode} onValueChange={(v) => setMode(v as typeof mode)}>
              <TabsList>
                <TabsTrigger value="AGORA">Agora</TabsTrigger>
                <TabsTrigger value="UMA_VEZ">Data e hora</TabsTrigger>
                <TabsTrigger value="REPETIR">Repetir</TabsTrigger>
              </TabsList>
            </Tabs>
            {mode === 'UMA_VEZ' && <Input type="datetime-local" className="w-56" value={at} min={`${today}T00:00`} onChange={(e) => setAt(e.target.value)} aria-label="Data e hora do envio" />}
            {mode === 'REPETIR' && (
              <div className="space-y-3 rounded-md border p-3">
                <div className="flex gap-2">
                  <Button type="button" size="sm" variant={repeat === 'semana' ? 'default' : 'outline'} onClick={() => setRepeat('semana')}>
                    Toda semana
                  </Button>
                  <Button type="button" size="sm" variant={repeat === 'dias' ? 'default' : 'outline'} onClick={() => setRepeat('dias')}>
                    Escolher dias
                  </Button>
                </div>
                {repeat === 'semana' ? (
                  <div className="space-y-2">
                    <div className="flex flex-wrap gap-1.5">
                      {WEEKDAYS.map((w, i) => (
                        <label key={w} className={cn('flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-sm', weekdays.includes(i) && 'border-primary bg-primary/10')}>
                          <Checkbox checked={weekdays.includes(i)} onCheckedChange={(c) => setWeekdays(c ? [...weekdays, i].sort() : weekdays.filter((x) => x !== i))} /> {w}
                        </label>
                      ))}
                    </div>
                    <div className="flex items-center gap-2">
                      <Label htmlFor="b-until" className="text-sm font-normal">
                        Até
                      </Label>
                      <Input id="b-until" type="date" className="w-44" min={today} value={until} onChange={(e) => setUntil(e.target.value)} />
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <div className="flex items-center gap-2">
                      <Input type="date" className="w-44" min={today} value={dayInput} onChange={(e) => setDayInput(e.target.value)} aria-label="Dia do envio" />
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={!dayInput || dates.includes(dayInput)}
                        onClick={() => {
                          setDates([...dates, dayInput].sort())
                          setDayInput('')
                        }}
                      >
                        Adicionar dia
                      </Button>
                    </div>
                    {dates.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {dates.map((d) => (
                          <Badge key={d} variant="secondary" className="gap-1">
                            {d.slice(8, 10)}/{d.slice(5, 7)}/{d.slice(0, 4)}
                            <button type="button" aria-label={`Tirar ${d}`} onClick={() => setDates(dates.filter((x) => x !== d))}>
                              <XIcon className="size-3" aria-hidden />
                            </button>
                          </Badge>
                        ))}
                      </div>
                    )}
                  </div>
                )}
                <div className="flex items-center gap-2">
                  <Label htmlFor="b-time" className="text-sm font-normal">
                    Hora
                  </Label>
                  <Input id="b-time" type="time" className="w-32" value={time} onChange={(e) => setTime(e.target.value)} />
                </div>
              </div>
            )}
            {editing && mode !== 'AGORA' && <p className="text-xs text-muted-foreground">Ao salvar, os próximos envios passam a ser os escolhidos aqui. O que já saiu continua no histórico.</p>}
          </div>
          <div className="space-y-1.5">
            <Label>Intervalo entre um grupo e outro</Label>
            <div className="flex items-center gap-2 text-sm">
              de
              <Input type="number" className="w-20" min={1} max={60} value={gapMin} onChange={(e) => setGapMin(Math.max(1, Math.min(60, Number(e.target.value) || 1)))} aria-label="Intervalo mínimo em minutos" />
              a
              <Input type="number" className="w-20" min={1} max={60} value={gapMax} onChange={(e) => setGapMax(Math.max(1, Math.min(60, Number(e.target.value) || 1)))} aria-label="Intervalo máximo em minutos" />
              minutos (sorteado a cada grupo)
            </div>
            {groups.length > 1 && (
              <p className="text-xs text-muted-foreground">
                Com {groups.length} grupos, cada rodada leva cerca de {Math.round(((gapMin + gapMax) / 2) * (groups.length - 1))} minutos.
              </p>
            )}
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Fechar
          </Button>
          <Button disabled={!ready || save.isPending} onClick={() => save.mutate()}>
            {save.isPending && <Loader2Icon className="animate-spin" aria-hidden />}
            {editing ? 'Salvar' : mode === 'AGORA' ? 'Enviar agora' : 'Programar envio'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function DetailDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const q = useQuery({ queryKey: ['whatsapp-grupos', 'detalhe', id], queryFn: () => api.get<Broadcast & { sends: Send[] }>(`/whatsapp-grupos/${id}`), refetchInterval: 20_000 })
  const b = q.data
  const upcoming = b ? b.runs.filter((r) => new Date(r).getTime() > Date.now()) : []
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{b?.name ?? 'Envio'}</DialogTitle>
          <DialogDescription>Resultado de cada grupo, por dia de envio.</DialogDescription>
        </DialogHeader>
        {q.isLoading ? (
          <TableSkeleton rows={4} />
        ) : q.isError || !b ? (
          <ErrorState error={q.error} onRetry={() => void q.refetch()} />
        ) : (
          <div className="space-y-4">
            {(b.text || b.files.length > 0) && (
              <div className="rounded-md border bg-muted/30 p-3 text-sm">
                {b.files.length > 0 && <p className="mb-1 text-xs text-muted-foreground">{b.files.map((f) => f.fileName).join(' · ')}</p>}
                {b.text && <p className="whitespace-pre-wrap">{b.text}</p>}
              </div>
            )}
            {upcoming.length > 0 && b.status !== 'CANCELADO' && (
              <p className="text-sm text-muted-foreground">
                Próximos envios: {upcoming.slice(0, 8).map((r) => formatDateTime(r)).join(' · ')}
                {upcoming.length > 8 ? ` e mais ${upcoming.length - 8}` : ''}
              </p>
            )}
            {!b.sends.length ? (
              <p className="text-sm text-muted-foreground">Nenhum envio ainda: os grupos aparecem aqui quando chegar a hora.</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Grupo</TableHead>
                    <TableHead>Dia</TableHead>
                    <TableHead>Horário</TableHead>
                    <TableHead>Situação</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {b.sends.map((s) => (
                    <TableRow key={s.id}>
                      <TableCell className="max-w-56 truncate">{s.name ?? 'Grupo sem nome'}</TableCell>
                      <TableCell className="text-sm whitespace-nowrap">{formatDateTime(s.runAt).slice(0, 10)}</TableCell>
                      <TableCell className="text-sm whitespace-nowrap">{formatDateTime(s.sentAt ?? s.dueAt)}</TableCell>
                      <TableCell className="text-sm">
                        <span className={SEND_STATUS[s.status].cls}>{SEND_STATUS[s.status].label}</span>
                        {s.error && <span className="block text-xs text-muted-foreground">{s.error}</span>}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Fechar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
