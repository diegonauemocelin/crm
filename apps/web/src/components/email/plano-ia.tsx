import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckIcon, EyeIcon, Loader2Icon, PencilIcon, ShoppingCartIcon, SparklesIcon } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { api, errorMessage } from '@/lib/api'
import { cn } from '@/lib/utils'

// Plano de e-mail marketing com IA (como o calendário das Postagens): a IA lê os resultados das campanhas, os produtos
// vistos no site e nos carrinhos abandonados, e sugere os e-mails do período. Cada um dá para editar ou refazer com uma
// instrução; os escolhidos viram campanhas em rascunho.

type Goal = 'OFERTA' | 'RECUPERAR' | 'LANCAMENTO' | 'CONTEUDO' | 'RELACIONAMENTO'
const GOAL: Record<Goal, string> = { OFERTA: 'Oferta', RECUPERAR: 'Recuperar interesse', LANCAMENTO: 'Novidade', CONTEUDO: 'Conteúdo', RELACIONAMENTO: 'Relacionamento' }

export interface EmailPlanItem {
  date: string
  time: string
  goal: Goal
  subject: string
  preheader: string
  headline: string
  body: string
  cta: string
  skus: string[]
  audience: string
  reason: string
}
interface Signals {
  campaigns: number
  products: number
  top: { sku: string; name: string; price: number | null; views: number; carts: number }[]
}

const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

