import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangleIcon, ArrowRightLeftIcon, ClockIcon, Loader2Icon, MegaphoneIcon, MessageCircleIcon, PencilIcon, PhoneCallIcon, Trash2Icon, GlobeIcon, XCircleIcon } from 'lucide-react'
import { type FormEvent, type ReactNode, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { toast } from 'sonner'
import { DiscardDialog } from '@/components/discard-dialog'
import { MoneyInput } from '@/components/money-input'
import { MultiSelect } from '@/components/multi-select'
import { cn } from '@/lib/utils'
import { formatDateTime, InlineError } from '@/components/page'
import { isDirty, useCloseGuard, useConfirm } from '@/components/confirm'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Switch } from '@/components/ui/switch'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { api, errorMessage } from '@/lib/api'
import { money } from '@/lib/format'
import {
  FOLLOW_LABEL,
  FOLLOW_STATUSES,
  followDeadline,
  type FollowStatus,
  formatPhone,
  type Kind,
  KIND_INFO,
  maskPhone,
  namesOf,
  RETURN_LABEL,
  type ReturnStatus,
  SALE_LABEL,
  type SaleStatus,
  type ServiceRecord,
  UF_LIST,
  UF_NAMES,
  ufFromPhoneInput,
  countryFromPhone,
  useOptions,
  whatsappLink,
} from '@/lib/atendimento'
import { useAuth } from '@/lib/auth'
import { StartDialog } from '@/pages/chat-page'
import { InvoiceStatus, PurchaseHistory, useInvoiceLookup } from '@/components/atendimento/nota-venda'
import { LeadFleetCard } from '@/components/frota/frota'

const NONE = '__none__'

/** Resposta ao salvar: ENCERRADO quando o motivo da perda finaliza o atendimento no chat. */
type Saved = ServiceRecord & { postSale?: 'ENCERRADO' | null }

interface FormState {
  kind: Kind
  leadAt: string
  name: string
  customerCode: string
  phone: string
  email: string
  sellerId: string | null
  unitId: string | null
  originId: string | null
  customerTypeId: string | null
  country: string
  state: string | null
  city: string
  brandIds: string[]
  partTypeIds: string[]
  forwarded: boolean
  returnStatus: ReturnStatus | null
  saleStatus: SaleStatus
  lostReasonId: string | null
  invoiceNumber: string
  saleValue: number | null
  notes: string
  followStatus: FollowStatus | null
  followNote: string
  /** Em negociação: até quando chamar o cliente (datetime-local, horário de São Paulo). */
  callDueAt: string
}

/** ISO → valor para <input type="datetime-local"> no horário de São Paulo. */
function toLocalInput(iso: string) {
  return new Date(new Date(iso).getTime() - 3 * 3_600_000).toISOString().slice(0, 16)
}
function fromLocalInput(v: string) {
  return new Date(`${v}:00-03:00`).toISOString()
}

function initial(kind: Kind, r: ServiceRecord | null, prefill?: RecordPrefill): FormState {
  return {
    kind: r?.kind ?? kind,
    leadAt: toLocalInput(r?.leadAt ?? new Date().toISOString()),
    name: r?.name ?? prefill?.name ?? '',
    customerCode: r?.customerCode ?? '',
    phone: r?.phone ? formatPhone(r.phone) : prefill?.phone ? formatPhone(prefill.phone) : '',
    email: r?.email ?? prefill?.email ?? '',
    sellerId: r?.sellerId ?? null,
    unitId: r?.unitId ?? null,
    originId: r?.originId ?? null,
    customerTypeId: r?.customerTypeId ?? null,
    country: r?.country ?? countryFromPhone(prefill?.phone) ?? 'BR',
    state: r?.state ?? null,
    city: r?.city ?? '',
    brandIds: r?.brandIds ?? prefill?.brandIds ?? [],
    partTypeIds: r?.partTypeIds ?? prefill?.partTypeIds ?? [],
    forwarded: r?.forwarded ?? false,
    returnStatus: r?.returnStatus ?? null,
    saleStatus: r?.saleStatus ?? 'NEGOCIACAO',
    lostReasonId: r?.lostReasonId ?? null,
    invoiceNumber: r?.invoiceNumber ?? '',
    saleValue: r?.saleValue ?? null,
    notes: r?.notes ?? prefill?.notes ?? '',
    followStatus: r?.followStatus ?? null,
    followNote: r?.followNote ?? '',
    callDueAt: r?.callDueAt ? toLocalInput(r.callDueAt) : '',
  }
}

/** Mesmas regras do servidor, para avisar antes de salvar. Diz também qual campo (id) está com problema. */
function validate(f: FormState, r: ServiceRecord | null): { field: string; message: string } | null {
  if (!f.leadAt) return { field: 'r-date', message: 'Informe a data do lead.' }
  if (!f.name.trim()) return { field: 'r-name', message: 'Informe o nome.' }
  if (!f.country.trim()) return { field: 'r-country', message: 'Informe o país.' }
  if (r?.followStatus && f.followStatus !== r.followStatus && !f.followNote.trim()) return { field: 'r-follow-note', message: 'Escreva uma observação sobre o contato com o cliente.' }
  if (f.saleStatus === 'NAO' && !f.lostReasonId) return { field: 'r-lost', message: 'Informe o motivo da venda perdida.' }
  if (f.saleStatus === 'SIM' && !f.invoiceNumber.trim()) return { field: 'r-nf', message: 'Informe o número da nota fiscal.' }
  if (f.saleStatus === 'SIM' && f.saleValue !== null && !(f.saleValue > 0)) return { field: 'r-value', message: 'Valor da venda inválido.' }
  if (f.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email)) return { field: 'r-email', message: 'E-mail inválido.' }
  return null
}

