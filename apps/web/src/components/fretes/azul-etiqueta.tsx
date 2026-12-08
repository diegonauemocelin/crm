// Etiqueta de envio da Azul Cargo a partir da cotação: com o XML da NF-e, o CRM emite a minuta (AWB) pela API da Azul
// (cobrança na conta corrente, conforme a integração) e imprime uma etiqueta 10 x 15 cm por volume.

import { useMutation } from '@tanstack/react-query'
import { FileUpIcon, Loader2Icon, PrinterIcon, TagIcon } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { api, errorMessage } from '@/lib/api'
import { money } from '@/lib/format'

interface Party {
  doc: string
  name: string
  street: string
  number: string
  complement: string | null
  district: string
  city: string
  uf: string
  zip: string
}
interface AzulUnit {
  base: string
  name: string
  city: string
  uf: string
  services: string[]
}
interface Prepared {
  homologation: boolean
  payment: 'PP' | 'CC' | 'PX'
  nfe: { key: string; number: string | null; value: number; emit: Party; dest: Party }
  problems: string[]
  warnings: string[]
  origins: AzulUnit[]
  dests: AzulUnit[]
  originBase: string
  destBase: string
}
export interface AzulLabel {
  awb: string
  service: string
  originBase: string
  destBase: string
  volume: number
  volumes: number
  realWeight: number
  measures: string
  handling: string
  nfeNumber: string | null
  nfeKey: string
  orderNumber: string | null
  issuedAt: string
  deliveryBy: string | null
  dest: { name: string; street: string; district: string; city: string; uf: string; zip: string; phone: string | null }
  sender: { name: string; address: string }
  homologation: boolean
}
interface Emitted {
  id: string
  awb: string
  env: string
  labels: AzulLabel[]
}

const PAYMENT: Record<Prepared['payment'], string> = { PX: 'conta corrente da empresa na Azul', PP: 'pagamento na origem', CC: 'pagamento no destino' }
const cep = (z: string) => z.replace(/^(\d{5})(\d{3})$/, '$1-$2')
const dayBr = (d: string | null) => (d ? d.split('-').reverse().join('/') : '—')

/** Serviço da Azul pelo nome da opção da cotação ("Azul Cargo · EXPRESSO"). */
export function azulServiceOf(quoteName: string) {
  const s = quoteName.split('·').pop()?.trim().toUpperCase() ?? ''
  return /^[A-Z_]{3,20}$/.test(s) ? s : ''
}

export function AzulLabelButton({ quote, service, deadlineDays, size = 'sm' }: { quote: { id: string; unitId: string; volumes: { quantity: number; weight: number; length: number; width: number; height: number }[] }; service: string; deadlineDays: number | null; size?: 'sm' | 'icon' }) {
  const [open, setOpen] = useState(false)
  if (!service) return null
  return (
    <>
      <Button size={size === 'icon' ? 'sm' : 'sm'} variant="outline" onClick={() => setOpen(true)} title="Emitir a minuta na Azul e imprimir a etiqueta de envio">
        <TagIcon aria-hidden /> Gerar etiqueta
      </Button>
      {open && <AzulLabelDialog quote={quote} service={service} deadlineDays={deadlineDays} onClose={() => setOpen(false)} />}
    </>
  )
}

