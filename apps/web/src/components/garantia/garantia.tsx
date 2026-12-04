// Garantia e devoluções: abrir o chamado pela conversa do cliente e o detalhe do chamado (etapas, avisos, fotos, frete).
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CalculatorIcon, CheckIcon, ImagePlusIcon, Loader2Icon, MessageCircleIcon, ShieldAlertIcon, Trash2Icon, XIcon } from 'lucide-react'
import { type FormEvent, type ReactNode, useRef, useState } from 'react'
import { Link } from 'react-router'
import { toast } from 'sonner'
import { useConfirm } from '@/components/confirm'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { api, errorMessage } from '@/lib/api'
import { formatPhone } from '@/lib/atendimento'
import { useAuth } from '@/lib/auth'
import { dateShort, dateTime, money } from '@/lib/format'
import { type Claim, claimRef, type ConversationPrefill, KIND_LABEL, type Kind, type Outcome, OUTCOME_LABEL, OUTCOMES, photoSrc, type Reason, REASON_LABEL, REASONS, type Stage, STAGE_CLASS, STAGE_LABEL, STAGES } from '@/lib/garantia'
import { cn } from '@/lib/utils'

/** Botão "Garantia" da conversa do cliente. */
export function WarrantyButton({ conversationId }: { conversationId: string }) {
  const { can } = useAuth()
  const [open, setOpen] = useState(false)
  if (!can('garantia', 'create')) return null
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)} title="Abrir chamado de garantia ou devolução" aria-label="Garantia">
        <ShieldAlertIcon /> <span className="hidden @4xl/head:inline">Garantia</span>
      </Button>
      {open && <CreateClaimDialog conversationId={conversationId} onClose={() => setOpen(false)} />}
    </>
  )
}

