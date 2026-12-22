import { CheckedTableBadge, useCheckedTables } from '@/components/fretes/tabela-conferida'
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CalculatorIcon, CheckCircle2Icon, GlobeIcon, ChevronDownIcon, ChevronRightIcon, DownloadIcon, HistoryIcon, LayoutGridIcon, ListIcon, Loader2Icon, MapPinIcon, PackageIcon, PlusIcon, RefreshCwIcon, MessageSquareTextIcon, PlaneIcon, SearchIcon, ShipIcon, SparklesIcon, Trash2Icon, TrainFrontIcon, TruckIcon, UploadIcon, UserIcon, XIcon } from 'lucide-react'
import { type FormEvent, Fragment, type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router'
import { toast } from 'sonner'
import { FilialSwitch } from '@/components/fretes/filial-switch'
import { SefazNotice } from '@/components/fretes/aviso-sefaz'
import { ResultDetail } from '@/components/fretes/resultado'
import { useConfirm } from '@/components/confirm'
import { MoneyInput } from '@/components/money-input'
import { Can, EmptyState, ErrorState, PageHeader, RequirePermission, TableSkeleton } from '@/components/page'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Textarea } from '@/components/ui/textarea'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { api, ApiError, errorMessage } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { dateTime, dayBr, money, pctOf } from '@/lib/format'
import { sellerMatches } from '@/lib/vendedor'
import { fmtNum, formatCep, MODAL_LABEL, maskCep, modalOf, parseBr, type Quote, QUOTE_STATUS, type QuoteResult, RESULT_STATUS, useActiveUnit } from '@/lib/fretes'
import { cn } from '@/lib/utils'
import { carrierQuoteText } from '@/lib/fretes-texto'
import { customerCharge, PrintQuoteButton } from './cotacao-impressa'
import { CarrierPicker } from '@/components/fretes/check-picker'

interface VolumeRow {
  quantity: string
  weight: string
  length: string
  width: string
  height: string
  /** Produto de onde vieram o peso e as medidas (busca pelo SKU no cadastro da Magazord). */
  product?: { sku: string; name: string; warning: string | null }
  /** Caixa cadastrada escolhida (as medidas vêm dela e podem ser alteradas). */
  box?: string
}

/** Caixa pelo número ou nome digitado: "12" acha "Caixa 12" ou "CX 12"; o nome inteiro também vale. */
/**
 * Começo dos caminhos da cotação: no CRM é /fretes; no app do celular (/app) e no app de Cotação do computador
 * (/cotacao-app) as mesmas telas ficam dentro do app, sem cair no CRM completo.
 */
export function useQuoteBase() {
  const { pathname } = useLocation()
  return pathname.startsWith('/app') ? '/app' : pathname.startsWith('/cotacao-app') ? '/cotacao-app' : '/fretes'
}

function findBox(boxes: FreightBox[], typed: string): FreightBox | null {
  const t = typed.trim().toLowerCase()
  if (!t) return null
  const active = boxes.filter((b) => b.active)
  return active.find((b) => b.name.trim().toLowerCase() === t) ?? (/^\d+$/.test(t) ? (active.find((b) => (b.name.match(/\d+/g) ?? ([] as string[])).includes(t)) ?? null) : null)
}

/** Produto pelo SKU: peso (kg) e medidas (cm) por unidade, do cadastro da Magazord. */
interface SkuProduct {
  sku: string
  code: string
  name: string
  unitPrice: number | null
  weight: number | null
  length: number | null
  width: number | null
  height: number | null
  missing: string[]
  warning: string | null
}

/** CPF/CNPJ com pontos para leitura. */
const fmtDocBr = (d: string) => {
  const x = d.replace(/\D/g, '')
  if (x.length === 11) return x.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4')
  if (x.length === 14) return x.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5')
  return d
}
const numText = (v: number | null) => (v === null ? '' : String(v).replace('.', ','))
const emptyVolume = (): VolumeRow => ({ quantity: '1', weight: '', length: '', width: '', height: '' })

type PartAi = { referencia: string; codigo?: string | null; descricao: string; quantidade: number; comprimento: number | null; largura: number | null; altura: number | null; peso: number | null; fonte: string | null; estimado: boolean; origem?: 'MAGAZORD' | 'TCAR' | 'PARECIDA' | 'IA' | 'ESTIMADO'; sku?: string | null; aviso?: string | null }

/**
 * Print do orçamento: a IA (Claude ou Gemini) lê código (SKU), referência, descrição e quantidade; o peso e as medidas
 * vêm do cadastro da Magazord pelo SKU e, só para o que não estiver lá, da própria IA pela referência (sem pesquisa). Os itens viram volumes editáveis; "Sugerir caixa" escolhe a embalagem.
 */
type PackingAi = { netWeight: number | null; grossWeight: number | null; range: [number, number] | null; volumes: { label: string; quantity: number; length: number; width: number; height: number; weight: number }[]; steps: string[]; alternative: string | null; notes: string[] }
type PartsResult = { header: QuoteHeaderAi | null; items: PartAi[]; sources: string[]; provider?: 'claude' | 'gemini'; warning?: string | null; fromCatalog?: number; packing?: PackingAi | null }
type QuoteHeaderAi = { numero: string | null; vendedor: string | null; cliente: string | null; documento: string | null; cidade: string | null; uf: string | null; cep: string | null; valorTotal: number | null; cnpjEmitente?: string | null; observacao?: string | null }