function toPayload(f: FormState, r: ServiceRecord | null) {
  // Situação do pós-venda só vai quando o registro tem acompanhamento (gerado da pré-venda ou criado no pós-venda).
  const follow = r?.followStatus ? { followStatus: f.followStatus, followNote: f.followNote.trim() || null } : {}
  return {
    ...follow,
    kind: f.kind,
    leadAt: fromLocalInput(f.leadAt),
    name: f.name.trim(),
    customerCode: f.customerCode.trim() || null,
    phone: f.phone.trim() || null,
    email: f.email.trim() || null,
    sellerId: f.sellerId,
    unitId: f.unitId,
    originId: f.originId,
    customerTypeId: f.customerTypeId,
    country: f.country.trim() || 'BR',
    state: f.country === 'BR' ? f.state : null,
    city: f.city.trim() || null,
    brandIds: f.brandIds,
    partTypeIds: f.partTypeIds,
    forwarded: f.forwarded,
    returnStatus: f.forwarded ? f.returnStatus : null,
    saleStatus: f.saleStatus,
    lostReasonId: f.saleStatus === 'NAO' ? f.lostReasonId : null,
    invoiceNumber: f.saleStatus === 'SIM' ? f.invoiceNumber.trim() || null : null,
    saleValue: f.saleStatus === 'SIM' ? f.saleValue : null,
    notes: f.notes.trim() || null,
    // Só a data escolhida na ficha (mudou): o resto o servidor calcula (repasse, "Chamei o cliente").
    ...(f.callDueAt && f.callDueAt !== (r?.callDueAt ? toLocalInput(r.callDueAt) : '') ? { callDueAt: fromLocalInput(f.callDueAt) } : {}),
  }
}

/** De onde veio o valor do campo: preenchido pelo site/WhatsApp (auto) ou por uma pessoa (manual). */
type FieldSource = 'auto' | 'manual' | null

/** Campo que veio preenchido: fundo azul bem leve no controle (2º filho, logo depois do rótulo). */
const AUTO_TINT = '[&>:nth-child(2)]:border-sky-300/70 [&>:nth-child(2)]:bg-sky-50 dark:[&>:nth-child(2)]:border-sky-500/30 dark:[&>:nth-child(2)]:bg-sky-500/10'

function SourceMark({ source, via }: { source: FieldSource; via: string }) {
  if (source === 'auto')
    return (
      <span title={`Veio preenchido: ${via}`} className="inline-flex items-center">
        <span aria-hidden className="size-1.5 rounded-full bg-sky-500" />
        <span className="sr-only">(veio preenchido: {via})</span>
      </span>
    )
  if (source === 'manual')
    return (
      <span title="Informado manualmente" className="inline-flex items-center text-muted-foreground/70">
        <PencilIcon aria-hidden className="size-3" />
        <span className="sr-only">(informado manualmente)</span>
      </span>
    )
  return null
}

