import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Loader2Icon, PlusIcon, Trash2Icon, TruckIcon, WarehouseIcon } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { api, errorMessage } from '@/lib/api'
import { UF_LIST } from '@/lib/atendimento'
import { useAuth } from '@/lib/auth'
import { useFreightContext } from '@/lib/fretes'

interface Hub {
  name: string
  city: string
  uf: string
  zip: string
}
interface Agreement {
  id?: string
  name: string
  active: boolean
  unitIds: string[]
  leg1CarrierId: string
  percent: number
  minValue: number | null
  leg1Days: number | null
  ufs: string[]
  cities: string[]
  notes: string | null
}
interface Config {
  hub: Hub | null
  list: Agreement[]
}

const blank = (): Agreement => ({ name: '', active: true, unitIds: [], leg1CarrierId: '', percent: 0, minValue: null, leg1Days: null, ufs: [], cities: [], notes: null })
const blankHub = (): Hub => ({ name: 'Centro Logístico SP', city: '', uf: 'SP', zip: '' })
const numOrNull = (v: string) => (v.trim() === '' ? null : Number(v.replace(',', '.')))
const money = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

/**
 * Redespacho pelo Centro Logístico SP (Campanhas de frete): 1º trecho até o Centro Logístico pela transportadora da
 * campanha (% da nota, com frete mínimo) + 2º trecho pelas transportadoras de redespacho (tabela de redespacho delas).
 */