export function CreateClaimDialog({ conversationId, onClose, onCreated }: { conversationId?: string; onClose: () => void; onCreated?: (id: string) => void }) {
  const qc = useQueryClient()
  const pre = useQuery({ queryKey: ['garantia', 'conversa', conversationId], queryFn: () => api.get<ConversationPrefill>(`/garantia/conversa/${conversationId}`), enabled: !!conversationId })
  const [f, setF] = useState({ kind: 'GARANTIA' as Kind, reason: 'DEFEITO' as Reason, customerName: '', orderCode: '', invoiceNumber: '', sku: '', partName: '', partBrand: '', supplier: '', machine: '', quantity: '1', defect: '', zip: '', notify: true })
  const [photos, setPhotos] = useState<string[]>([])
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }))
  const p = pre.data
  const create = useMutation({
    mutationFn: () =>
      api.post<Claim>('/garantia', {
        ...f,
        quantity: Number(f.quantity) || 1,
        customerName: f.customerName.trim() || undefined,
        orderCode: f.orderCode.trim() || null,
        invoiceNumber: f.invoiceNumber.trim() || null,
        sku: f.sku.trim() || null,
        partBrand: f.partBrand.trim() || null,
        supplier: f.supplier.trim() || null,
        machine: f.machine.trim() || null,
        zip: f.zip.trim() || null,
        ...(conversationId ? { conversationId, photoMessageIds: photos } : {}),
      }),
    onSuccess: (c) => {
      void qc.invalidateQueries({ queryKey: ['garantia'] })
      toast.success(`Chamado #${c.number} aberto${c.notify && c.conversationId ? ': o cliente recebeu o número pelo WhatsApp' : ''}.`)
      onCreated?.(c.id)
      onClose()
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-2xl">
        <form
          className="space-y-4"
          onSubmit={(e: FormEvent) => {
            e.preventDefault()
            create.mutate()
          }}
        >
          <DialogHeader>
            <DialogTitle>Garantia ou devolução</DialogTitle>
            <DialogDescription>{p ? `${p.customerName ?? 'Cliente'}${p.phone ? ` · ${formatPhone(p.phone)}` : ''}` : 'Chamado sem conversa: preencha os dados do cliente.'}</DialogDescription>
          </DialogHeader>
          {pre.isLoading && <p className="text-sm text-muted-foreground"><Loader2Icon className="inline size-4 animate-spin" /> Carregando a conversa…</p>}
          {p && p.open.length > 0 && (
            <p className="rounded-md border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
              Este cliente já tem chamado aberto: {p.open.map((o) => `#${o.number} ${o.partName} (${STAGE_LABEL[o.stage]})`).join(', ')}.
            </p>
          )}
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="space-y-1.5">
              <Label htmlFor="gc-kind">Tipo</Label>
              <Select value={f.kind} onValueChange={(v) => setF((x) => ({ ...x, kind: v as Kind, reason: v === 'GARANTIA' ? 'DEFEITO' : x.reason === 'DEFEITO' ? 'PECA_ERRADA' : x.reason }))}>
                <SelectTrigger id="gc-kind"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="GARANTIA">Garantia</SelectItem>
                  <SelectItem value="DEVOLUCAO">Devolução</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="gc-reason">Motivo</Label>
              <Select value={f.reason} onValueChange={(v) => setF((x) => ({ ...x, reason: v as Reason }))}>
                <SelectTrigger id="gc-reason"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {REASONS.map((r) => <SelectItem key={r} value={r}>{REASON_LABEL[r]}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            {!conversationId && (
              <div className="space-y-1.5">
                <Label htmlFor="gc-name">Cliente</Label>
                <Input id="gc-name" maxLength={160} value={f.customerName} onChange={set('customerName')} />
              </div>
            )}
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="space-y-1.5">
              <Label htmlFor="gc-order">Pedido</Label>
              <Input id="gc-order" maxLength={60} list="gc-orders" value={f.orderCode} onChange={set('orderCode')} />
              <datalist id="gc-orders">{(p?.orders ?? []).map((o) => <option key={o.code} value={o.code}>{dateShort(o.at)}</option>)}</datalist>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="gc-nf">Nota fiscal</Label>
              <Input id="gc-nf" maxLength={60} value={f.invoiceNumber} onChange={set('invoiceNumber')} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="gc-zip">CEP do cliente</Label>
              <Input id="gc-zip" inputMode="numeric" maxLength={9} value={f.zip} onChange={set('zip')} placeholder="Para o frete de volta" />
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-[2fr_1fr_1fr]">
            <div className="space-y-1.5">
              <Label htmlFor="gc-part">Peça</Label>
              <Input id="gc-part" required maxLength={160} value={f.partName} onChange={set('partName')} placeholder="Ex.: bomba hidráulica" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="gc-sku">Código (SKU)</Label>
              <Input id="gc-sku" maxLength={60} value={f.sku} onChange={set('sku')} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="gc-qty">Quantidade</Label>
              <Input id="gc-qty" inputMode="numeric" maxLength={5} value={f.quantity} onChange={(e) => setF((x) => ({ ...x, quantity: e.target.value.replace(/\D/g, '') }))} />
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="space-y-1.5">
              <Label htmlFor="gc-brand">Marca da peça</Label>
              <Input id="gc-brand" maxLength={60} value={f.partBrand} onChange={set('partBrand')} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="gc-supplier">Fornecedor</Label>
              <Input id="gc-supplier" maxLength={120} value={f.supplier} onChange={set('supplier')} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="gc-machine">Máquina</Label>
              <Input id="gc-machine" maxLength={160} list="gc-machines" value={f.machine} onChange={set('machine')} />
              <datalist id="gc-machines">{(p?.machines ?? []).map((m) => <option key={m} value={m} />)}</datalist>
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="gc-defect">{f.kind === 'GARANTIA' ? 'Defeito (o que o cliente relatou)' : 'Motivo da devolução'}</Label>
            <Textarea id="gc-defect" required rows={3} maxLength={3000} value={f.defect} onChange={set('defect')} />
          </div>
          {p && p.photos.length > 0 && (
            <div className="space-y-1.5">
              <Label>Fotos da conversa (últimos 60 dias)</Label>
              <div className="flex flex-wrap gap-2">
                {p.photos.map((ph) => {
                  const on = photos.includes(ph.messageId)
                  return (
                    <button
                      key={ph.messageId}
                      type="button"
                      onClick={() => setPhotos((x) => (on ? x.filter((i) => i !== ph.messageId) : x.length >= 20 ? x : [...x, ph.messageId]))}
                      className={cn('relative size-20 overflow-hidden rounded-md border-2', on ? 'border-primary' : 'border-transparent opacity-80')}
                      aria-pressed={on}
                      aria-label={`Foto de ${dateTime(ph.sentAt)}${ph.fromMe ? ' (enviada pela empresa)' : ''}`}
                    >
                      <img src={`/api/chat/midias/${ph.messageId}`} alt="" className="size-full object-cover" loading="lazy" />
                      {on && <CheckIcon className="absolute right-1 top-1 size-4 rounded-full bg-primary p-0.5 text-primary-foreground" />}
                    </button>
                  )
                })}
              </div>
              <p className="text-xs text-muted-foreground">Toque nas fotos da peça para anexar ao chamado ({photos.length} escolhida{photos.length === 1 ? '' : 's'}).</p>
            </div>
          )}
          {conversationId && (
            <label className="flex items-center gap-2 text-sm">
              <Checkbox checked={f.notify} onCheckedChange={(v) => setF((x) => ({ ...x, notify: v === true }))} /> Avisar o cliente pelo WhatsApp a cada etapa
            </label>
          )}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>Cancelar</Button>
            <Button type="submit" disabled={create.isPending}>
              {create.isPending && <Loader2Icon className="animate-spin" />} Abrir chamado
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** Detalhe do chamado (painel lateral). */
export function ClaimSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const { can } = useAuth()
  const qc = useQueryClient()
  const confirm = useConfirm()
  const q = useQuery({ queryKey: ['garantia', 'chamado', id], queryFn: () => api.get<Claim>(`/garantia/${id}`) })
  const c = q.data
  const edit = can('garantia', 'edit')
  const done = (r: Claim) => {
    qc.setQueryData(['garantia', 'chamado', id], r)
    void qc.invalidateQueries({ queryKey: ['garantia', 'lista'] })
  }
  const [stage, setStage] = useState<Stage | null>(null)
  const [outcome, setOutcome] = useState<Outcome | null>(null)
  const [stageNote, setStageNote] = useState('')
  const [notify, setNotify] = useState(true)
  const [note, setNote] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)
  const move = useMutation({
    mutationFn: () => api.post<Claim>(`/garantia/${id}/etapa`, { stage, outcome: outcome ?? c?.outcome ?? null, note: stageNote || null, notify }),
    onSuccess: (r) => {
      done(r)
      setStage(null)
      setStageNote('')
      const last = r.events[0]
      toast.success(last?.notice && !last.notice.startsWith('Não enviado') ? 'Etapa alterada e cliente avisado.' : last?.notice ? `Etapa alterada. ${last.notice}` : 'Etapa alterada.')
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  const addNote = useMutation({
    mutationFn: () => api.post<Claim>(`/garantia/${id}/nota`, { text: note }),
    onSuccess: (r) => {
      done(r)
      setNote('')
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  const resend = useMutation({
    mutationFn: () => api.post<Claim>(`/garantia/${id}/avisar`),
    onSuccess: (r) => {
      done(r)
      toast.success('Aviso enviado ao cliente.')
    },
    onError: (err) => {
      void q.refetch()
      toast.error(errorMessage(err))
    },
  })
  const upload = useMutation({
    mutationFn: (file: File) => {
      const fd = new FormData()
      fd.append('file', file)
      return api.post<Claim>(`/garantia/${id}/fotos`, fd)
    },
    onSuccess: done,
    onError: (err) => toast.error(errorMessage(err)),
  })
  const removePhoto = useMutation({ mutationFn: (fileId: string) => api.delete<Claim>(`/garantia/${id}/fotos/${fileId}`), onSuccess: done, onError: (err) => toast.error(errorMessage(err)) })
  const save = useMutation({
    mutationFn: (body: Record<string, unknown>) => api.put<Claim>(`/garantia/${id}`, body),
    onSuccess: (r) => {
      done(r)
      toast.success('Salvo.')
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  const del = useMutation({
    mutationFn: () => api.delete(`/garantia/${id}`),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['garantia'] })
      toast.success('Chamado excluído.')
      onClose()
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  const needsOutcome = stage === 'SOLUCAO' || stage === 'ENCERRADO'
  const reverseLink = c ? `/fretes/cotacao?${new URLSearchParams({ operacao: 'COMPRA', ...(c.zip ? { origem: c.zip } : {}), ref: claimRef(c.number), ...(c.customerName ? { cliente: c.customerName } : {}) })}` : ''
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-xl">
        {!c ? (
          <p className="p-6 text-sm text-muted-foreground">{q.isError ? errorMessage(q.error) : <><Loader2Icon className="inline size-4 animate-spin" /> Carregando…</>}</p>
        ) : (
          <>
            <SheetHeader>
              <SheetTitle className="flex flex-wrap items-center gap-2">
                #{c.number} · {c.partName}
                <span className={cn('rounded px-1.5 py-0.5 text-xs font-medium', STAGE_CLASS[c.stage])}>{STAGE_LABEL[c.stage]}</span>
              </SheetTitle>
              <SheetDescription>
                {KIND_LABEL[c.kind]} · {REASON_LABEL[c.reason]} · aberto em {dateTime(c.createdAt)}
                {c.createdByName ? ` por ${c.createdByName}` : ''}
              </SheetDescription>
            </SheetHeader>
            <div className="space-y-5 px-4 pb-6">
              <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
                <Info label="Cliente" value={c.leadId ? <Link className="hover:underline" to={`/leads/${c.leadId}`}>{c.customerName ?? 'Cliente'}</Link> : c.customerName} />
                <Info label="Telefone" value={formatPhone(c.phone)} />
                <Info label="Pedido" value={c.orderCode} />
                <Info label="Nota fiscal" value={c.invoiceNumber} />
                <Info label="Peça" value={`${c.quantity > 1 ? `${c.quantity} × ` : ''}${c.partName}${c.sku ? ` (${c.sku})` : ''}`} />
                <Info label="Marca / fornecedor" value={[c.partBrand, c.supplier].filter(Boolean).join(' · ')} />
                <Info label="Máquina" value={c.machine} />
                <Info label="Solução" value={c.outcome ? OUTCOME_LABEL[c.outcome] : null} />
              </dl>
              <div>
                <p className="text-xs font-medium text-muted-foreground">{c.kind === 'GARANTIA' ? 'Defeito' : 'Motivo'}</p>
                <p className="whitespace-pre-line text-sm">{c.defect}</p>
              </div>
              {c.conversationId && can('chat', 'view') && (
                <Button asChild size="sm" variant="outline">
                  <Link to={`/chat?conversa=${c.conversationId}`}>
                    <MessageCircleIcon /> Abrir a conversa
                  </Link>
                </Button>
              )}

              <section className="space-y-2">
                <h3 className="text-sm font-semibold">Fotos</h3>
                <div className="flex flex-wrap gap-2">
                  {c.fileIds.map((fid) => (
                    <div key={fid} className="group relative">
                      <a href={photoSrc(c.id, fid)} target="_blank" rel="noreferrer">
                        <img src={photoSrc(c.id, fid)} alt="Foto da peça" className="size-24 rounded-md border object-cover" loading="lazy" />
                      </a>
                      {edit && (
                        <button type="button" className="absolute right-1 top-1 hidden rounded-full bg-background/90 p-0.5 group-hover:block" aria-label="Tirar a foto do chamado" onClick={() => removePhoto.mutate(fid)}>
                          <XIcon className="size-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                  {edit && (
                    <>
                      <Button type="button" variant="outline" className="size-24 flex-col text-xs" disabled={upload.isPending} onClick={() => fileRef.current?.click()}>
                        {upload.isPending ? <Loader2Icon className="animate-spin" /> : <ImagePlusIcon />} Foto
                      </Button>
                      <input
                        ref={fileRef}
                        type="file"
                        accept="image/jpeg,image/png,image/webp,image/gif"
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files?.[0]
                          if (file) upload.mutate(file)
                          e.target.value = ''
                        }}
                      />
                    </>
                  )}
                </div>
              </section>

              {edit && (
                <section className="space-y-2 rounded-lg border p-3">
                  <h3 className="text-sm font-semibold">Mudar a etapa</h3>
                  <div className="flex flex-wrap gap-1.5">
                    {STAGES.filter((s) => s !== c.stage).map((s) => (
                      <Button key={s} type="button" size="sm" variant={stage === s ? 'default' : 'outline'} onClick={() => setStage(stage === s ? null : s)}>
                        {STAGE_LABEL[s]}
                      </Button>
                    ))}
                  </div>
                  {stage && (
                    <div className="space-y-2">
                      {needsOutcome && (
                        <Select value={outcome ?? c.outcome ?? undefined} onValueChange={(v) => setOutcome(v as Outcome)}>
                          <SelectTrigger aria-label="Solução"><SelectValue placeholder="Solução" /></SelectTrigger>
                          <SelectContent>
                            {OUTCOMES.map((o) => <SelectItem key={o} value={o}>{OUTCOME_LABEL[o]}</SelectItem>)}
                          </SelectContent>
                        </Select>
                      )}
                      <Textarea rows={2} maxLength={2000} placeholder="Observação interna (opcional)" value={stageNote} onChange={(e) => setStageNote(e.target.value)} />
                      {c.notify && c.conversationId && (
                        <label className="flex items-center gap-2 text-sm">
                          <Switch checked={notify} onCheckedChange={setNotify} /> Avisar o cliente pelo WhatsApp
                        </label>
                      )}
                      <Button size="sm" disabled={move.isPending || (needsOutcome && !(outcome ?? c.outcome))} onClick={() => move.mutate()}>
                        {move.isPending && <Loader2Icon className="animate-spin" />} Mudar para {STAGE_LABEL[stage]}
                      </Button>
                    </div>
                  )}
                </section>
              )}

              <section className="space-y-2">
                <h3 className="text-sm font-semibold">Frete de volta e valores</h3>
                {c.quotes.length > 0 ? (
                  <ul className="space-y-1 text-sm">
                    {c.quotes.map((fq) => (
                      <li key={fq.id}>
                        <Link className="hover:underline" to={`/fretes/cotacoes/${fq.id}`}>Cotação nº {fq.code}</Link> · {dateShort(fq.createdAt)} · {fq.selectedTotal ? `escolhida ${money(Number(fq.selectedTotal))}` : fq.bestTotal ? `melhor ${money(Number(fq.bestTotal))}` : 'sem preço'}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-muted-foreground">Nenhuma cotação com a referência “{claimRef(c.number)}”.</p>
                )}
                {can('fretes_cotacao', 'create') && (
                  <Button asChild size="sm" variant="outline">
                    <Link to={reverseLink}>
                      <CalculatorIcon /> Cotar frete de volta
                    </Link>
                  </Button>
                )}
                {edit && <MoneyFields claim={c} onSave={(b) => save.mutate(b)} saving={save.isPending} />}
              </section>

              <section className="space-y-2">
                <h3 className="text-sm font-semibold">Histórico</h3>
                {edit && (
                  <div className="flex gap-2">
                    <Input placeholder="Nota interna" maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} />
                    <Button size="sm" variant="outline" disabled={note.trim().length < 2 || addNote.isPending} onClick={() => addNote.mutate()}>Anotar</Button>
                  </div>
                )}
                <ol className="space-y-2 border-l pl-3">
                  {c.events.map((e) => (
                    <li key={e.id} className="text-sm">
                      <p>{e.text}</p>
                      {e.notice && <p className={cn('mt-0.5 rounded bg-muted px-2 py-1 text-xs', e.notice.startsWith('Não enviado') && 'text-destructive')}>{e.notice.startsWith('Não enviado') ? e.notice : `WhatsApp: ${e.notice}`}</p>}
                      <p className="text-xs text-muted-foreground">{dateTime(e.createdAt)}{e.userName ? ` · ${e.userName}` : ''}</p>
                    </li>
                  ))}
                </ol>
                {edit && c.conversationId && (
                  <Button size="sm" variant="ghost" disabled={resend.isPending} onClick={() => resend.mutate()}>
                    <MessageCircleIcon /> Avisar de novo (etapa atual)
                  </Button>
                )}
              </section>

              {can('garantia', 'delete') && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-destructive"
                  onClick={async () => {
                    if (await confirm({ title: `Excluir o chamado #${c.number}?`, description: 'O chamado e o histórico dele são apagados. Use só para chamado aberto por engano.', confirmLabel: 'Excluir chamado' })) del.mutate()
                  }}
                >
                  <Trash2Icon /> Excluir chamado
                </Button>
              )}
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  )
}

function Info({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="truncate">{value || '—'}</dd>
    </div>
  )
}

function MoneyFields({ claim, onSave, saving }: { claim: Claim; onSave: (b: Record<string, unknown>) => void; saving: boolean }) {
  const [freight, setFreight] = useState(claim.freightValue ? String(Number(claim.freightValue)).replace('.', ',') : '')
  const [refund, setRefund] = useState(claim.refundValue ? String(Number(claim.refundValue)).replace('.', ',') : '')
  const n = (v: string) => (v.trim() ? Number(v.replace(/\./g, '').replace(',', '.')) : null)
  return (
    <div className="flex flex-wrap items-end gap-2">
      <div className="space-y-1">
        <Label htmlFor="gm-freight" className="text-xs">Frete de volta pago (R$)</Label>
        <Input id="gm-freight" className="h-8 w-36" inputMode="decimal" value={freight} onChange={(e) => setFreight(e.target.value)} />
      </div>
      <div className="space-y-1">
        <Label htmlFor="gm-refund" className="text-xs">Reembolso (R$)</Label>
        <Input id="gm-refund" className="h-8 w-36" inputMode="decimal" value={refund} onChange={(e) => setRefund(e.target.value)} />
      </div>
      <Button size="sm" variant="outline" disabled={saving} onClick={() => onSave({ freightValue: n(freight), refundValue: n(refund) })}>
        Salvar valores
      </Button>
    </div>
  )
}
