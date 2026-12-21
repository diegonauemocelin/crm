import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { FileTextIcon, Loader2Icon, PrinterIcon, SearchIcon, Trash2Icon, UploadIcon } from 'lucide-react'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { useConfirm } from '@/components/confirm'
import { EmptyState, ErrorState, formatDateTime, PageHeader, RequirePermission, TableSkeleton } from '@/components/page'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { api, errorMessage } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { money } from '@/lib/format'

type Addr = { cep: string; logradouro: string; numero: string; complemento?: string; bairro: string; cidade: string; uf: string }
const cepFmt = (c: string) => c.replace(/^(\d{5})(\d{3})$/, '$1-$2')

interface Label {
  id: string
  code: number
  nfeKey: string
  nfNumber: string | null
  recipientName: string | null
  destCity: string | null
  destUf: string | null
  value: number
  address: Addr
  recipientAddress: Addr
  delivery: { nome: string; endereco: Addr } | null
  useDelivery: boolean
  service: string | null
  serviceName: string | null
  weightKg: number | null
  lengthCm: number | null
  widthCm: number | null
  heightCm: number | null
  status: 'RASCUNHO' | 'PREPOSTADO' | 'ETIQUETA' | 'CANCELADA' | 'ERRO'
  error: string | null
  objectCode: string | null
  price: number | null
  pdfFileId: string | null
  createdByName: string
  createdAt: string
  problems: string[]
}
interface ListResp {
  total: number
  pageSize: number
  correios: { enabled: boolean; products: { code: string; name: string }[] }
  items: Label[]
}

const STATUS: Record<Label['status'], { label: string; className: string }> = {
  RASCUNHO: { label: 'Para gerar', className: '' },
  PREPOSTADO: { label: 'Pré-postado', className: 'border-sky-500/50 text-sky-700 dark:text-sky-300' },
  ETIQUETA: { label: 'Etiqueta pronta', className: 'border-emerald-500/50 text-emerald-700 dark:text-emerald-300' },
  CANCELADA: { label: 'Cancelada', className: 'text-muted-foreground' },
  ERRO: { label: 'Com erro', className: 'border-destructive/50 text-destructive' },
}

export function FretesEtiquetasPage() {
  return (
    <RequirePermission module="fretes_pedidos">
      <Etiquetas />
    </RequirePermission>
  )
}

