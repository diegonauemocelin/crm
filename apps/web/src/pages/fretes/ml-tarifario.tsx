import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangleIcon, ChevronDownIcon, DownloadIcon, Loader2Icon, RefreshCwIcon, SendIcon, UploadIcon } from 'lucide-react'
import { type FormEvent, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { CarrierPicker } from '@/components/fretes/check-picker'
import { ErrorState, PageHeader, RequirePermission, TableSkeleton } from '@/components/page'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { api, errorMessage } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { dateTime, money } from '@/lib/format'
import { useFreightContext } from '@/lib/fretes'
import { cn } from '@/lib/utils'

type Mode = 'BARATA' | 'RAPIDA'
const MODE_LABEL: Record<Mode, string> = { BARATA: 'Mais barata', RAPIDA: 'Mais rápida' }

interface Row {
  area: string
  region: string
  cepStart: number
  cepEnd: number
  weightMin: number
  weightMax: number
  price: number
  excessPerKg: number
  days: number
  advalorem: number
}
interface Upload {
  mode: Mode
  service: string
  resourceId: string | null
  status: string
  submittedAt: string
  finishedAt: string | null
  byName: string
  errors: { error?: string; field?: string; lines?: string }[]
  warnings: { warning?: string; field?: string; lines?: string }[]
  message: string | null
}
interface View {
  config: { unitId: string | null; carrierIds: string[]; ceps: Record<string, string[]>; cubage: number | null; services: Record<Mode, string> }
  unit: { id: string; name: string; zip: string } | null
  regions: { key: string; uf: string; zone: 'CAP' | 'INT' | null; refCep: string; ceps: string[] }[]
  weightBands: [number, number][]
  state: { generatedAt: string | null; generatedBy: string | null; rows: Record<Mode, Row[]>; problems: Record<Mode, string[]>; uncovered: string[]; uploads: Upload[]; tablesChanged: boolean }
  job: { done: number; total: number; startedAt: string; error: string | null } | null
}
interface Sim {
  ml: { ok: true; quotations: { price: number; speed: number; service: string }[] } | { ok: false; error: string }
  crm: Record<Mode, { carrier: string; price: number; days: number | null } | null>
}

const cep8 = (n: number) => String(n).padStart(8, '0').replace(/^(\d{5})(\d{3})$/, '$1-$2')
const STATUS: Record<string, { label: string; tone: string }> = {
  accepted: { label: 'Enviado, aguardando', tone: 'text-muted-foreground' },
  created: { label: 'Aguardando processamento', tone: 'text-muted-foreground' },
  validating: { label: 'Em validação', tone: 'text-muted-foreground' },
  active: { label: 'Publicado', tone: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300' },
  success: { label: 'Publicado', tone: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300' },
  error: { label: 'Com erro', tone: 'border-destructive/40 bg-destructive/10 text-destructive' },
  inactive: { label: 'Inativo', tone: 'text-muted-foreground' },
}

export function FretesMlTarifarioPage() {
  return (
    <RequirePermission module="fretes_tabelas">
      <MlTariff />
    </RequirePermission>
  )
}

function MlTariff() {
  const { can } = useAuth()
  const editable = can('fretes_tabelas', 'edit')
  const qc = useQueryClient()
  const ctx = useFreightContext()
  const q = useQuery({
    queryKey: ['fretes', 'ml-tarifario'],
    queryFn: () => api.get<View>('/fretes/ml-tarifario'),
    refetchInterval: (x) => (x.state.data?.job && !x.state.data.job.error && x.state.data.job.done < x.state.data.job.total ? 3000 : false),
  })
  const refresh = () => qc.invalidateQueries({ queryKey: ['fretes', 'ml-tarifario'] })
  const [mode, setMode] = useState<Mode>('BARATA')
  const generate = useMutation({
    mutationFn: () => api.post<{ total: number }>('/fretes/ml-tarifario/gerar'),
    onSuccess: (r) => {
      toast.info(`Gerando: ${r.total} CEP(s) para cotar nas tabelas. Pode sair da tela; leva alguns minutos.`)
      void refresh()
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  const send = useMutation({
    mutationFn: (m: Mode) => api.post<Upload>(`/fretes/ml-tarifario/enviar/${m}`),
    onSuccess: () => {
      toast.success('Tabela enviada. O Mercado Livre processa e avisa aqui se publicou ou se tem erro.')
      void refresh()
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  const status = useMutation({
    mutationFn: (id: string) => api.post(`/fretes/ml-tarifario/situacao/${id}`),
    onSuccess: () => void refresh(),
    onError: (e) => toast.error(errorMessage(e)),
  })
  // Terminou a geração: avisa uma vez.
  const running = !!q.data?.job && !q.data.job.error && q.data.job.done < q.data.job.total
  const was = useRef(false)
  useEffect(() => {
    if (was.current && !running && q.data?.state.generatedAt) toast.success('Tarifário gerado. Confira a prévia antes de enviar.')
    was.current = running
  }, [running, q.data?.state.generatedAt])

  if (q.isLoading) return <TableSkeleton />
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />
  const d = q.data
  const rows = d.state.rows[mode] ?? []
  const problems = d.state.problems[mode] ?? []
  return (
    <div className="space-y-4">
      <PageHeader
        title="Frete no Mercado Livre (ME1)"
        description="Gera, pelas tabelas de frete do CRM, a tabela de frete do Mercado Envios 1: o Mercado Livre mostra o frete na página do anúncio com ela. Saída da filial de origem, sem acréscimo, em duas tabelas (a mais barata e a mais rápida). Em cada região (capital e interior de cada estado) vale a média dos CEPs cotados."
      />
      <Config d={d} editable={editable} carriers={ctx.data?.carriers ?? []} units={(ctx.data?.units ?? []).filter((u) => u.zip)} onSaved={refresh} />

      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-base">Tarifário</CardTitle>
          {editable && (
            <Button onClick={() => generate.mutate()} disabled={generate.isPending || running}>
              {generate.isPending || running ? <Loader2Icon className="animate-spin" aria-hidden /> : <RefreshCwIcon aria-hidden />} {d.state.generatedAt ? 'Gerar de novo' : 'Gerar tarifário'}
            </Button>
          )}
        </CardHeader>
        <CardContent className="space-y-3">
          {running && d.job && (
            <div className="space-y-1.5 text-sm">
              <p>
                Cotando nas tabelas: {d.job.done} de {d.job.total} CEP(s)…
              </p>
              <div className="h-1.5 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={d.job.done} aria-valuemax={d.job.total}>
                <div className="h-full bg-primary transition-all" style={{ width: `${Math.round((d.job.done / Math.max(1, d.job.total)) * 100)}%` }} />
              </div>
            </div>
          )}
          {d.job?.error && <p className="text-sm text-destructive">A geração parou: {d.job.error}</p>}
          {d.state.generatedAt ? (
            <p className="text-sm text-muted-foreground">
              Gerado em {dateTime(d.state.generatedAt)}
              {d.state.generatedBy ? ` por ${d.state.generatedBy}` : ''}.
            </p>
          ) : (
            !running && <p className="text-sm text-muted-foreground">Ainda não gerado. Confira a configuração e clique em Gerar tarifário.</p>
          )}
          {d.state.tablesChanged && (
            <p className="flex items-center gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-sm text-amber-800 dark:text-amber-200">
              <AlertTriangleIcon className="size-4" aria-hidden /> As tabelas de frete mudaram depois da geração: gere de novo e envie para o Mercado Livre ficar atualizado.
            </p>
          )}
          {d.state.uncovered.length > 0 && (
            <details className="text-sm">
              <summary className="cursor-pointer text-muted-foreground">{d.state.uncovered.length} CEP(s) sem frete nas tabelas (a região fica sem entrega no Mercado Livre)</summary>
              <p className="mt-1 text-xs">{d.state.uncovered.join(' · ')}</p>
            </details>
          )}
          {d.state.generatedAt && (
            <>
              <div className="flex flex-wrap items-center gap-2">
                {(['BARATA', 'RAPIDA'] as Mode[]).map((m) => (
                  <Button key={m} size="sm" variant={mode === m ? 'secondary' : 'ghost'} onClick={() => setMode(m)}>
                    {MODE_LABEL[m]}
                    <span className="ml-1 text-xs text-muted-foreground">{d.config.services[m] || 'sem serviço'}</span>
                  </Button>
                ))}
                <span className="flex-1" />
                <Button size="sm" variant="outline" disabled={!rows.length || problems.length > 0} onClick={() => void api.download(`/fretes/ml-tarifario/planilha/${mode}`, `tarifario-ml-${mode.toLowerCase()}.xlsx`).catch((e) => toast.error(errorMessage(e)))}>
                  <DownloadIcon aria-hidden /> Baixar planilha
                </Button>
                {editable && (
                  <Button size="sm" disabled={!rows.length || problems.length > 0 || !d.config.services[mode] || send.isPending} onClick={() => send.mutate(mode)} title={!d.config.services[mode] ? 'Informe o serviço do Mercado Livre desta tabela na configuração' : undefined}>
                    {send.isPending ? <Loader2Icon className="animate-spin" aria-hidden /> : <SendIcon aria-hidden />} Enviar ao Mercado Livre
                  </Button>
                )}
              </div>
              {problems.length > 0 && (
                <ul className="list-disc pl-5 text-sm text-destructive">
                  {problems.map((p) => (
                    <li key={p}>{p}</li>
                  ))}
                </ul>
              )}
              <Preview rows={rows} bands={d.weightBands} />
            </>
          )}
        </CardContent>
      </Card>

      <Uploads uploads={d.state.uploads} onRefresh={(id) => status.mutate(id)} busy={status.isPending} />
      <Simulate />
    </div>
  )
}

function Config({ d, editable, carriers, units, onSaved }: { d: View; editable: boolean; carriers: { id: string; name: string }[]; units: { id: string; name: string }[]; onSaved: () => void }) {
  const [unitId, setUnitId] = useState(d.config.unitId ?? '')
  const [carrierIds, setCarrierIds] = useState(d.config.carrierIds)
  const [cubage, setCubage] = useState(d.config.cubage === null ? '' : String(d.config.cubage))
  const [services, setServices] = useState(d.config.services)
  const [ceps, setCeps] = useState<Record<string, string>>(() => Object.fromEntries(d.regions.map((r) => [r.key, r.ceps.join(', ')])))
  const [openCeps, setOpenCeps] = useState(false)
  const save = useMutation({
    mutationFn: () =>
      api.put('/fretes/ml-tarifario/config', {
        unitId: unitId || null,
        carrierIds,
        cubage: cubage.trim() ? Number(cubage) : null,
        services,
        ceps: Object.fromEntries(Object.entries(ceps).map(([k, v]) => [k, v.split(/[\s,;]+/).map((x) => x.replace(/\D/g, '')).filter((x) => x.length === 8)])),
      }),
    onSuccess: () => {
      toast.success('Configuração salva. Gere o tarifário de novo para valer.')
      onSaved()
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  const template = useMutation({
    mutationFn: (f: File) => {
      const fd = new FormData()
      fd.append('arquivo', f)
      return api.post('/fretes/ml-tarifario/modelo', fd)
    },
    onSuccess: () => toast.success('Modelo guardado: as planilhas saem nele.'),
    onError: (e) => toast.error(errorMessage(e)),
  })
  const fileRef = useRef<HTMLInputElement>(null)
  const submit = (e: FormEvent) => {
    e.preventDefault()
    save.mutate()
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Configuração</CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className="space-y-4">
          <div className="grid gap-4 md:grid-cols-4">
            <div className="space-y-1.5">
              <Label htmlFor="ml-unit">Filial de origem</Label>
              <Select value={unitId || '__matriz__'} onValueChange={(v) => setUnitId(v === '__matriz__' ? '' : v)} disabled={!editable}>
                <SelectTrigger id="ml-unit" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__matriz__">A matriz{d.unit && !d.config.unitId ? ` (${d.unit.name})` : ''}</SelectItem>
                  {units.map((u) => (
                    <SelectItem key={u.id} value={u.id}>
                      {u.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Transportadoras</Label>
              <CarrierPicker carriers={carriers} value={carrierIds} onChange={setCarrierIds} className="w-full" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ml-cub" title="Fator de cubagem informado na planilha. Vazio = o Mercado Livre usa só o peso real.">
                Cubagem (kg/m³)
              </Label>
              <Input id="ml-cub" inputMode="numeric" value={cubage} onChange={(e) => setCubage(e.target.value.replace(/\D/g, '').slice(0, 4))} placeholder="Só peso real" disabled={!editable} />
            </div>
            <div className="space-y-1.5">
              <Label>Modelo do Mercado Livre</Label>
              <Button type="button" variant="outline" className="w-full" disabled={!editable || template.isPending} onClick={() => fileRef.current?.click()} title="Só se o CRM não conseguir baixar o modelo pela API: baixe em Preferências de vendas › Transportadoras e envie aqui.">
                {template.isPending ? <Loader2Icon className="animate-spin" aria-hidden /> : <UploadIcon aria-hidden />} Enviar modelo .xlsx
              </Button>
              <input ref={fileRef} type="file" accept=".xlsx" className="hidden" onChange={(e) => (e.target.files?.[0] && template.mutate(e.target.files[0]), (e.target.value = ''))} />
            </div>
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            {(['BARATA', 'RAPIDA'] as Mode[]).map((m) => (
              <div key={m} className="space-y-1.5">
                <Label htmlFor={`ml-sv-${m}`}>Serviço no Mercado Livre — {MODE_LABEL[m].toLowerCase()}</Label>
                <Input id={`ml-sv-${m}`} value={services[m]} onChange={(e) => setServices((s) => ({ ...s, [m]: e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 60) }))} placeholder="ex.: transportadora-16" disabled={!editable} />
              </div>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">O serviço é o nome da transportadora cadastrada no Mercado Livre (Preferências de vendas › Transportadoras), em minúsculas. Cada tabela vai para um serviço.</p>
          <div className="rounded-md border">
            <button type="button" className="flex w-full items-center justify-between p-3 text-left text-sm" onClick={() => setOpenCeps((v) => !v)} aria-expanded={openCeps}>
              <span>
                <span className="font-medium">CEPs cotados por região</span>
                <span className="text-muted-foreground"> · vazio = o CEP de referência; com vários, vale a média (até 5)</span>
              </span>
              <ChevronDownIcon className={cn('size-4 transition-transform', openCeps && 'rotate-180')} aria-hidden />
            </button>
            {openCeps && (
              <div className="grid gap-2 border-t p-3 sm:grid-cols-2 lg:grid-cols-3">
                {d.regions.map((r) => (
                  <label key={r.key} className="flex items-center gap-2 text-sm">
                    <span className="w-28 shrink-0">{r.zone === 'CAP' ? `${r.uf} capital` : r.zone === 'INT' ? `${r.uf} interior` : r.uf}</span>
                    <Input className="h-8" value={ceps[r.key] ?? ''} onChange={(e) => setCeps((c) => ({ ...c, [r.key]: e.target.value }))} placeholder={cep8(Number(r.refCep))} disabled={!editable} />
                  </label>
                ))}
              </div>
            )}
          </div>
          {editable && (
            <Button type="submit" disabled={save.isPending}>
              {save.isPending && <Loader2Icon className="animate-spin" aria-hidden />} Salvar configuração
            </Button>
          )}
        </form>
      </CardContent>
    </Card>
  )
}

/** Uma linha por faixa de CEP, com as faixas de peso em colunas. */
function Preview({ rows, bands }: { rows: Row[]; bands: [number, number][] }) {
  const groups = new Map<string, Row[]>()
  for (const r of rows) groups.set(`${r.cepStart}-${r.cepEnd}`, [...(groups.get(`${r.cepStart}-${r.cepEnd}`) ?? []), r])
  if (!rows.length) return <p className="text-sm text-muted-foreground">Nenhuma região com frete nesta tabela.</p>
  return (
    <div className="overflow-x-auto rounded-md border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Área</TableHead>
            <TableHead>CEP</TableHead>
            <TableHead className="text-right">Prazo</TableHead>
            {bands.map(([a, b]) => (
              <TableHead key={b} className="text-right whitespace-nowrap">
                {a}–{b} kg
              </TableHead>
            ))}
            <TableHead className="text-right">Kg excedente</TableHead>
            <TableHead className="text-right">% da nota</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {[...groups.values()].map((g) => (
            <TableRow key={`${g[0]!.cepStart}`}>
              <TableCell className="whitespace-nowrap">{g[0]!.area}</TableCell>
              <TableCell className="whitespace-nowrap text-xs tabular-nums">
                {cep8(g[0]!.cepStart)} a {cep8(g[0]!.cepEnd)}
              </TableCell>
              <TableCell className="text-right tabular-nums">{g[0]!.days} d</TableCell>
              {bands.map(([, b]) => {
                const r = g.find((x) => x.weightMax === b)
                return (
                  <TableCell key={b} className="text-right tabular-nums">
                    {r ? money(r.price) : '—'}
                  </TableCell>
                )
              })}
              <TableCell className="text-right tabular-nums">{g[0]!.excessPerKg ? money(g[0]!.excessPerKg) : '—'}</TableCell>
              <TableCell className="text-right tabular-nums">{g[0]!.advalorem.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}

function Uploads({ uploads, onRefresh, busy }: { uploads: Upload[]; onRefresh: (id: string) => void; busy: boolean }) {
  if (!uploads.length) return null
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Envios ao Mercado Livre</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        {uploads.map((u, i) => {
          const st = STATUS[u.status] ?? { label: u.status, tone: 'text-muted-foreground' }
          return (
            <div key={`${u.resourceId}-${i}`} className="space-y-1 rounded-md border p-2 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="outline" className={st.tone}>
                  {st.label}
                </Badge>
                <span>
                  {MODE_LABEL[u.mode]} · {u.service} · {dateTime(u.submittedAt)} por {u.byName}
                </span>
                <span className="flex-1" />
                {u.resourceId && (
                  <Button size="sm" variant="ghost" disabled={busy} onClick={() => onRefresh(u.resourceId!)}>
                    <RefreshCwIcon aria-hidden /> Atualizar situação
                  </Button>
                )}
              </div>
              {u.errors.length > 0 && (
                <ul className="list-disc pl-5 text-xs text-destructive">
                  {u.errors.map((e, j) => (
                    <li key={j}>
                      {e.field}: {e.error}
                      {e.lines ? ` (linhas ${e.lines})` : ''}
                    </li>
                  ))}
                </ul>
              )}
              {u.warnings.length > 0 && (
                <ul className="list-disc pl-5 text-xs text-amber-700 dark:text-amber-300">
                  {u.warnings.map((w, j) => (
                    <li key={j}>
                      {w.field}: {w.warning}
                      {w.lines ? ` (linhas ${w.lines})` : ''}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )
        })}
      </CardContent>
    </Card>
  )
}

function Simulate() {
  const [f, setF] = useState({ cep: '', weightKg: '', length: '', width: '', height: '', value: '' })
  const sim = useMutation({
    mutationFn: () => {
      const n = (v: string) => Number(v.replace(',', '.'))
      return api.post<Sim>('/fretes/ml-tarifario/simular', { cep: f.cep, weightKg: n(f.weightKg), length: n(f.length), width: n(f.width), height: n(f.height), value: n(f.value) })
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  const field = (k: keyof typeof f, label: string, placeholder?: string) => (
    <div className="space-y-1.5">
      <Label htmlFor={`sim-${k}`}>{label}</Label>
      <Input id={`sim-${k}`} inputMode="decimal" value={f[k]} onChange={(e) => setF((x) => ({ ...x, [k]: e.target.value }))} placeholder={placeholder} required />
    </div>
  )
  const r = sim.data
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Simular a cotação do Mercado Livre</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <form
          className="grid items-end gap-3 sm:grid-cols-3 lg:grid-cols-7"
          onSubmit={(e) => {
            e.preventDefault()
            sim.mutate()
          }}
        >
          {field('cep', 'CEP de destino', '00000-000')}
          {field('weightKg', 'Peso (kg)')}
          {field('length', 'Comprimento (cm)')}
          {field('width', 'Largura (cm)')}
          {field('height', 'Altura (cm)')}
          {field('value', 'Valor da nota (R$)')}
          <Button type="submit" disabled={sim.isPending}>
            {sim.isPending && <Loader2Icon className="animate-spin" aria-hidden />} Simular
          </Button>
        </form>
        <p className="text-xs text-muted-foreground">Usa a tabela publicada no Mercado Livre e compara com a cotação do CRM para o mesmo pacote.</p>
        {r && (
          <div className="grid gap-3 md:grid-cols-2">
            <div className="rounded-md border p-3 text-sm">
              <p className="mb-1 font-medium">Mercado Livre</p>
              {r.ml.ok ? (
                r.ml.quotations.length ? (
                  r.ml.quotations.map((x, i) => (
                    <p key={i}>
                      {x.service}: {money(x.price)} · {x.speed} dia(s) úteis
                    </p>
                  ))
                ) : (
                  <p className="text-muted-foreground">Sem cotação para este pacote e CEP.</p>
                )
              ) : (
                <p className="text-destructive">{r.ml.error}</p>
              )}
            </div>
            <div className="rounded-md border p-3 text-sm">
              <p className="mb-1 font-medium">CRM (tabelas de frete)</p>
              {(['BARATA', 'RAPIDA'] as Mode[]).map((m) => (
                <p key={m}>
                  {MODE_LABEL[m]}: {r.crm[m] ? `${r.crm[m]!.carrier} · ${money(r.crm[m]!.price)} · ${r.crm[m]!.days ?? '?'} dia(s) úteis` : 'sem frete'}
                </p>
              ))}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
