import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckIcon, Loader2Icon, PauseIcon, PlayIcon, RefreshCwIcon, SendIcon, ShieldCheckIcon, SquareIcon, WandSparklesIcon } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { useConfirm } from '@/components/confirm'
import { Can, EmptyState, ErrorState, formatDateTime, TableSkeleton } from '@/components/page'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Switch } from '@/components/ui/switch'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { api, errorMessage } from '@/lib/api'
import { useAuth } from '@/lib/auth'

type Mode = 'enviar' | 'revisar'
interface AutoConfig {
  mode: Mode
  searchKeywords: boolean
  resend: boolean
  includeNew: boolean
}
interface AutoRun {
  status: 'rodando' | 'pausado' | 'parado' | 'concluido'
  phase: 'lendo' | 'ia'
  origin: 'manual' | 'diario'
  mode: Mode
  total: number
  done: number
  sent: number
  review: number
  unchanged: number
  errors: number
  readTotal: number
  readDone: number
  startedAt: string
  finishedAt: string | null
  by: string | null
  pausedUntil: string | null
  pauseReason: string | null
  lastError: string | null
  running: boolean
}
interface AutoCheck {
  at: string
  finishedAt: string | null
  running: boolean
  checked: number
  total: number
  drifted: number
  resent: number
  review: number
  errors: number
  queuedNew: number
  lastError: string | null
}
interface AutoView {
  config: AutoConfig
  run: AutoRun | null
  check: AutoCheck | null
  counts: Record<string, number>
  guarded: number
  aiAvailable: boolean
  checkHour: number
  skipDays: number
  fields: { key: string; label: string }[]
  drifted: { id: string; sent: Record<string, string>; driftFields: string[]; driftValues: Record<string, string> | null; driftAt: string | null; product: { id: string; name: string; productCode: string; derivationCode: string; image: string | null } }[]
}
interface Preview {
  products: number
  unknown: number
  catalog: number
  fields: string[]
}

const n = (v: number) => v.toLocaleString('pt-BR')