function Field({ label, htmlFor, required, error, children, className, source = null, via = '' }: { label: string; htmlFor?: string; required?: boolean; error?: string | null; children: ReactNode; className?: string; source?: FieldSource; via?: string }) {
  return (
    <div className={`${className ?? 'space-y-1.5'} ${source === 'auto' ? AUTO_TINT : ''}`}>
      {source ? (
        <div className="flex items-center gap-1.5">
          <Label htmlFor={htmlFor} required={required}>
            {label}
          </Label>
          <SourceMark source={source} via={via} />
        </div>
      ) : (
        <Label htmlFor={htmlFor} required={required}>
          {label}
        </Label>
      )}
      {children}
      {error && (
        <p id={htmlFor ? `${htmlFor}-error` : undefined} className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}

function OptionSelect({ id, value, onChange, items, placeholder = 'Selecione', disabled, invalid }: { id?: string; value: string | null; onChange: (v: string | null) => void; items: { id: string; name: string; active?: boolean }[]; placeholder?: string; disabled?: boolean; invalid?: boolean }) {
  const visible = items.filter((i) => i.active !== false || i.id === value)
  return (
    <Select value={value ?? NONE} onValueChange={(v) => onChange(v === NONE ? null : v)} disabled={disabled}>
      <SelectTrigger id={id} className="w-full" aria-invalid={invalid || undefined} aria-describedby={invalid && id ? `${id}-error` : undefined}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={NONE}>
          <span className="text-muted-foreground">{placeholder}</span>
        </SelectItem>
        {visible.map((i) => (
          <SelectItem key={i.id} value={i.id}>
            {i.name}
            {i.active === false && ' (inativo)'}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

/** Dados para começar um atendimento novo (ex.: aberto pelo chat, com o nome e o telefone do contato). */
export interface RecordPrefill {
  name?: string | null
  phone?: string | null
  email?: string | null
  /** Pré-venda rápida do chat: marca, tipo de peça e observação tirados das mensagens do cliente. */
  brandIds?: string[]
  partTypeIds?: string[]
  notes?: string
}

/** Opção escolhida (retorno do vendedor, venda realizada...) bem destacada: cor da marca, texto branco e um ✓. */
const PICKED =
  "px-4 data-[state=on]:border-[color:var(--brand)] data-[state=on]:bg-[color:var(--brand)] data-[state=on]:font-semibold data-[state=on]:text-white data-[state=on]:before:mr-1 data-[state=on]:before:content-['✓'] hover:data-[state=on]:bg-[color:var(--brand)] hover:data-[state=on]:text-white"

export function RecordSheet({ kind, record, onClose, prefill }: { kind: Kind; record: ServiceRecord | null; onClose: () => void; prefill?: RecordPrefill }) {
  const qc = useQueryClient()
  const { can } = useAuth()
  const options = useOptions()
  // Valores ao abrir: fechar com algo diferente disso pergunta antes de descartar.
  const [start, setStart] = useState<FormState>(() => initial(kind, record, prefill))
  const [form, setForm] = useState<FormState>(start)
  const [error, setError] = useState<string | null>(null)
  /** Campo (id) apontado pela validação: fica marcado e com a mensagem logo abaixo. */
  const [invalid, setInvalid] = useState<{ field: string; message: string } | null>(null)
  const confirm = useConfirm()
  // Nota da venda: pelo número, a NF-e importada traz o valor (e as peças); sem ela, o valor entra quando o XML chegar.
  const invoice = useInvoiceLookup(record?.kind ?? kind, form.invoiceNumber, form.unitId, form.saleStatus === 'SIM')
  const invoiceFound = form.saleStatus === 'SIM' && !!invoice.data?.found && invoice.data.value !== null
  // Cliente de revenda não tem frota: a aba mostra só as peças compradas.
  const reseller = /revend/i.test(options.data?.customerTypes?.find((t) => t.id === form.customerTypeId)?.name ?? '')
  const module = KIND_INFO[record?.kind ?? kind].module
  const canEdit = record ? can(module, 'edit') : can(module, 'create')
  const o = options.data

  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => {
    setForm((f) => ({ ...f, [k]: v }))
    setInvalid(null)
  }
  const fieldError = (id: string) => (invalid?.field === id ? invalid.message : null)
  const invalidProps = (id: string) => (invalid?.field === id ? { 'aria-invalid': true, 'aria-describedby': `${id}-error` } : {})
  const dirty = canEdit && isDirty(start, form)
  const guard = useCloseGuard(dirty, onClose, 'o atendimento')
  const full = useQuery({ queryKey: ['atendimento', record?.id], queryFn: () => api.get<ServiceRecord>(`/atendimentos/${record!.id}`), enabled: !!record })
  const linked = full.data
  // Pré-venda criada pelo site, botão de WhatsApp, chat ou automação: mostra o que veio preenchido e o que foi
  // informado à mão. Mexeu no campo (mesmo antes de salvar), passa a ser manual.
  const autoFields = linked?.autoFields ?? record?.autoFields ?? []
  const via = linked?.entryChannel ?? record?.entryChannel ?? 'formulário, WhatsApp ou automação'
  const src = (k: keyof FormState): FieldSource => {
    if (!autoFields.length) return null
    const v = form[k]
    if (autoFields.includes(k) && JSON.stringify(v) === JSON.stringify(start[k])) return 'auto'
    const filled = Array.isArray(v) ? v.length > 0 : v !== null && v !== '' && v !== undefined
    return filled ? 'manual' : null
  }
  const at = (k: keyof FormState) => ({ source: src(k), via })

  const save = useMutation({
    mutationFn: () => {
      const payload = toPayload(form, record)
      return record ? api.patch<Saved>(`/atendimentos/${record.id}`, payload) : api.post<Saved>('/atendimentos', payload)
    },
    onSuccess: (saved) => {
      void qc.invalidateQueries({ queryKey: ['atendimentos'] })
      void qc.invalidateQueries({ queryKey: ['atendimento-alertas'] })
      void qc.invalidateQueries({ queryKey: ['atendimento', saved.id] })
      toast.success(record ? 'Atendimento atualizado.' : 'Atendimento registrado.')
      if (saved.postSale === 'ENCERRADO') {
        toast.info('Sem pós-venda (motivo da perda): o atendimento no chat foi finalizado.')
        void qc.invalidateQueries({ queryKey: ['chat-conversa'] })
        void qc.invalidateQueries({ queryKey: ['chat-conversas'] })
      }
      onClose()
    },
    onError: (err) => setError(errorMessage(err)),
  })

  const called = useMutation({
    mutationFn: () => api.post<ServiceRecord>(`/atendimentos/${record!.id}/chamei`),
    onSuccess: (saved) => {
      void qc.invalidateQueries({ queryKey: ['atendimentos'] })
      void qc.invalidateQueries({ queryKey: ['atendimento-alertas'] })
      void qc.invalidateQueries({ queryKey: ['atendimento', saved.id] })
      void qc.invalidateQueries({ queryKey: ['atendimento-historico', saved.id] })
      const callDueAt = saved.callDueAt ? toLocalInput(saved.callDueAt) : ''
      setForm((f) => ({ ...f, callDueAt }))
      setStart((f) => ({ ...f, callDueAt }))
      toast.success(`Contato registrado. Próximo prazo: ${saved.callDueAt ? formatDateTime(saved.callDueAt) : '—'}.`)
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  const negotiating = form.kind === 'PRE_VENDAS' && form.forwarded && form.saleStatus === 'NEGOCIACAO'

  const remove = useMutation({
    mutationFn: () => api.delete(`/atendimentos/${record!.id}`),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['atendimentos'] })
      toast.success('Atendimento excluído.')
      onClose()
    },
    onError: (err) => toast.error(errorMessage(err)),
  })

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const problem = validate(form, record)
    setError(problem?.message ?? null)
    setInvalid(problem)
    if (!problem) {
      save.mutate()
      return
    }
    // Leva o usuário até o campo com problema (a ficha é longa).
    requestAnimationFrame(() => {
      const el = document.getElementById(problem.field)
      el?.scrollIntoView({ block: 'center', behavior: 'smooth' })
      el?.focus({ preventScroll: true })
    })
  }

  const askDelete = async () => {
    if (!record) return
    const ok = await confirm({
      title: `Excluir o atendimento de ${record.name}?`,
      description: 'Ele deixa de aparecer nas telas e no dashboard. O registro continua guardado na auditoria.',
      confirmLabel: 'Excluir atendimento',
    })
    if (ok) remove.mutate()
  }

  const [discarding, setDiscarding] = useState(false)
  const wa = whatsappLink(record?.phone ?? null)
  const [chatOpen, setChatOpen] = useState(false)
  const chatNav = useNavigate()
  const { can: chatCan } = useAuth()

  return (
    <Sheet open onOpenChange={(open) => !open && void guard()}>
      {chatOpen && record && (
        <StartDialog leadId={record.leadId} phone={record.phone} external={wa} onClose={() => setChatOpen(false)} onStarted={(cid) => chatNav(`/chat?conversa=${cid}`)} />
      )}
      <SheetContent className="w-full overflow-y-auto sm:max-w-2xl">
        <SheetHeader className="border-b">
          <SheetTitle>{record ? record.name : `Novo atendimento — ${KIND_INFO[kind].title}`}</SheetTitle>
          <SheetDescription>
            {record ? (
              <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span>Lead de {formatDateTime(record.leadAt)}</span>
                {record.importBatch && <span>· importado da planilha</span>}
                {record.autoMessageStatus === 'ENVIADA' && record.autoMessageAt && <span>· mensagem do dia seguinte enviada em {formatDateTime(record.autoMessageAt)}</span>}
                {record.autoMessageStatus?.startsWith('ERRO') && <span className="text-destructive">· mensagem do dia seguinte não enviada ({record.autoMessageStatus.replace(/^ERRO:\s*/, '')})</span>}
                {record.phone && chatCan('chat', 'create') ? (
                  <button type="button" onClick={() => setChatOpen(true)} className="inline-flex items-center gap-1 text-emerald-700 hover:underline dark:text-emerald-400">
                    <MessageCircleIcon className="size-3.5" /> Conversar no WhatsApp
                  </button>
                ) : (
                  wa && (
                    <a href={wa} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 text-emerald-700 hover:underline dark:text-emerald-400">
                      <MessageCircleIcon className="size-3.5" /> Abrir no WhatsApp
                    </a>
                  )
                )}
              </span>
            ) : (
              'Campos com * são obrigatórios.'
            )}
          </SheetDescription>
        </SheetHeader>

        {record?.overdue && (
          <p role="status" className="mx-4 flex items-center gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-2.5 text-sm">
            <AlertTriangleIcon className="size-4 text-amber-600" />
            Repassado e ainda sem retorno do vendedor além do prazo de alerta.
          </p>
        )}
        {record?.callOverdue && (
          <p role="status" className="mx-4 flex flex-wrap items-center gap-2 rounded-md border border-violet-500/40 bg-violet-500/10 p-2.5 text-sm">
            <PhoneCallIcon className="size-4 text-violet-600" />
            <span className="flex-1">Em negociação e passou do prazo para chamar o cliente ({record.callDueAt ? formatDateTime(record.callDueAt) : '—'}).</span>
            {canEdit && (
              <Button type="button" size="sm" variant="outline" onClick={() => called.mutate()} disabled={called.isPending}>
                {called.isPending && <Loader2Icon className="animate-spin" />}
                Chamei o cliente
              </Button>
            )}
          </p>
        )}

        <Tabs defaultValue="dados" className="px-4 pb-4">
          {record && (
            <TabsList>
              <TabsTrigger value="dados">Dados</TabsTrigger>
              <TabsTrigger value="cliente">{reseller ? 'Peças compradas' : 'Peças e frota'}</TabsTrigger>
              <TabsTrigger value="conversa">Conversa</TabsTrigger>
              <TabsTrigger value="historico">Histórico</TabsTrigger>
            </TabsList>
          )}
          <TabsContent value="dados">
            <form onSubmit={submit} className="space-y-6" noValidate>
              {linked?.googleAds?.notAds && (
                <p className="flex flex-wrap items-center gap-2 rounded-md border bg-muted/40 p-2.5 text-sm">
                  <GlobeIcon className="size-4 text-muted-foreground" />
                  <span>
                    {linked.googleAds.channel ? `Entrou pelo ${linked.googleAds.channel}` : 'Chegou'}
                    {linked.googleAds.page && (
                      <>
                        {' '}
                        {linked.googleAds.channel ? 'na' : 'pela'} página <strong className="break-all">{linked.googleAds.page}</strong>
                      </>
                    )}
                    .
                  </span>
                </p>
              )}
              {linked?.googleAds && !linked.googleAds.notAds && (
                <p className="flex flex-wrap items-center gap-2 rounded-md border border-sky-500/40 bg-sky-500/10 p-2.5 text-sm">
                  <MegaphoneIcon className="size-4 text-sky-700 dark:text-sky-300" />
                  <span>
                    {linked.googleAds.byOrigin ? (
                      <>
                        <strong>Google Ads</strong>: {linked.googleAds.label}.
                      </>
                    ) : (
                      <>
                        Veio do <strong>Google Ads</strong>: {linked.googleAds.label}
                        {linked.googleAds.at ? ` (clique em ${formatDateTime(linked.googleAds.at)})` : ''}.
                      </>
                    )}
                    {linked.googleAds.page && (
                      <>
                        {' '}
                        {linked.googleAds.channel ? `Entrou pelo ${linked.googleAds.channel} na página` : 'Página de entrada:'} <strong className="break-all">{linked.googleAds.page}</strong>.
                      </>
                    )}
                    {linked.googleAds.first && !linked.googleAds.byOrigin && linked.googleAds.first.label !== linked.googleAds.label && (
                      <> O lead veio originalmente da campanha {linked.googleAds.first.label}{linked.googleAds.first.at ? `, em ${formatDateTime(linked.googleAds.first.at)}` : ''}.</>
                    )}
                  </span>
                </p>
              )}
              {linked?.parent && (
                <p className="flex flex-wrap items-center gap-2 rounded-md border bg-muted/40 p-2.5 text-sm">
                  <ArrowRightLeftIcon className="size-4 text-muted-foreground" />
                  Gerado da pré-venda de {formatDateTime(linked.parent.leadAt)}
                  {linked.parent.sellerId ? ` (vendedor ${namesOf(o).get(linked.parent.sellerId) ?? ''})` : ''}.
                  <Link to={`/pre-vendas?abrir=${linked.parent.id}`} className="font-medium underline-offset-4 hover:underline" onClick={onClose}>
                    Abrir pré-venda
                  </Link>
                </p>
              )}
              {linked?.children?.map((c) => (
                <p key={c.id} className="flex flex-wrap items-center gap-2 rounded-md border bg-muted/40 p-2.5 text-sm">
                  <ArrowRightLeftIcon className="size-4 text-muted-foreground" />
                  Pós-venda: <strong>{c.followStatus ? FOLLOW_LABEL[c.followStatus] : '—'}</strong>
                  {c.sellerId ? ` · ${namesOf(o).get(c.sellerId) ?? ''}` : ' · sem responsável'}
                  {c.followNote ? ` · ${c.followNote}` : ''}
                  <Link to={`/pos-vendas?abrir=${c.id}`} className="font-medium underline-offset-4 hover:underline" onClick={onClose}>
                    Abrir pós-venda
                  </Link>
                </p>
              ))}
              {record?.followStatus && (
                <section className="space-y-3 rounded-md border p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold">Acompanhamento do pós-venda</h3>
                    <DeadlineText r={record} />
                  </div>
                  <Field label="Situação">
                    <ToggleGroup
                      type="single"
                      variant="outline"
                      className="flex-wrap"
                      value={form.followStatus ?? 'PENDENTE'}
                      disabled={!canEdit}
                      onValueChange={(v) => v && setForm((f) => ({ ...f, followStatus: v as FollowStatus, followNote: v === record.followStatus ? (record.followNote ?? '') : '' }))}
                      aria-label="Situação do pós-venda"
                    >
                      {FOLLOW_STATUSES.filter((st) => st !== 'PENDENTE' || record.followStatus === 'PENDENTE').map((st) => (
                        <ToggleGroupItem key={st} value={st} className={PICKED}>
                          {FOLLOW_LABEL[st]}
                        </ToggleGroupItem>
                      ))}
                    </ToggleGroup>
                  </Field>
                  <Field label="Observação do contato" htmlFor="r-follow-note" required={form.followStatus !== record.followStatus} error={fieldError('r-follow-note')}>
                    <Textarea
                      id="r-follow-note"
                      {...invalidProps('r-follow-note')}
                      rows={2}
                      maxLength={2000}
                      placeholder="Ex.: liguei, o cliente recebeu a peça e está satisfeito."
                      value={form.followNote}
                      onChange={(e) => set('followNote', e.target.value)}
                      disabled={!canEdit}
                    />
                  </Field>
                </section>
              )}
              {!canEdit && (
                <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-100">
                  Só leitura: seu perfil não tem permissão para {record ? 'editar' : 'criar'} {record?.kind === 'POS_VENDAS' || kind === 'POS_VENDAS' ? 'pós-vendas' : 'pré-vendas'}. Peça ao administrador para liberar em Configurações › Perfis de acesso.
                </p>
              )}
              <fieldset disabled={!canEdit || save.isPending} className="space-y-6">
                <section className="space-y-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                    <h3 className="text-sm font-semibold">Cliente</h3>
                    {autoFields.length > 0 && (
                      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                        <span className="inline-flex items-center gap-1.5">
                          <span aria-hidden className="size-1.5 rounded-full bg-sky-500" />
                          Veio preenchido
                        </span>
                        <span className="inline-flex items-center gap-1.5">
                          <PencilIcon aria-hidden className="size-3" />
                          Informado manualmente
                        </span>
                      </p>
                    )}
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field label="Data do lead" htmlFor="r-date" {...at('leadAt')} required error={fieldError('r-date')}>
                      <Input id="r-date" type="datetime-local" {...invalidProps('r-date')} required value={form.leadAt} onChange={(e) => set('leadAt', e.target.value)} />
                    </Field>
                    <Field label="Código do cliente" htmlFor="r-code" {...at('customerCode')}>
                      <Input id="r-code" value={form.customerCode} maxLength={40} onChange={(e) => set('customerCode', e.target.value)} />
                    </Field>
                    <Field label="Nome" htmlFor="r-name" {...at('name')} required error={fieldError('r-name')} className="space-y-1.5 sm:col-span-2">
                      <Input id="r-name" {...invalidProps('r-name')} required maxLength={160} value={form.name} onChange={(e) => set('name', e.target.value)} autoFocus={!record} />
                    </Field>
                    <Field label="Telefone" htmlFor="r-phone" {...at('phone')}>
                      <Input
                        id="r-phone"
                        inputMode="tel"
                        placeholder="(47) 99999-9999"
                        value={form.phone}
                        onChange={(e) => set('phone', maskPhone(e.target.value))}
                        onBlur={() => {
                          const foreign = countryFromPhone(form.phone)
                          if (foreign && form.country === 'BR') return setForm((f) => ({ ...f, country: foreign, state: null }))
                          const uf = ufFromPhoneInput(form.phone)
                          if (uf && !form.state && form.country === 'BR') set('state', uf)
                        }}
                      />
                    </Field>
                    <Field label="E-mail" htmlFor="r-email" {...at('email')} error={fieldError('r-email')}>
                      <Input id="r-email" {...invalidProps('r-email')} type="email" value={form.email} maxLength={200} onChange={(e) => set('email', e.target.value)} />
                    </Field>
                    <Field label="Estado" htmlFor="r-state" {...at('state')}>
                      <Select
                        value={form.country === 'BR' ? (form.state ?? NONE) : 'EX'}
                        onValueChange={(v) => {
                          if (v === 'EX') setForm((f) => ({ ...f, country: f.country === 'BR' ? '' : f.country, state: null }))
                          else setForm((f) => ({ ...f, country: 'BR', state: v === NONE ? null : v }))
                        }}
                      >
                        <SelectTrigger id="r-state" className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value={NONE}>
                            <span className="text-muted-foreground">Selecione (sugerido pelo DDD)</span>
                          </SelectItem>
                          {UF_LIST.map((uf) => (
                            <SelectItem key={uf} value={uf}>
                              {UF_NAMES[uf]} ({uf})
                            </SelectItem>
                          ))}
                          <SelectItem value="EX">Exterior (cliente internacional)</SelectItem>
                        </SelectContent>
                      </Select>
                    </Field>
                    {form.country !== 'BR' ? (
                      <Field label="País" htmlFor="r-country" required error={fieldError('r-country')}>
                        <Input id="r-country" {...invalidProps('r-country')} required value={form.country} maxLength={40} onChange={(e) => set('country', e.target.value)} />
                      </Field>
                    ) : (
                      <Field label="Cidade" htmlFor="r-city" {...at('city')}>
                        <Input id="r-city" value={form.city} maxLength={80} onChange={(e) => set('city', e.target.value)} />
                      </Field>
                    )}
                  </div>
                </section>

                <section className="space-y-3">
                  <h3 className="text-sm font-semibold">Interesse</h3>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field label="Origem do lead" htmlFor="r-origin" {...at('originId')}>
                      <OptionSelect id="r-origin" value={form.originId} onChange={(v) => set('originId', v)} items={o?.origins ?? []} />
                    </Field>
                    <Field label="Tipo de cliente" htmlFor="r-type" {...at('customerTypeId')}>
                      <OptionSelect id="r-type" value={form.customerTypeId} onChange={(v) => set('customerTypeId', v)} items={o?.customerTypes ?? []} />
                    </Field>
                    <Field label="Marca da máquina" htmlFor="r-brand" {...at('brandIds')}>
                      <MultiSelect id="r-brand" items={o?.brands ?? []} value={form.brandIds} onChange={(v) => set('brandIds', v)} />
                    </Field>
                    <Field label="Tipo de peça" htmlFor="r-part" {...at('partTypeIds')}>
                      <MultiSelect id="r-part" items={o?.partTypes ?? []} value={form.partTypeIds} onChange={(v) => set('partTypeIds', v)} />
                    </Field>
                  </div>
                </section>

                <section className="space-y-3">
                  <h3 className="text-sm font-semibold">Encaminhamento</h3>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field label="Vendedor" htmlFor="r-seller" {...at('sellerId')}>
                      <OptionSelect
                        id="r-seller"
                        value={form.sellerId}
                        onChange={(v) => {
                          // A unidade acompanha a do vendedor escolhido (pode ser alterada depois).
                          const unit = o?.sellers.find((s) => s.id === v)?.unitId
                          setForm((f) => ({ ...f, sellerId: v, unitId: unit ?? f.unitId }))
                        }}
                        items={o?.sellers ?? []}
                        placeholder="Sem vendedor"
                      />
                    </Field>
                    <Field label="Unidade" htmlFor="r-unit" {...at('unitId')}>
                      <OptionSelect id="r-unit" value={form.unitId} onChange={(v) => set('unitId', v)} items={o?.units ?? []} placeholder="Sem unidade" />
                    </Field>
                    <div className="flex items-end gap-3 pb-1.5 sm:col-span-2">
                      <Switch
                        id="r-forwarded"
                        checked={form.forwarded}
                        onCheckedChange={(c) => setForm((f) => ({ ...f, forwarded: c, returnStatus: c ? (f.returnStatus ?? 'PENDENTE') : null }))}
                      />
                      <Label htmlFor="r-forwarded">Repassou ao vendedor</Label>
                    </div>
                    {form.forwarded && (
                      <Field label="Vendedor retornou?" className="space-y-1.5 sm:col-span-2">
                        <ToggleGroup
                          type="single"
                          variant="outline"
                          value={form.returnStatus ?? 'PENDENTE'}
                          onValueChange={(v) => v && set('returnStatus', v as ReturnStatus)}
                          aria-label="Vendedor retornou?"
                        >
                          {(['SIM', 'NAO', 'PENDENTE'] as const).map((s) => (
                            <ToggleGroupItem key={s} value={s} className={PICKED}>
                              {RETURN_LABEL[s]}
                            </ToggleGroupItem>
                          ))}
                        </ToggleGroup>
                      </Field>
                    )}
                  </div>
                </section>

                <section className="space-y-3">
                  <h3 className="text-sm font-semibold">Resultado</h3>
                  <Field label="Venda realizada?">
                    <ToggleGroup type="single" variant="outline" value={form.saleStatus} onValueChange={(v) => v && set('saleStatus', v as SaleStatus)} aria-label="Venda realizada?">
                      <ToggleGroupItem value="SIM" className={PICKED}>Sim</ToggleGroupItem>
                      <ToggleGroupItem value="NAO" className={PICKED}>Não</ToggleGroupItem>
                      <ToggleGroupItem value="NEGOCIACAO" className={PICKED}>Em negociação</ToggleGroupItem>
                    </ToggleGroup>
                  </Field>
                  {negotiating && (
                    <div className="flex flex-wrap items-end gap-3">
                      <Field label="Chamar o cliente até" htmlFor="r-calldue">
                        <Input id="r-calldue" type="datetime-local" className="w-56" value={form.callDueAt} onChange={(e) => set('callDueAt', e.target.value)} />
                      </Field>
                      {record?.callDueAt && record.forwarded && record.saleStatus === 'NEGOCIACAO' && canEdit && (
                        <Button type="button" variant="outline" onClick={() => called.mutate()} disabled={called.isPending}>
                          {called.isPending ? <Loader2Icon className="animate-spin" /> : <PhoneCallIcon />}
                          Chamei o cliente
                        </Button>
                      )}
                      <p className="w-full text-xs text-muted-foreground">
                        {record?.calledAt ? `Último contato registrado: ${formatDateTime(record.calledAt)}. ` : ''}
                        Vazio, o prazo é calculado sozinho ao repassar. Passou do prazo, vira aviso no sino. Responder o cliente pelo chat do CRM também conta como contato.
                      </p>
                    </div>
                  )}
                  {form.saleStatus === 'NAO' && (
                    <Field label="Motivo da venda perdida" htmlFor="r-lost" required error={fieldError('r-lost')}>
                      <OptionSelect id="r-lost" invalid={invalid?.field === 'r-lost'} value={form.lostReasonId} onChange={(v) => set('lostReasonId', v)} items={o?.lostReasons ?? []} />
                    </Field>
                  )}
                  {form.saleStatus === 'SIM' && (
                    <div className="space-y-2">
                      <div className="grid gap-3 sm:grid-cols-2">
                        <Field label="Número da nota fiscal" htmlFor="r-nf" required error={fieldError('r-nf')}>
                          <Input id="r-nf" {...invalidProps('r-nf')} value={form.invoiceNumber} maxLength={40} onChange={(e) => set('invoiceNumber', e.target.value)} />
                        </Field>
                        <Field label={invoiceFound ? 'Valor da venda (da nota)' : 'Valor da venda'} htmlFor="r-value" error={fieldError('r-value')}>
                          {invoiceFound ? (
                            <Input id="r-value" value={invoice.data?.found && invoice.data.value !== null ? money(invoice.data.value) : ''} readOnly className="bg-muted/40" title="Vem do valor total da NF-e importada" />
                          ) : (
                            <MoneyInput id="r-value" invalid={invalid?.field === 'r-value'} value={form.saleValue} onChange={(v) => set('saleValue', v)} />
                          )}
                        </Field>
                      </div>
                      <InvoiceStatus q={invoice} typed={form.invoiceNumber} />
                    </div>
                  )}
                  <Field label="Observações" htmlFor="r-notes" {...at('notes')}>
                    <Textarea id="r-notes" rows={4} maxLength={5000} value={form.notes} onChange={(e) => set('notes', e.target.value)} />
                  </Field>
                </section>
              </fieldset>

              {error && (
                <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
                  {error}
                </p>
              )}

              <div className="flex flex-wrap items-center gap-2 border-t pt-4">
                {canEdit && (
                  <Button type="submit" disabled={save.isPending}>
                    {save.isPending && <Loader2Icon className="animate-spin" />}
                    {record ? 'Salvar alterações' : 'Registrar atendimento'}
                  </Button>
                )}
                <Button type="button" variant="outline" onClick={() => void guard()}>
                  {canEdit ? 'Cancelar' : 'Fechar'}
                </Button>
                {record && record.kind === 'PRE_VENDAS' && record.saleStatus !== 'SIM' && can(module, 'edit') && (
                  <Button type="button" variant="ghost" className="ml-auto text-muted-foreground" onClick={() => setDiscarding(true)}>
                    <XCircleIcon /> Descartar cadastro
                  </Button>
                )}
                {discarding && record && (
                  <DiscardDialog
                    path={`/atendimentos/${record.id}/descartar`}
                    title={`Descartar o cadastro de ${record.name}?`}
                    description="Use quando o formulário veio preenchido errado e o contato não serve como lead (ex.: telefone não funciona e sem e-mail). A pré-venda sai das telas e relatórios, com o motivo no histórico; o lead vai junto se não tiver outro atendimento nem compra."
                    onClose={() => setDiscarding(false)}
                    onDone={(r) => {
                      void qc.invalidateQueries({ queryKey: ['atendimentos'] })
                      void qc.invalidateQueries({ queryKey: ['leads'] })
                      toast.success(r.leadDiscarded ? 'Cadastro descartado (pré-venda e lead).' : 'Pré-venda descartada.')
                      onClose()
                    }}
                  />
                )}
                {record && can(module, 'delete') && (
                  <Button type="button" variant="ghost" className={`${record.kind === 'PRE_VENDAS' && record.saleStatus !== 'SIM' && can(module, 'edit') ? '' : 'ml-auto '}text-destructive`} onClick={() => void askDelete()} disabled={remove.isPending}>
                    {remove.isPending ? <Loader2Icon className="animate-spin" /> : <Trash2Icon />} Excluir atendimento
                  </Button>
                )}
              </div>
            </form>
          </TabsContent>
          {record && (
            <TabsContent value="cliente" className="space-y-4">
              <section className="space-y-2">
                <h3 className="text-sm font-medium">Peças compradas pelo cliente</h3>
                <PurchaseHistory recordId={record.id} />
              </section>
              {reseller ? null : record.leadId ? <LeadFleetCard leadId={record.leadId} reseller={false} /> : <p className="text-sm text-muted-foreground">Sem lead ligado a este atendimento: a frota fica na ficha do lead.</p>}
            </TabsContent>
          )}
          {record && (
            <TabsContent value="conversa">
              <RecordChat id={record.id} />
            </TabsContent>
          )}
          {record && (
            <TabsContent value="historico">
              <History id={record.id} names={namesOf(o)} />
            </TabsContent>
          )}
        </Tabs>

      </SheetContent>
    </Sheet>
  )
}

interface HistoryEntry {
  id: string
  userName: string | null
  action: string
  createdAt: string
  changes: Record<string, { de: unknown; para: unknown }>
  labels: Record<string, string>
}

function formatValue(field: string, v: unknown, names: Map<string, string>): string {
  if (v === null || v === undefined || v === '') return '—'
  if (Array.isArray(v)) return v.length ? v.map((x) => names.get(String(x)) ?? String(x)).join(', ') : '—'
  if (typeof v === 'boolean') return v ? 'Sim' : 'Não'
  if (field.endsWith('Id')) return names.get(String(v)) ?? '(item removido)'
  if (field === 'saleStatus') return SALE_LABEL[v as SaleStatus] ?? String(v)
  if (field === 'returnStatus') return RETURN_LABEL[v as ReturnStatus] ?? String(v)
  if (field === 'kind') return KIND_INFO[v as Kind]?.title ?? String(v)
  if (field === 'leadAt' || field === 'callDueAt') return formatDateTime(String(v))
  if (field === 'phone') return formatPhone(String(v))
  if (field === 'saleValue') return money(Number(v))
  return String(v)
}

interface ChatMsg {
  id: string
  conversationId: string
  fromMe: boolean
  type: string
  text: string | null
  transcript: string | null
  fileName: string | null
  sentByName: string | null
  sentAt: string
  quotedText: string | null
}

const MEDIA_LABEL: Record<string, string> = { imagem: 'Imagem', audio: 'Áudio', video: 'Vídeo', documento: 'Documento', figurinha: 'Figurinha', localizacao: 'Localização', contato: 'Contato', outro: 'Mensagem' }

/** Conversa do WhatsApp com o cliente, só para ler (sem enviar): o que foi conversado, em todos os números da empresa. */
function RecordChat({ id }: { id: string }) {
  const q = useQuery({ queryKey: ['atendimento-conversa', id], queryFn: () => api.get<{ conversations: { id: string; numberName: string | null; contactName: string | null }[]; messages: ChatMsg[]; truncated: boolean }>(`/atendimentos/${id}/conversa`) })
  if (q.isLoading) return <Loader2Icon className="mx-auto my-8 size-5 animate-spin text-muted-foreground" />
  if (q.isError) return <InlineError error={q.error} onRetry={() => void q.refetch()} />
  const d = q.data
  if (!d?.messages.length) return <p className="py-6 text-sm text-muted-foreground">Nenhuma conversa de WhatsApp com este cliente (pelo atendimento, pelo lead ou pelo telefone).</p>
  const numberOf = (cid: string) => d.conversations.find((c) => c.id === cid)?.numberName ?? null
  const many = d.conversations.length > 1
  let lastDay = ''
  return (
    <div className="space-y-2 py-2">
      <p className="text-xs text-muted-foreground">
        Só leitura. {d.messages.length} mensagem(ns){d.truncated ? ' (as mais recentes)' : ''}
        {d.conversations.length ? ` · número(s): ${[...new Set(d.conversations.map((c) => c.numberName).filter(Boolean))].join(', ')}` : ''}. Áudios aparecem com a transcrição, quando há.
      </p>
      <div className="space-y-1.5 rounded-md bg-muted/40 p-2">
        {d.messages.map((m) => {
          const day = m.sentAt.slice(0, 10)
          const showDay = day !== lastDay
          lastDay = day
          const body = m.type === 'texto' ? m.text : m.type === 'audio' && m.transcript ? `🎤 ${m.transcript}` : `[${MEDIA_LABEL[m.type] ?? 'Mensagem'}${m.fileName ? `: ${m.fileName}` : ''}]${m.text ? ` ${m.text}` : ''}`
          return (
            <div key={m.id}>
              {showDay && <p className="my-2 text-center text-[11px] text-muted-foreground">{new Date(m.sentAt).toLocaleDateString('pt-BR')}</p>}
              <div className={cn('flex', m.fromMe ? 'justify-end' : 'justify-start')}>
                <div className={cn('max-w-[85%] rounded-lg px-2.5 py-1.5 text-sm whitespace-pre-wrap shadow-xs', m.fromMe ? 'bg-[#d9fdd3] text-[#111b21] dark:bg-[#005c4b] dark:text-[#e9edef]' : 'bg-background')}>
                  {m.quotedText && <span className="mb-1 block border-l-2 pl-2 text-xs text-muted-foreground">{m.quotedText}</span>}
                  {body}
                  <span className="mt-0.5 block text-right text-[10px] opacity-60">
                    {m.fromMe ? `${m.sentByName ?? 'Empresa'}${many && numberOf(m.conversationId) ? ` · ${numberOf(m.conversationId)}` : ''} · ` : ''}
                    {new Date(m.sentAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
                  </span>
                </div>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

function History({ id, names }: { id: string; names: Map<string, string> }) {
  const q = useQuery({ queryKey: ['atendimento-historico', id], queryFn: () => api.get<HistoryEntry[]>(`/atendimentos/${id}/historico`) })
  if (q.isLoading) return <Loader2Icon className="mx-auto my-8 size-5 animate-spin text-muted-foreground" />
  if (q.isError) return <InlineError error={q.error} onRetry={() => void q.refetch()} />
  if (!q.data?.length) return <p className="py-6 text-sm text-muted-foreground">Nenhuma alteração registrada pelo sistema (registro importado da planilha).</p>
  return (
    <ol className="space-y-4 py-2">
      {q.data.map((h) => (
        <li key={h.id} className="border-l-2 pl-3">
          <p className="text-sm">
            <span className="font-medium">{h.userName ?? 'Sistema'}</span> {h.action} o atendimento
          </p>
          <p className="text-xs text-muted-foreground">{formatDateTime(h.createdAt)}</p>
          {Object.keys(h.changes).length > 0 && (
            <ul className="mt-1.5 space-y-0.5 text-sm">
              {Object.entries(h.changes).map(([field, c]) => (
                <li key={field}>
                  <span className="text-muted-foreground">{h.labels[field] ?? field}:</span> <s className="text-muted-foreground">{formatValue(field, c.de, names)}</s> → {formatValue(field, c.para, names)}
                </li>
              ))}
            </ul>
          )}
        </li>
      ))}
    </ol>
  )
}

function DeadlineText({ r }: { r: ServiceRecord }) {
  const [now] = useState(() => Date.now())
  const d = followDeadline(r, now)
  if (!d) return null
  const tone = d.tone === 'late' ? 'font-medium text-rose-700 dark:text-rose-400' : d.tone === 'ok' ? 'text-emerald-700 dark:text-emerald-400' : 'text-muted-foreground'
  return (
    <span className={`flex items-center gap-1 text-xs ${tone}`}>
      <ClockIcon className="size-3.5" /> {d.text} (prazo {formatDateTime(r.dueAt)})
    </span>
  )
}
