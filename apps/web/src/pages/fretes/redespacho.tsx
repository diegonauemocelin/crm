import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Loader2Icon, PlusIcon, Trash2Icon, TruckIcon } from 'lucide-react'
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

interface Agreement {
  id?: string
  name: string
  active: boolean
  unitIds: string[]
  leg1CarrierId: string
  hubCity: string
  hubUf: string
  hubZip: string
  leg2CarrierId: string
  percent: number
  minValue: number | null
  leg2Days: number | null
  ufs: string[]
  cities: string[]
  notes: string | null
}

const blank = (): Agreement => ({ name: '', active: true, unitIds: [], leg1CarrierId: '', hubCity: '', hubUf: 'SP', hubZip: '', leg2CarrierId: '', percent: 0, minValue: null, leg2Days: null, ufs: [], cities: [], notes: null })
const numOrNull = (v: string) => (v.trim() === '' ? null : Number(v.replace(',', '.')))

/**
 * Acordos de redespacho (Campanhas de frete): a transportadora do acordo leva da filial até a cidade do redespacho
 * (cotada pela tabela dela) e a outra leva até o destino cobrando um % da nota. Entra na cotação quando marcar
 * "Redespacho".
 */
export function RedispatchSection() {
  const { can } = useAuth()
  const editable = can('fretes_tabelas', 'edit')
  const qc = useQueryClient()
  const ctx = useFreightContext()
  const q = useQuery({ queryKey: ['fretes', 'redespachos'], queryFn: () => api.get<Agreement[]>('/fretes/redespachos') })
  const [draft, setDraft] = useState<Agreement[] | null>(null)
  const list = draft ?? q.data ?? []
  const save = useMutation({
    mutationFn: (l: Agreement[]) => api.put<Agreement[]>('/fretes/redespachos', { list: l }),
    onSuccess: (l) => {
      qc.setQueryData(['fretes', 'redespachos'], l)
      setDraft(null)
      toast.success('Acordos de redespacho salvos.')
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  const set = (i: number, patch: Partial<Agreement>) => setDraft(list.map((a, j) => (j === i ? { ...a, ...patch } : a)))
  const carriers = ctx.data?.carriers ?? []
  const units = ctx.data?.units ?? []
  const incomplete = (a: Agreement) => !a.leg1CarrierId || !a.leg2CarrierId || !a.hubCity.trim() || a.hubZip.replace(/\D/g, '').length !== 8 || !(a.percent >= 0)
  const carrierSelect = (value: string, onChange: (v: string) => void, label: string) => (
    <Select value={value || undefined} onValueChange={onChange} disabled={!editable}>
      <SelectTrigger className="w-full" aria-label={label}>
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
  )
  return (
    <div className="space-y-3 pt-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <TruckIcon className="size-5" /> Acordos de redespacho
          </h2>
          <p className="max-w-3xl text-sm text-muted-foreground">
            A transportadora do 1º trecho leva da filial até a cidade do redespacho (ex.: Guarulhos/SP), pela tabela dela, e a do 2º trecho leva até o destino cobrando um % do valor da nota (ex.: Zanotelli). Aparece na cotação quando marcar
            “Redespacho”.
          </p>
        </div>
        {editable && (
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => setDraft([blank(), ...list])}>
              <PlusIcon /> Novo acordo
            </Button>
            <Button disabled={!draft || save.isPending || draft.some(incomplete)} onClick={() => draft && save.mutate(draft)} title={draft?.some(incomplete) ? 'Preencha as transportadoras, a cidade e o CEP do redespacho e o %' : undefined}>
              {save.isPending && <Loader2Icon className="animate-spin" />} Salvar redespachos
            </Button>
          </div>
        )}
      </div>
      {q.isLoading && <p className="text-sm text-muted-foreground">Carregando…</p>}
      {q.data && !list.length && <p className="text-sm text-muted-foreground">Nenhum acordo de redespacho cadastrado.</p>}
      {list.map((a, i) => (
        <Card key={a.id ?? `novo-${i}`} className={!a.active ? 'opacity-70' : undefined}>
          <CardContent className="grid gap-4 md:grid-cols-2">
            <div className="flex items-end gap-3 md:col-span-2">
              <div className="flex-1 space-y-1.5">
                <Label htmlFor={`r-name-${i}`}>Nome</Label>
                <Input id={`r-name-${i}`} value={a.name} placeholder="Ex.: Zanotelli via Guarulhos" disabled={!editable} maxLength={120} onChange={(e) => set(i, { name: e.target.value })} />
              </div>
              <label className="flex items-center gap-2 pb-2 text-sm">
                <Switch checked={a.active} disabled={!editable} onCheckedChange={(v) => set(i, { active: v })} /> Ativo
              </label>
              {editable && (
                <Button variant="ghost" size="icon" aria-label="Excluir acordo" onClick={() => setDraft(list.filter((_, j) => j !== i))}>
                  <Trash2Icon />
                </Button>
              )}
            </div>
            <div className="space-y-1.5">
              <Label>1º trecho: transportadora até a cidade do redespacho</Label>
              {carrierSelect(a.leg1CarrierId, (v) => set(i, { leg1CarrierId: v }), '1º trecho')}
              <p className="text-xs text-muted-foreground">Cotada pela tabela ativa dela na filial de origem.</p>
            </div>
            <div className="grid grid-cols-[1fr_5rem_8rem] gap-2">
              <div className="space-y-1.5">
                <Label htmlFor={`r-city-${i}`}>Cidade do redespacho</Label>
                <Input id={`r-city-${i}`} value={a.hubCity} placeholder="Guarulhos" disabled={!editable} onChange={(e) => set(i, { hubCity: e.target.value })} />
              </div>
              <div className="space-y-1.5">
                <Label>UF</Label>
                <Select value={a.hubUf} onValueChange={(v) => set(i, { hubUf: v })} disabled={!editable}>
                  <SelectTrigger className="w-full" aria-label="UF do redespacho">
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
                <Label htmlFor={`r-zip-${i}`}>CEP</Label>
                <Input id={`r-zip-${i}`} value={a.hubZip} placeholder="07000-000" inputMode="numeric" maxLength={9} disabled={!editable} onChange={(e) => set(i, { hubZip: e.target.value })} />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label>2º trecho: transportadora do redespacho</Label>
              {carrierSelect(a.leg2CarrierId, (v) => set(i, { leg2CarrierId: v }), '2º trecho')}
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div className="space-y-1.5">
                <Label htmlFor={`r-pct-${i}`}>% da nota</Label>
                <Input id={`r-pct-${i}`} inputMode="decimal" value={String(a.percent).replace('.', ',')} disabled={!editable} onChange={(e) => set(i, { percent: Number(e.target.value.replace(',', '.')) || 0 })} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={`r-min-${i}`}>Mínimo (R$)</Label>
                <Input id={`r-min-${i}`} inputMode="decimal" value={a.minValue === null ? '' : String(a.minValue).replace('.', ',')} placeholder="sem mínimo" disabled={!editable} onChange={(e) => set(i, { minValue: numOrNull(e.target.value) })} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={`r-days-${i}`}>Prazo (dias úteis)</Label>
                <Input id={`r-days-${i}`} inputMode="numeric" value={a.leg2Days ?? ''} placeholder="—" disabled={!editable} onChange={(e) => set(i, { leg2Days: numOrNull(e.target.value) })} />
              </div>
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
              <Input id={`r-cities-${i}`} placeholder="Ex.: Belém/PA, Macapá/AP — vazio = todas as cidades dos estados" value={a.cities.join(', ')} disabled={!editable} onChange={(e) => set(i, { cities: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) })} />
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
      {draft && <p className="text-sm text-amber-700 dark:text-amber-300">Há mudanças não salvas nos redespachos.</p>}
    </div>
  )
}