/** SEO automático: aplica a meta-description e a descrição resumida em todos os produtos e confere todo dia. */
export function SeoAutomaticoTab({ onOpen }: { onOpen: (id: string) => void }) {
  const qc = useQueryClient()
  const confirm = useConfirm()
  const { can } = useAuth()
  const [dialog, setDialog] = useState(false)
  const q = useQuery({
    queryKey: ['seo-automatico'],
    queryFn: () => api.get<AutoView>('/seo-ecommerce/automatico'),
    refetchInterval: (query) => (query.state.data?.run?.status === 'rodando' || query.state.data?.check?.running ? 4000 : 60_000),
  })
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['seo-automatico'] })
    void qc.invalidateQueries({ queryKey: ['seo-revisao'] })
    void qc.invalidateQueries({ queryKey: ['seo-produtos'] })
  }
  const save = useMutation({
    mutationFn: (c: Partial<AutoConfig>) => api.put<AutoView>('/seo-ecommerce/automatico/config', c),
    onSuccess: (v) => (qc.setQueryData(['seo-automatico'], v), toast.success('Configuração salva.')),
    onError: (err) => toast.error(errorMessage(err)),
  })
  const action = (path: string) => () => api.post<{ message: string }>(`/seo-ecommerce/automatico/${path}`)
  const onDone = { onSuccess: (r: { message: string }) => (toast.success(r.message), refresh()), onError: (err: unknown) => (toast.error(errorMessage(err), { duration: 10000 }), refresh()) }
  const stop = useMutation({ mutationFn: action('parar'), ...onDone })
  const resume = useMutation({ mutationFn: action('continuar'), ...onDone })
  const check = useMutation({ mutationFn: action('conferir'), ...onDone })
  const resend = useMutation({ mutationFn: (id: string) => api.post<{ message: string }>(`/seo-ecommerce/automatico/alterados/${id}/reenviar`), ...onDone })
  const accept = useMutation({ mutationFn: (id: string) => api.post<{ message: string }>(`/seo-ecommerce/automatico/alterados/${id}/aceitar`), ...onDone })

  if (q.error) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />
  if (!q.data) return <TableSkeleton rows={4} />
  const v = q.data
  const cfg = v.config
  const run = v.run
  const active = run?.status === 'rodando' || run?.status === 'pausado'
  const editable = can('seo_ecommerce', 'edit')
  const label = (k: string) => v.fields.find((f) => f.key === k)?.label ?? k
  const pending = v.counts.PENDENTE ?? 0

  return (
    <div className="space-y-4">
      <p className="rounded-md border bg-muted/40 p-3 text-sm text-muted-foreground">
        O SEO automático escreve com a IA só a <strong>Meta-Description</strong> e a <strong>Descrição resumida</strong> de cada produto da loja. Os títulos, a URL e a descrição completa (que é da aba Descrição em blocos) nunca são alterados. Tudo que for enviado aparece em "Enviadas", com o botão Desfazer.
      </p>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="gap-3 p-4">
          <h3 className="font-semibold">Configuração</h3>
          <div className="space-y-2">
            <Label>Depois que a IA escrever</Label>
            <RadioGroup value={cfg.mode} onValueChange={(m) => save.mutate({ mode: m as Mode })} disabled={!editable || save.isPending}>
              <Label className="flex items-center gap-2 font-normal">
                <RadioGroupItem value="enviar" /> Enviar direto para a loja
              </Label>
              <Label className="flex items-center gap-2 font-normal">
                <RadioGroupItem value="revisar" /> Só gerar para revisar (aparece em "Para revisar")
              </Label>
            </RadioGroup>
          </div>
          <Label className="flex items-start gap-2 font-normal">
            <Checkbox checked={cfg.searchKeywords} onCheckedChange={(c) => save.mutate({ searchKeywords: !!c })} disabled={!editable || save.isPending} className="mt-0.5" />
            <span>
              Também enviar as palavras de busca da loja
              <span className="block text-xs text-muted-foreground">A Magazord não informa as atuais: enviar substitui as que existem e não dá para desfazer.</span>
            </span>
          </Label>
          <Label className="flex items-start gap-2 font-normal">
            <Switch checked={cfg.resend} onCheckedChange={(c) => save.mutate({ resend: c })} disabled={!editable || save.isPending} />
            <span>
              Reenviar sozinho quando mudarem fora do CRM
              <span className="block text-xs text-muted-foreground">Se alguém ou o ERP (ex.: Tcar) trocar o texto na loja, a conferência diária volta ao texto do CRM. Desligado, o produto fica na lista abaixo para você decidir.</span>
            </span>
          </Label>
          <Label className="flex items-start gap-2 font-normal">
            <Switch checked={cfg.includeNew} onCheckedChange={(c) => save.mutate({ includeNew: c })} disabled={!editable || save.isPending} />
            <span>
              Incluir produtos novos
              <span className="block text-xs text-muted-foreground">Na conferência diária, produtos que ainda não passaram pelo automático entram na fila.</span>
            </span>
          </Label>
        </Card>

        <Card className="gap-3 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-semibold">Aplicar em todos os produtos</h3>
            <Can module="seo_ecommerce" action="edit">
              <div className="flex gap-2">
                {run?.status === 'pausado' && (
                  <Button size="sm" variant="outline" disabled={resume.isPending} onClick={() => resume.mutate()}>
                    <PlayIcon /> Tentar agora
                  </Button>
                )}
                {active ? (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={stop.isPending}
                    onClick={async () => {
                      if (await confirm({ title: 'Parar o SEO automático?', description: 'O produto em andamento termina. Os outros ficam esperando "Continuar".', confirmLabel: 'Parar' })) stop.mutate()
                    }}
                  >
                    <SquareIcon /> Parar
                  </Button>
                ) : (
                  run && pending > 0 && (
                    <Button size="sm" variant="outline" disabled={resume.isPending} onClick={() => resume.mutate()}>
                      <PlayIcon /> Continuar ({n(pending)})
                    </Button>
                  )
                )}
                <Button size="sm" onClick={() => setDialog(true)} disabled={active || !v.aiAvailable}>
                  <WandSparklesIcon /> Aplicar em todos
                </Button>
              </div>
            </Can>
          </div>
          {!v.aiAvailable && <p className="text-sm text-destructive">Cadastre a chave do Gemini em Configurações › E-mail marketing (é gratuita no Google AI Studio).</p>}
          {!run ? (
            <p className="text-sm text-muted-foreground">Ainda não rodou. A IA gratuita escreve um produto por vez (os mais vendidos e mais vistos primeiro); quando o limite diário do Gemini acaba, a fila pausa e continua sozinha depois.</p>
          ) : (
            <RunStatus run={run} />
          )}
        </Card>
      </div>

      <Card className="gap-2 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 font-semibold">
            <ShieldCheckIcon className="size-4" /> Conferência diária
          </h3>
          <Can module="seo_ecommerce" action="edit">
            <Button size="sm" variant="outline" onClick={() => check.mutate()} disabled={check.isPending || !!v.check?.running}>
              {v.check?.running ? <Loader2Icon className="animate-spin" /> : <RefreshCwIcon />} Conferir agora
            </Button>
          </Can>
        </div>
        <p className="text-sm text-muted-foreground">
          Todo dia, a partir das {v.checkHour}h, o CRM lê na loja os {n(v.guarded)} produto(s) com texto enviado por ele e compara com o que enviou.
        </p>
        {v.check ? (
          <p className="text-sm">
            {v.check.running ? `Conferindo agora: ${n(v.check.checked)} de ${n(v.check.total)}.` : `Última conferência: ${formatDateTime(v.check.finishedAt ?? v.check.at)}.`} {n(v.check.checked)} conferido(s) · {n(v.check.drifted)} alterado(s) fora do CRM · {n(v.check.resent)} reenviado(s) · {n(v.check.review)} para decidir
            {v.check.queuedNew ? ` · ${n(v.check.queuedNew)} produto(s) novo(s) na fila` : ''}
            {v.check.errors ? ` · ${n(v.check.errors)} com erro (${v.check.lastError ?? ''})` : ''}
          </p>
        ) : (
          <p className="text-sm text-muted-foreground">Nenhuma conferência ainda.</p>
        )}
      </Card>

      <div className="space-y-2">
        <h3 className="font-semibold">Alterados fora do CRM ({v.drifted.length})</h3>
        {!v.drifted.length ? (
          <EmptyState icon={CheckIcon} title="Nada alterado fora do CRM" description={cfg.resend ? 'Com "Reenviar sozinho" ligado, o que mudar na loja volta sozinho ao texto do CRM.' : 'Quando a conferência achar um texto mudado na loja, ele aparece aqui.'} />
        ) : (
          <Card className="py-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-4">Produto</TableHead>
                  <TableHead>Campo</TableHead>
                  <TableHead>Enviado pelo CRM</TableHead>
                  <TableHead>Está na loja</TableHead>
                  <TableHead className="pr-4" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {v.drifted.map((d) => (
                  <TableRow key={d.id}>
                    <TableCell className="pl-4 align-top">
                      <button type="button" className="text-left font-medium hover:underline" onClick={() => onOpen(d.product.id)}>
                        {d.product.name}
                      </button>
                      <p className="text-xs text-muted-foreground">
                        {d.product.derivationCode}
                        {d.driftAt ? ` · visto em ${formatDateTime(d.driftAt)}` : ''}
                      </p>
                    </TableCell>
                    <TableCell className="align-top text-sm">{d.driftFields.map(label).join(', ')}</TableCell>
                    <TableCell className="max-w-xs align-top text-xs">{d.driftFields.map((k) => <p key={k}>{d.sent[k] || '(vazio)'}</p>)}</TableCell>
                    <TableCell className="max-w-xs align-top text-xs text-muted-foreground">{d.driftFields.map((k) => <p key={k}>{d.driftValues?.[k] || '(vazio)'}</p>)}</TableCell>
                    <TableCell className="space-x-1 pr-4 text-right align-top whitespace-nowrap">
                      {editable && (
                        <>
                          <Button size="sm" variant="outline" disabled={resend.isPending} onClick={() => resend.mutate(d.id)}>
                            <SendIcon /> Reenviar o do CRM
                          </Button>
                          <Button size="sm" variant="ghost" disabled={accept.isPending} onClick={() => accept.mutate(d.id)}>
                            Manter o da loja
                          </Button>
                        </>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>
        )}
      </div>

      {dialog && <ApplyDialog config={cfg} skipDays={v.skipDays} onClose={() => setDialog(false)} onStarted={refresh} />}
    </div>
  )
}

function RunStatus({ run }: { run: AutoRun }) {
  const pct = run.phase === 'ia' && run.total ? Math.round((run.done / run.total) * 100) : 0
  const title =
    run.status === 'rodando'
      ? run.phase === 'lendo'
        ? `Lendo na Magazord os produtos que o CRM ainda não conhece: ${n(run.readDone)} de ${n(run.readTotal)}`
        : `${run.mode === 'enviar' ? 'Escrevendo e enviando' : 'Escrevendo para revisar'}: ${n(run.done)} de ${n(run.total)}`
      : run.status === 'pausado'
        ? `Pausado: ${n(run.done)} de ${n(run.total)}`
        : run.status === 'parado'
          ? `Parado: ${n(run.done)} de ${n(run.total)}`
          : `Concluído em ${formatDateTime(run.finishedAt)}: ${n(run.done)} produto(s)`
  return (
    <div className="space-y-2 text-sm" role="status">
      <p className="flex items-center gap-2 font-medium">
        {run.status === 'rodando' ? <Loader2Icon className="size-4 animate-spin" /> : run.status === 'pausado' ? <PauseIcon className="size-4" /> : null}
        {title}
      </p>
      {run.phase === 'ia' && run.total > 0 && (
        <div className="h-2 overflow-hidden rounded bg-muted">
          <div className="h-full bg-primary transition-all" style={{ width: `${pct}%` }} />
        </div>
      )}
      <p className="text-muted-foreground">
        {n(run.sent)} enviado(s) · {n(run.review)} para revisar · {n(run.unchanged)} sem mudança · {n(run.errors)} com erro
      </p>
      {run.pauseReason && <p className="text-amber-700 dark:text-amber-400">{run.pauseReason}</p>}
      {run.lastError && run.status !== 'pausado' && <p className="text-xs text-destructive">Último erro: {run.lastError}</p>}
      <p className="text-xs text-muted-foreground">
        {run.origin === 'diario' ? 'Produtos novos (conferência diária)' : `Iniciado por ${run.by ?? '—'}`} em {formatDateTime(run.startedAt)}
      </p>
    </div>
  )
}

function ApplyDialog({ config, skipDays, onClose, onStarted }: { config: AutoConfig; skipDays: number; onClose: () => void; onStarted: () => void }) {
  const [mode, setMode] = useState<Mode>(config.mode)
  const [redo, setRedo] = useState(false)
  const preview = useQuery({ queryKey: ['seo-automatico-previa', redo], queryFn: () => api.get<Preview>(`/seo-ecommerce/automatico/previa?refazer=${redo ? 1 : 0}`) })
  const start = useMutation({
    mutationFn: () => api.post<{ message: string }>('/seo-ecommerce/automatico/aplicar', { mode, redo }),
    onSuccess: (r) => (toast.success(r.message), onStarted(), onClose()),
    onError: (err) => toast.error(errorMessage(err), { duration: 10000 }),
  })
  const p = preview.data
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Aplicar o SEO automático em todos os produtos?</DialogTitle>
          <DialogDescription>A IA gratuita escreve um produto por vez. Quando o limite do Gemini acaba, a fila pausa e continua sozinha depois.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3 text-sm">
          {preview.isLoading ? (
            <p className="flex items-center gap-2 text-muted-foreground">
              <Loader2Icon className="size-4 animate-spin" /> Contando os produtos...
            </p>
          ) : preview.error ? (
            <p className="text-destructive">{errorMessage(preview.error)}</p>
          ) : (
            p && (
              <div className="rounded-md border bg-muted/40 p-3">
                <p>
                  <strong>{n(p.products)}</strong> produto(s) entram na fila{p.unknown ? <>, mais até <strong>{n(p.unknown)}</strong> código(s) da loja que o CRM ainda vai ler antes</> : null}.
                </p>
                <p className="mt-1">
                  Campos: <strong>{p.fields.join(', ')}</strong>. Títulos, URL e descrição completa não mudam.
                </p>
              </div>
            )
          )}
          <RadioGroup value={mode} onValueChange={(m) => setMode(m as Mode)}>
            <Label className="flex items-center gap-2 font-normal">
              <RadioGroupItem value="enviar" /> Enviar direto para a loja
            </Label>
            <Label className="flex items-center gap-2 font-normal">
              <RadioGroupItem value="revisar" /> Só gerar para revisar
            </Label>
          </RadioGroup>
          <Label className="flex items-start gap-2 font-normal">
            <Checkbox checked={redo} onCheckedChange={(c) => setRedo(!!c)} className="mt-0.5" />
            <span>
              Refazer também os produtos que o automático já tratou nos últimos {skipDays} dias
            </span>
          </Label>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancelar
          </Button>
          <Button onClick={() => start.mutate()} disabled={start.isPending || !p || (!p.products && !p.unknown)}>
            {start.isPending ? <Loader2Icon className="animate-spin" /> : <WandSparklesIcon />} {mode === 'enviar' ? 'Aplicar e enviar' : 'Gerar para revisar'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