function Etiquetas() {
  const { can } = useAuth()
  const qc = useQueryClient()
  const confirm = useConfirm()
  const fileRef = useRef<HTMLInputElement>(null)
  const [status, setStatus] = useState('')
  const [search, setSearch] = useState('')
  const [q, setQ] = useState('')
  const [page, setPage] = useState(1)
  const [sel, setSel] = useState<Set<string>>(new Set())
  const [form, setForm] = useState({ service: '', weightKg: '', lengthCm: '', widthCm: '', heightCm: '' })
  const params = new URLSearchParams({ pagina: String(page) })
  if (status) params.set('situacao', status)
  if (q) params.set('busca', q)
  const list = useQuery({ queryKey: ['fretes', 'etiquetas', params.toString()], queryFn: () => api.get<ListResp>(`/fretes/etiquetas?${params}`), placeholderData: keepPreviousData })
  const boxes = useQuery({ queryKey: ['fretes', 'caixas'], queryFn: () => api.get<{ id: string; name: string; length: number; width: number; height: number; active: boolean }[]>('/fretes/caixas') })
  const refresh = () => void qc.invalidateQueries({ queryKey: ['fretes', 'etiquetas'] })
  const upload = useMutation({
    mutationFn: (files: FileList) => {
      const fd = new FormData()
      for (const f of Array.from(files)) fd.append('arquivos', f)
      return api.post<{ created: number; issues: string[] }>('/fretes/etiquetas/xml', fd)
    },
    onSuccess: (r) => {
      toast.success(`${r.created} nota(s) importada(s).`)
      if (r.issues.length) toast.warning(r.issues.slice(0, 5).join(' · '))
      refresh()
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  const apply = useMutation({
    mutationFn: () => {
      const n = (v: string) => (v.trim() === '' ? undefined : Number(v.replace(',', '.')))
      return api.patch<{ count: number }>('/fretes/etiquetas', { ids: [...sel], ...(form.service ? { service: form.service } : {}), weightKg: n(form.weightKg), lengthCm: n(form.lengthCm), widthCm: n(form.widthCm), heightCm: n(form.heightCm) })
    },
    onSuccess: (r) => {
      toast.success(`${r.count} etiqueta(s) atualizada(s).`)
      refresh()
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  const pickAddress = useMutation({
    mutationFn: (v: { id: string; useDelivery: boolean }) => api.patch<{ count: number }>('/fretes/etiquetas', { ids: [v.id], useDelivery: v.useDelivery }),
    onSuccess: () => refresh(),
    onError: (e) => toast.error(errorMessage(e)),
  })
  const generate = useMutation({
    mutationFn: () => api.post<{ generated: number; failed: number; pdfError: string | null }>('/fretes/etiquetas/gerar', { ids: [...sel] }),
    onSuccess: (r) => {
      if (r.generated) toast.success(`${r.generated} etiqueta(s) gerada(s).`)
      if (r.failed) toast.error(`${r.failed} com erro: veja o motivo na linha.`)
      if (r.pdfError) toast.error(r.pdfError)
      setSel(new Set())
      refresh()
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  const cancel = useMutation({
    mutationFn: (id: string) => api.delete<{ removed: boolean }>(`/fretes/etiquetas/${id}`),
    onSuccess: (r) => {
      toast.success(r.removed ? 'Rascunho apagado.' : 'Etiqueta cancelada na transportadora.')
      refresh()
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  const openPdf = (id: string) => void api.download(`/fretes/etiquetas/${id}/pdf`, 'etiqueta-correios.pdf').catch((e: unknown) => toast.error(errorMessage(e)))
  const data = list.data
  const products = data?.correios.products ?? []
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1
  const editable = can('fretes_pedidos', 'edit')
  const toggle = (id: string, on: boolean) =>
    setSel((s) => {
      const n = new Set(s)
      if (on) n.add(id)
      else n.delete(id)
      return n
    })
  const pickable = (data?.items ?? []).filter((r) => r.status === 'RASCUNHO' || r.status === 'ERRO' || r.status === 'PREPOSTADO')
  return (
    <div className="space-y-4">
      <PageHeader
        title="Etiquetas (Correios e J&T)"
        description="Importe o XML da nota: o CRM lê remetente, destinatário, peso e valor, gera o envio no contrato dos Correios (etiqueta 10×15) ou da J&T (etiqueta da J&T) em PDF. O código de rastreio vai para o pedido e o rastreamento acompanha sozinho."
        actions={
          can('fretes_pedidos', 'create') && (
            <>
              <input ref={fileRef} type="file" accept=".xml,.zip" multiple className="hidden" onChange={(e) => e.target.files?.length && upload.mutate(e.target.files)} />
              <Button onClick={() => fileRef.current?.click()} disabled={upload.isPending}>
                {upload.isPending ? <Loader2Icon className="animate-spin" /> : <UploadIcon />} Importar XML da nota
              </Button>
            </>
          )
        }
      />
      {data && !data.correios.enabled && (
        <Card>
          <CardContent className="py-3 text-sm text-amber-700 dark:text-amber-300">Ligue os Correios (usuário, código de acesso, cartão de postagem e os serviços do contrato) ou a J&T (apiAccount, privateKey, código do cliente e senha) em Logística e Fretes › Filiais › Cotação online.</CardContent>
        </Card>
      )}
      {editable && sel.size > 0 && (
        <Card>
          <CardContent className="flex flex-wrap items-end gap-2 py-3 text-sm">
            <span className="w-full font-medium">{sel.size} selecionada(s): serviço, peso e caixa</span>
            <select className="h-9 rounded-md border bg-transparent px-2" aria-label="Serviço (Correios ou J&T)" value={form.service} onChange={(e) => setForm({ ...form, service: e.target.value })}>
              <option value="">Serviço (contrato)</option>
              {products.map((p) => (
                <option key={p.code} value={p.code}>
                  {p.name} ({p.code})
                </option>
              ))}
            </select>
            <select
              className="h-9 rounded-md border bg-transparent px-2"
              aria-label="Caixa"
              value=""
              onChange={(e) => {
                const b = boxes.data?.find((x) => x.id === e.target.value)
                if (b) setForm({ ...form, lengthCm: String(b.length), widthCm: String(b.width), heightCm: String(b.height) })
              }}
            >
              <option value="">Caixa cadastrada…</option>
              {(boxes.data ?? [])
                .filter((b) => b.active)
                .map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} ({b.length}×{b.width}×{b.height})
                  </option>
                ))}
            </select>
            <Input className="w-24" placeholder="Peso kg" inputMode="decimal" value={form.weightKg} onChange={(e) => setForm({ ...form, weightKg: e.target.value })} />
            <Input className="w-20" placeholder="Compr." inputMode="numeric" value={form.lengthCm} onChange={(e) => setForm({ ...form, lengthCm: e.target.value })} />
            <Input className="w-20" placeholder="Larg." inputMode="numeric" value={form.widthCm} onChange={(e) => setForm({ ...form, widthCm: e.target.value })} />
            <Input className="w-20" placeholder="Alt." inputMode="numeric" value={form.heightCm} onChange={(e) => setForm({ ...form, heightCm: e.target.value })} />
            <Button variant="outline" disabled={apply.isPending} onClick={() => apply.mutate()}>
              Aplicar
            </Button>
            <Button disabled={generate.isPending} onClick={() => generate.mutate()}>
              {generate.isPending ? <Loader2Icon className="animate-spin" /> : <PrinterIcon />} Gerar etiquetas
            </Button>
          </CardContent>
        </Card>
      )}
      <form
        className="flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          setQ(search.trim())
          setPage(1)
        }}
      >
        <div className="relative min-w-56 flex-1">
          <SearchIcon className="absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input className="pl-8" placeholder="NF, cliente, código de rastreio ou chave" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <select className="h-9 rounded-md border bg-transparent px-2 text-sm" aria-label="Situação" value={status} onChange={(e) => (setStatus(e.target.value), setPage(1))}>
          <option value="">Todas as situações</option>
          {Object.entries(STATUS).map(([k, v]) => (
            <option key={k} value={k}>
              {v.label}
            </option>
          ))}
        </select>
      </form>
      {list.isLoading ? (
        <TableSkeleton rows={6} />
      ) : list.error ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : !data?.items.length ? (
        <EmptyState title="Nenhuma etiqueta" description="Importe o XML da nota (ou um .zip com várias) para começar." />
      ) : (
        <div className="overflow-x-auto rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                {editable && (
                  <TableHead className="w-8">
                    <Checkbox aria-label="Marcar todas" checked={pickable.length > 0 && pickable.every((r) => sel.has(r.id))} onCheckedChange={(v) => setSel(v ? new Set(pickable.map((r) => r.id)) : new Set())} />
                  </TableHead>
                )}
                <TableHead>NF / destinatário</TableHead>
                <TableHead>Destino</TableHead>
                <TableHead>Serviço</TableHead>
                <TableHead>Peso e caixa</TableHead>
                <TableHead>Situação</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.items.map((r) => (
                <TableRow key={r.id}>
                  {editable && <TableCell>{pickable.includes(r) && <Checkbox aria-label={`Marcar NF ${r.nfNumber}`} checked={sel.has(r.id)} onCheckedChange={(v) => toggle(r.id, v === true)} />}</TableCell>}
                  <TableCell className="text-sm">
                    <span className="font-medium">NF {r.nfNumber}</span> <span className="text-muted-foreground">· {money(r.value)}</span>
                    <span className="block">{r.recipientName}</span>
                    <span className="block text-xs text-muted-foreground">
                      nº {r.code} · {formatDateTime(r.createdAt)} · {r.createdByName}
                    </span>
                  </TableCell>
                  <TableCell className="text-xs">
                    {r.delivery && (
                      <select
                        className="mb-1 h-7 rounded-md border bg-transparent px-1 text-xs"
                        aria-label="Endereço da etiqueta"
                        value={r.useDelivery ? 'entrega' : 'dest'}
                        disabled={!editable || !(r.status === 'RASCUNHO' || r.status === 'ERRO') || pickAddress.isPending}
                        onChange={(e) => pickAddress.mutate({ id: r.id, useDelivery: e.target.value === 'entrega' })}
                      >
                        <option value="entrega">Local de entrega (da nota)</option>
                        <option value="dest">Endereço do destinatário</option>
                      </select>
                    )}
                    <span className="block">
                      {r.address.logradouro}, {r.address.numero}
                      {r.address.complemento ? ` (${r.address.complemento})` : ''} – {r.address.bairro}
                    </span>
                    <span className="block">
                      {r.destCity}/{r.destUf} · CEP {cepFmt(r.address.cep)}
                    </span>
                    {r.delivery && (
                      <span className="mt-1 block text-muted-foreground">
                        {r.useDelivery ? 'Destinatário: ' : 'Entrega: '}
                        {(r.useDelivery ? r.recipientAddress : r.delivery.endereco).cidade}/{(r.useDelivery ? r.recipientAddress : r.delivery.endereco).uf} · CEP {cepFmt((r.useDelivery ? r.recipientAddress : r.delivery.endereco).cep)}
                      </span>
                    )}
                  </TableCell>
                  <TableCell className="text-sm">{r.serviceName ? `${r.serviceName} (${r.service})` : <span className="text-muted-foreground">—</span>}</TableCell>
                  <TableCell className="text-xs">
                    {r.weightKg !== null ? `${String(r.weightKg).replace('.', ',')} kg` : 'sem peso'}
                    <span className="block">{r.lengthCm && r.widthCm && r.heightCm ? `${r.lengthCm}×${r.widthCm}×${r.heightCm} cm` : 'sem medidas'}</span>
                  </TableCell>
                  <TableCell className="text-xs">
                    <Badge variant="outline" className={STATUS[r.status].className}>
                      {STATUS[r.status].label}
                    </Badge>
                    {r.objectCode && <span className="mt-1 block font-mono">{r.objectCode}</span>}
                    {r.price !== null && <span className="block text-muted-foreground">{money(r.price)}</span>}
                    {(r.error || r.problems.length > 0) && <span className="mt-1 block max-w-xs text-destructive">{r.error ?? r.problems.join(' ')}</span>}
                  </TableCell>
                  <TableCell className="text-right whitespace-nowrap">
                    {r.pdfFileId && (
                      <Button size="sm" variant="outline" onClick={() => openPdf(r.id)}>
                        <FileTextIcon /> PDF
                      </Button>
                    )}
                    {editable && r.status !== 'CANCELADA' && (
                      <Button
                        size="icon"
                        variant="ghost"
                        className="ml-1 size-8 text-muted-foreground hover:text-destructive"
                        aria-label={r.objectCode ? 'Cancelar etiqueta' : 'Apagar rascunho'}
                        onClick={async () =>
                          (await confirm({
                            title: r.objectCode ? `Cancelar a etiqueta ${r.objectCode} na ${r.service?.startsWith('JT:') ? 'J&T' : 'Correios'}?`.replace('na Correios', 'nos Correios') : 'Apagar este rascunho?',
                            description: r.objectCode ? 'Só dá para cancelar antes da postagem.' : 'A nota pode ser importada de novo.',
                            confirmLabel: r.objectCode ? 'Cancelar etiqueta' : 'Apagar',
                          })) && cancel.mutate(r.id)
                        }
                      >
                        <Trash2Icon />
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {pages > 1 && (
        <div className="flex items-center justify-end gap-2 text-sm">
          <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            Anterior
          </Button>
          {page} de {pages}
          <Button size="sm" variant="outline" disabled={page >= pages} onClick={() => setPage(page + 1)}>
            Próxima
          </Button>
        </div>
      )}
    </div>
  )
}