export function RedispatchSection() {
  const { can } = useAuth()
  const editable = can('fretes_tabelas', 'edit')
  const qc = useQueryClient()
  const ctx = useFreightContext()
  const q = useQuery({ queryKey: ['fretes', 'redespachos'], queryFn: () => api.get<Config>('/fretes/redespachos') })
  const [draft, setDraft] = useState<Config | null>(null)
  const cfg: Config = draft ?? q.data ?? { hub: null, list: [] }
  const hub = cfg.hub ?? blankHub()
  const list = cfg.list
  const save = useMutation({
    mutationFn: (c: Config) => api.put<Config>('/fretes/redespachos', { hub: c.hub, list: c.list }),
    onSuccess: (c) => {
      qc.setQueryData(['fretes', 'redespachos'], c)
      setDraft(null)
      toast.success('Redespacho salvo.')
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  const setHub = (patch: Partial<Hub>) => setDraft({ hub: { ...hub, ...patch }, list })
  const setList = (l: Agreement[]) => setDraft({ hub, list: l })
  const set = (i: number, patch: Partial<Agreement>) => setList(list.map((a, j) => (j === i ? { ...a, ...patch } : a)))
  const carriers = ctx.data?.carriers ?? []
  const units = ctx.data?.units ?? []
  const hubOk = !!hub.city.trim() && hub.zip.replace(/\D/g, '').length === 8
  const incomplete = (a: Agreement) => !a.leg1CarrierId || !(a.percent >= 0)
  const example = (a: Agreement) => {
    if (!a.percent && !a.minValue) return null
    const at = (v: number) => Math.max((v * a.percent) / 100, a.minValue ?? 0)
    return `Ex.: nota de ${money(2000)} → ${money(at(2000))} · nota de ${money(10000)} → ${money(at(10000))}`
  }
  return (
    <div className="space-y-3 pt-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <TruckIcon className="size-5" /> Redespacho pelo Centro Logístico
          </h2>
          <p className="max-w-3xl text-sm text-muted-foreground">
            1º trecho: a transportadora escolhida aqui leva da filial até o Centro Logístico, cobrando um % do valor da nota com frete mínimo. 2º trecho: as transportadoras marcadas “Faz redespacho” levam até o destino pela tabela de redespacho delas (Tabelas de
            frete › “Tabela de redespacho”). Aparece na cotação quando marcar “Redespacho”.
          </p>
        </div>
        {editable && (
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => setList([blank(), ...list])}>
              <PlusIcon /> Nova transportadora do 1º trecho
            </Button>
            <Button disabled={!draft || save.isPending || list.some(incomplete) || (!!list.length && !hubOk)} onClick={() => draft && save.mutate({ hub: hubOk ? hub : null, list })} title={list.some(incomplete) ? 'Escolha a transportadora e o %' : !hubOk ? 'Preencha a cidade e o CEP do Centro Logístico' : undefined}>
              {save.isPending && <Loader2Icon className="animate-spin" />} Salvar redespacho
            </Button>
          </div>
        )}
      </div>
      <Card>
        <CardContent className="grid gap-3 sm:grid-cols-[1fr_1fr_5rem_9rem]">
          <p className="flex items-center gap-2 text-sm font-medium sm:col-span-4">
            <WarehouseIcon className="size-4" /> Centro Logístico (de onde sai o redespacho)
          </p>
          <div className="space-y-1.5">
            <Label htmlFor="h-name">Nome</Label>
            <Input id="h-name" value={hub.name} maxLength={80} disabled={!editable} onChange={(e) => setHub({ name: e.target.value })} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="h-city">Cidade</Label>
            <Input id="h-city" value={hub.city} placeholder="Ex.: Guarulhos" maxLength={80} disabled={!editable} onChange={(e) => setHub({ city: e.target.value })} />
          </div>
          <div className="space-y-1.5">
            <Label>UF</Label>
            <Select value={hub.uf} onValueChange={(v) => setHub({ uf: v })} disabled={!editable}>
              <SelectTrigger className="w-full" aria-label="UF do Centro Logístico">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {UF_LIST.map((uf) => (
                  <SelectItem key={uf} value={uf}>
                    {uf}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="h-zip">CEP</Label>
            <Input id="h-zip" value={hub.zip} placeholder="00000-000" inputMode="numeric" maxLength={9} disabled={!editable} onChange={(e) => setHub({ zip: e.target.value })} />
          </div>
        </CardContent>
      </Card>
      {q.isLoading && <p className="text-sm text-muted-foreground">Carregando…</p>}
      {q.data && !list.length && <p className="text-sm text-muted-foreground">Nenhuma transportadora do 1º trecho cadastrada.</p>}
      {list.map((a, i) => (
        <Card key={a.id ?? `novo-${i}`} className={!a.active ? 'opacity-70' : undefined}>
          <CardContent className="grid gap-4 md:grid-cols-2">
            <div className="flex items-end gap-3 md:col-span-2">
              <div className="flex-1 space-y-1.5">
                <Label>1º trecho: transportadora até o {hub.name || 'Centro Logístico'}</Label>
                <Select value={a.leg1CarrierId || undefined} onValueChange={(v) => set(i, { leg1CarrierId: v })} disabled={!editable}>
                  <SelectTrigger className="w-full" aria-label="Transportadora do 1º trecho">
                    <SelectValue placeholder="Escolha a transportadora" />
                  </SelectTrigger>
                  <SelectContent>
                    {carriers.map((c) => (
                      <SelectItem key={c.id} value={c.id}>
                        {c.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <label className="flex items-center gap-2 pb-2 text-sm">
                <Switch checked={a.active} disabled={!editable} onCheckedChange={(v) => set(i, { active: v })} /> Ativa
              </label>
              {editable && (
                <Button variant="ghost" size="icon" aria-label="Excluir" onClick={() => setList(list.filter((_, j) => j !== i))}>
                  <Trash2Icon />
                </Button>
              )}
            </div>
            <div className="space-y-1.5">
              <div className="grid grid-cols-3 gap-2">
                <div className="space-y-1.5">
                  <Label htmlFor={`r-pct-${i}`}>% da nota</Label>
                  <Input id={`r-pct-${i}`} inputMode="decimal" value={String(a.percent).replace('.', ',')} disabled={!editable} onChange={(e) => set(i, { percent: Number(e.target.value.replace(',', '.')) || 0 })} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor={`r-min-${i}`}>Frete mínimo (R$)</Label>
                  <Input id={`r-min-${i}`} inputMode="decimal" value={a.minValue === null ? '' : String(a.minValue).replace('.', ',')} placeholder="sem mínimo" disabled={!editable} onChange={(e) => set(i, { minValue: numOrNull(e.target.value) })} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor={`r-days-${i}`}>Prazo (dias úteis)</Label>
                  <Input id={`r-days-${i}`} inputMode="numeric" value={a.leg1Days ?? ''} placeholder="—" disabled={!editable} onChange={(e) => set(i, { leg1Days: numOrNull(e.target.value) })} />
                </div>
              </div>
              <p className="text-xs text-muted-foreground">Cobra o % da nota; se der menos que o frete mínimo, cobra o mínimo. {example(a)}</p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`r-name-${i}`}>Nome (opcional)</Label>
              <Input id={`r-name-${i}`} value={a.name} maxLength={120} disabled={!editable} onChange={(e) => set(i, { name: e.target.value })} />
            </div>
            <div className="space-y-1.5 md:col-span-2">
              <Label>Estados de destino {a.ufs.length ? `(${a.ufs.join(', ')})` : '(todos)'}</Label>
              <div className="flex flex-wrap gap-1">
                {UF_LIST.map((uf) => {
                  const on = a.ufs.includes(uf)
                  return (
                    <button key={uf} type="button" disabled={!editable} onClick={() => set(i, { ufs: on ? a.ufs.filter((x) => x !== uf) : [...a.ufs, uf] })} className={`w-9 rounded border py-0.5 text-xs ${on ? 'border-primary bg-primary/10 text-foreground' : 'text-muted-foreground'}`}>
                      {uf}
                    </button>
                  )
                })}
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`r-cities-${i}`}>Cidades (opcional)</Label>
              <Input id={`r-cities-${i}`} placeholder="Ex.: Belém/PA — vazio = todas as cidades dos estados" value={a.cities.join(', ')} disabled={!editable} onChange={(e) => set(i, { cities: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) })} />
            </div>
            <div className="space-y-1.5">
              <Label>Filiais de origem {a.unitIds.length ? '' : '(todas)'}</Label>
              <div className="flex flex-wrap gap-1">
                {units.map((u) => {
                  const on = a.unitIds.includes(u.id)
                  return (
                    <button key={u.id} type="button" disabled={!editable} onClick={() => set(i, { unitIds: on ? a.unitIds.filter((x) => x !== u.id) : [...a.unitIds, u.id] })} className={`rounded border px-2 py-0.5 text-xs ${on ? 'border-primary bg-primary/10 text-foreground' : 'text-muted-foreground'}`}>
                      {u.name}
                    </button>
                  )
                })}
              </div>
            </div>
            <div className="space-y-1.5 md:col-span-2">
              <Label htmlFor={`r-notes-${i}`}>Observação (aparece na cotação)</Label>
              <Input id={`r-notes-${i}`} value={a.notes ?? ''} maxLength={500} disabled={!editable} onChange={(e) => set(i, { notes: e.target.value || null })} />
            </div>
          </CardContent>
        </Card>
      ))}
      {draft && <p className="text-sm text-amber-700 dark:text-amber-300">Há mudanças não salvas no redespacho.</p>}
    </div>
  )
}