function AzulLabelDialog({ quote, service, deadlineDays, onClose }: { quote: { id: string; unitId: string; volumes: { quantity: number; weight: number; length: number; width: number; height: number }[] }; service: string; deadlineDays: number | null; onClose: () => void }) {
  const [xml, setXml] = useState('')
  const [fileName, setFileName] = useState('')
  const [prep, setPrep] = useState<Prepared | null>(null)
  const [originBase, setOriginBase] = useState('')
  const [destBase, setDestBase] = useState('')
  const [orderNumber, setOrderNumber] = useState('')
  const [done, setDone] = useState<Emitted | null>(null)
  const prepare = useMutation({
    mutationFn: (text: string) => api.post<Prepared>('/fretes/azul/preparar', { unitId: quote.unitId, xml: text }),
    onSuccess: (p) => (setPrep(p), setOriginBase(p.originBase), setDestBase(p.destBase)),
    onError: (e) => toast.error(errorMessage(e)),
  })
  const emit = useMutation({
    mutationFn: () =>
      api.post<Emitted>('/fretes/azul/emitir', {
        unitId: quote.unitId,
        quoteId: quote.id,
        xml,
        service,
        originBase: originBase.trim().toUpperCase(),
        destBase: destBase.trim().toUpperCase(),
        // Só os campos que a API aceita (o volume da cotação também tem o nome/rótulo).
        volumes: quote.volumes.filter((v) => v.quantity > 0).map(({ quantity, weight, length, width, height }) => ({ quantity, weight, length, width, height })),
        ...(orderNumber.trim() ? { orderNumber: orderNumber.trim() } : {}),
        ...(deadlineDays ? { deadlineDays } : {}),
      }),
    onSuccess: (r) => (setDone(r), toast.success(`Minuta ${r.awb} emitida na Azul.`), printAzulLabels(r.labels)),
    onError: (e) => toast.error(errorMessage(e)),
  })
  const readFile = (f: File | undefined) => {
    if (!f) return
    if (f.size > 1_400_000) return void toast.error('Arquivo grande demais para um XML de NF-e.')
    void f.text().then((t) => (setXml(t), setFileName(f.name), setPrep(null), prepare.mutate(t)))
  }
  const volumes = quote.volumes.reduce((s, v) => s + (v.quantity || 0), 0)
  const canEmit = !!prep && !prep.problems.length && /^[A-Z0-9]{2,10}$/i.test(originBase.trim()) && /^[A-Z0-9]{2,10}$/i.test(destBase.trim()) && volumes > 0 && !emit.isPending
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            Etiqueta de envio · Azul {service} {prep?.homologation && <Badge variant="outline" className="border-amber-500/60 text-amber-700 dark:text-amber-300">Homologação</Badge>}
          </DialogTitle>
          <DialogDescription>Envie o XML da NF-e. O CRM emite a minuta (AWB) na Azul e imprime uma etiqueta 10 x 15 cm por volume. A loja da Azul recebe a carga já com a minuta.</DialogDescription>
        </DialogHeader>
        {done ? (
          <div className="space-y-3 text-sm">
            <p>
              Minuta <span className="font-semibold">{done.awb}</span> emitida{done.env === 'HOMOLOGACAO' ? ' em homologação (teste)' : ''}. {done.labels.length} etiqueta(s).
            </p>
            <Button onClick={() => printAzulLabels(done.labels)}>
              <PrinterIcon aria-hidden /> Imprimir de novo
            </Button>
            <p className="text-xs text-muted-foreground">As minutas emitidas ficam em Logística e Fretes › Etiquetas Azul, para imprimir de novo.</p>
          </div>
        ) : (
          <div className="space-y-4 text-sm">
            <div className="space-y-1.5">
              <Label htmlFor="az-xml">XML da NF-e</Label>
              <div className="flex flex-wrap items-center gap-2">
                <Input id="az-xml" type="file" accept=".xml,text/xml,application/xml" className="max-w-sm" onChange={(e) => readFile(e.target.files?.[0])} />
                {prepare.isPending && <Loader2Icon className="size-4 animate-spin" aria-label="Lendo" />}
                {fileName && !prepare.isPending && <span className="text-xs text-muted-foreground"><FileUpIcon className="inline size-3.5" aria-hidden /> {fileName}</span>}
              </div>
            </div>
            {prep && (
              <>
                <div className="grid gap-3 rounded-md border p-3 sm:grid-cols-2">
                  <div>
                    <p className="text-xs text-muted-foreground">NF-e</p>
                    <p className="font-medium">
                      nº {prep.nfe.number ?? '—'} · {money(prep.nfe.value)}
                    </p>
                    <p className="text-xs text-muted-foreground">Emitente: {prep.nfe.emit.name}</p>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground">Destinatário (entrega no domicílio)</p>
                    <p className="font-medium">{prep.nfe.dest.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {[prep.nfe.dest.street, prep.nfe.dest.number, prep.nfe.dest.complement].filter(Boolean).join(', ')} · {prep.nfe.dest.district} · {prep.nfe.dest.city}/{prep.nfe.dest.uf} · CEP {cep(prep.nfe.dest.zip)}
                    </p>
                  </div>
                </div>
                {prep.problems.length > 0 && <p className="text-destructive">Faltam dados na NF-e para a Azul: {prep.problems.join(', ')}. Corrija a nota antes de emitir.</p>}
                {prep.warnings.map((w) => (
                  <p key={w} className="text-xs text-amber-700 dark:text-amber-300">
                    {w}
                  </p>
                ))}
                <div className="grid gap-3 sm:grid-cols-3">
                  <BasePicker id="az-orig" label="Loja Azul de origem" value={originBase} onChange={setOriginBase} options={prep.origins} service={service} />
                  <BasePicker id="az-dest" label="Base Azul de destino" value={destBase} onChange={setDestBase} options={prep.dests} service={service} />
                  <div className="space-y-1.5">
                    <Label htmlFor="az-ped">Nº do pedido (opcional)</Label>
                    <Input id="az-ped" maxLength={40} value={orderNumber} onChange={(e) => setOrderNumber(e.target.value)} />
                  </div>
                </div>
                <p className="text-xs text-muted-foreground">
                  {volumes} volume(s) da cotação, com os pesos e as medidas de lá. Cobrança: {PAYMENT[prep.payment]}.
                  {deadlineDays ? ` Previsão na etiqueta: ${deadlineDays} dia(s) útil(eis).` : ''}
                </p>
              </>
            )}
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Fechar
          </Button>
          {!done && (
            <Button disabled={!canEmit} onClick={() => emit.mutate()}>
              {emit.isPending && <Loader2Icon className="animate-spin" aria-hidden />} Emitir minuta e imprimir
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function BasePicker({ id, label, value, onChange, options, service }: { id: string; label: string; value: string; onChange: (v: string) => void; options: AzulUnit[]; service: string }) {
  const listId = `${id}-list`
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} list={listId} value={value} maxLength={10} placeholder="Sigla" onChange={(e) => onChange(e.target.value.toUpperCase())} />
      <datalist id={listId}>
        {options.map((o) => (
          <option key={o.base} value={o.base}>
            {o.name} · {o.city}/{o.uf}
            {o.services.length && !o.services.includes(service.replace(/_CORP$/, '')) ? ' (sem este serviço)' : ''}
          </option>
        ))}
      </datalist>
      {options.length === 0 && <p className="text-[11px] text-muted-foreground">A Azul não listou unidades na cidade nem no estado: informe a sigla.</p>}
    </div>
  )
}

// ─── Código de barras (Code 128-B) e impressão ───

const C128 = ['212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213', '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132', '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211', '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313', '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331', '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111', '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214', '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111', '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141', '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141', '114131', '311141', '411131', '211412', '211214', '211232', '2331112']

/** SVG do código de barras Code 128-B (texto ASCII imprimível). */
export function code128Svg(text: string, height = 60) {
  const vals = [104, ...[...text].map((c) => Math.min(94, Math.max(0, c.charCodeAt(0) - 32)))]
  const check = vals.slice(1).reduce((s, v, i) => s + v * (i + 1), 104) % 103
  let x = 10
  const bars: string[] = []
  for (const v of [...vals, check, 106]) {
    let black = true
    for (const w of C128[v]!) {
      const n = Number(w)
      if (black) bars.push(`<rect x="${x}" y="0" width="${n}" height="${height}"/>`)
      x += n
      black = !black
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${x + 10} ${height}" preserveAspectRatio="none">${bars.join('')}</svg>`
}

const esc = (s: string | number | null | undefined) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

/** Abre a impressão das etiquetas (10 x 15 cm, uma por página). */
export function printAzulLabels(labels: AzulLabel[]) {
  const pages = labels
    .map(
      (l) => `<section class="lab">
  <div class="row top"><div><div class="brand">AZUL CARGO EXPRESS</div><div class="k">Etiqueta de volume · emitida pelo remetente${l.homologation ? ' · HOMOLOGAÇÃO (TESTE)' : ''}</div></div><div class="svc">${esc(l.service)}</div></div>
  <div class="row bases"><div><div class="k">Origem</div><div class="big">${esc(l.originBase)}</div></div><div><div class="k">Base destino</div><div class="big">${esc(l.destBase)}</div></div><div><div class="k">Volume</div><div class="big">${l.volume}/${l.volumes}</div></div></div>
  <div class="row c"><div class="k">AWB / Minuta</div><div class="bc">${code128Svg(l.awb)}</div><div class="awb">${esc(l.awb)}</div></div>
  <div class="row addr"><div class="k">Destinatário · entrega no domicílio</div><b>${esc(l.dest.name)}</b><br>${esc(l.dest.street)}<br>${esc(l.dest.district)} · ${esc(l.dest.city)}/${esc(l.dest.uf)}<br>CEP ${esc(cep(l.dest.zip))}${l.dest.phone ? ` · Tel. ${esc(l.dest.phone)}` : ''}</div>
  <div class="row addr"><div class="k">Remetente</div><b>${esc(l.sender.name)}</b><br>${esc(l.sender.address)}</div>
  <div class="row grid"><div><div class="k">Peso real</div><b>${esc(l.realWeight.toLocaleString('pt-BR'))} kg</b></div><div><div class="k">Medidas</div><b>${esc(l.measures)}</b></div><div><div class="k">Manuseio</div><b>${esc(l.handling)}</b></div><div><div class="k">NF-e</div><b>${esc(l.nfeNumber ?? '—')}</b></div><div><div class="k">Pedido</div><b>${esc(l.orderNumber ?? '—')}</b></div><div><div class="k">Emissão</div><b>${esc(dayBr(l.issuedAt))}</b></div><div><div class="k">Previsão</div><b>${esc(dayBr(l.deliveryBy))}</b></div></div>
  <div class="row c last"><div class="k">Chave da NF-e</div><div class="bc nf">${code128Svg(l.nfeKey, 40)}</div><div class="key">${esc(l.nfeKey.replace(/(\d{4})(?=\d)/g, '$1 '))}</div></div>
</section>`,
    )
    .join('')
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Etiquetas Azul</title><style>
@page{size:100mm 150mm;margin:0}*{box-sizing:border-box}body{margin:0;font-family:Arial,Helvetica,sans-serif;color:#000;background:#fff}
.lab{width:100mm;height:150mm;padding:2mm;display:flex;flex-direction:column;page-break-after:always;border:1px solid #000}
.row{border-bottom:1.5px solid #000;padding:1.3mm 2mm}.last{border-bottom:0}.top{display:flex;justify-content:space-between;align-items:center}
.brand{font-weight:900;font-size:12pt}.svc{border:2px solid #000;padding:1mm 2mm;font-weight:900;font-size:12pt}
.k{font-size:6.5pt;text-transform:uppercase}.bases{display:grid;grid-template-columns:1fr 1fr 1fr;text-align:center}.bases>div{border-right:1.5px solid #000}.bases>div:last-child{border-right:0}
.big{font-size:19pt;font-weight:900}.c{text-align:center}.bc svg{width:84mm;height:14mm}.bc.nf svg{width:88mm;height:9mm}
.awb{font-size:13pt;font-weight:900;letter-spacing:1.5px}.key{font-size:6.5pt;letter-spacing:.3px}
.addr{font-size:8pt;line-height:1.25}.addr b{font-size:9.5pt}.grid{display:grid;grid-template-columns:repeat(4,1fr);gap:1mm;font-size:8pt}.grid b{font-size:9pt}
</style></head><body>${pages}</body></html>`
  const frame = document.createElement('iframe')
  frame.style.position = 'fixed'
  frame.style.width = '0'
  frame.style.height = '0'
  frame.style.border = '0'
  document.body.appendChild(frame)
  const doc = frame.contentDocument
  if (!doc) return
  doc.open()
  doc.write(html)
  doc.close()
  setTimeout(() => {
    frame.contentWindow?.focus()
    frame.contentWindow?.print()
    setTimeout(() => frame.remove(), 60_000)
  }, 300)
}