function QuoteImageButton({ onUse }: { onUse: (rows: VolumeRow[], header: QuoteHeaderAi | null, packed?: boolean) => void }) {
  const [open, setOpen] = useState(false)
  const [file, setFile] = useState<File | null>(null)
  const [preview, setPreview] = useState<string | null>(null)
  const [step, setStep] = useState<string | null>(null)
  // IA da leitura: Claude (pago, chave da Anthropic) ou Gemini (gratuito, com limite por dia). Fica lembrada neste navegador.
  const [ia, setIa] = useState<'claude' | 'gemini'>(() => {
    try {
      return localStorage.getItem('cotacao.ia') === 'gemini' ? 'gemini' : 'claude'
    } catch {
      return 'claude'
    }
  })
  const pickIa = (v: 'claude' | 'gemini') => {
    setIa(v)
    try {
      localStorage.setItem('cotacao.ia', v)
    } catch {
      /* sem armazenamento: vale só nesta tela */
    }
  }
  const read = useMutation({
    mutationFn: async () => {
      const fd = new FormData()
      fd.append('ia', ia)
      fd.append('imagem', file!)
      // A leitura roda no servidor em segundo plano; a tela consulta o andamento a cada 2 segundos (até 5 minutos).
      const job = await api.post<{ id: string; step: string }>('/fretes/cotacao/pecas-ia', fd)
      setStep(job.step)
      for (let i = 0; i < 150; i++) {
        await new Promise((r) => setTimeout(r, 2000))
        const s = await api.get<{ done: boolean; step?: string; seconds?: number; error?: string; result?: PartsResult }>(`/fretes/cotacao/pecas-ia/${job.id}`)
        if (s.error) throw new ApiError(422, s.error)
        if (s.done && s.result) return s.result
        if (s.step) setStep(`${s.step} (${s.seconds ?? 0} s)`)
      }
      throw new ApiError(408, 'A leitura demorou demais. Tente de novo em alguns minutos.')
    },
    onSettled: () => setStep(null),
    onError: (e) => toast.error(errorMessage(e)),
  })
  const pick = (f: File | null | undefined) => {
    if (!f || !f.type.startsWith('image/')) return
    setFile(f)
    read.reset()
    setPreview((old) => {
      if (old) URL.revokeObjectURL(old)
      return URL.createObjectURL(f)
    })
  }
  const close = () => {
    setOpen(false)
    setFile(null)
    read.reset()
    if (preview) URL.revokeObjectURL(preview)
    setPreview(null)
  }
  const fmt = (n: number | null) => (n === null ? '?' : fmtNum(n))
  const items = read.data?.items ?? []
  return (
    <>
      <Button type="button" size="sm" variant="outline" onClick={() => setOpen(true)} title="Envie ou cole o print do orçamento: a IA lê as peças, o CRM busca peso e medidas na Magazord pelo SKU e, se não achar, a IA informa pela referência">
        <SparklesIcon aria-hidden /> Ler orçamento (print)
      </Button>
      {open && (
        <Dialog open onOpenChange={(o) => !o && close()}>
          <DialogContent className="sm:max-w-3xl" onPaste={(e) => pick([...e.clipboardData.files].find((f) => f.type.startsWith('image/')))}>
            <DialogHeader>
              <DialogTitle>Ler orçamento pelo print</DialogTitle>
              <DialogDescription>Cole o print (Ctrl+V) ou escolha a imagem. A IA lê código (SKU), referência, descrição e quantidade; o peso e as medidas vêm do cadastro da Magazord pelo SKU e, se a peça não estiver lá (ou estiver sem medida), da IA pela referência. Confira antes de usar: o que não achar vem como ESTIMADO.</DialogDescription>
            </DialogHeader>
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="text-muted-foreground">IA:</span>
                <Button type="button" size="sm" variant={ia === 'claude' ? 'secondary' : 'ghost'} onClick={() => pickIa('claude')} disabled={read.isPending}>
                  Claude (pago)
                </Button>
                <Button type="button" size="sm" variant={ia === 'gemini' ? 'secondary' : 'ghost'} onClick={() => pickIa('gemini')} disabled={read.isPending}>
                  Gemini (gratuito)
                </Button>
              </div>
              <Input type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => pick(e.target.files?.[0])} />
              {preview && <img src={preview} alt="Print do orçamento" className="max-h-48 rounded border object-contain" />}
              {read.isPending && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2Icon className="size-4 animate-spin" aria-hidden /> {step ?? 'Enviando o print…'}</p>}
              {items.length > 0 && (
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Código / ref.</TableHead>
                        <TableHead>Descrição</TableHead>
                        <TableHead className="text-right">Qtd</TableHead>
                        <TableHead>Medida un. (cm)</TableHead>
                        <TableHead className="text-right">Peso un. (kg)</TableHead>
                        <TableHead>Fonte</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {items.map((i, k) => (
                        <TableRow key={k}>
                          <TableCell className="font-mono text-xs">
                            {i.codigo && i.codigo !== i.referencia ? (
                              <>
                                {i.codigo}
                                <span className="block text-muted-foreground">ref. {i.referencia}</span>
                              </>
                            ) : (
                              i.referencia
                            )}
                          </TableCell>
                          <TableCell className="text-xs">{i.descricao}</TableCell>
                          <TableCell className="text-right">{i.quantidade}</TableCell>
                          <TableCell className="text-xs">{`${fmt(i.comprimento)} × ${fmt(i.largura)} × ${fmt(i.altura)}`}</TableCell>
                          <TableCell className="text-right">{fmt(i.peso)}</TableCell>
                          <TableCell className="text-xs">
                            {i.origem === 'MAGAZORD' ? (
                              <Badge variant="outline" className="border-emerald-500/50 text-emerald-700 dark:text-emerald-300" title={i.fonte ?? undefined}>
                                Magazord{i.sku ? ` · ${i.sku}` : ''}
                              </Badge>
                            ) : i.origem === 'TCAR' ? (
                              <Badge variant="outline" className="border-emerald-500/50 text-emerald-700 dark:text-emerald-300" title={i.fonte ?? undefined}>
                                Peso do cadastro (Tcar){i.estimado ? ' · medidas ESTIMADAS' : ''}
                              </Badge>
                            ) : i.origem === 'PARECIDA' ? (
                              <Badge variant="outline" className="border-sky-500/50 text-sky-700 dark:text-sky-300" title={i.fonte ?? undefined}>
                                Peso corrigido · peças parecidas na Magazord
                              </Badge>
                            ) : i.sku && i.estimado ? (
                              <Badge variant="outline" className="border-amber-500/50 text-amber-700 dark:text-amber-300" title="Produto achado na Magazord, mas sem peso ou medida no cadastro">
                                Magazord sem medida · ESTIMADO
                              </Badge>
                            ) : i.estimado ? (
                              <Badge variant="outline" className="border-amber-500/50 text-amber-700 dark:text-amber-300">ESTIMADO</Badge>
                            ) : (
                              <span title="Medida informada pela IA pela referência">{read.data?.provider === 'gemini' ? 'Gemini' : 'Claude'}{i.fonte ? `: ${i.fonte}` : ''}</span>
                            )}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                  {read.data?.header && (
                    <p className="mt-2 text-xs text-muted-foreground">
                      Do cabeçalho: {[read.data.header.cnpjEmitente && `emitido pelo CNPJ ${read.data.header.cnpjEmitente}`, read.data.header.numero && `orçamento ${read.data.header.numero}`, read.data.header.vendedor && `vendedor ${read.data.header.vendedor}`, read.data.header.cliente, read.data.header.documento, read.data.header.cep && `CEP ${read.data.header.cep}`, read.data.header.valorTotal !== null && money(read.data.header.valorTotal)].filter(Boolean).join(' · ')} (preenche a cotação)
                    </p>
                  )}
                  {read.data?.warning && <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">{read.data.warning}</p>}
                  {items
                    .filter((i) => i.aviso)
                    .map((i, k) => (
                      <p key={`aviso-${k}`} className="mt-1 text-xs text-sky-700 dark:text-sky-300">
                        {i.referencia || i.codigo}: {i.aviso}
                      </p>
                    ))}
                  {items.some((i) => i.estimado) && <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">Itens ESTIMADOS: medir e pesar antes de despachar.</p>}
                  {read.data?.packing && <PackingPanel p={read.data.packing} />}
                </div>
              )}
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={close}>
                Cancelar
              </Button>
              {items.length > 0 && !!read.data?.packing?.volumes.length && (
                <Button
                  variant="outline"
                  onClick={() => {
                    onUse(
                      read.data!.packing!.volumes.map((v) => ({ quantity: String(v.quantity), weight: numText(v.weight), length: numText(v.length), width: numText(v.width), height: numText(v.height), product: { sku: 'embalagem', name: v.label, warning: read.data!.packing!.range ? `Peso estimado (faixa ${fmtNum(read.data!.packing!.range[0])} a ${fmtNum(read.data!.packing!.range[1])} kg): pese antes de despachar` : null } })),
                      read.data?.header ?? null,
                      true,
                    )
                    toast.success('Volumes da embalagem sugerida. Confira antes de cotar.')
                    close()
                  }}
                >
                  <PackageIcon aria-hidden /> Usar a embalagem sugerida
                </Button>
              )}
              {items.length > 0 ? (
                <Button
                  onClick={() => {
                    onUse(
                      items.map((i) => ({
                        quantity: String(i.quantidade),
                        weight: i.peso === null ? '' : String(i.peso).replace('.', ','),
                        length: i.comprimento === null ? '' : String(i.comprimento).replace('.', ','),
                        width: i.largura === null ? '' : String(i.largura).replace('.', ','),
                        height: i.altura === null ? '' : String(i.altura).replace('.', ','),
                        product: { sku: i.sku || i.codigo || i.referencia, name: i.descricao, warning: i.origem === 'MAGAZORD' ? null : i.origem === 'PARECIDA' ? 'Peso de peças parecidas da Magazord (a IA divergiu): confirmar' : i.estimado ? 'ESTIMADO pela IA: medir antes de despachar' : i.fonte ? `Medida da IA: ${i.fonte}` : null },
                      })),
                      read.data?.header ?? null,
                    )
                    toast.success('Peças nos volumes. A caixa cadastrada é sugerida logo abaixo.')
                    close()
                  }}
                >
                  Usar nos volumes
                </Button>
              ) : (
                <Button disabled={!file || read.isPending} onClick={() => read.mutate()}>
                  {read.isPending ? <Loader2Icon className="animate-spin" aria-hidden /> : <SparklesIcon aria-hidden />} Ler com IA
                </Button>
              )}
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </>
  )
}

/** Sugestão de embalagem da IA: peso com faixa, como embalar, volumes e o aviso de peso cubado × real. */
function PackingPanel({ p }: { p: PackingAi }) {
  return (
    <div className="mt-3 space-y-2 rounded-lg border bg-muted/30 p-3 text-sm">
      <p className="flex flex-wrap items-center gap-2 font-medium">
        <PackageIcon className="size-4" aria-hidden /> Sugestão de embalagem
        {p.grossWeight !== null && (
          <Badge variant="secondary">
            ~{fmtNum(p.grossWeight)} kg bruto{p.range ? ` (${fmtNum(p.range[0])} a ${fmtNum(p.range[1])} kg)` : ''}
          </Badge>
        )}
        {p.netWeight !== null && <span className="text-xs font-normal text-muted-foreground">líquido ~{fmtNum(p.netWeight)} kg</span>}
      </p>
      {p.steps.length > 0 && (
        <ul className="list-disc space-y-0.5 pl-5 text-muted-foreground">
          {p.steps.map((t, i) => (
            <li key={i}>{t}</li>
          ))}
        </ul>
      )}
      {p.volumes.length > 0 && (
        <p>
          <span className="font-medium">Volumes:</span> {p.volumes.map((v) => `${v.quantity}× ${v.label} ${fmtNum(v.length)}×${fmtNum(v.width)}×${fmtNum(v.height)} cm, ${fmtNum(v.weight)} kg`).join(' · ')}
        </p>
      )}
      {p.alternative && (
        <p className="text-muted-foreground">
          <span className="font-medium text-foreground">Alternativa:</span> {p.alternative}
        </p>
      )}
      {p.notes.map((t, i) => (
        <p key={i} className="text-xs text-amber-700 dark:text-amber-300">
          {t}
        </p>
      ))}
    </div>
  )
}

/** O que foi cotado, resumido: volumes (produto ou caixa, medidas e peso) e os itens do orçamento importado da Tcar. */
function QuotedItems({ quote }: { quote: Quote }) {
  const vols = quote.volumes.filter((v) => v.quantity > 0)
  const erp = quote.erpData?.items ?? []
  if (!vols.length && !erp.length && !quote.customerName && !quote.customerDoc) return null
  const dims = (v: Quote['volumes'][number]) => (v.length || v.width || v.height ? `${fmtNum(v.length)}×${fmtNum(v.width)}×${fmtNum(v.height)} cm` : null)
  return (
    <div className="mt-2 space-y-0.5 text-xs text-muted-foreground">
      {(quote.customerName || quote.customerDoc || quote.erpDocNumber) && (
        <p>
          {[quote.customerName && `Cliente: ${quote.customerName}`, quote.customerDoc && fmtDocBr(quote.customerDoc), quote.erpDocNumber && `${quote.erpDocType === 'PRE_NOTA' ? 'Pré-nota' : 'Orçamento'} ${quote.erpDocNumber}`].filter(Boolean).join(' · ')}
        </p>
      )}
      {vols.length > 0 && (
        <p>
          <span className="font-medium text-foreground">Volumes:</span>{' '}
          {vols
            .slice(0, 12)
            .map((v) => [`${v.quantity}×`, v.label, dims(v), v.weight ? `${fmtNum(v.weight)} kg` : null].filter(Boolean).join(' '))
            .join(' · ')}
          {vols.length > 12 && ` · +${vols.length - 12}`}
        </p>
      )}
      {erp.length > 0 && (
        <p>
          <span className="font-medium text-foreground">Itens:</span>{' '}
          {erp
            .slice(0, 12)
            .map((i) => `${fmtNum(i.quantity)}× ${i.code}${i.description ? ` ${i.description}` : ''}`)
            .join(' · ')}
          {erp.length > 12 && ` · +${erp.length - 12}`}
        </p>
      )}
    </div>
  )
}

/** Texto para pedir cotação às transportadoras sem tabela (copiar e mandar no WhatsApp), com os dados da cotação na tela. */
function CarrierTextPanel({ build, code }: { build: () => string; code?: string | number | null }) {
  // O texto acompanha os volumes da tela (ex.: depois de usar a caixa sugerida vale a medida total da caixa). Só fica
  // fixo quando a pessoa edita o texto; "Atualizar" volta a seguir a tela.
  const [open, setOpen] = useState(false)
  const [edited, setEdited] = useState<string | null>(null)
  const text = edited ?? build()
  if (!open)
    return (
      <div className="flex justify-end">
        <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(true)} title="Monta o texto com remetente, destinatário, valor da NF, volumes, medidas, peso e CEP para mandar às transportadoras sem tabela">
          <MessageSquareTextIcon aria-hidden /> Texto para transportadora (WhatsApp)
        </Button>
      </div>
    )
  return (
    <div className="space-y-2 rounded-md border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-sm font-medium">Texto para pedir cotação (confira e copie)</p>
          {!code && <p className="text-xs text-muted-foreground">Clique em “Calcular fretes” para o texto levar o número da cotação.</p>}
        </div>
        <div className="flex gap-2">
          <Button type="button" size="sm" variant="ghost" onClick={() => setEdited(null)} title="Desfaz a edição e volta a seguir os dados da tela">
            <RefreshCwIcon aria-hidden /> Atualizar
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={() => void navigator.clipboard.writeText(text).then(() => toast.success('Texto copiado.'))}>
            Copiar
          </Button>
          <Button type="button" size="sm" variant="outline" asChild>
            <a href={`https://wa.me/?text=${encodeURIComponent(text)}`} target="_blank" rel="noopener noreferrer">
              WhatsApp
            </a>
          </Button>
          <Button type="button" size="icon" variant="ghost" aria-label="Fechar o texto" onClick={() => {
              setOpen(false)
              setEdited(null)
            }}>
            <XIcon aria-hidden />
          </Button>
        </div>
      </div>
      <Textarea rows={8} value={text} onChange={(e) => setEdited(e.target.value)} className="font-mono text-xs" />
    </div>
  )
}

interface ErpFill {
  status: 'OK'
  type: 'ORCAMENTO' | 'PRE_NOTA'
  number: string
  statusLabel: string | null
  issuedAt: string | null
  customerName: string | null
  customerDoc: string | null
  personType: 'PF' | 'PJ' | null
  destZip: string | null
  destCity: string | null
  destUf: string | null
  clientWarning: string | null
  cargoValue: number | null
  documentTotal: number | null
  documentFreight: number | null
  weight: number | null
  missingWeight: string[]
  items: { code: string; description: string | null; quantity: number; unitPrice: number | null; total: number | null; unitWeight: number | null }[]
  unit: { id: string; name: string; zip: string | null } | null
}
type ErpResult = { status: 'AGUARDANDO' } | { status: 'ERRO'; error: string } | ErpFill

/** Itens importados do orçamento/pré-nota, com o peso de cada peça (as sem peso ficam marcadas). */
function ErpItems({ d }: { d: ErpFill }) {
  return (
    <div className="w-full space-y-1.5 text-xs">
      <p>
        <span className="font-medium">
          {d.type === 'PRE_NOTA' ? 'Pré-nota' : 'Orçamento'} {d.number}
        </span>
        {d.statusLabel ? ` · ${d.statusLabel}` : ''}
        {d.documentTotal !== null ? ` · total ${money(d.documentTotal)}` : ''}
        {d.documentFreight ? ` · frete na pré-nota ${money(d.documentFreight)}` : ''}
        {d.unit ? ` · origem ${d.unit.name}` : ''}
      </p>
      {d.clientWarning && <p className="text-amber-700 dark:text-amber-400">{d.clientWarning}</p>}
      <div className="max-h-48 overflow-y-auto rounded-md border">
        <table className="w-full">
          <thead className="bg-muted/50 text-left text-muted-foreground">
            <tr>
              <th className="px-2 py-1 font-normal">Peça</th>
              <th className="px-2 py-1 text-right font-normal">Qtd.</th>
              <th className="px-2 py-1 text-right font-normal">Valor</th>
              <th className="px-2 py-1 text-right font-normal">Peso (kg)</th>
            </tr>
          </thead>
          <tbody>
            {d.items.map((i, k) => (
              <tr key={k} className="border-t">
                <td className="px-2 py-1">
                  <span className="font-mono">{i.code}</span> {i.description}
                </td>
                <td className="px-2 py-1 text-right tabular-nums">{fmtNum(i.quantity)}</td>
                <td className="px-2 py-1 text-right tabular-nums">{money(i.total)}</td>
                <td className={cn('px-2 py-1 text-right tabular-nums', i.unitWeight === null && 'text-amber-700 dark:text-amber-400')}>{i.unitWeight === null ? 'sem peso' : fmtNum(i.unitWeight * i.quantity)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-muted-foreground">
        Peso somado: {d.weight === null ? '—' : `${fmtNum(d.weight)} kg`}
        {d.missingWeight.length ? ` · ${d.missingWeight.length} peça(s) sem peso no cadastro da Tcar: some à mão` : ''}
      </p>
    </div>
  )
}

interface FreightBox {
  id: string
  name: string
  length: number
  width: number
  height: number
  tare: number
  maxWeight: number | null
  active: boolean
}

type BoxResult =
  | { status: 'OK' | 'VARIAS'; box: FreightBox; count: number; weight: number; occupancy: number }
  | { status: 'SEM_MEDIDAS' | 'SEM_CAIXAS' | 'NAO_CABE'; reason: string }

const volNumbers = (v: VolumeRow) => ({ quantity: Number(v.quantity) || 0, weight: parseBr(v.weight) ?? 0, length: parseBr(v.length) ?? 0, width: parseBr(v.width) ?? 0, height: parseBr(v.height) ?? 0 })

/**
 * Sugere a caixa cadastrada em que os produtos dos volumes cabem e troca os volumes por ela (a cotação passa a usar a
 * medida e o peso da caixa fechada, como a transportadora cobra).
 */
function BoxSuggestion({ volumes, onUse, autoKey = 0 }: { volumes: VolumeRow[]; onUse: (v: VolumeRow[]) => void; autoKey?: number }) {
  const [result, setResult] = useState<BoxResult | null>(null)
  const items = volumes.map(volNumbers).filter((v) => v.quantity > 0 && !Number.isNaN(v.weight + v.length + v.width + v.height) && (v.length || v.width || v.height))
  const units = items.reduce((t, v) => t + v.quantity, 0)
  const suggest = useMutation({
    mutationFn: () => api.post<BoxResult>('/fretes/caixas/sugerir', { items }),
    onSuccess: setResult,
    onError: (err) => toast.error(errorMessage(err)),
  })
  // Depois de ler o orçamento pelo print: sugere a caixa sozinho (uma ou várias peças).
  useEffect(() => {
    if (!autoKey) return
    const t = setTimeout(() => items.length && suggest.mutate(), 300)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoKey])
  if (units < 1 && !result) return null
  const products = volumes.filter((v) => v.product).map((v) => `${v.quantity}× ${v.product!.sku}`)
  return (
    <div className="space-y-2 rounded-md border p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-muted-foreground">O sistema sugere a caixa cadastrada em que os itens cabem, para cotar pelo volume real.</p>
        <Button type="button" size="sm" variant="outline" disabled={suggest.isPending || !items.length} onClick={() => suggest.mutate()}>
          {suggest.isPending ? <Loader2Icon className="animate-spin" aria-hidden /> : <PackageIcon aria-hidden />} Sugerir caixa
        </Button>
      </div>
      {result &&
        ('box' in result ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted/50 p-2">
            <span>
              {result.count > 1 ? `${result.count} caixas ` : 'Caixa '}
              <span className="font-medium">{result.box.name}</span> ({fmtNum(result.box.length)} × {fmtNum(result.box.width)} × {fmtNum(result.box.height)} cm) · {fmtNum(result.weight)} kg
              {result.count > 1 ? ' cada' : ''} com a caixa · ocupação de {result.occupancy}%
            </span>
            <Button
              type="button"
              size="sm"
              onClick={() => {
                onUse([
                  {
                    quantity: String(result.count),
                    weight: numText(result.weight),
                    length: numText(result.box.length),
                    width: numText(result.box.width),
                    height: numText(result.box.height),
                    product: { sku: result.box.name, name: products.length ? `caixa com ${products.join(', ')}`.slice(0, 200) : 'caixa', warning: null },
                  },
                ])
                setResult(null)
                toast.success('Volumes trocados pela caixa sugerida. Confira antes de cotar.')
              }}
            >
              Usar esta caixa
            </Button>
          </div>
        ) : (
          <p className="text-amber-700 dark:text-amber-400">{result.reason}</p>
        ))}
    </div>
  )
}

/** Cadastro das caixas de embalagem (medidas internas, peso da caixa vazia e peso máximo). */
function BoxesButton() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(true)}>
        <PackageIcon aria-hidden /> Caixas
      </Button>
      {open && <BoxesDialog onClose={() => setOpen(false)} />}
    </>
  )
}

interface BoxRow {
  id?: string
  name: string
  length: string
  width: string
  height: string
  tare: string
  maxWeight: string
  active: boolean
}

function BoxesDialog({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient()
  const list = useQuery({ queryKey: ['fretes', 'caixas'], queryFn: () => api.get<FreightBox[]>('/fretes/caixas') })
  const [rows, setRows] = useState<BoxRow[] | null>(null)
  const current: BoxRow[] =
    rows ??
    (list.data ?? []).map((b) => ({ id: b.id, name: b.name, length: numText(b.length), width: numText(b.width), height: numText(b.height), tare: numText(b.tare || null), maxWeight: numText(b.maxWeight), active: b.active }))
  const set = (i: number, patch: Partial<BoxRow>) => setRows(current.map((r, j) => (j === i ? { ...r, ...patch } : r)))
  const save = useMutation({
    mutationFn: () =>
      api.put<FreightBox[]>('/fretes/caixas', {
        list: current.map((r) => ({ id: r.id, name: r.name, length: parseBr(r.length), width: parseBr(r.width), height: parseBr(r.height), tare: parseBr(r.tare), maxWeight: null, active: r.active })),
      }),
    onSuccess: (saved) => {
      toast.success(`${saved.length} caixa(s) salvas.`)
      qc.invalidateQueries({ queryKey: ['fretes', 'caixas'] })
      onClose()
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Caixas de embalagem</DialogTitle>
          <DialogDescription>Medidas internas em cm e o peso da caixa vazia (kg). A cotação sugere a menor caixa em que os produtos cabem, só pelas medidas.</DialogDescription>
        </DialogHeader>
        {list.isLoading ? (
          <Loader2Icon className="mx-auto animate-spin" aria-hidden />
        ) : (
          <div className="max-h-[60vh] overflow-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Nome</TableHead>
                  <TableHead>Compr.</TableHead>
                  <TableHead>Larg.</TableHead>
                  <TableHead>Alt.</TableHead>
                  <TableHead>Peso vazia</TableHead>
                  <TableHead>Ativa</TableHead>
                  <TableHead className="w-10" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {current.map((r, i) => (
                  <TableRow key={r.id ?? `n${i}`}>
                    <TableCell className="py-1">
                      <Input className="h-8 min-w-32" aria-label="Nome da caixa" value={r.name} onChange={(e) => set(i, { name: e.target.value })} placeholder="Ex.: Caixa 2" />
                    </TableCell>
                    {(['length', 'width', 'height', 'tare'] as const).map((k) => (
                      <TableCell key={k} className="py-1">
                        <Input className="h-8 w-20" inputMode="decimal" aria-label={k} value={r[k]} onChange={(e) => set(i, { [k]: e.target.value })} />
                      </TableCell>
                    ))}
                    <TableCell className="py-1">
                      <Checkbox checked={r.active} onCheckedChange={(c) => set(i, { active: c === true })} aria-label="Caixa ativa" />
                    </TableCell>
                    <TableCell className="py-1">
                      <Button type="button" size="icon" variant="ghost" aria-label="Remover caixa" onClick={() => setRows(current.filter((_, j) => j !== i))}>
                        <Trash2Icon aria-hidden />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
        <DialogFooter className="gap-2">
          <Button
            type="button"
            variant="outline"
            className="mr-auto"
            disabled={current.length >= 50}
            onClick={() => setRows([...current, { name: '', length: '', width: '', height: '', tare: '', maxWeight: '', active: true }])}
          >
            <PlusIcon aria-hidden /> Caixa
          </Button>
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="button" disabled={save.isPending || !rows} onClick={() => save.mutate()}>
            {save.isPending && <Loader2Icon className="animate-spin" aria-hidden />} Salvar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Busca o produto pelo SKU (cadastro da Magazord) e acrescenta um volume por unidade com o peso e as medidas dele. */
function SkuAdder({ onAdd }: { onAdd: (p: SkuProduct, qty: number) => void }) {
  const [sku, setSku] = useState('')
  const [qty, setQty] = useState('1')
  const [options, setOptions] = useState<SkuProduct[] | null>(null)
  const find = useMutation({
    mutationFn: (code: string) => api.get<{ product: SkuProduct | null; options: SkuProduct[] }>(`/fretes/produto-sku?sku=${encodeURIComponent(code)}`),
    onSuccess: (r) => {
      if (r.product) return add(r.product)
      if (!r.options.length) return void toast.error('Produto não encontrado no catálogo da Magazord. Confira o SKU ou digite as medidas da caixa.')
      setOptions(r.options)
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  const add = (p: SkuProduct) => {
    const n = Math.max(1, Math.min(10_000, Math.round(Number(qty.replace(',', '.')) || 1)))
    onAdd(p, n)
    if (p.warning) toast.warning(p.warning)
    else toast.success(`${p.name}: ${n} un. com ${fmtNum(p.weight ?? 0)} kg e ${numText(p.length)} × ${numText(p.width)} × ${numText(p.height)} cm cada.`)
    setSku('')
    setQty('1')
    setOptions(null)
  }
  return (
    <div className="space-y-2 rounded-md border border-dashed p-3">
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-48 flex-1 space-y-1.5">
          <Label htmlFor="q-sku">Produto pelo SKU (peso e medidas da Magazord)</Label>
          <Input
            id="q-sku"
            value={sku}
            onChange={(e) => setSku(e.target.value)}
            placeholder="SKU, código ou nome"
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                if (sku.trim()) find.mutate(sku.trim())
              }
            }}
          />
        </div>
        <div className="w-24 space-y-1.5">
          <Label htmlFor="q-sku-qtd">Qtd.</Label>
          <Input id="q-sku-qtd" inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value)} />
        </div>
        <Button type="button" variant="outline" disabled={!sku.trim() || find.isPending} onClick={() => find.mutate(sku.trim())}>
          {find.isPending ? <Loader2Icon className="animate-spin" aria-hidden /> : <SearchIcon aria-hidden />} Adicionar
        </Button>
      </div>
      {options && (
        <div className="space-y-1 text-sm">
          <p className="text-xs text-muted-foreground">Não achei o SKU exato. Escolha:</p>
          {options.map((o) => (
            <button key={o.sku} type="button" className="block w-full rounded px-2 py-1 text-left hover:bg-muted" onClick={() => add(o)}>
              <span className="font-mono text-xs">{o.sku}</span> {o.name}
              <span className="text-xs text-muted-foreground"> · {o.weight === null ? 'sem peso' : `${fmtNum(o.weight)} kg`}</span>
            </button>
          ))}
        </div>
      )}
      <p className="text-xs text-muted-foreground">Cada unidade vira um volume com o peso e as medidas do cadastro. Para mandar numa caixa só, digite a medida total da caixa e o peso na tabela abaixo, sem produto.</p>
    </div>
  )
}

/** Título de cada parte do formulário, numerado, para guiar quem cota. */
function FormStep({ n, icon: Icon, title }: { n: number; icon: typeof MapPinIcon; title: string }) {
  return (
    <div className="flex items-center gap-2 border-t pt-4 first:border-t-0 first:pt-0">
      <span className="flex size-6 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground">{n}</span>
      <Icon className="size-4 text-muted-foreground" aria-hidden />
      <p className="text-sm font-semibold">{title}</p>
    </div>
  )
}

export function FretesCotacaoPage() {
  // Cada "Nova cotação" (botão ou menu) é uma navegação nova: o formulário recomeça do zero, sem recarregar a página.
  const location = useLocation()
  return (
    <RequirePermission module="fretes_cotacao" action="create">
      <NewQuote key={location.key} />
    </RequirePermission>
  )
}

function NewQuote() {
  const base = useQuoteBase()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const active = useActiveUnit()
  const ctx = active.ctx.data
  const { can, me } = useAuth()
  const qc = useQueryClient()
  const [unitId, setUnitId] = useState('')
  const [boxAuto, setBoxAuto] = useState(0)
  const [originZip, setOriginZip] = useState('')
  const [destZip, setDestZip] = useState('')
  // Venda (sai da filial) ou compra (chega do fornecedor): o perfil pode fixar uma das duas.
  const quoteMode = me?.role.isSystem ? 'AMBOS' : (me?.freightQuoteMode ?? 'AMBOS')
  const [operation, setOperation] = useState<'VENDA' | 'COMPRA' | 'TRANSFERENCIA'>(quoteMode === 'COMPRA' ? 'COMPRA' : 'VENDA')
  /** Transferência entre filiais: a filial que recebe (preenche CEP, cidade, UF e o nome sozinho). */
  const [destUnitId, setDestUnitId] = useState('')
  useEffect(() => {
    if (quoteMode === 'VENDA' || quoteMode === 'COMPRA') setOperation(quoteMode)
  }, [quoteMode])
  const [dest, setDest] = useState<{ city: string; uf: string }>({ city: '', uf: '' })
  const [personType, setPersonType] = useState<'PF' | 'PJ'>('PJ')
  const [customerName, setCustomerName] = useState('')
  const [customerDoc, setCustomerDoc] = useState('')
  const [cargoValue, setCargoValue] = useState<number | null>(null)
  const [weight, setWeight] = useState('')
  const [volumes, setVolumes] = useState<VolumeRow[]>([emptyVolume()])
  const boxList = useQuery({ queryKey: ['fretes', 'caixas'], queryFn: () => api.get<FreightBox[]>('/fretes/caixas'), staleTime: 5 * 60_000 })
  const boxes = (boxList.data ?? []).filter((b) => b.active)
  const pickBox = (i: number, typed: string) => {
    const b = findBox(boxes, typed)
    setVolumes((prev) => prev.map((v, j) => (j !== i ? v : b ? { ...v, box: b.name, length: String(b.length), width: String(b.width), height: String(b.height) } : { ...v, box: typed })))
  }
  const [goodsType, setGoodsType] = useState('')
  const [reference, setReference] = useState('')
  const [erpType, setErpType] = useState<'ORCAMENTO' | 'PRE_NOTA'>('ORCAMENTO')
  const [erpNumber, setErpNumber] = useState('')
  // Orçamento/pré-nota da Tcar: o pedido vai no próximo contato do servidor da Tcar (segundos); a tela acompanha.
  const [erpWaiting, setErpWaiting] = useState(false)
  const [erpFill, setErpFill] = useState<(ErpFill & { actionId: string }) | null>(null)
  const erpImport = async () => {
    setErpWaiting(true)
    setErpFill(null)
    try {
      const { id } = await api.post<{ id: string }>('/fretes/erp/documento', { tipo: erpType, numero: erpNumber.trim() })
      for (let i = 0; i < 45; i++) {
        await new Promise((r) => setTimeout(r, 2000))
        const r = await api.get<ErpResult>(`/fretes/erp/documento/${id}`)
        if (r.status === 'ERRO') return void toast.error(r.error)
        if (r.status === 'OK') {
          setErpFill({ ...r, actionId: id })
          if (r.customerName) setCustomerName(r.customerName)
          if (r.personType) setPersonType(r.personType)
          setCustomerDoc(r.customerDoc ?? '')
          if (r.cargoValue !== null) setCargoValue(r.cargoValue)
          if (r.weight) setWeight(String(r.weight).replace('.', ','))
          if (r.destZip) {
            setDestZip(maskCep(r.destZip))
            if (r.destCity && r.destUf) setDest({ city: r.destCity, uf: r.destUf })
            else cep.mutate(r.destZip)
          }
          if (r.unit) {
            setUnitId(r.unit.id)
            setOriginZip(r.unit.zip ? maskCep(r.unit.zip) : '')
          }
          toast.success(`${r.type === 'PRE_NOTA' ? 'Pré-nota' : 'Orçamento'} ${r.number} importado da Tcar: confira antes de cotar.`)
          if (r.missingWeight.length) toast.warning(`${r.missingWeight.length} peça(s) sem peso no cadastro da Tcar: some o peso delas à mão.`)
          return
        }
      }
      toast.error('A Tcar não respondeu em 90 segundos. O servidor da Tcar está ligado? Preencha à mão se precisar.')
    } catch (e) {
      toast.error(errorMessage(e))
    } finally {
      setErpWaiting(false)
    }
  }
  const [batch, setBatch] = useState(false)
  const [notes, setNotes] = useState('')
  const [seller, setSeller] = useState('')
  // Vendedor da venda (vendedor do CRM): começa no vendedor ligado a quem cota; o print do orçamento escolhe pelo nome.
  const sellersQ = useQuery({ queryKey: ['fretes', 'cotacoes', 'vendedores'], queryFn: () => api.get<{ own: boolean; mine: string | null; sellers: { id: string; name: string }[] }>('/fretes/cotacoes/vendedores'), staleTime: 300_000 })
  const [sellerId, setSellerId] = useState<string | null>(null)
  const sellerSel = sellerId ?? sellersQ.data?.mine ?? ''
  const [allowExpired, setAllowExpired] = useState(false)
  const [noInvoice, setNoInvoice] = useState(false)
  const [redispatch, setRedispatch] = useState(false)
  const [redispatchFrom, setRedispatchFrom] = useState<'FILIAL' | 'CENTRO'>('FILIAL')
  const [redispatchHubId, setRedispatchHubId] = useState('')
  const hubQ = useQuery({ queryKey: ['fretes', 'redespachos'], queryFn: () => api.get<{ hubs: { id: string; name: string; city: string; uf: string; zip: string; active: boolean }[] }>('/fretes/redespachos'), enabled: redispatch, staleTime: 60_000 })
  const hubs = (hubQ.data?.hubs ?? []).filter((h) => h.active)
  const hub = hubs.find((h) => h.id === redispatchHubId) ?? (hubs.length === 1 ? hubs[0]! : null)
  const hubLabel = hub?.name ?? 'Centro Logístico'
  const [expiredReason, setExpiredReason] = useState('')
  const [quote, setQuote] = useState<Quote | null>(null)

  // Filial de origem = filial ativa (ou a primeira liberada) e o CEP de expedição dela.
  useEffect(() => {
    if (!ctx || unitId) return
    const u = ctx.units.find((x) => x.id === active.unitId) ?? ctx.units.find((x) => x.id === ctx.defaultUnitId) ?? ctx.units[0]
    if (u) {
      setUnitId(u.id)
      setOriginZip(u.zip ? maskCep(u.zip) : '')
    }
  }, [ctx, unitId, active.unitId])

  const cep = useMutation({
    mutationFn: (c: string) => api.get<{ city: string | null; uf: string | null; found: boolean; source: string }>(`/fretes/cep/${c}`),
    onSuccess: (r) => setDest({ city: r.city ?? '', uf: r.uf ?? '' }),
  })

  // Compra: a mercadoria sai do fornecedor (CEP de origem, digitado) e chega na filial (destino = CEP da filial, com
  // cidade e UF). Ao voltar para venda, a origem volta a ser a filial. Vale ao trocar a operação e ao trocar a filial.
  const opKey = useRef('')
  useEffect(() => {
    if (!ctx || !unitId) return
    const key = `${operation}|${unitId}`
    const first = !opKey.current
    if (opKey.current === key) return
    const wasCompra = opKey.current.startsWith('COMPRA') || opKey.current.startsWith('TRANSFERENCIA')
    opKey.current = key
    const u = ctx.units.find((x) => x.id === unitId)
    const uz = u?.zip ? maskCep(u.zip) : ''
    const unitZips = new Set(ctx.units.map((x) => (x.zip ? maskCep(x.zip) : '')).filter(Boolean))
    if (operation === 'TRANSFERENCIA') {
      // Transferência: sai da filial escolhida; o destino vem da filial que recebe.
      setPersonType('PJ')
      setOriginZip(uz)
    } else if (operation === 'COMPRA') {
      // Compra é sempre de pessoa jurídica (fornecedor com CNPJ).
      setPersonType('PJ')
      setCustomerDoc((v) => (v.replace(/\D/g, '').length === 11 ? '' : v))
      setOriginZip((z) => (unitZips.has(z) ? '' : z))
      if (uz) {
        setDestZip(uz)
        cep.mutate(uz.replace(/\D/g, ''))
      }
    } else if (!first && wasCompra) {
      setOriginZip(uz)
      setDestZip((z) => {
        if (unitZips.has(z)) {
          setDest({ city: '', uf: '' })
          return ''
        }
        return z
      })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [operation, unitId, ctx])

  // Frete de volta (ex.: chamado de garantia): o cliente manda a peça para a filial (compra, origem = CEP do cliente).
  const [search] = useSearchParams()
  const reverseDone = useRef(false)
  useEffect(() => {
    if (reverseDone.current || !ctx || !unitId || search.get('operacao') !== 'COMPRA') return
    reverseDone.current = true
    const unit = ctx.units.find((x) => x.id === unitId)
    if (quoteMode !== 'VENDA') setOperation('COMPRA')
    const origin = (search.get('origem') ?? '').replace(/\D/g, '')
    if (origin.length === 8) setOriginZip(maskCep(origin))
    if (unit?.zip) {
      setDestZip(maskCep(unit.zip))
      cep.mutate(unit.zip.replace(/\D/g, ''))
    }
    const ref = search.get('ref')
    if (ref) setReference(ref.slice(0, 80))
    const name = search.get('cliente')
    if (name) setCustomerName(name.slice(0, 160))
  }, [ctx, unitId, search, quoteMode, cep])

  const body = () => {
    // O nome do produto ou da caixa vai junto, para o histórico mostrar o que foi cotado.
    const label = (v: VolumeRow) => (v.product ? `${v.product.sku} ${v.product.name}`.trim() : v.box ? `Caixa ${v.box}` : '').slice(0, 120) || undefined
    const vols = volumes
      .map((v) => ({ quantity: Number(v.quantity) || 0, weight: parseBr(v.weight) ?? 0, length: parseBr(v.length) ?? 0, width: parseBr(v.width) ?? 0, height: parseBr(v.height) ?? 0, label: label(v) }))
      .filter((v) => v.quantity > 0 && (v.weight || v.length || v.width || v.height))
    for (const v of vols) if ([v.weight, v.length, v.width, v.height].some((x) => Number.isNaN(x))) throw new Error('Confira os números dos volumes.')
    const w = parseBr(weight)
    if (Number.isNaN(w)) throw new Error('Peso total inválido.')
    return {
      unitId,
      originZip: originZip || null,
      destZip,
      destCity: dest.city || null,
      destUf: dest.uf || null,
      personType,
      customerName: customerName || null,
      customerDoc: customerDoc || null,
      cargoValue: cargoValue ?? 0,
      weight: w,
      volumes: vols,
      goodsType: goodsType || null,
      reference: reference || null,
      erpDocType: erpNumber.trim() ? erpType : null,
      erpDocNumber: erpNumber.trim() || null,
      erpActionId: erpFill && erpFill.type === erpType && erpFill.number === String(Number(erpNumber.trim())) ? erpFill.actionId : null,
      notes: notes || null,
      allowExpired,
      expiredReason: allowExpired ? expiredReason : null,
      noInvoice,
      operation,
      sellerId: operation === 'VENDA' ? sellerSel || null : null,
      redispatch,
      ...(redispatch ? { redispatchFrom, ...(redispatchFrom === 'CENTRO' && redispatchHubId ? { redispatchHubId } : {}) } : {}),
    }
  }

  const calc = useMutation({
    mutationFn: async () => api.post<Quote>('/fretes/cotacoes', body()),
    onSuccess: (q) => {
      setQuote(q)
      qc.invalidateQueries({ queryKey: ['fretes', 'cotacoes'] })
      const ok = q.results.filter((r) => r.status === 'OK').length
      toast.success(ok ? `Cotação nº ${q.code} salva: ${ok} opção(ões) calculada(s).` : `Cotação nº ${q.code} salva, mas nenhuma transportadora atende.`)
    },
    onError: (e) => toast.error(errorMessage(e)),
  })

  /** Transferência: escolher a filial que recebe preenche o destino (CEP, cidade e UF) e o nome. */
  const pickDestUnit = (id: string) => {
    setDestUnitId(id)
    const u = ctx?.units.find((x) => x.id === id)
    if (!u) return
    setCustomerName(u.name)
    setCustomerDoc(u.cnpj ?? '')
    setPersonType('PJ')
    const z = u.zip ? maskCep(u.zip) : ''
    setDestZip(z)
    if (u.city && u.state) setDest({ city: u.city, uf: u.state.toUpperCase() })
    else if (z) cep.mutate(z.replace(/\D/g, ''))
    else setDest({ city: '', uf: '' })
  }

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (operation === 'TRANSFERENCIA') {
      if (!destUnitId) return toast.error('Escolha a filial que recebe a transferência.')
      if (destUnitId === unitId) return toast.error('A filial de origem e a de destino são a mesma.')
    }
    if (!cargoValue && cargoValue !== 0) return toast.error('Informe o valor da nota fiscal (mercadoria).')
    const docDigits = customerDoc.replace(/\D/g, '').length
    if (operation === 'COMPRA' && docDigits > 0 && docDigits !== 14) return toast.error('Na compra, o fornecedor é pessoa jurídica: informe o CNPJ (14 dígitos), não CPF.')
    calc.mutate()
  }

  const setVol = (i: number, k: keyof VolumeRow, v: string) => setVolumes((prev) => prev.map((x, j) => (j === i ? { ...x, [k]: v } : x)))

  if (active.ctx.isLoading) return <TableSkeleton />
  if (active.ctx.error) return <ErrorState error={active.ctx.error} onRetry={() => active.ctx.refetch()} />

  return (
    <div className="space-y-5">
      <PageHeader
        title="Cotação de frete"
        description="Calcula todas as transportadoras com tabela vigente para a origem e o destino. Toda cotação fica salva com a versão de cada tabela usada."
        actions={
          <>
            <FilialSwitch active={active} />
            <Button variant="outline" onClick={() => setBatch(true)}>
              <UploadIcon aria-hidden /> Cotação em lote
            </Button>
            <Button variant="outline" asChild>
              <Link to={`${base}/cotacoes`}>
                <HistoryIcon aria-hidden /> Histórico
              </Link>
            </Button>
          </>
        }
      />
      <SefazNotice />
      {batch && <BatchQuote defaultUnit={unitId || active.unitId || ctx?.units[0]?.id || ''} onClose={() => setBatch(false)} />}
      <form onSubmit={submit}>
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Dados do envio</CardTitle>
          </CardHeader>
          <CardContent className="space-y-5">
            {operation === 'VENDA' && (
            <div className="flex flex-wrap items-end gap-2 rounded-md border border-dashed p-3">
              <div className="space-y-1.5">
                <Label htmlFor="q-erp-type">Documento da Tcar</Label>
                <select id="q-erp-type" className="h-9 rounded-md border bg-transparent px-2" value={erpType} onChange={(e) => setErpType(e.target.value === 'PRE_NOTA' ? 'PRE_NOTA' : 'ORCAMENTO')}>
                  <option value="ORCAMENTO">Orçamento</option>
                  <option value="PRE_NOTA">Pré-nota (venda)</option>
                </select>
              </div>
              <div className="w-40 space-y-1.5">
                <Label htmlFor="q-erp-num">Número</Label>
                <Input id="q-erp-num" inputMode="numeric" value={erpNumber} onChange={(e) => setErpNumber(e.target.value.replace(/\D/g, '').slice(0, 12))} />
              </div>
              <Button type="button" variant="outline" disabled={!erpNumber.trim() || erpWaiting} onClick={() => void erpImport()}>
                {erpWaiting && <Loader2Icon className="animate-spin" aria-hidden />} Importar do Tcar
              </Button>
              <p className="min-w-60 flex-1 text-xs text-muted-foreground" aria-live="polite">
                {erpWaiting
                  ? 'Aguardando o Tcar… o pedido vai no próximo contato do servidor dele (alguns segundos).'
                  : 'Traz cliente, CEP de destino, itens, valor e o peso (quantidade × peso bruto de cada peça no cadastro da Tcar). Só a filial do servidor da Tcar. Na cotação manual, informe o número mesmo assim: fica guardado na cotação.'}
              </p>
              {erpFill && <ErpItems d={erpFill} />}
            </div>
            )}
            <FormStep n={1} icon={MapPinIcon} title="Origem e destino" />
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="text-muted-foreground">Cotação de</span>
              {/* O perfil limita venda ou compra; a transferência entre filiais vale para todos. */}
              <ToggleGroup type="single" variant="outline" size="sm" value={operation} onValueChange={(v) => v && setOperation(v as 'VENDA' | 'COMPRA' | 'TRANSFERENCIA')} aria-label="Tipo da cotação">
                {quoteMode !== 'COMPRA' && <ToggleGroupItem value="VENDA">Venda</ToggleGroupItem>}
                {quoteMode !== 'VENDA' && <ToggleGroupItem value="COMPRA">Compra</ToggleGroupItem>}
                <ToggleGroupItem value="TRANSFERENCIA">Transferência entre filiais</ToggleGroupItem>
              </ToggleGroup>
              <span className="text-xs text-muted-foreground">
                {operation === 'COMPRA'
                  ? 'Só as tabelas de compra (e as de compra e venda). Origem: o CEP do fornecedor.'
                  : operation === 'TRANSFERENCIA'
                    ? 'Escolha a filial que envia e a que recebe: o destino se preenche sozinho. Com o reajuste da tabela, sem repasse a cliente.'
                    : 'Só as tabelas de venda (e as de compra e venda).'}
              </span>
            </div>
            <div className="grid gap-4 md:grid-cols-4">
              <div className="space-y-1.5">
                <Label htmlFor="q-unit">{operation === 'COMPRA' ? 'Filial que recebe (destino)' : 'Filial de origem'}</Label>
                <Select
                  value={unitId}
                  onValueChange={(v) => {
                    setUnitId(v)
                    const u = ctx?.units.find((x) => x.id === v)
                    setOriginZip(u?.zip ? maskCep(u.zip) : '')
                  }}
                >
                  <SelectTrigger id="q-unit" className="w-full">
                    <SelectValue placeholder="Selecione" />
                  </SelectTrigger>
                  <SelectContent>
                    {ctx?.units.filter((u) => u.active).map((u) => (
                      <SelectItem key={u.id} value={u.id}>
                        {u.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              {operation === 'TRANSFERENCIA' && (
                <div className="space-y-1.5">
                  <Label htmlFor="q-dest-unit">Filial que recebe (destino) *</Label>
                  <Select value={destUnitId} onValueChange={pickDestUnit}>
                    <SelectTrigger id="q-dest-unit" className="w-full">
                      <SelectValue placeholder="Selecione" />
                    </SelectTrigger>
                    <SelectContent>
                      {ctx?.units
                        .filter((u) => u.active && u.id !== unitId)
                        .map((u) => (
                          <SelectItem key={u.id} value={u.id}>
                            {u.name}
                          </SelectItem>
                        ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
              <div className="space-y-1.5">
                <Label htmlFor="q-origin">{operation === 'COMPRA' ? 'CEP do fornecedor (origem) *' : 'CEP de origem'}</Label>
                <Input id="q-origin" inputMode="numeric" required={operation === 'COMPRA'} value={originZip} onChange={(e) => setOriginZip(maskCep(e.target.value))} placeholder={operation === 'COMPRA' ? 'CEP de onde sai a mercadoria' : 'Da filial'} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="q-dest">{operation === 'COMPRA' ? 'CEP de destino (filial) *' : 'CEP de destino *'}</Label>
                <Input
                  id="q-dest"
                  inputMode="numeric"
                  required
                  value={destZip}
                  onChange={(e) => {
                    const v = maskCep(e.target.value)
                    setDestZip(v)
                    if (v.replace(/\D/g, '').length === 8) cep.mutate(v.replace(/\D/g, ''))
                    else setDest({ city: '', uf: '' })
                  }}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="q-city">Cidade / UF de destino</Label>
                <div className="flex gap-2">
                  <Input id="q-city" value={dest.city} onChange={(e) => setDest((d) => ({ ...d, city: e.target.value }))} placeholder={cep.isPending ? 'Buscando…' : 'Pelo CEP'} />
                  <Input aria-label="UF de destino" className="w-16 uppercase" maxLength={2} value={dest.uf} onChange={(e) => setDest((d) => ({ ...d, uf: e.target.value.toUpperCase() }))} />
                </div>
              </div>
            </div>

            <FormStep n={2} icon={UserIcon} title={operation === 'COMPRA' ? 'Fornecedor (remetente)' : operation === 'TRANSFERENCIA' ? 'Filial que recebe' : 'Destinatário'} />
            <div className="grid gap-4 md:grid-cols-4">
              <div className={cn('space-y-1.5', operation !== 'VENDA' && 'hidden')}>
                <Label>Destinatário</Label>
                <ToggleGroup type="single" variant="outline" value={personType} onValueChange={(v) => v && setPersonType(v as 'PF' | 'PJ')} className="w-full">
                  <ToggleGroupItem value="PJ" className="flex-1">
                    Jurídica
                  </ToggleGroupItem>
                  <ToggleGroupItem value="PF" className="flex-1">
                    Física
                  </ToggleGroupItem>
                </ToggleGroup>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="q-name">{operation === 'COMPRA' ? 'Nome do fornecedor' : operation === 'TRANSFERENCIA' ? 'Filial que recebe' : 'Nome do destinatário'}</Label>
                <Input id="q-name" value={customerName} onChange={(e) => setCustomerName(e.target.value)} maxLength={160} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="q-doc" title="Algumas transportadoras cobram TDA/TDE de clientes específicos: com o documento, o sistema confere a lista.">{operation === 'COMPRA' ? 'CNPJ do fornecedor' : operation === 'TRANSFERENCIA' ? 'CNPJ da filial' : 'CPF/CNPJ (confere TDA/TDE)'}</Label>
                <Input
                  id="q-doc"
                  inputMode="numeric"
                  placeholder={operation !== 'VENDA' ? 'Opcional' : 'Opcional: sem ele, vale Jurídica/Física acima'}
                  value={customerDoc}
                  onChange={(e) => {
                    const v = e.target.value.replace(/[^\d./-]/g, '').slice(0, 18)
                    setCustomerDoc(v)
                    // CPF (11 dígitos) é pessoa física e CNPJ (14) é jurídica: o destinatário acompanha o documento.
                    const digits = v.replace(/\D/g, '').length
                    if (operation !== 'VENDA') setPersonType('PJ')
                    else if (digits === 11) setPersonType('PF')
                    else if (digits === 14) setPersonType('PJ')
                  }}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="q-ref">Pedido ou NF de referência</Label>
                <Input id="q-ref" value={reference} onChange={(e) => setReference(e.target.value)} maxLength={80} />
              </div>
              {operation === 'VENDA' && (
                <div className="space-y-1.5">
                  <Label>Vendedor</Label>
                  <Select value={sellerSel || '__none__'} onValueChange={(v) => setSellerId(v === '__none__' ? '' : v)} disabled={!!sellersQ.data?.own}>
                    <SelectTrigger className="w-full" aria-label="Vendedor">
                      <SelectValue placeholder="Escolha o vendedor" />
                    </SelectTrigger>
                    <SelectContent>
                      {!sellersQ.data?.own && <SelectItem value="__none__">Sem vendedor</SelectItem>}
                      {(sellersQ.data?.sellers ?? []).map((x) => (
                        <SelectItem key={x.id} value={x.id}>
                          {x.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>

            <FormStep n={3} icon={PackageIcon} title="Mercadoria e volumes" />
            <div className="grid gap-4 md:grid-cols-4">
              <div className="space-y-1.5">
                <Label htmlFor="q-value">{noInvoice ? 'Valor declarado *' : 'Valor da NF (mercadoria) *'}</Label>
                <MoneyInput id="q-value" value={cargoValue} onChange={setCargoValue} />
                <label className="flex items-center gap-2 text-xs text-muted-foreground">
                  <Checkbox checked={noInvoice} onCheckedChange={(c) => setNoInvoice(c === true)} /> Sem nota fiscal (SVD, com declaração de conteúdo)
                </label>
                <label className="flex items-center gap-2 text-xs text-muted-foreground" title="Cotar pelas transportadoras de redespacho do Centro Logístico">
                  <Checkbox checked={redispatch} onCheckedChange={(c) => setRedispatch(c === true)} /> Redespacho ({hubs.length > 1 ? `${hubs.length} endereços do Centro Logístico` : hubLabel})
                </label>
                {redispatch && (
                  <div className="space-y-1 rounded-md border p-2 text-xs">
                    <p className="font-medium">Como vai a carga?</p>
                    <label className="flex items-start gap-2">
                      <input type="radio" name="q-redesp" className="mt-0.5" checked={redispatchFrom === 'FILIAL'} onChange={() => setRedispatchFrom('FILIAL')} />
                      <span>Sai da filial: soma o 1º trecho até o {hubs.length > 1 ? 'endereço do Centro Logístico de cada transportadora' : hubLabel} (% da nota com frete mínimo) com a tabela de redespacho até o destino.</span>
                    </label>
                    <label className="flex items-start gap-2">
                      <input type="radio" name="q-redesp" className="mt-0.5" checked={redispatchFrom === 'CENTRO'} onChange={() => setRedispatchFrom('CENTRO')} />
                      <span>Já está no {hubLabel}: a cotação sai de lá{hub ? ` (${hub.city}/${hub.uf}, CEP ${hub.zip.replace(/^(\d{5})(\d{3})$/, '$1-$2')})` : hubs.length > 1 ? ' (de cada endereço escolhido abaixo)' : ''}, só pelas tabelas de redespacho.</span>
                    </label>
                    {redispatchFrom === 'CENTRO' && hubs.length > 1 && (
                      <select aria-label="Endereço do Centro Logístico" className="h-8 w-full rounded-md border bg-background px-2" value={redispatchHubId} onChange={(e) => setRedispatchHubId(e.target.value)}>
                        <option value="">Todos os endereços (compara)</option>
                        {hubs.map((h) => (
                          <option key={h.id} value={h.id}>
                            {h.name} ({h.city}/{h.uf})
                          </option>
                        ))}
                      </select>
                    )}
                    {hubQ.data && !hubs.length && <p className="text-amber-700 dark:text-amber-300">Cadastre o Centro Logístico em Campanhas de frete › Redespacho.</p>}
                  </div>
                )}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="q-weight">Peso total (kg)</Label>
                <Input id="q-weight" inputMode="decimal" value={weight} onChange={(e) => setWeight(e.target.value)} placeholder="Ou pelos volumes" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="q-goods">Tipo de mercadoria</Label>
                <Select value={goodsType || '__none__'} onValueChange={(v) => setGoodsType(v === '__none__' ? '' : v)}>
                  <SelectTrigger id="q-goods" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none__">Qualquer</SelectItem>
                    {ctx?.catalog.goodsTypes.map((g) => (
                      <SelectItem key={g} value={g}>
                        {g}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <p className="text-sm font-medium">Volumes (medidas em cm, peso em kg por unidade)</p>
                <div className="flex gap-2">
                  <QuoteImageButton
                    onUse={(rows, h, packed) => {
                      setVolumes((prev) => [...prev.filter((v) => v.product || v.weight || v.length || v.width || v.height), ...rows].slice(0, 50))
                      // Peças soltas: sugere a caixa cadastrada sozinho. Embalagem da IA: os volumes já são as caixas/palete.
                      if (!packed) setBoxAuto((n) => n + 1)
                      if (!h) return
                      if (h.cep) {
                        setDestZip(maskCep(h.cep))
                        if (h.cidade && h.uf) setDest({ city: h.cidade, uf: h.uf })
                        else cep.mutate(h.cep)
                      }
                      if (h.cliente) setCustomerName(h.cliente)
                      if (h.documento) {
                        setCustomerDoc(h.documento)
                        setPersonType(h.documento.length === 11 ? 'PF' : 'PJ')
                      }
                      if (h.valorTotal !== null) setCargoValue(h.valorTotal)
                      if (h.numero) {
                        setErpType('ORCAMENTO')
                        setErpNumber(h.numero)
                      }
                      if (h.vendedor) {
                        setSeller(h.vendedor)
                        const found = sellersQ.data?.sellers.find((x) => sellerMatches(h.vendedor, x.name))
                        if (found && !sellersQ.data?.own) setSellerId(found.id)
                        else if (!found) toast.info(`Vendedor do orçamento (${h.vendedor}) não achado nos vendedores do CRM: escolha na cotação.`)
                      }
                      // Observação do orçamento vai para as observações da cotação (sem repetir se já estiver lá).
                      if (h.observacao) setNotes((n) => (n.includes(h.observacao!) ? n : [n.trim(), h.observacao!].filter(Boolean).join('\n').slice(0, 2000)))
                      // Número do pedido citado na observação (ex.: "PEDIDO ECOMMERCE 0012612935109") vira a referência.
                      const order = /pedido[^0-9]{0,30}(\d{5,20})/i.exec(h.observacao ?? '')?.[1]
                      if (order) setReference((r) => r || order)
                      // Filial que vai enviar: pelo CNPJ de quem emitiu o orçamento.
                      const emit = (h.cnpjEmitente ?? '').replace(/\D/g, '')
                      const unit = emit ? ctx?.units.find((u) => u.active && (u.cnpj ?? '').replace(/\D/g, '') === emit) : undefined
                      if (unit) {
                        setUnitId(unit.id)
                        setOriginZip(unit.zip ? maskCep(unit.zip) : '')
                        toast.info(`Filial de origem: ${unit.name} (CNPJ do orçamento).`)
                      } else if (emit) toast.warning(`O CNPJ do orçamento (${emit.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5')}) não é de nenhuma filial cadastrada em Logística e Fretes › Filiais: confira a filial de origem.`)
                    }}
                  />
                  {can('fretes_tabelas', 'edit') && <BoxesButton />}
                  <Button type="button" size="sm" variant="outline" onClick={() => setVolumes((v) => [...v, emptyVolume()])} disabled={volumes.length >= 50}>
                    <PlusIcon aria-hidden /> Volume
                  </Button>
                </div>
              </div>
              <SkuAdder
                onAdd={(p, qty) =>
                  setVolumes((prev) => {
                    const row: VolumeRow = { quantity: String(qty), weight: numText(p.weight), length: numText(p.length), width: numText(p.width), height: numText(p.height), product: { sku: p.sku, name: p.name, warning: p.warning } }
                    const blank = (v: VolumeRow) => !v.product && !v.weight && !v.length && !v.width && !v.height
                    return prev.length === 1 && blank(prev[0]!) ? [row] : [...prev, row].slice(0, 50)
                  })
                }
              />
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Produto</TableHead>
                      <TableHead className="w-20">Qtd.</TableHead>
                      <TableHead>Peso (kg/un)</TableHead>
                      <TableHead>Comprimento</TableHead>
                      <TableHead>Largura</TableHead>
                      <TableHead>Altura</TableHead>
                      <TableHead className="w-10" />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {volumes.map((v, i) => (
                      <TableRow key={i}>
                        <TableCell className="max-w-56 py-1 text-xs">
                          {v.product ? (
                            <>
                              <span className="font-mono">{v.product.sku}</span> <span className="text-muted-foreground">{v.product.name}</span>
                              {v.product.warning && <span className="block text-amber-700 dark:text-amber-400">{v.product.warning}</span>}
                            </>
                          ) : (
                            <div className="space-y-0.5">
                              <Input
                                aria-label={`Caixa do volume ${i + 1}`}
                                list="cotacao-caixas"
                                className="h-8 text-xs"
                                placeholder="Caixa nº ou nome"
                                title="Digite o número ou escolha a caixa cadastrada: as medidas são preenchidas e podem ser alteradas (ex.: altura menor quando a caixa é cortada)."
                                value={v.box ?? ''}
                                onChange={(e) => pickBox(i, e.target.value)}
                              />
                              <span className="text-muted-foreground">{v.box && findBox(boxes, v.box) ? 'Medidas da caixa (pode alterar)' : 'Caixa (medida total)'}</span>
                            </div>
                          )}
                        </TableCell>
                        {(['quantity', 'weight', 'length', 'width', 'height'] as const).map((k) => (
                          <TableCell key={k} className="py-1">
                            <Input aria-label={`${k} do volume ${i + 1}`} inputMode="decimal" className="h-8" value={v[k]} onChange={(e) => setVol(i, k, e.target.value)} />
                          </TableCell>
                        ))}
                        <TableCell className="py-1">
                          <Button type="button" size="icon" variant="ghost" aria-label={`Remover volume ${i + 1}`} disabled={volumes.length === 1} onClick={() => setVolumes((prev) => prev.filter((_, j) => j !== i))}>
                            <Trash2Icon aria-hidden />
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              <datalist id="cotacao-caixas">
                {boxes.map((b) => (
                  <option key={b.id} value={b.name}>{`${b.length} × ${b.width} × ${b.height} cm`}</option>
                ))}
              </datalist>
              <BoxSuggestion volumes={volumes} onUse={setVolumes} autoKey={boxAuto} />
              <CarrierTextPanel
                code={quote?.code ?? null}
                build={() => {
                  const u = ctx?.units.find((x) => x.id === unitId)
                  return carrierQuoteText({
                    senderDoc: u?.cnpj ?? null,
                    senderName: u?.legalName || u?.name || null,
                    seller: seller || null,
                    quoteNumber: erpNumber || reference || null,
                    internalCode: quote?.code ?? null,
                    recipientDoc: customerDoc || null,
                    cargoValue,
                    payer: 'CIF',
                    volumes: volumes.map(volNumbers).map((v) => ({ quantity: v.quantity, weight: Number.isNaN(v.weight) ? 0 : v.weight, length: Number.isNaN(v.length) ? 0 : v.length, width: Number.isNaN(v.width) ? 0 : v.width, height: Number.isNaN(v.height) ? 0 : v.height })),
                    totalWeight: parseBr(weight) ?? null,
                    destZip,
                    destCity: dest.city || null,
                    destUf: dest.uf || null,
                  })
                }}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="q-notes">Observações</Label>
              <Textarea id="q-notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={2000} />
            </div>

            {can('fretes_tabelas', 'edit') && (
              <div className="rounded-md border border-dashed p-3">
                <label className="flex items-center gap-2 text-sm">
                  <Checkbox checked={allowExpired} onCheckedChange={(c) => setAllowExpired(c === true)} /> Liberar tabelas vencidas nesta cotação (fica registrado na auditoria)
                </label>
                {allowExpired && <Textarea className="mt-2" rows={2} placeholder="Justificativa (obrigatória): ex.: transportadora confirmou por e-mail que mantém os preços até a nova tabela." value={expiredReason} onChange={(e) => setExpiredReason(e.target.value)} />}
              </div>
            )}

            <div className="flex flex-wrap justify-end gap-2">
              <Button
                type="button"
                variant="ghost"
                className="mr-auto"
                title="Limpar tudo e começar outra cotação (sem recarregar a página)"
                onClick={() => {
                  navigate(pathname)
                  window.scrollTo({ top: 0, behavior: 'smooth' })
                }}
              >
                <PlusIcon aria-hidden /> Nova cotação
              </Button>
              {quote && (
                <Button type="button" variant="outline" onClick={() => calc.mutate()} disabled={calc.isPending}>
                  <RefreshCwIcon aria-hidden /> Recalcular
                </Button>
              )}
              <Button type="submit" disabled={calc.isPending || !unitId}>
                {calc.isPending ? <Loader2Icon className="animate-spin" aria-hidden /> : <CalculatorIcon aria-hidden />} Calcular fretes
              </Button>
            </div>
          </CardContent>
        </Card>
      </form>
      {quote && <QuoteView quote={quote} onChange={setQuote} />}
      {quote && <MagazordCheck key={quote.id ?? 'q'} destZip={destZip} cargoValue={cargoValue} volumes={volumes} />}
      <InternationalQuote defaultUnit={unitId || active.unitId || ctx?.units[0]?.id || ''} units={(ctx?.units ?? []).filter((u) => u.active)} />
    </div>
  )
}

/**
 * Conferência com a loja virtual: a mesma cotação simulada na Magazord (onde a Azul Cargo e outras transportadoras estão
 * integradas), pelos produtos (SKU) da cotação, o CEP e o valor da NF. Só consulta.
 */
function MagazordCheck({ destZip, cargoValue, volumes }: { destZip: string; cargoValue: number | null; volumes: VolumeRow[] }) {
  const items = volumes
    .filter((v) => v.product?.sku && v.product.sku !== 'embalagem' && !/^caixa/i.test(v.product.name))
    .map((v) => ({ sku: v.product!.sku, quantity: Math.max(1, Math.round(Number(v.quantity) || 1)) }))
  const check = useMutation({
    mutationFn: () => api.post<{ options: { name: string; price: number; days: number | null }[] }>('/fretes/magazord-frete', { cep: destZip, cargoValue: cargoValue ?? 0, items }),
    onError: (e) => toast.error(errorMessage(e)),
  })
  return (
    <Card>
      <CardContent className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium">Conferir na Magazord</p>
            <p className="text-xs text-muted-foreground">
              {items.length
                ? `Simula na loja os mesmos ${items.length} produto(s), o CEP e o valor da NF, com as transportadoras integradas lá (ex.: Azul Cargo e-commerce). A loja usa o peso e as medidas do cadastro de cada produto, não as caixas digitadas.`
                : 'Para comparar com a loja, a cotação precisa dos produtos (SKU): adicione pelo SKU ou pelo orçamento do Tcar.'}
            </p>
          </div>
          <Button type="button" variant="outline" disabled={!items.length || check.isPending || destZip.replace(/\D/g, '').length !== 8} onClick={() => check.mutate()}>
            {check.isPending ? <Loader2Icon className="animate-spin" aria-hidden /> : <RefreshCwIcon aria-hidden />} Simular na Magazord
          </Button>
        </div>
        {check.data &&
          (check.data.options.length ? (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Opção na loja</TableHead>
                  <TableHead className="text-right">Valor</TableHead>
                  <TableHead className="text-right">Prazo</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {check.data.options.map((o, k) => (
                  <TableRow key={k}>
                    <TableCell>{o.name}</TableCell>
                    <TableCell className="text-right tabular-nums">{money(o.price)}</TableCell>
                    <TableCell className="text-right">{o.days != null ? `${o.days} dia(s) útil(eis)` : '—'}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          ) : (
            <p className="text-sm text-muted-foreground">A Magazord não devolveu opções de frete para estes produtos e CEP.</p>
          ))}
      </CardContent>
    </Card>
  )
}

const COUNTRIES: { code: string; name: string }[] = [
  { code: 'AR', name: 'Argentina' },
  { code: 'PY', name: 'Paraguai' },
  { code: 'UY', name: 'Uruguai' },
  { code: 'CL', name: 'Chile' },
  { code: 'BO', name: 'Bolívia' },
  { code: 'PE', name: 'Peru' },
  { code: 'CO', name: 'Colômbia' },
  { code: 'MX', name: 'México' },
  { code: 'US', name: 'Estados Unidos' },
  { code: 'CA', name: 'Canadá' },
  { code: 'PT', name: 'Portugal' },
  { code: 'ES', name: 'Espanha' },
  { code: 'DE', name: 'Alemanha' },
  { code: 'IT', name: 'Itália' },
  { code: 'FR', name: 'França' },
  { code: 'GB', name: 'Reino Unido' },
  { code: 'CN', name: 'China' },
  { code: 'JP', name: 'Japão' },
]

interface InternationalResult {
  unit: { id: string; name: string }
  quotes: { service: string; serviceId: string; price: number | null; deadlineDays: number | null; error: string | null }[]
}

/** Cotação internacional pela DHL Express (só aparece com a DHL ligada para envios internacionais). */
function InternationalQuote({ defaultUnit, units }: { defaultUnit: string; units: { id: string; name: string }[] }) {
  const status = useQuery({ queryKey: ['fretes', 'cotacao', 'internacional'], queryFn: () => api.get<{ dhl: boolean }>('/fretes/cotacao/internacional') })
  const [unitId, setUnitId] = useState('')
  const [country, setCountry] = useState('AR')
  const [other, setOther] = useState('')
  const [postalCode, setPostalCode] = useState('')
  const [city, setCity] = useState('')
  const [weight, setWeight] = useState('')
  const [length, setLength] = useState('')
  const [width, setWidth] = useState('')
  const [height, setHeight] = useState('')
  const [cargoValue, setCargoValue] = useState<number | null>(null)
  const unit = unitId || defaultUnit
  const run = useMutation({
    mutationFn: () => {
      const code = country === 'OUTRO' ? other.trim().toUpperCase() : country
      if (!/^[A-Z]{2}$/.test(code)) throw new Error('Informe o código do país com 2 letras (ex.: AR).')
      if (code === 'BR') throw new Error('Para destinos no Brasil, use a cotação acima.')
      const w = parseBr(weight)
      if (!w || !(w > 0)) throw new Error('Informe o peso em kg.')
      const dim = (x: string) => {
        const n = parseBr(x)
        return n && n > 0 ? n : null
      }
      return api.post<InternationalResult>('/fretes/cotacao/internacional', { unitId: unit, countryCode: code, postalCode: postalCode.trim(), cityName: city.trim(), weight: w, length: dim(length), width: dim(width), height: dim(height), cargoValue })
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  if (!status.data?.dhl) return null
  const submit = (e: FormEvent) => {
    e.preventDefault()
    run.mutate()
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Cotação internacional (DHL Express)</CardTitle>
        <CardDescription>Envio de mercadoria para fora do Brasil, saindo do CEP de expedição da filial.</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className="space-y-4">
          <div className="grid gap-4 md:grid-cols-4">
            <div className="space-y-1.5">
              <Label htmlFor="int-unit">Filial de origem</Label>
              <select id="int-unit" className="h-9 w-full rounded-md border bg-transparent px-2" value={unit} onChange={(e) => setUnitId(e.target.value)}>
                {units.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="int-pais">País de destino</Label>
              <select id="int-pais" className="h-9 w-full rounded-md border bg-transparent px-2" value={country} onChange={(e) => setCountry(e.target.value)}>
                {COUNTRIES.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.name}
                  </option>
                ))}
                <option value="OUTRO">Outro</option>
              </select>
            </div>
            {country === 'OUTRO' && (
              <div className="space-y-1.5">
                <Label htmlFor="int-codigo">Código do país (2 letras)</Label>
                <Input id="int-codigo" maxLength={2} placeholder="Ex.: EC" value={other} onChange={(e) => setOther(e.target.value.replace(/[^a-z]/gi, '').toUpperCase())} />
              </div>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="int-cidade">Cidade de destino</Label>
              <Input id="int-cidade" value={city} onChange={(e) => setCity(e.target.value)} required />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="int-cep">Código postal</Label>
              <Input id="int-cep" placeholder="Se o país usar" value={postalCode} onChange={(e) => setPostalCode(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="int-peso">Peso (kg)</Label>
              <Input id="int-peso" inputMode="decimal" value={weight} onChange={(e) => setWeight(e.target.value)} required />
            </div>
            <div className="space-y-1.5">
              <Label>Medidas (cm): comprimento × largura × altura</Label>
              <div className="flex gap-1">
                <Input aria-label="Comprimento (cm)" inputMode="decimal" value={length} onChange={(e) => setLength(e.target.value)} />
                <Input aria-label="Largura (cm)" inputMode="decimal" value={width} onChange={(e) => setWidth(e.target.value)} />
                <Input aria-label="Altura (cm)" inputMode="decimal" value={height} onChange={(e) => setHeight(e.target.value)} />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="int-valor">Valor declarado (R$)</Label>
              <MoneyInput id="int-valor" value={cargoValue} onChange={setCargoValue} />
            </div>
          </div>
          <div className="flex justify-end">
            <Button type="submit" disabled={run.isPending || !unit}>
              {run.isPending ? <Loader2Icon className="animate-spin" aria-hidden /> : <CalculatorIcon aria-hidden />} Cotar na DHL
            </Button>
          </div>
        </form>
        {run.data && (
          <div className="mt-4 space-y-2">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Serviço</TableHead>
                  <TableHead className="text-right">Valor</TableHead>
                  <TableHead className="text-right">Prazo</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {run.data.quotes.map((q, i) => (
                  <TableRow key={`${q.serviceId}-${i}`}>
                    <TableCell>{q.service || 'DHL Express'}</TableCell>
                    {q.error ? (
                      <TableCell colSpan={2} className="text-right text-destructive">
                        {q.error}
                      </TableCell>
                    ) : (
                      <>
                        <TableCell className="text-right tabular-nums">{q.price !== null ? (/\([A-Z]{3}\)$/.test(q.service) ? fmtNum(q.price, 2) : money(q.price)) : '—'}</TableCell>
                        <TableCell className="text-right tabular-nums">{q.deadlineDays !== null ? `${q.deadlineDays} ${q.deadlineDays === 1 ? 'dia' : 'dias'}` : '—'}</TableCell>
                      </>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <p className="text-xs text-muted-foreground">Valores informados pela DHL na hora; podem não incluir impostos e taxas de importação do destino.</p>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

function exportCsv(q: Quote) {
  const n = (v: number | null | undefined) => (v === null || v === undefined ? '' : String(v).replace('.', ','))
  const esc = (s: string | null | undefined) => (s ? (/[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s) : '')
  const lines = [['Transportadora', 'Tabela', 'Versão', 'Situação', 'Total', 'Frete peso', 'Demais componentes', 'ICMS', 'Prazo (dias úteis)', 'Entrega prevista', 'Peso taxado', 'Validade da tabela', 'Motivo'].join(';')]
  for (const r of q.results) {
    const fp = r.components.find((c) => c.code === 'FRETE_PESO')?.value ?? null
    const others = r.components.filter((c) => c.code !== 'FRETE_PESO').reduce((s, c) => s + c.value, 0)
    lines.push([esc(r.carrierName), esc(r.tableName), r.versionNumber ?? '', RESULT_STATUS[r.status].label, n(r.total), n(fp), n(r.total === null ? null : Math.round(others * 100) / 100), n(r.icms?.value), r.deadlineDays ?? '', r.deliveryDate ? dayBr(r.deliveryDate) : '', n(r.weights?.taxed), r.validUntil ? dayBr(r.validUntil) : '', esc(r.reason)].join(';'))
  }
  const blob = new Blob([`﻿${lines.join('\r\n')}\r\n`], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  Object.assign(document.createElement('a'), { href: url, download: `cotacao-frete-${q.code}.csv` }).click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

/** Situações que ficam escondidas no resultado (aparecem em "Mostrar ..."): não atendem este envio. */
/** Na lista ficam só as cotações que atendem (calculadas); erro, sem cobertura, não se aplica, fora da faixa, restrição,
 * tabela vencida e sem tabela vão para o grupo das ocultas. */
const isHidden = (r: { status: string; total: number | null }) => r.status !== 'OK' || r.total === null

/** Resultado da cotação: comparativo, composição do preço e escolha da transportadora. Usado na tela nova e no histórico. */
const VIEW_KEY = 'fretes.cotacao.visao'

const r2 = (v: number) => Math.round(v * 100) / 100
/** Campanha de reajuste (acréscimo na tabela). Cotações antigas não guardam o tipo: vale o texto. */
const isSurcharge = (c: QuoteResult['campaign']) => !!c && (c.mode === 'ACRESCIMO' || /^acr[eé]scimo/i.test(c.label))

/** Compra: o custo real é a tabela + o reajuste da transportadora (quando há); sem repasse ao cliente. */
const purchaseCost = (r: QuoteResult) => (r.total !== null && r.campaign && isSurcharge(r.campaign) ? r.campaign.customerPrice : r.total)

/**
 * Quanto cobrar do cliente: o frete (com o reajuste da tabela, quando há) + o % do vendedor da poupança de frete.
 * Promoções (desconto, % da nota, grátis) mostram o preço da campanha.
 */
const MODAL_ICON = { AEREO: PlaneIcon, AQUAVIARIO: ShipIcon, FERROVIARIO: TrainFrontIcon, RODOVIARIO: TruckIcon } as const

/** Modal do envio (caminhão, avião, navio ou trem), no quadro do frete da transportadora. */
function ModalTag({ r }: { r: QuoteResult }) {
  const m = modalOf(r)
  const Icon = MODAL_ICON[m]
  return (
    <p className="mt-0.5 flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
      <Icon className="size-3.5" aria-hidden /> {MODAL_LABEL[m]}
    </p>
  )
}

function ChargeHint({ r, wallet, compact = false, purchase = false }: { r: QuoteResult; wallet: { name: string; pct: number } | null; compact?: boolean; purchase?: boolean }) {
  if (r.total === null) return null
  const c = r.campaign
  // Compra: só o reajuste da tabela conta (promoções e repasse são do cliente da venda).
  if (purchase && (!c || !isSurcharge(c))) return null
  const box = (tone: 'sky' | 'amber', title: string, children: ReactNode) =>
    compact ? (
      <span className={cn('block text-[11px] font-normal', tone === 'sky' ? 'text-sky-700 dark:text-sky-300' : 'text-amber-700 dark:text-amber-300')} title={title}>
        {children}
      </span>
    ) : (
      <p className={cn('mt-2 rounded-md px-2 py-1 text-xs', tone === 'sky' ? 'bg-sky-500/10 text-sky-800 dark:text-sky-200' : 'bg-amber-500/10 text-amber-800 dark:text-amber-200')} title={title}>
        {children}
      </p>
    )
  if (c && !isSurcharge(c))
    return box(
      'amber',
      `Campanha: ${c.name} (${c.label})`,
      <>
        Cobrar do cliente <strong>{c.customerPrice === 0 ? 'frete grátis' : money(c.customerPrice)}</strong> · {c.name}
        {c.discount > 0 && <span className="block">A empresa paga a diferença: {money(c.discount)}</span>}
      </>,
    )
  const base = c ? c.customerPrice : r.total
  if (!wallet && !c) return null
  const surcharge = c ? r2(c.customerPrice - r.total) : 0
  const surchargePct = c && r.total > 0 ? r2((surcharge / r.total) * 100) : 0
  const charge = wallet ? r2(base * (1 + wallet.pct / 100)) : base
  const sellerValue = r2(charge - base)
  const title = [c ? `Reajuste da tabela: ${c.name} (${c.label}).` : null, wallet ? `Poupança de frete: ${wallet.name}. O que a nota cobrar acima de ${money(charge)} vira saldo do vendedor; abaixo, desconta.` : null].filter(Boolean).join(' ')
  const line = (label: string, value: string, strong = false) => (
    <span className={cn('flex justify-between gap-3', strong && 'mt-0.5 border-t border-current/20 pt-0.5 font-semibold')}>
      <span>{label}</span>
      <span className="tabular-nums">{value}</span>
    </span>
  )
  return box(
    'sky',
    title,
    <>
      {line('Frete', money(r.total))}
      {c && line(`Reajuste tabela (${fmtNum(surchargePct)}%)`, `+ ${money(surcharge)}`)}
      {wallet && line(`Repasse ao cliente – vendedor (${fmtNum(wallet.pct)}%)`, `+ ${money(sellerValue)}`)}
      {line(purchase ? 'Frete com reajuste' : 'Total a cobrar do cliente', money(charge), true)}
    </>,
  )
}

/**
 * Prazo real das últimas entregas (rastreio): "média de 12 entregas" quando o prazo veio delas; ao lado do prazo da
 * tabela, "real ~5 d" (em vermelho quando passa do prazo da tabela).
 */
function LearnedHint({ r }: { r: QuoteResult }) {
  const l = r.learned
  if (!l) return null
  const where = l.scope === 'CIDADE' ? 'para a cidade' : 'para o estado'
  const title = `Mediana dos dias úteis da coleta até a entrega nas últimas ${l.count} entregas desta transportadora ${where} (rastreio).`
  if (r.deadlineLearned)
    return (
      <span className="block text-[11px] font-normal text-muted-foreground" title={title}>
        real: {l.count} entrega(s)
      </span>
    )
  const late = r.deadlineDays !== null && l.days > r.deadlineDays
  return (
    <span className={cn('block text-[11px] font-normal', late ? 'text-destructive' : 'text-muted-foreground')} title={title}>
      real ~{l.days} d ({l.count})
    </span>
  )
}

export function QuoteView({ quote, onChange }: { quote: Quote; onChange: (q: Quote) => void }) {
  const [sort, setSort] = useState<'preco' | 'prazo' | 'equilibrio'>('preco')
  const [open, setOpen] = useState<string | null>(null)
  const [choosing, setChoosing] = useState<QuoteResult | null>(null)
  const [showAll, setShowAll] = useState(false)
  const checked = useCheckedTables()
  /** Cartões (padrão) ou tabela; lembra a escolha neste navegador. */
  const [view, setViewState] = useState<'cartoes' | 'tabela'>(() => {
    try {
      return localStorage.getItem(VIEW_KEY) === 'tabela' ? 'tabela' : 'cartoes'
    } catch {
      return 'cartoes'
    }
  })
  const setView = (v: 'cartoes' | 'tabela') => {
    setViewState(v)
    try {
      localStorage.setItem(VIEW_KEY, v)
    } catch {
      /* navegador sem armazenamento: vale só nesta tela */
    }
  }
  /** Transportadoras com todas as tabelas abertas (normalmente aparece só a melhor de cada uma). */
  const [moreOf, setMoreOf] = useState<Set<string>>(() => new Set())
  const ok = quote.results.filter((r) => r.status === 'OK')
  // Valor que conta para comparar: na compra, já com o reajuste da tabela; na venda, o frete da tabela.
  // Compra e transferência entre filiais: sem cliente; vale o frete com o reajuste da tabela.
  const purchase = quote.operation === 'COMPRA' || quote.operation === 'TRANSFERENCIA'
  const costOf = (r: QuoteResult) => (purchase ? purchaseCost(r) : r.total)
  // Poupança de frete dos vendedores: o vendedor cobra do cliente a cotação + o acréscimo da campanha vigente.
  const wallet = useQuery({ queryKey: ['fretes', 'poupanca', 'vigente'], queryFn: () => api.get<{ id: string; name: string; pct: number; end: string } | null>('/fretes/poupanca/vigente'), staleTime: 300_000, retry: false })
  /**
   * Equilíbrio preço × prazo: média do preço e do prazo, cada um de 0 (o melhor da cotação) a 1 (o pior). Sem prazo
   * informado conta como o pior prazo. Menor nota = melhor equilíbrio.
   */
  const balance = useMemo(() => {
    const m = new Map<QuoteResult, number>()
    const priced = quote.results.filter((r) => r.status === 'OK' && r.total !== null)
    if (!priced.length) return m
    const prices = priced.map((r) => (purchase ? purchaseCost(r) : r.total)!)
    const days = priced.filter((r) => r.deadlineDays !== null).map((r) => r.deadlineDays!)
    const [pMin, pMax] = [Math.min(...prices), Math.max(...prices)]
    const [dMin, dMax] = days.length ? [Math.min(...days), Math.max(...days)] : [0, 0]
    for (const r of priced) {
      const p = pMax > pMin ? ((purchase ? purchaseCost(r) : r.total)! - pMin) / (pMax - pMin) : 0
      const d = r.deadlineDays === null ? 1 : dMax > dMin ? (r.deadlineDays - dMin) / (dMax - dMin) : 0
      m.set(r, (p + d) / 2)
    }
    return m
  }, [quote.results, purchase])
  const bestBalance = balance.size ? [...balance.entries()].sort((a, b) => a[1] - b[1] || (costOf(a[0]) ?? 0) - (costOf(b[0]) ?? 0))[0]![0] : null
  const cheapest = ok.length ? Math.min(...ok.map((r) => costOf(r)!)) : null
  const fastest = ok.filter((r) => r.deadlineDays !== null).length ? Math.min(...ok.filter((r) => r.deadlineDays !== null).map((r) => r.deadlineDays!)) : null
  const { rows, extra } = useMemo(() => {
    const list = showAll ? quote.results : quote.results.filter((r) => !isHidden(r) || (!!quote.selectedTableId && r.tableId === quote.selectedTableId))
    const sorted = [...list].sort((a, b) => {
      if ((a.status === 'OK') !== (b.status === 'OK')) return a.status === 'OK' ? -1 : 1
      const ca = (purchase ? purchaseCost(a) : a.total) ?? Infinity
      const cb = (purchase ? purchaseCost(b) : b.total) ?? Infinity
      if (sort === 'equilibrio') return (balance.get(a) ?? 2) - (balance.get(b) ?? 2) || ca - cb
      if (sort === 'prazo') return (a.deadlineDays ?? 999) - (b.deadlineDays ?? 999) || ca - cb
      return ca - cb || (a.deadlineDays ?? 999) - (b.deadlineDays ?? 999)
    })
    // Uma linha por transportadora: a melhor (ou a escolhida); as outras tabelas dela ficam recolhidas.
    const out: QuoteResult[] = []
    const extra = new Map<string, number>()
    const shown = new Set<string>()
    for (const r of sorted) {
      if (!r.tableId || showAll || moreOf.has(r.carrierId)) {
        out.push(r)
        continue
      }
      if (shown.has(r.carrierId)) {
        extra.set(r.carrierId, (extra.get(r.carrierId) ?? 0) + 1)
        continue
      }
      shown.add(r.carrierId)
      const chosen = sorted.find((x) => x.carrierId === r.carrierId && x.tableId && x.tableId === quote.selectedTableId)
      out.push(chosen ?? r)
    }
    return { rows: out, extra }
  }, [quote.results, quote.selectedTableId, sort, showAll, moreOf, balance])
  const firstOf = new Set<string>()
  const toggleMore = (carrierId: string) =>
    setMoreOf((m) => {
      const n = new Set(m)
      if (n.has(carrierId)) n.delete(carrierId)
      else n.add(carrierId)
      return n
    })
  const hidden = quote.results.filter((r) => isHidden(r)).length
  const key = (r: QuoteResult) => r.tableId ?? `${r.online ?? ''}|${r.carrierId}|${r.quoteName}`

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
        <div>
          <CardTitle className="text-base">
            Cotação nº {quote.code} · {formatCep(quote.originZip)} → {formatCep(quote.destZip)} {quote.destCity ? `(${quote.destCity}/${quote.destUf ?? '—'})` : ''}
            {(quote.operation === 'COMPRA' || quote.operation === 'TRANSFERENCIA') && (
              <Badge variant="outline" className="ml-2 align-middle">
                {quote.operation === 'COMPRA' ? 'Compra' : 'Transferência'}
              </Badge>
            )}
          </CardTitle>
          <CardDescription>
            {money(quote.cargoValue)} · peso real {fmtNum(quote.realWeight)} kg · {fmtNum(quote.cubicMeters, 4)} m³ · {quote.personType === 'PF' ? 'pessoa física' : 'pessoa jurídica'} · {dateTime(quote.createdAt)} por {quote.createdByName}{quote.sellerName ? ` · vendedor ${quote.sellerName}` : ''}
          </CardDescription>
          <QuotedItems quote={quote} />
          {quote.expiredAllowedReason && <p className="mt-1 text-xs text-destructive">Tabela vencida liberada: {quote.expiredAllowedReason}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <Badge variant="outline" className={QUOTE_STATUS[quote.status].className}>
            {QUOTE_STATUS[quote.status].label}
          </Badge>
          <ToggleGroup type="single" variant="outline" size="sm" value={view} onValueChange={(v) => v && setView(v as 'cartoes' | 'tabela')} aria-label="Forma de mostrar">
            <ToggleGroupItem value="cartoes" aria-label="Cartões" title="Cartões">
              <LayoutGridIcon aria-hidden />
            </ToggleGroupItem>
            <ToggleGroupItem value="tabela" aria-label="Tabela" title="Tabela">
              <ListIcon aria-hidden />
            </ToggleGroupItem>
          </ToggleGroup>
          <ToggleGroup type="single" variant="outline" size="sm" value={sort} onValueChange={(v) => v && setSort(v as 'preco' | 'prazo' | 'equilibrio')}>
            <ToggleGroupItem value="preco">Menor preço</ToggleGroupItem>
            <ToggleGroupItem value="prazo">Menor prazo</ToggleGroupItem>
            <ToggleGroupItem value="equilibrio" title="Média entre preço e prazo: a opção que equilibra os dois">
              Equilíbrio
            </ToggleGroupItem>
          </ToggleGroup>
          <Can module="fretes_cotacao" action="export">
            <Button size="sm" variant="outline" onClick={() => exportCsv(quote)}>
              <DownloadIcon aria-hidden /> Exportar
            </Button>
          </Can>
          <PrintQuoteButton id={quote.id} size="sm" />
        </div>
      </CardHeader>
      <CardContent>
        {!ok.length && <p className="mb-3 rounded-md border border-amber-500/40 bg-amber-500/5 p-3 text-sm">Nenhuma transportadora calculou para este destino. Veja os motivos abaixo (sem cobertura, restrição, tabela vencida ou sem tabela).</p>}
        {view === 'cartoes' ? (
          <div className="grid gap-3 md:grid-cols-2 2xl:grid-cols-3">
            {rows.map((r) => {
              const isOpen = open === key(r)
              const selected = !!quote.selectedTableId && quote.selectedTableId === r.tableId
              const first = !!r.tableId && !firstOf.has(r.carrierId)
              if (r.tableId) firstOf.add(r.carrierId)
              const others = extra.get(r.carrierId) ?? 0
              const isOk = r.status === 'OK' && r.total !== null
              const isCheapest = isOk && costOf(r) === cheapest
              const isFastest = isOk && r.deadlineDays !== null && r.deadlineDays === fastest
              const isBalance = isOk && bestBalance === r && ok.length > 1
              const pickup = r.pickups?.[0]
              return (
                <div
                  key={key(r)}
                  className={cn(
                    'flex flex-col rounded-xl border bg-card p-4 shadow-xs transition-colors',
                    selected ? 'border-[#006300] ring-1 ring-[#006300]/40' : isCheapest ? 'border-[#006300]/50' : '',
                    !isOk && 'bg-muted/30',
                  )}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="flex items-center gap-1.5 truncate font-semibold" title={r.quoteName}>
                        <TruckIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                        {r.quoteName}
                      </p>
                      <p className="truncate text-xs text-muted-foreground" title={r.tableName ?? undefined}>
                        {r.tableName ?? (r.online ? 'Consulta online' : '—')}
                        {r.versionNumber ? ` · v${r.versionNumber}` : ''}
                        {r.validUntil ? ` · vale até ${dayBr(r.validUntil)}` : ''}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center justify-end gap-1">
                      {r.online && <OnlineBadge />}
                      {r.status === 'OK' && <CheckedTableBadge tableId={r.tableId} map={checked.data} />}
                      {selected && (
                        <Badge className="bg-[#006300] text-white hover:bg-[#006300]">
                          <CheckCircle2Icon aria-hidden /> Escolhida
                        </Badge>
                      )}
                      {isCheapest && <Badge className="bg-[#006300]/10 text-[#006300] hover:bg-[#006300]/10 dark:text-[#0ca30c]">Mais barato</Badge>}
                      {isFastest && <Badge className="bg-sky-500/10 text-sky-700 hover:bg-sky-500/10 dark:text-sky-300">Mais rápido</Badge>}
                      {isBalance && <Badge className="bg-violet-500/10 text-violet-700 hover:bg-violet-500/10 dark:text-violet-300">Melhor equilíbrio</Badge>}
                      {!isOk && (
                        <Badge variant="outline" className={RESULT_STATUS[r.status].className}>
                          {r.online && r.status === 'ERRO' ? 'Erro na consulta' : RESULT_STATUS[r.status].label}
                        </Badge>
                      )}
                    </div>
                  </div>
                  <CityInfoNote info={r.cityInfo} />

                  {isOk ? (
                    <>
                      {(() => {
                        // Venda: o frete da transportadora e o valor a cobrar do cliente lado a lado, o valor a cobrar em destaque.
                        // Compra: o frete da tabela e o frete com o reajuste da transportadora (sem repasse ao cliente).
                        const charge = purchase ? purchaseCost(r) : customerCharge(r, wallet.data ?? null)
                        const pct = quote.cargoValue > 0 ? `${pctOf(r.total!, quote.cargoValue)} da mercadoria` : null
                        if (charge === null || Math.abs(charge - (r.total ?? 0)) < 0.01)
                          return (
                            <div className="mt-3 flex flex-wrap items-end justify-between gap-2">
                              <div>
                                <p className="text-xs text-muted-foreground">Total do frete</p>
                                <ModalTag r={r} />
                                <p className="text-2xl font-bold tabular-nums">{money(r.total)}</p>
                              </div>
                              {pct && <p className="text-xs text-muted-foreground">{pct.replace('da mercadoria', 'sobre a mercadoria')}</p>}
                            </div>
                          )
                        return (
                          <div className="mt-3 grid grid-cols-2 gap-2">
                            <div className="rounded-lg bg-muted/50 px-3 py-2">
                              <p className="text-xs text-muted-foreground">{purchase ? 'Frete da tabela' : 'Frete da transportadora'}</p>
                              <ModalTag r={r} />
                              <p className="text-lg font-bold tabular-nums">{money(r.total)}</p>
                              {pct && <p className="text-[11px] text-muted-foreground">{pct}</p>}
                            </div>
                            <div className="rounded-lg border border-[#006300]/40 bg-[#006300]/10 px-3 py-2">
                              <p className="text-xs font-semibold text-[#006300] dark:text-[#4ade80]">{purchase ? 'Frete com reajuste' : 'Cobrar do cliente'}</p>
                              <p className="text-2xl font-extrabold tabular-nums text-[#006300] dark:text-[#4ade80]">{charge === 0 ? 'Grátis' : money(charge)}</p>
                            </div>
                          </div>
                        )
                      })()}
                      <div className="mt-3 grid grid-cols-3 gap-2 rounded-lg bg-muted/50 p-2 text-center">
                        <div>
                          <p className="text-[11px] text-muted-foreground">Prazo</p>
                          <p className="text-sm font-semibold">{r.deadlineDays === null ? '—' : `${r.deadlineDays} ${r.deadlineDays === 1 ? 'dia útil' : 'dias úteis'}`}</p>
                          <LearnedHint r={r} />
                        </div>
                        <div>
                          <p className="text-[11px] text-muted-foreground">Entrega estimada</p>
                          <p className="text-sm font-semibold">{r.deliveryDate ? dayBr(r.deliveryDate) : '—'}</p>
                        </div>
                        <div>
                          <p className="text-[11px] text-muted-foreground">{r.pickupMode === 'DESPACHO' ? 'Despacho' : 'Coleta'}</p>
                          <p className="text-sm font-semibold" title={pickup?.note ?? undefined}>
                            {pickup ? pickup.pickup : r.pickupMode === 'DESPACHO' ? 'Levar à transp.' : r.pickupMode ? 'Na empresa' : '—'}
                          </p>
                        </div>
                      </div>
                      {pickup && <p className="mt-1.5 text-[11px] font-medium text-amber-800 dark:text-amber-300">Pedido até {pickup.cutoff} para sair na coleta de {pickup.pickup}</p>}
                      {r.dropOff && (
                        <p className="mt-1 text-[11px] text-muted-foreground">
                          Inclui {money(r.dropOff.cost)} para levar até a transportadora{r.dropOff.provider ? ` (${r.dropOff.provider})` : ''}
                        </p>
                      )}
                      <ChargeHint r={r} wallet={purchase ? null : (wallet.data ?? null)} purchase={purchase} />
                      {r.warnings.length > 0 && <p className="mt-1 text-[11px] text-amber-700 dark:text-amber-300">{r.warnings.length} aviso(s): veja os detalhes</p>}
                    </>
                  ) : (
                    <p className="mt-3 text-sm text-muted-foreground">{r.reason ?? 'Não calculou para este destino.'}</p>
                  )}

                  <div className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-3 print:hidden">
                    <div className="flex flex-col items-start">
                      {(r.components.length > 0 || !!r.reason) && (
                        <button type="button" className="inline-flex items-center gap-1 text-sm text-muted-foreground underline-offset-2 hover:underline" onClick={() => setOpen(isOpen ? null : key(r))}>
                          {isOpen ? <ChevronDownIcon className="size-4" aria-hidden /> : <ChevronRightIcon className="size-4" aria-hidden />}
                          {isOpen ? 'Esconder detalhes' : 'Ver detalhes'}
                        </button>
                      )}
                      {first && !showAll && (others > 0 || moreOf.has(r.carrierId)) && (
                        <button type="button" className="text-xs text-muted-foreground underline-offset-2 hover:underline" onClick={() => toggleMore(r.carrierId)}>
                          {moreOf.has(r.carrierId) ? 'Mostrar só a melhor' : `+${others} ${others === 1 ? 'outra tabela' : 'outras tabelas'}`}
                        </button>
                      )}
                    </div>
                    {r.status === 'OK' && r.tableId && quote.status !== 'CANCELADA' && !selected && (
                      <Can module="fretes_cotacao" action="edit">
                        <Button size="sm" variant={isCheapest ? 'default' : 'outline'} onClick={() => setChoosing(r)}>
                          Selecionar
                        </Button>
                      </Can>
                    )}
                  </div>
                  {isOpen && (
                    <div className="mt-3 border-t pt-3">
                      <ResultDetail r={r} />
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        ) : (
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-8" />
                <TableHead>Transportadora</TableHead>
                <TableHead className="text-right">Total</TableHead>
                <TableHead className="hidden text-right md:table-cell">Frete peso</TableHead>
                <TableHead className="hidden text-right md:table-cell">Taxas</TableHead>
                <TableHead className="hidden text-right lg:table-cell">ICMS</TableHead>
                <TableHead>Prazo</TableHead>
                <TableHead className="hidden lg:table-cell">Peso taxado</TableHead>
                <TableHead>Situação</TableHead>
                <TableHead className="print:hidden" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => {
                const isOpen = open === key(r)
                const fp = r.components.find((c) => c.code === 'FRETE_PESO')?.value ?? null
                const taxes = r.components.filter((c) => c.code !== 'FRETE_PESO' && !c.skipped).reduce((s, c) => s + c.value, 0)
                const selected = quote.selectedTableId && quote.selectedTableId === r.tableId
                const first = !!r.tableId && !firstOf.has(r.carrierId)
                if (r.tableId) firstOf.add(r.carrierId)
                const others = extra.get(r.carrierId) ?? 0
                return (
                  <Fragment key={key(r)}>
                    <TableRow className={cn(selected && 'bg-[#006300]/5')}>
                      <TableCell>
                        <Button size="icon" variant="ghost" className="size-7" aria-label={isOpen ? 'Fechar detalhes' : 'Ver composição'} onClick={() => setOpen(isOpen ? null : key(r))} disabled={!r.components.length && !r.reason}>
                          {isOpen ? <ChevronDownIcon aria-hidden /> : <ChevronRightIcon aria-hidden />}
                        </Button>
                      </TableCell>
                      <TableCell>
                        <p className="font-medium">
                          {r.quoteName} {selected && <CheckCircle2Icon className="inline size-4 text-[#006300]" aria-label="Escolhida" />} {r.online && <OnlineBadge />} {r.status === 'OK' && <CheckedTableBadge tableId={r.tableId} map={checked.data} />}
                        </p>
                        {r.pickupMode && (
                          <p className={cn('text-[11px] font-medium', r.pickupMode === 'DESPACHO' ? 'text-amber-800 dark:text-amber-300' : 'text-sky-700 dark:text-sky-300')}>
                            {r.pickupMode === 'DESPACHO' ? 'Despacho: levar até a transportadora' : 'Coleta na empresa'}
                            {r.dropOff ? ` · inclui ${money(r.dropOff.cost)} para levar${r.dropOff.provider ? ` (${r.dropOff.provider})` : ''}` : r.pickupMode === 'DESPACHO' ? ' · sem custo' : ''}
                          </p>
                        )}
                        <p className="text-xs text-muted-foreground">
                          {r.tableName ?? '—'}
                          {r.versionNumber ? ` · v${r.versionNumber}` : ''}
                          {r.validUntil ? ` · vale até ${dayBr(r.validUntil)}` : ''}
                        </p>
                        <CityInfoNote info={r.cityInfo} compact />
                        {first && !showAll && (others > 0 || moreOf.has(r.carrierId)) && (
                          <button type="button" className="text-xs text-muted-foreground underline-offset-2 hover:underline print:hidden" onClick={() => toggleMore(r.carrierId)}>
                            {moreOf.has(r.carrierId) ? 'Mostrar só a melhor desta transportadora' : `+${others} ${others === 1 ? 'outra tabela' : 'outras tabelas'} desta transportadora`}
                          </button>
                        )}
                      </TableCell>
                      <TableCell className="text-right font-semibold tabular-nums">
                        {money(costOf(r))}
                        {r.total !== null && costOf(r) === cheapest && <span className="block text-[11px] font-normal text-[#006300] dark:text-[#0ca30c]">menor preço</span>}
                        {bestBalance === r && ok.length > 1 && <span className="block text-[11px] font-normal text-violet-700 dark:text-violet-300">melhor equilíbrio</span>}
                        <ChargeHint r={r} wallet={purchase ? null : (wallet.data ?? null)} purchase={purchase} compact />
                      </TableCell>
                      <TableCell className="hidden text-right tabular-nums md:table-cell">{money(fp)}</TableCell>
                      <TableCell className="hidden text-right tabular-nums md:table-cell">{r.total === null ? '—' : money(taxes)}</TableCell>
                      <TableCell className="hidden text-right tabular-nums lg:table-cell">{r.icms ? money(r.icms.value) : '—'}</TableCell>
                      <TableCell>
                        {r.deadlineDays === null ? '—' : `${r.deadlineDays} dia(s) úteis`}
                        <LearnedHint r={r} />
                        {r.deliveryDate && <span className="block text-xs text-muted-foreground">{dayBr(r.deliveryDate)}</span>}
                        {r.deadlineDays !== null && r.deadlineDays === fastest && r.status === 'OK' && <span className="block text-[11px] text-sky-700 dark:text-sky-300">menor prazo</span>}
                        {r.pickups?.map((p) => (
                          <span key={p.pickup} className="block text-[11px] font-medium text-amber-800 dark:text-amber-300" title={p.note ?? undefined}>
                            Pedido até {p.cutoff} · coleta {p.pickup}
                          </span>
                        ))}
                      </TableCell>
                      <TableCell className="hidden tabular-nums lg:table-cell">{r.weights ? `${fmtNum(r.weights.taxed)} kg` : '—'}</TableCell>
                      <TableCell>
                        <Badge variant="outline" className={RESULT_STATUS[r.status].className}>
                          {r.online && r.status === 'ERRO' ? 'Erro na consulta' : RESULT_STATUS[r.status].label}
                        </Badge>
                        {r.warnings.length > 0 && <span className="block text-[11px] text-amber-700 dark:text-amber-300">{r.warnings.length} aviso(s)</span>}
                      </TableCell>
                      <TableCell className="text-right print:hidden">
                        {r.status === 'OK' && r.tableId && quote.status !== 'CANCELADA' && !selected && (
                          <Can module="fretes_cotacao" action="edit">
                            <Button size="sm" variant="outline" onClick={() => setChoosing(r)}>
                              <TruckIcon aria-hidden /> Escolher
                            </Button>
                          </Can>
                        )}
                      </TableCell>
                    </TableRow>
                    {isOpen && (
                      <TableRow className="bg-muted/30 hover:bg-muted/30">
                        <TableCell />
                        <TableCell colSpan={9} className="whitespace-normal">
                          <ResultDetail r={r} />
                        </TableCell>
                      </TableRow>
                    )}
                  </Fragment>
                )
              })}
            </TableBody>
          </Table>
        </div>
        )}
        {hidden > 0 && (
          <button type="button" className="mt-3 w-full rounded-lg border border-dashed p-2.5 text-sm text-muted-foreground hover:bg-muted/50 print:hidden" onClick={() => setShowAll((v) => !v)}>
            {showAll ? `Esconder as ${hidden} cotações que não atendem` : `+ ${hidden} ${hidden === 1 ? 'cotação que não atende' : 'cotações que não atendem'} (erro na consulta, sem cobertura, não se aplica, restrição ou sem tabela) · clique para ver`}
          </button>
        )}
        {quote.selectionNote && <p className="mt-3 text-sm">Motivo da escolha: {quote.selectionNote}</p>}
      </CardContent>
      {choosing && <ChooseDialog quote={quote} r={choosing} cheapest={cheapest} onClose={() => setChoosing(null)} onDone={onChange} />}
    </Card>
  )
}

function ChooseDialog({ quote, r, cheapest, onClose, onDone }: { quote: Quote; r: QuoteResult; cheapest: number | null; onClose: () => void; onDone: (q: Quote) => void }) {
  const qc = useQueryClient()
  const [note, setNote] = useState('')
  const cost = quote.operation === 'COMPRA' || quote.operation === 'TRANSFERENCIA' ? purchaseCost(r) : r.total
  const notCheapest = cheapest !== null && cost !== null && cost > cheapest + 0.004
  const m = useMutation({
    mutationFn: () => api.post<Quote>(`/fretes/cotacoes/${quote.id}/escolher`, { tableId: r.tableId, note: note || null }),
    onSuccess: (q) => {
      toast.success(`${r.carrierName} escolhida para a cotação nº ${q.code}.`)
      qc.invalidateQueries({ queryKey: ['fretes'] })
      onDone(q)
      onClose()
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Escolher {r.quoteName}</DialogTitle>
          <DialogDescription>
            {money(cost)} · {r.deadlineDays === null ? 'prazo não informado' : `${r.deadlineDays} dia(s) úteis`}
            {notCheapest && ` · ${money(cost! - cheapest!)} acima da opção mais barata`}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor="ch-note">{notCheapest ? 'Motivo da escolha (obrigatório)' : 'Observação (opcional)'}</Label>
          <Textarea id="ch-note" rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Ex.: prazo menor pedido pelo cliente; transportadora com melhor histórico neste destino." />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancelar
          </Button>
          <Button onClick={() => m.mutate()} disabled={m.isPending || (notCheapest && note.trim().length < 5)}>
            {m.isPending && <Loader2Icon className="animate-spin" aria-hidden />} Confirmar escolha
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─────────── Histórico ───────────

interface QuoteRow extends Omit<Quote, 'results'> {
  options: number
  selectedCarrierName: string | null
}

export function FretesCotacoesPage() {
  return (
    <RequirePermission module="fretes_cotacao">
      <QuoteList />
    </RequirePermission>
  )
}

function QuoteList() {
  const base = useQuoteBase()
  const active = useActiveUnit()
  const navigate = useNavigate()
  const [search, setSearch] = useState('')
  const [q, setQ] = useState('')
  const [status, setStatus] = useState('__all__')
  const [carriersSel, setCarriersSel] = useState<string[]>([])
  const [kind, setKind] = useState('__all__')
  const [sellerF, setSellerF] = useState('__all__')
  const sellersQ = useQuery({ queryKey: ['fretes', 'cotacoes', 'vendedores'], queryFn: () => api.get<{ own: boolean; mine: string | null; sellers: { id: string; name: string }[] }>('/fretes/cotacoes/vendedores'), staleTime: 300_000 })
  const [page, setPage] = useState(1)
  const params = new URLSearchParams({ pagina: String(page) })
  if (kind !== '__all__') params.set('tipo', kind)
  if (sellerF !== '__all__') params.set('vendedor', sellerF)
  if (q) params.set('busca', q)
  if (status !== '__all__') params.set('situacao', status)
  if (carriersSel.length) params.set('transportadora', carriersSel.join(','))
  if (active.unitId) params.set('filial', active.unitId)
  const list = useQuery({
    queryKey: ['fretes', 'cotacoes', params.toString()],
    queryFn: () => api.get<{ total: number; page: number; pageSize: number; items: QuoteRow[] }>(`/fretes/cotacoes?${params}`),
    placeholderData: keepPreviousData,
    enabled: !!active.ctx.data,
  })
  const { can } = useAuth()
  const editable = can('fretes_cotacao', 'edit')
  const qc = useQueryClient()
  const confirm = useConfirm()
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const cancel = useMutation({
    mutationFn: (ids: string[]) => api.post<{ cancelled: number }>('/fretes/cotacoes/cancelar', { ids }),
    onSuccess: (r) => {
      toast.success(`${r.cancelled} cotação(ões) cancelada(s).`)
      setSelected(new Set())
      void qc.invalidateQueries({ queryKey: ['fretes', 'cotacoes'] })
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  const askCancel = async (ids: string[]) => {
    if (await confirm({ title: `Cancelar ${ids.length} cotação(ões)?`, description: 'A cotação fica guardada no histórico como cancelada (não some). Pedidos já ligados a ela não mudam.', confirmLabel: 'Cancelar cotação', cancelLabel: 'Voltar' })) cancel.mutate(ids)
  }
  const openRows = (list.data?.items ?? []).filter((r) => r.status !== 'CANCELADA')
  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })
  const pages = list.data ? Math.max(1, Math.ceil(list.data.total / list.data.pageSize)) : 1
  return (
    <div className="space-y-4">
      <PageHeader
        title="Histórico de cotações"
        description="Cada cotação guarda as entradas, todas as opções calculadas e a versão de tabela usada."
        actions={
          <>
            <FilialSwitch active={active} />
            <Can module="fretes_cotacao" action="create">
              <Button asChild>
                <Link to={`${base}/cotacao`}>
                  <CalculatorIcon aria-hidden /> Nova cotação
                </Link>
              </Button>
            </Can>
          </>
        }
      />
      <form
        className="flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          setQ(search.trim())
          setPage(1)
        }}
      >
        <div className="relative min-w-60 flex-1">
          <SearchIcon className="absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input className="pl-8" placeholder="Nº, pedido, orçamento, cliente, CPF/CNPJ, cidade ou CEP" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <Select value={status} onValueChange={(v) => (setStatus(v), setPage(1))}>
          <SelectTrigger className="w-52" aria-label="Situação">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="__all__">Todas as situações</SelectItem>
            {Object.entries(QUOTE_STATUS).map(([k, v]) => (
              <SelectItem key={k} value={k}>
                {v.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={kind} onValueChange={(v) => (setKind(v), setPage(1))}>
          <SelectTrigger className="w-40" aria-label="Compra ou venda">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="__all__">Compra e venda</SelectItem>
            <SelectItem value="VENDA">Só venda</SelectItem>
            <SelectItem value="COMPRA">Só compra</SelectItem>
            <SelectItem value="TRANSFERENCIA">Só transferência</SelectItem>
          </SelectContent>
        </Select>
        {!sellersQ.data?.own && !!sellersQ.data?.sellers.length && (
          <Select value={sellerF} onValueChange={(v) => (setSellerF(v), setPage(1))}>
            <SelectTrigger className="w-52" aria-label="Vendedor">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__all__">Todos os vendedores</SelectItem>
              {sellersQ.data.sellers.map((x) => (
                <SelectItem key={x.id} value={x.id}>
                  {x.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        <CarrierPicker carriers={active.ctx.data?.carriers ?? []} value={carriersSel} onChange={(v) => (setCarriersSel(v), setPage(1))} />
        <Button type="submit" variant="outline">
          Buscar
        </Button>
      </form>
      {editable && selected.size > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/40 p-2 text-sm">
          <span className="px-1 font-medium">{selected.size} cotação(ões) marcada(s)</span>
          <Button size="sm" variant="outline" className="text-destructive" disabled={cancel.isPending} onClick={() => void askCancel([...selected])}>
            <XIcon aria-hidden /> Cancelar cotações
          </Button>
          <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setSelected(new Set())}>
            Desmarcar
          </Button>
          {cancel.isPending && <Loader2Icon className="size-4 animate-spin" aria-hidden />}
        </div>
      )}
      {list.isLoading ? (
        <TableSkeleton />
      ) : list.error ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : !list.data?.items.length ? (
        <EmptyState icon={CalculatorIcon} title="Nenhuma cotação" description="As cotações calculadas aparecem aqui." />
      ) : (
        <>
          <Table>
            <TableHeader>
              <TableRow>
                {editable && (
                  <TableHead className="w-8">
                    <Checkbox aria-label="Marcar todas desta página" checked={openRows.length > 0 && openRows.every((r) => selected.has(r.id))} onCheckedChange={(v) => setSelected(v ? new Set(openRows.map((r) => r.id)) : new Set())} />
                  </TableHead>
                )}
                <TableHead>Nº</TableHead>
                <TableHead>Data</TableHead>
                <TableHead className="hidden md:table-cell">Filial</TableHead>
                <TableHead>Destino</TableHead>
                <TableHead className="hidden lg:table-cell">Referência / cliente</TableHead>
                <TableHead className="text-right">Menor valor</TableHead>
                <TableHead>Escolha</TableHead>
                {editable && <TableHead className="w-10" />}
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.data.items.map((r) => (
                <TableRow key={r.id} className="cursor-pointer" onClick={() => navigate(`${base}/cotacoes/${r.id}`)}>
                  {editable && (
                    <TableCell onClick={(e) => e.stopPropagation()}>
                      {r.status !== 'CANCELADA' && <Checkbox aria-label={`Marcar cotação ${r.code}`} checked={selected.has(r.id)} onCheckedChange={() => toggle(r.id)} />}
                    </TableCell>
                  )}
                  <TableCell className="font-medium">
                    <Link to={`${base}/cotacoes/${r.id}`} onClick={(e) => e.stopPropagation()}>
                      {r.code}
                    </Link>
                    <span className={`block text-[10px] font-semibold uppercase ${r.operation === 'COMPRA' ? 'text-sky-600 dark:text-sky-400' : r.operation === 'TRANSFERENCIA' ? 'text-violet-600 dark:text-violet-400' : 'text-emerald-600 dark:text-emerald-400'}`}>{r.operation === 'COMPRA' ? 'Compra' : r.operation === 'TRANSFERENCIA' ? 'Transferência' : 'Venda'}</span>
                  </TableCell>
                  <TableCell className="text-sm">{dateTime(r.createdAt)}</TableCell>
                  <TableCell className="hidden text-sm md:table-cell">{r.unitName}</TableCell>
                  <TableCell className="text-sm">
                    {r.destCity ?? formatCep(r.destZip)}
                    {r.destUf ? `/${r.destUf}` : ''}
                  </TableCell>
                  <TableCell className="hidden text-sm lg:table-cell">
                    {[r.reference, r.erpDocNumber && `${r.erpDocType === 'PRE_NOTA' ? 'Pré-nota' : 'Orçamento'} ${r.erpDocNumber}`].filter(Boolean).join(' · ')}
                    {(r.customerName || r.customerDoc) && <span className="block">{[r.customerName, r.customerDoc && fmtDocBr(r.customerDoc)].filter(Boolean).join(' · ')}</span>}
                    {r.sellerName && <span className="block text-xs text-muted-foreground">Vendedor: {r.sellerName}</span>}
                    {!r.reference && !r.erpDocNumber && !r.customerName && !r.customerDoc && !r.sellerName && '—'}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {money(r.bestTotal)}
                    <span className="block text-xs text-muted-foreground">{r.options} opção(ões)</span>
                  </TableCell>
                  <TableCell>
                    <Badge variant="outline" className={QUOTE_STATUS[r.status].className}>
                      {r.status === 'SELECIONADA' ? `${r.selectedCarrierName ?? '—'} · ${money(r.selectedTotal)}` : QUOTE_STATUS[r.status].label}
                    </Badge>
                  </TableCell>
                  {editable && (
                    <TableCell onClick={(e) => e.stopPropagation()}>
                      {r.status !== 'CANCELADA' && (
                        <Button size="icon" variant="ghost" className="size-8 text-muted-foreground hover:text-destructive" aria-label={`Cancelar cotação ${r.code}`} title="Cancelar cotação" disabled={cancel.isPending} onClick={() => void askCancel([r.id])}>
                          <XIcon aria-hidden />
                        </Button>
                      )}
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <div className="flex items-center justify-between text-sm text-muted-foreground">
            <span>{list.data.total} cotação(ões)</span>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                Anterior
              </Button>
              <span className="self-center">
                {page} de {pages}
              </span>
              <Button size="sm" variant="outline" disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>
                Próxima
              </Button>
            </div>
          </div>
        </>
      )}
    </div>
  )
}

// ─────────── Detalhe ───────────

export function FretesCotacaoDetalhePage() {
  return (
    <RequirePermission module="fretes_cotacao">
      <QuoteDetail />
    </RequirePermission>
  )
}

interface Reproduction {
  code: number
  quoteDate: string
  allSame: boolean
  items: { tableId: string; carrierName: string; versionNumber: number; original: number | null; recalculated: number | null; same: boolean; reason: string | null }[]
}

function QuoteDetail() {
  const { id } = useParams()
  const qc = useQueryClient()
  const print = new URLSearchParams(window.location.search).has('imprimir')
  const q = useQuery({ queryKey: ['fretes', 'cotacao', id], queryFn: () => api.get<Quote>(`/fretes/cotacoes/${id}`) })
  const [repro, setRepro] = useState<Reproduction | null>(null)
  const [ordering, setOrdering] = useState(false)
  const reproduce = useMutation({ mutationFn: () => api.get<Reproduction>(`/fretes/cotacoes/${id}/reproduzir`), onSuccess: setRepro, onError: (e) => toast.error(errorMessage(e)) })
  const cancel = useMutation({
    mutationFn: () => api.post<Quote>(`/fretes/cotacoes/${id}/cancelar`),
    onSuccess: (d) => {
      qc.setQueryData(['fretes', 'cotacao', id], d)
      qc.invalidateQueries({ queryKey: ['fretes', 'cotacoes'] })
      toast.success('Cotação cancelada.')
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  useEffect(() => {
    if (print && q.data) setTimeout(() => window.print(), 300)
  }, [print, q.data])
  if (q.isLoading) return <TableSkeleton />
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />
  const d = q.data
  return (
    <div className="space-y-4">
      <PageHeader
        title={`Cotação de frete nº ${d.code}`}
        description={`${d.unitName ?? ''} · ${dateTime(d.createdAt)}${d.erpDocNumber ? ` · ${d.erpDocType === 'PRE_NOTA' ? 'Pré-nota' : 'Orçamento'} ${d.erpDocNumber}` : ''}${d.reference ? ` · Ref.: ${d.reference}` : ''}${d.customerName ? ` · ${d.customerName}` : ''}${d.customerDoc ? ` · ${fmtDocBr(d.customerDoc)}` : ''}`}
        actions={
          <div className="flex flex-wrap gap-2 print:hidden">
            <Button variant="outline" onClick={() => reproduce.mutate()} disabled={reproduce.isPending}>
              {reproduce.isPending ? <Loader2Icon className="animate-spin" aria-hidden /> : <RefreshCwIcon aria-hidden />} Reproduzir com as versões originais
            </Button>
            <PrintQuoteButton id={d.id} />
            {d.status === 'SELECIONADA' && (
              <Can module="fretes_pedidos" action="create">
                <Button onClick={() => setOrdering(true)}>
                  <PackageIcon aria-hidden /> Gerar pedido
                </Button>
              </Can>
            )}
            {d.status !== 'CANCELADA' && (
              <Can module="fretes_cotacao" action="edit">
                <Button variant="outline" onClick={() => cancel.mutate()} disabled={cancel.isPending}>
                  Cancelar cotação
                </Button>
              </Can>
            )}
          </div>
        }
      />
      {repro && (
        <Card className={cn(repro.allSame ? 'border-[#006300]/40' : 'border-destructive/50')}>
          <CardContent className="space-y-1 py-4 text-sm">
            <p className="font-medium">{repro.allSame ? 'Reprodução confere: os mesmos valores com as versões de tabela da época.' : 'Atenção: a reprodução deu valores diferentes. Verifique a auditoria das tabelas.'}</p>
            {repro.items.map((i) => (
              <p key={i.tableId}>
                {i.carrierName} (v{i.versionNumber}): original {money(i.original)} · recalculado {money(i.recalculated)} {i.reason ? `· ${i.reason}` : ''}
              </p>
            ))}
          </CardContent>
        </Card>
      )}
      <QuoteView quote={d} onChange={(n) => qc.setQueryData(['fretes', 'cotacao', id], n)} />
      {d.erpData?.items && d.erpData.items.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              Itens {d.erpDocType === 'PRE_NOTA' ? 'da pré-nota' : 'do orçamento'} {d.erpDocNumber} (Tcar)
            </CardTitle>
            <CardDescription>
              Peso somado pelo cadastro das peças: {fmtNum(d.erpData.weight ?? 0)} kg{d.erpData.missingWeight?.length ? ` · sem peso: ${d.erpData.missingWeight.join(', ')}` : ''}
            </CardDescription>
          </CardHeader>
          <CardContent className="text-sm">
            {d.erpData.items.map((i, k) => (
              <p key={k} className="flex justify-between gap-2 border-b py-1 last:border-0">
                <span>
                  <span className="font-mono text-xs">{i.code}</span> {i.description} × {fmtNum(i.quantity)}
                </span>
                <span className="text-right tabular-nums">
                  {money(i.total)} · {i.unitWeight === null ? 'sem peso' : `${fmtNum(i.unitWeight * i.quantity)} kg`}
                </span>
              </p>
            ))}
          </CardContent>
        </Card>
      )}
      {d.volumes.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Volumes</CardTitle>
          </CardHeader>
          <CardContent className="text-sm">
            {d.volumes.map((v, i) => (
              <p key={i}>
                {v.quantity} × {fmtNum(v.weight)} kg · {fmtNum(v.length, 1)} × {fmtNum(v.width, 1)} × {fmtNum(v.height, 1)} cm
              </p>
            ))}
          </CardContent>
        </Card>
      )}
      {d.notes && <p className="text-sm">Observações: {d.notes}</p>}
      {ordering && <OrderFromQuote quote={d} onClose={() => setOrdering(false)} />}
    </div>
  )
}

/** Gera o pedido de expedição a partir da cotação escolhida: o CT-e será comparado com este valor. */
function OrderFromQuote({ quote, onClose }: { quote: Quote; onClose: () => void }) {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [orderNumber, setOrderNumber] = useState(quote.reference ?? '')
  const [invoiceNumber, setInvoiceNumber] = useState('')
  const [invoiceKey, setInvoiceKey] = useState('')
  const m = useMutation({
    mutationFn: () => api.post<{ id: string; code: number }>(`/fretes/cotacoes/${quote.id}/pedido`, { orderNumber: orderNumber || null, invoiceNumber: invoiceNumber || null, invoiceKey: invoiceKey || null }),
    onSuccess: (s) => {
      qc.invalidateQueries({ queryKey: ['fretes', 'pedidos'] })
      toast.success(`Pedido nº ${s.code} criado.`)
      navigate(`/fretes/pedidos?busca=${s.code}`)
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Gerar pedido da cotação nº {quote.code}</DialogTitle>
          <DialogDescription>Destino, valor, peso e a opção escolhida vêm da cotação. A chave da NF-e liga o CT-e ao pedido sozinho na importação.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="op-order">Pedido</Label>
            <Input id="op-order" value={orderNumber} onChange={(e) => setOrderNumber(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="op-nf">Nota fiscal</Label>
            <Input id="op-nf" value={invoiceNumber} onChange={(e) => setInvoiceNumber(e.target.value)} />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="op-key">Chave da NF-e</Label>
            <Input id="op-key" inputMode="numeric" value={invoiceKey} onChange={(e) => setInvoiceKey(e.target.value.replace(/\D/g, '').slice(0, 44))} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancelar
          </Button>
          <Button onClick={() => m.mutate()} disabled={m.isPending || (invoiceKey.length > 0 && invoiceKey.length !== 44)}>
            {m.isPending && <Loader2Icon className="animate-spin" aria-hidden />} Gerar pedido
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

interface BatchRow {
  line: number
  reference: string | null
  destZip: string
  destCity: string | null
  destUf: string | null
  weight: number | null
  cargoValue: number | null
  options: number
  best: { carrierName: string; tableName: string | null; total: number; deadlineDays: number | null } | null
  second: { carrierName: string; total: number } | null
  error: string | null
}

/** Vários destinos de uma vez (planilha): a melhor opção de cada linha. Não grava no histórico. */
function BatchQuote({ defaultUnit, onClose }: { defaultUnit: string; onClose: () => void }) {
  const active = useActiveUnit()
  const [unitId, setUnitId] = useState(defaultUnit)
  const [file, setFile] = useState<File | null>(null)
  const m = useMutation({
    mutationFn: () => {
      const fd = new FormData()
      fd.append('arquivo', file!)
      return api.post<{ rows: BatchRow[]; total: number }>(`/fretes/cotacoes/lote/${unitId}`, fd)
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  const csv = () => {
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`
    const n = (v: number | null | undefined) => (v === null || v === undefined ? '' : v.toFixed(2).replace('.', ','))
    const lines = [
      ['Linha', 'Referência', 'CEP', 'Cidade', 'UF', 'Peso', 'Valor NF', 'Melhor transportadora', 'Tabela', 'Frete', 'Prazo (dias úteis)', 'Segunda opção', 'Frete 2ª', 'Opções', 'Observação'].map(esc).join(';'),
      ...(m.data?.rows ?? []).map((r) => [r.line, r.reference, formatCep(r.destZip), r.destCity, r.destUf, fmtNum(r.weight), n(r.cargoValue), r.best?.carrierName, r.best?.tableName, n(r.best?.total), r.best?.deadlineDays, r.second?.carrierName, n(r.second?.total), r.options, r.error].map(esc).join(';')),
    ]
    const url = URL.createObjectURL(new Blob([`\ufeff${lines.join('\r\n')}`], { type: 'text/csv;charset=utf-8' }))
    Object.assign(document.createElement('a'), { href: url, download: 'cotacao-em-lote.csv' }).click()
    URL.revokeObjectURL(url)
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>Cotação em lote</DialogTitle>
          <DialogDescription>Planilha (.xlsx ou .csv) com uma linha por destino. Colunas pelo título: CEP e Peso (obrigatórias), Valor, Cidade, UF, Tipo (PF/PJ), CPF/CNPJ e Referência. Até 300 linhas. O resultado não vai para o histórico: para escolher a transportadora de um envio, faça a cotação normal.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap gap-2">
          <Select value={unitId} onValueChange={setUnitId}>
            <SelectTrigger className="w-56" aria-label="Filial de origem">
              <SelectValue placeholder="Filial de origem" />
            </SelectTrigger>
            <SelectContent>
              {active.ctx.data?.units.filter((u) => u.active).map((u) => (
                <SelectItem key={u.id} value={u.id}>
                  {u.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Input type="file" className="w-auto flex-1" accept=".xlsx,.csv" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          <Button onClick={() => m.mutate()} disabled={!file || !unitId || m.isPending}>
            {m.isPending && <Loader2Icon className="animate-spin" aria-hidden />} Calcular
          </Button>
        </div>
        {m.data && (
          <div className="space-y-2">
            <div className="flex items-center justify-between text-sm">
              <span>
                {m.data.rows.length} linha(s) · {m.data.rows.filter((r) => r.error).length} sem opção · soma das melhores opções {money(m.data.total)}
              </span>
              <Button size="sm" variant="outline" onClick={csv}>
                <DownloadIcon aria-hidden /> CSV
              </Button>
            </div>
            <div className="max-h-96 overflow-y-auto rounded-md border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Linha</TableHead>
                    <TableHead>Destino</TableHead>
                    <TableHead className="text-right">Peso</TableHead>
                    <TableHead>Melhor opção</TableHead>
                    <TableHead className="text-right">Frete</TableHead>
                    <TableHead className="hidden md:table-cell">2ª opção</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {m.data.rows.map((r) => (
                    <TableRow key={r.line}>
                      <TableCell className="text-sm">
                        {r.line}
                        {r.reference && <span className="block text-xs text-muted-foreground">{r.reference}</span>}
                      </TableCell>
                      <TableCell className="text-sm">
                        {r.destCity ?? formatCep(r.destZip)}
                        {r.destUf ? `/${r.destUf}` : ''}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{fmtNum(r.weight)}</TableCell>
                      <TableCell className="text-sm">
                        {r.best ? (
                          <>
                            {r.best.carrierName}
                            {r.best.deadlineDays !== null && <span className="block text-xs text-muted-foreground">{r.best.deadlineDays} dia(s) úteis</span>}
                          </>
                        ) : (
                          <span className="text-destructive">{r.error}</span>
                        )}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{r.best ? money(r.best.total) : '—'}</TableCell>
                      <TableCell className="hidden text-sm md:table-cell">{r.second ? `${r.second.carrierName} · ${money(r.second.total)}` : '—'}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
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

/** Aviso da lista de cidades atendidas: destino só com retirada (onde retirar) e a observação da transportadora. */
function CityInfoNote({ info, compact }: { info?: QuoteResult['cityInfo']; compact?: boolean }) {
  if (!info) return null
  return (
    <div className={cn('rounded-md border border-amber-400/60 bg-amber-50 text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200', compact ? 'mt-1 px-2 py-1 text-[11px]' : 'mt-3 px-3 py-2 text-xs')}>
      {info.pickupOnly && (
        <p className="font-semibold">
          <MapPinIcon className="mr-1 inline size-3.5 align-[-2px]" aria-hidden />
          Somente retirada{info.base ? ` · o cliente retira em ${info.base}` : ''}
        </p>
      )}
      {info.pickupOnly && info.contact && <p className={compact ? 'truncate' : undefined} title={info.contact}>{info.contact}</p>}
      {info.note && <p className={cn(info.pickupOnly && 'mt-0.5')}>Obs. da transportadora: {info.note}</p>}
    </div>
  )
}

/** Selo da cotação online (API da transportadora ou SSW): o valor veio da transportadora na hora, não de tabela do CRM. */
function OnlineBadge() {
  return (
    <Badge className="bg-emerald-600 text-white hover:bg-emerald-600" title="Valor calculado na hora pela transportadora (API ou SSW), não pela tabela do CRM">
      <GlobeIcon aria-hidden /> Cotação online
    </Badge>
  )
}