export function EmailPlanDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient()
  const start = new Date()
  start.setDate(start.getDate() + 1)
  const end = new Date(start)
  end.setDate(end.getDate() + 29)
  const [d, setD] = useState({ from: dayKey(start), to: dayKey(end), perWeek: 1, themes: '', times: '09:00' })
  const signals = useQuery({ queryKey: ['email-plano-dados'], queryFn: () => api.get<Signals>('/email/ia/plano/dados'), enabled: open, staleTime: 300_000 })
  const [items, setItems] = useState<(EmailPlanItem & { on: boolean })[]>([])
  const [names, setNames] = useState<Record<string, string>>({})
  const gen = useMutation({
    mutationFn: () => api.post<{ items: EmailPlanItem[]; products: { sku: string; name: string }[] }>('/email/ia/plano', { ...d, times: d.times.split(/[,\s]+/).filter((t) => /^\d{2}:\d{2}$/.test(t)) }),
    onSuccess: (r) => {
      setItems(r.items.map((i) => ({ ...i, on: true })))
      setNames(Object.fromEntries(r.products.map((p) => [p.sku, p.name])))
    },
    onError: (err) => toast.error(errorMessage(err), { duration: 10_000 }),
  })
  const create = useMutation({
    mutationFn: () => api.post<{ message: string }>('/email/ia/plano/rascunhos', { items: items.filter((i) => i.on).map(({ on: _on, ...i }) => i) }),
    onSuccess: (r) => {
      toast.success(r.message, { duration: 10_000 })
      void qc.invalidateQueries({ queryKey: ['email-campaigns'] })
      setItems([])
      onClose()
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  const chosen = items.filter((i) => i.on).length
  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Planejar e-mails com IA</DialogTitle>
          <DialogDescription>A IA lê os resultados das campanhas, os produtos mais vistos no site e os que ficaram em carrinhos abandonados (só contagens, sem dados de clientes), e sugere os e-mails do período. Você edita, refaz o que quiser e cria as campanhas em rascunho.</DialogDescription>
        </DialogHeader>
        {!items.length ? (
          <div className="space-y-4">
            <div className="rounded-lg border bg-muted/30 p-3 text-sm">
              <p className="font-medium">O que a IA vai olhar</p>
              {signals.isLoading ? (
                <p className="mt-1 flex items-center gap-2 text-muted-foreground">
                  <Loader2Icon className="size-4 animate-spin" /> Juntando os dados…
                </p>
              ) : signals.data ? (
                <>
                  <p className="mt-1 text-muted-foreground">
                    {signals.data.campaigns} campanha(s) enviada(s) nos últimos 6 meses · {signals.data.products} produto(s) com visitas ou carrinhos nos últimos 30 dias
                  </p>
                  {signals.data.top.length > 0 && (
                    <ul className="mt-2 grid gap-1 sm:grid-cols-2">
                      {signals.data.top.map((p) => (
                        <li key={p.sku} className="flex items-center gap-2 truncate text-xs">
                          <span className="truncate">{p.name}</span>
                          <span className="ml-auto flex shrink-0 items-center gap-2 text-muted-foreground">
                            <EyeIcon className="size-3" aria-label="visualizações" /> {p.views}
                            <ShoppingCartIcon className="size-3" aria-label="carrinhos abandonados" /> {p.carts}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </>
              ) : null}
            </div>
            <div className="grid gap-3 sm:grid-cols-4">
              <div className="space-y-1.5">
                <Label htmlFor="ep-from">De</Label>
                <Input id="ep-from" type="date" value={d.from} onChange={(e) => setD({ ...d, from: e.target.value })} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ep-to">Até</Label>
                <Input id="ep-to" type="date" value={d.to} onChange={(e) => setD({ ...d, to: e.target.value })} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ep-w">E-mails por semana</Label>
                <Input id="ep-w" type="number" min={1} max={7} value={d.perWeek} onChange={(e) => setD({ ...d, perWeek: Number(e.target.value) || 1 })} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ep-h">Horários</Label>
                <Input id="ep-h" value={d.times} onChange={(e) => setD({ ...d, times: e.target.value })} />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ep-t">O que você quer para o período</Label>
              <Textarea id="ep-t" rows={3} maxLength={800} value={d.themes} onChange={(e) => setD({ ...d, themes: e.target.value })} placeholder="Ex.: girar o estoque de filtros, recuperar quem viu material rodante e não comprou, novidades de dentes de caçamba" />
            </div>
          </div>
        ) : (
          <div className="space-y-2">
            {items.map((it, i) => (
              <EmailPlanCard key={i} item={it} names={names} onToggle={(on) => setItems(items.map((x, j) => (j === i ? { ...x, on } : x)))} onChange={(n) => setItems(items.map((x, j) => (j === i ? { ...n, on: x.on } : x)))} />
            ))}
          </div>
        )}
        <DialogFooter>
          {items.length ? (
            <>
              <Button variant="outline" onClick={() => setItems([])}>
                Novo plano
              </Button>
              <Button onClick={() => create.mutate()} disabled={create.isPending || !chosen}>
                {create.isPending ? <Loader2Icon className="animate-spin" /> : <CheckIcon />} Criar {chosen} campanha{chosen === 1 ? '' : 's'} em rascunho
              </Button>
            </>
          ) : (
            <Button onClick={() => gen.mutate()} disabled={gen.isPending}>
              {gen.isPending ? <Loader2Icon className="animate-spin" /> : <SparklesIcon />} {gen.isPending ? 'A IA está montando o plano…' : 'Sugerir e-mails'}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function EmailPlanCard({ item: it, names, onChange, onToggle }: { item: EmailPlanItem & { on: boolean }; names: Record<string, string>; onChange: (n: EmailPlanItem) => void; onToggle: (on: boolean) => void }) {
  const [editing, setEditing] = useState(false)
  const [asking, setAsking] = useState(false)
  const [instruction, setInstruction] = useState('')
  const redo = useMutation({
    mutationFn: () => api.post<{ item: EmailPlanItem }>('/email/ia/plano/refazer', { item: (({ on: _on, ...x }) => x)(it), instruction }),
    onSuccess: (r) => {
      onChange(r.item)
      setAsking(false)
      setInstruction('')
      toast.success('E-mail refeito pela IA. Confira antes de criar.')
    },
    onError: (err) => toast.error(errorMessage(err), { duration: 10_000 }),
  })
  const day = new Date(`${it.date}T12:00`).toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' })
  return (
    <div className={cn('rounded-lg border p-3 text-sm transition-colors', it.on ? 'bg-card' : 'bg-muted/40 opacity-70')}>
      <div className="flex items-start gap-3">
        <Checkbox checked={it.on} onCheckedChange={(v) => onToggle(!!v)} className="mt-0.5" aria-label="Usar este e-mail" />
        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium tabular-nums text-muted-foreground">
              {day} · {it.time}
            </span>
            <Badge variant="secondary">{GOAL[it.goal]}</Badge>
            <span className="ml-auto flex gap-1">
              <Button type="button" size="sm" variant={editing ? 'secondary' : 'ghost'} onClick={() => setEditing((v) => !v)}>
                {editing ? <CheckIcon /> : <PencilIcon />} {editing ? 'Pronto' : 'Editar'}
              </Button>
              <Button type="button" size="sm" variant={asking ? 'secondary' : 'ghost'} onClick={() => setAsking((v) => !v)} disabled={redo.isPending}>
                {redo.isPending ? <Loader2Icon className="animate-spin" /> : <SparklesIcon />} Refazer com IA
              </Button>
            </span>
          </div>
          {editing ? (
            <div className="grid gap-2">
              <Input value={it.subject} maxLength={120} onChange={(e) => onChange({ ...it, subject: e.target.value })} aria-label="Assunto" placeholder="Assunto" />
              <Input value={it.preheader} maxLength={150} onChange={(e) => onChange({ ...it, preheader: e.target.value })} aria-label="Pré-cabeçalho" placeholder="Pré-cabeçalho" />
              <Input value={it.headline} maxLength={120} onChange={(e) => onChange({ ...it, headline: e.target.value })} aria-label="Título" placeholder="Título" />
              <Textarea rows={4} maxLength={1500} value={it.body} onChange={(e) => onChange({ ...it, body: e.target.value })} aria-label="Texto" />
              <Input value={it.cta} maxLength={40} onChange={(e) => onChange({ ...it, cta: e.target.value })} aria-label="Texto do botão" placeholder="Texto do botão" className="sm:w-64" />
            </div>
          ) : (
            <div className="space-y-1">
              <p className="font-medium">{it.subject}</p>
              {it.preheader && <p className="text-xs text-muted-foreground">{it.preheader}</p>}
              <p className="line-clamp-3 whitespace-pre-wrap text-muted-foreground">{it.body}</p>
            </div>
          )}
          {it.skus.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {it.skus.map((s) => (
                <Badge key={s} variant="outline" className="max-w-64 truncate font-normal" title={`SKU ${s}`}>
                  {names[s] ?? `SKU ${s}`}
                </Badge>
              ))}
            </div>
          )}
          <p className="text-xs text-muted-foreground">
            {it.audience && (
              <>
                <span className="font-medium text-foreground">Para:</span> {it.audience}.{' '}
              </>
            )}
            {it.reason && (
              <>
                <span className="font-medium text-foreground">Por quê:</span> {it.reason}
              </>
            )}
          </p>
          {asking && (
            <form
              className="flex flex-col gap-2 rounded-md border border-dashed p-2 sm:flex-row"
              onSubmit={(e) => {
                e.preventDefault()
                redo.mutate()
              }}
            >
              <Input autoFocus value={instruction} maxLength={800} onChange={(e) => setInstruction(e.target.value)} placeholder="O que mudar? Ex.: focar no kit de filtros da 416E, assunto mais curto" className="flex-1" />
              <Button type="submit" size="sm" disabled={redo.isPending}>
                {redo.isPending ? <Loader2Icon className="animate-spin" /> : <SparklesIcon />} Refazer
              </Button>
            </form>
          )}
        </div>
      </div>
    </div>
  )
}

