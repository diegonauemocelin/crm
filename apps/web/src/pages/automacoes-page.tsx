import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { BotIcon, Loader2Icon, MailIcon, MessageCircleIcon, PlusIcon, SearchIcon, ShoppingBagIcon } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { toast } from 'sonner'
import { useCloseGuard } from '@/components/confirm'
import { EmptyState, ErrorState, formatDateTime, PageHeader, RequirePermission, TableSkeleton } from '@/components/page'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { api, errorMessage } from '@/lib/api'
import { int } from '@/lib/atendimento'
import { useAuth } from '@/lib/auth'
import { type AutomationListItem, TRIGGER_LABEL } from '@/lib/automacoes'

/** Busca simples pelo nome (sem acento e sem diferenciar maiúsculas). */
const norm = (v: string) => v.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
const byName = <T extends { name: string }>(items: T[], term: string) => (term.trim() ? items.filter((i) => norm(i.name).includes(norm(term.trim()))) : items)

export function AutomacoesPage() {
  return (
    <RequirePermission module="automacoes">
      <AutomationList />
    </RequirePermission>
  )
}

function AutomationList() {
  const qc = useQueryClient()
  const navigate = useNavigate()
  const { can } = useAuth()
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [search, setSearch] = useState('')
  const closeDialog = () => {
    setOpen(false)
    setName('')
  }
  const guard = useCloseGuard(name.trim().length > 0, closeDialog, 'o novo fluxo')
  const q = useQuery({ queryKey: ['automacoes'], queryFn: () => api.get<AutomationListItem[]>('/automacoes'), refetchInterval: 30_000 })
  const create = useMutation({
    mutationFn: () => api.post<{ id: string }>('/automacoes', { name: name.trim() }),
    onSuccess: (r) => navigate(`/automacoes/${r.id}`),
    onError: (err) => toast.error(errorMessage(err)),
  })
  // Modelo pronto: cria o fluxo "Recuperar venda perdida" desligado, para conferir os textos e ligar.
  const preset = useMutation({
    mutationFn: () => api.post<{ id: string }>('/automacoes/modelo/venda-perdida'),
    onSuccess: (r) => {
      toast.success('Fluxo criado desligado. Confira os textos e ligue quando estiver pronto.')
      navigate(`/automacoes/${r.id}`)
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  // Modelos da loja: os 4 fluxos (pós-compra, entregue, carrinho, 30 dias sem compra), desligados; o que já existe não repete.
  const store = useMutation({
    mutationFn: () => api.post<{ created: number; existing: number }>('/automacoes/modelo/loja'),
    onSuccess: (r) => {
      toast.success(r.created ? `${r.created} fluxo(s) da loja criado(s) desligados. Confira os textos, escolha o número do WhatsApp, preencha o cupom e ligue.` : 'Os fluxos da loja já existiam: nada foi criado de novo.')
      void qc.invalidateQueries({ queryKey: ['automacoes'] })
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  const toggle = useMutation({
    mutationFn: (v: { id: string; active: boolean }) => api.post(`/automacoes/${v.id}/situacao`, { active: v.active }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['automacoes'] }),
    onError: (err) => toast.error(errorMessage(err)),
  })

  return (
    <>
      <PageHeader
        title="Automações"
        description="Fluxos que rodam sozinhos: o lead entra por um gatilho e segue os passos que você montar (esperas, condições, e-mails, tags, avisos)."
        actions={
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" asChild>
              <Link to="/email-marketing?aba=modelos">
                <MailIcon /> Modelos de e-mail
              </Link>
            </Button>
            {can('automacoes', 'create') && (
              <Button variant="outline" onClick={() => preset.mutate()} disabled={preset.isPending} title="Pré-venda perdida: WhatsApp em 3 dias e lembrete em 7; sai se o cliente responder ou comprar">
                {preset.isPending ? <Loader2Icon className="animate-spin" /> : <MessageCircleIcon />} Recuperar venda perdida
              </Button>
            )}
            {can('automacoes', 'create') && (
              <Button variant="outline" onClick={() => store.mutate()} disabled={store.isPending} title="Pós-compra, pedido entregue, carrinho abandonado e 30 dias sem compra, por WhatsApp e e-mail (só para quem tem contato válido no cadastro)">
                {store.isPending ? <Loader2Icon className="animate-spin" /> : <ShoppingBagIcon />} Modelos da loja
              </Button>
            )}
            <WaGapButton editable={can('automacoes', 'edit')} />
            {can('automacoes', 'create') && (
              <Button onClick={() => setOpen(true)}>
                <PlusIcon /> Novo fluxo
              </Button>
            )}
          </div>
        }
      />
      {q.error ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : !q.data ? (
        <TableSkeleton rows={4} />
      ) : !q.data.length ? (
        <EmptyState
          icon={BotIcon}
          title="Nenhum fluxo ainda"
          description="Exemplo: carrinho abandonado → esperar 2 horas → se ainda não comprou, enviar e-mail com cupom → esperar 2 dias → se não abriu, criar atendimento no Pré-Vendas."
        />
      ) : (
        <>
        <div className="relative mb-3 w-full max-w-xs">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input type="search" className="pl-8" placeholder="Buscar…" aria-label="Buscar fluxo pelo nome" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <Card className="overflow-hidden py-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-4">Fluxo</TableHead>
                <TableHead>Gatilho</TableHead>
                <TableHead className="text-right">Passos</TableHead>
                <TableHead className="text-right">No fluxo agora</TableHead>
                <TableHead className="text-right">Já entraram</TableHead>
                <TableHead className="pr-4">Ligado</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {byName(q.data, search).length === 0 && (
                <TableRow>
                  <TableCell colSpan={6} className="py-6 text-center text-sm text-muted-foreground">
                    Nenhum fluxo com “{search.trim()}”.
                  </TableCell>
                </TableRow>
              )}
              {byName(q.data, search).map((a) => (
                <TableRow key={a.id}>
                  <TableCell className="pl-4">
                    <Link to={`/automacoes/${a.id}`} className="font-medium hover:underline">
                      {a.name}
                    </Link>
                    <p className="text-xs text-muted-foreground">{a.activatedAt && a.active ? `Ligado desde ${formatDateTime(a.activatedAt)}` : `Atualizado em ${formatDateTime(a.updatedAt)}`}</p>
                  </TableCell>
                  <TableCell>
                    <Badge variant="outline">{TRIGGER_LABEL[a.trigger.type] ?? a.trigger.type}</Badge>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{a.stepCount}</TableCell>
                  <TableCell className="text-right tabular-nums">{int.format(a.running)}</TableCell>
                  <TableCell className="text-right tabular-nums">{int.format(a.entered)}</TableCell>
                  <TableCell className="pr-4">
                    <Switch checked={a.active} disabled={!can('automacoes', 'edit') || toggle.isPending} onCheckedChange={(active) => toggle.mutate({ id: a.id, active })} aria-label={`Ligar o fluxo ${a.name}`} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
        </>
      )}

      <Dialog open={open} onOpenChange={(o) => (o ? setOpen(true) : void guard())}>
        <DialogContent>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              create.mutate()
            }}
            className="space-y-4"
          >
            <DialogHeader>
              <DialogTitle>Novo fluxo</DialogTitle>
              <DialogDescription>Dê um nome; o gatilho e os passos você monta na próxima tela. O fluxo começa desligado.</DialogDescription>
            </DialogHeader>
            <div className="space-y-1.5">
              <Label htmlFor="a-name" required>
                Nome
              </Label>
              <Input id="a-name" autoFocus minLength={2} maxLength={120} placeholder="Ex.: Recuperar carrinho abandonado" value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            {name.trim().length < 2 && <p className="text-xs text-muted-foreground">Dê um nome ao fluxo (2 letras ou mais) para criar.</p>}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => void guard()}>
                Cancelar
              </Button>
              <Button type="submit" disabled={create.isPending || name.trim().length < 2}>
                {create.isPending && <Loader2Icon className="animate-spin" />}
                Criar e montar
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  )
}

/** Intervalo aleatório entre as mensagens automáticas de WhatsApp do mesmo número (contra bloqueio), como nas campanhas. */
function WaGapButton({ editable }: { editable: boolean }) {
  const qc = useQueryClient()
  const [open, setOpen] = useState(false)
  const q = useQuery({ queryKey: ['automacoes', 'intervalo'], queryFn: () => api.get<{ min: number; max: number; porCliente?: number; numeros?: { numberId: string; min: number; max: number }[] }>('/automacoes/whatsapp-intervalo') })
  const opts = useQuery({ queryKey: ['automacoes-opcoes'], queryFn: () => api.get<{ numbers: { id: string; name: string }[] }>('/automacoes/opcoes'), enabled: open })
  const [min, setMin] = useState('')
  const [max, setMax] = useState('')
  const [per, setPer] = useState('')
  /** Regras próprias por número (segundos), ex.: o número das pré-notas, separado da reativação. */
  const [own, setOwn] = useState<{ numberId: string; min: string; max: string }[]>([])
  const save = useMutation({
    mutationFn: () =>
      api.put<{ min: number; max: number; porCliente: number }>('/automacoes/whatsapp-intervalo', {
        min: Number(min) || q.data?.min || 2,
        max: Number(max) || q.data?.max || 10,
        porCliente: per === '' ? (q.data?.porCliente ?? 24) : Number(per),
        numeros: own.filter((o) => o.numberId).map((o) => ({ numberId: o.numberId, min: Number(o.min) || 20, max: Number(o.max) || Number(o.min) || 60 })),
      }),
    onSuccess: (r) => (toast.success(`Intervalo do WhatsApp: ${r.min} a ${r.max} minutos; até 1 mensagem automática por cliente a cada ${r.porCliente} h.`), void qc.invalidateQueries({ queryKey: ['automacoes', 'intervalo'] }), setOpen(false)),
    onError: (err) => toast.error(errorMessage(err)),
  })
  return (
    <>
      <Button variant="outline" onClick={() => (setMin(String(q.data?.min ?? 2)), setMax(String(q.data?.max ?? 10)), setPer(String(q.data?.porCliente ?? 24)), setOwn((q.data?.numeros ?? []).map((n) => ({ numberId: n.numberId, min: String(n.min), max: String(n.max) }))), setOpen(true))} title="Intervalo entre as mensagens de WhatsApp das automações">
        <MessageCircleIcon /> WhatsApp: {q.data ? `${q.data.min}–${q.data.max} min` : '…'}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Intervalo entre as mensagens de WhatsApp</DialogTitle>
            <DialogDescription>Como nas outras campanhas: entre uma mensagem automática e a próxima do mesmo número, o CRM espera um tempo aleatório nesta faixa, para não parecer disparo em massa e evitar bloqueio. Quem está na fila recebe na vez dele.</DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="gap-min">Mínimo (minutos)</Label>
              <Input id="gap-min" inputMode="numeric" value={min} onChange={(e) => setMin(e.target.value.replace(/\D/g, ''))} disabled={!editable} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="gap-max">Máximo (minutos)</Label>
              <Input id="gap-max" inputMode="numeric" value={max} onChange={(e) => setMax(e.target.value.replace(/\D/g, ''))} disabled={!editable} />
            </div>
            <div className="col-span-2 space-y-1.5">
              <Label htmlFor="gap-per">Por cliente: no máximo 1 WhatsApp automático a cada (horas)</Label>
              <Input id="gap-per" inputMode="numeric" value={per} onChange={(e) => setPer(e.target.value.replace(/\D/g, ''))} disabled={!editable} />
              <p className="text-xs text-muted-foreground">Soma todos os fluxos e a reativação: se o cliente acabou de receber de um fluxo, a mensagem do outro espera. 0 = sem limite.</p>
            </div>
            <div className="col-span-2 space-y-2 rounded-md border p-3">
              <p className="text-sm font-medium">Números com regra própria (segundos)</p>
              <p className="text-xs text-muted-foreground">Para o número que precisa ser mais rápido (ex.: o das pré-notas): vale só a faixa dele, em segundos, e a reativação não atrasa as outras mensagens dele.</p>
              {own.map((o, i) => (
                <div key={i} className="flex items-center gap-2">
                  <select className="h-9 min-w-0 flex-1 rounded-md border bg-transparent px-2 text-sm" aria-label="Número" value={o.numberId} disabled={!editable} onChange={(e) => setOwn(own.map((x, j) => (j === i ? { ...x, numberId: e.target.value } : x)))}>
                    <option value="">Escolha o número</option>
                    {(opts.data?.numbers ?? []).map((n) => (
                      <option key={n.id} value={n.id}>
                        {n.name}
                      </option>
                    ))}
                  </select>
                  <Input className="w-20" inputMode="numeric" aria-label="Mínimo em segundos" placeholder="mín." value={o.min} disabled={!editable} onChange={(e) => setOwn(own.map((x, j) => (j === i ? { ...x, min: e.target.value.replace(/\D/g, '') } : x)))} />
                  <Input className="w-20" inputMode="numeric" aria-label="Máximo em segundos" placeholder="máx." value={o.max} disabled={!editable} onChange={(e) => setOwn(own.map((x, j) => (j === i ? { ...x, max: e.target.value.replace(/\D/g, '') } : x)))} />
                  <span className="text-xs text-muted-foreground">s</span>
                  {editable && (
                    <Button variant="ghost" size="sm" onClick={() => setOwn(own.filter((_, j) => j !== i))}>
                      Tirar
                    </Button>
                  )}
                </div>
              ))}
              {editable && (
                <Button variant="outline" size="sm" onClick={() => setOwn([...own, { numberId: '', min: '20', max: '60' }])}>
                  Adicionar número
                </Button>
              )}
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              Fechar
            </Button>
            {editable && (
              <Button disabled={save.isPending} onClick={() => save.mutate()}>
                {save.isPending && <Loader2Icon className="animate-spin" />} Salvar
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
