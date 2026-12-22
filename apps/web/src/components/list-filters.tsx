import { CalendarIcon, ChevronDownIcon, ListFilterIcon, XIcon } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { CheckPicker } from '@/components/fretes/check-picker'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Switch } from '@/components/ui/switch'
import { cn } from '@/lib/utils'

const ALL = '__all__'

type Item = { id: string; name: string }

/**
 * Um filtro de lista guardado no endereço (?chave=valor).
 * - select: um valor da lista ("none" = sem valor, com withNone);
 * - toggle: liga com "true" (botão na barra, chave no painel);
 * - multi: vários ids separados por vírgula.
 * chipOnly: o filtro é escolhido em outro lugar da tela (ex.: cartões do funil), mas aparece como etiqueta.
 */
export type ListFilter =
  | { key: string; label: string; type: 'select'; items: Item[]; withNone?: boolean; chipOnly?: boolean }
  | { key: string; label: string; type: 'toggle'; icon?: ReactNode; hint?: string; chipOnly?: boolean }
  | { key: string; label: string; type: 'multi'; items: Item[]; plural: string; searchPlaceholder?: string; chipOnly?: boolean }

export type FilterUpdates = Record<string, string | null>

const fmtDay = (d: string) => (/^\d{4}-\d{2}-\d{2}$/.test(d) ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : d)

function periodText(from: string | null, to: string | null) {
  if (from && to) return `${fmtDay(from)} a ${fmtDay(to)}`
  if (from) return `desde ${fmtDay(from)}`
  if (to) return `até ${fmtDay(to)}`
  return null
}

/** Texto do valor de um filtro ativo, para a etiqueta. */
function valueText(f: ListFilter, value: string) {
  if (f.type === 'toggle') return null
  if (f.type === 'select') {
    if (value === 'none') return `sem ${f.label.toLowerCase()}`
    return f.items.find((i) => i.id === value)?.name ?? '…'
  }
  const ids = value.split(',').filter(Boolean)
  if (ids.length > 2) return `${ids.length} ${f.plural}`
  return ids.map((id) => f.items.find((i) => i.id === id)?.name ?? '…').join(', ')
}

/**
 * Barra de filtros enxuta: busca, período e poucos filtros à vista; o resto em "Mais filtros (n)", num painel lateral.
 * Cada filtro ativo vira uma etiqueta removível, com "Limpar filtros". Quem usa continua dono do endereço:
 * onChange recebe as chaves que mudam (null = tirar) e onClear limpa tudo, como antes.
 */
export function ListFilters({
  params,
  filters,
  primary,
  period,
  search,
  trailing,
  activeCount,
  onChange,
  onClear,
}: {
  params: URLSearchParams
  filters: ListFilter[]
  /** Chaves dos filtros que ficam à vista na barra. */
  primary: string[]
  period?: { from: string; to: string; label?: string }
  /** Campo de busca (fica à esquerda e cresce). */
  search: ReactNode
  /** Controles extras no fim da barra (ex.: ordenar). */
  trailing?: ReactNode
  /** Quantos filtros contam para "Limpar filtros" (inclui a busca). */
  activeCount: number
  onChange: (updates: FilterUpdates) => void
  onClear: () => void
}) {
  const [panel, setPanel] = useState(false)
  const visible = filters.filter((f) => !f.chipOnly && primary.includes(f.key))
  const hidden = filters.filter((f) => !f.chipOnly && !primary.includes(f.key))
  const hiddenActive = hidden.filter((f) => params.get(f.key)).length
  const set = (key: string, value: string | null) => onChange({ [key]: value })

  const chips: { id: string; text: string; clear: FilterUpdates }[] = []
  if (period) {
    const t = periodText(params.get(period.from), params.get(period.to))
    if (t) chips.push({ id: 'period', text: `${period.label ?? 'Período'}: ${t}`, clear: { [period.from]: null, [period.to]: null } })
  }
  for (const f of filters) {
    const v = params.get(f.key)
    if (!v) continue
    const vt = valueText(f, v)
    chips.push({ id: f.key, text: vt === null ? f.label : `${f.label}: ${vt}`, clear: { [f.key]: null } })
  }

  return (
    <div className="mb-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-60 flex-1 basis-80">{search}</div>
        {period && <PeriodPicker params={params} period={period} onChange={onChange} />}
        {visible.map((f) => (
          <BarFilter key={f.key} f={f} value={params.get(f.key)} onChange={(v) => set(f.key, v)} />
        ))}
        {hidden.length > 0 && (
          <Button size="sm" variant="outline" className={cn('h-8', hiddenActive > 0 && 'border-[color:var(--brand)]')} onClick={() => setPanel(true)} aria-haspopup="dialog">
            <ListFilterIcon /> Mais filtros
            {hiddenActive > 0 && (
              <span className="ml-0.5 inline-flex min-w-5 items-center justify-center rounded-full bg-[color:var(--brand)] px-1.5 text-[11px] leading-5 font-semibold text-white tabular-nums" aria-label={`${hiddenActive} ativos`}>
                {hiddenActive}
              </span>
            )}
          </Button>
        )}
        {trailing}
      </div>

      {(chips.length > 0 || activeCount > 0) && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5" aria-label="Filtros ativos">
          {chips.length > 0 && <span className="text-xs text-muted-foreground">Filtros ativos:</span>}
          {chips.map((c) => (
            <span key={c.id} className="inline-flex max-w-72 items-center gap-1 rounded-full border bg-card py-0.5 pr-1 pl-2.5 text-xs">
              <span className="truncate">{c.text}</span>
              <button
                type="button"
                className="inline-flex size-5 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                onClick={() => onChange(c.clear)}
                aria-label={`Tirar o filtro ${c.text}`}
              >
                <XIcon className="size-3" />
              </button>
            </span>
          ))}
          {activeCount > 0 && (
            <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={onClear}>
              Limpar filtros
            </Button>
          )}
        </div>
      )}

      {hidden.length > 0 && (
        <Sheet open={panel} onOpenChange={setPanel}>
          <SheetContent side="right" className="w-full gap-0 sm:max-w-md">
            <SheetHeader className="border-b">
              <SheetTitle>Mais filtros</SheetTitle>
              <SheetDescription>A lista muda na hora, a cada escolha.</SheetDescription>
            </SheetHeader>
            <div className="flex-1 space-y-4 overflow-y-auto p-4">
              {hidden.map((f) => (
                <PanelFilter key={f.key} f={f} value={params.get(f.key)} onChange={(v) => set(f.key, v)} />
              ))}
            </div>
            <SheetFooter className="flex-row justify-between border-t">
              <Button
                variant="ghost"
                disabled={hiddenActive === 0}
                onClick={() => onChange(Object.fromEntries(hidden.map((f) => [f.key, null])))}
              >
                Limpar estes filtros
              </Button>
              <Button onClick={() => setPanel(false)}>Ver resultados</Button>
            </SheetFooter>
          </SheetContent>
        </Sheet>
      )}
    </div>
  )
}

function SelectFilter({ f, value, onChange, inPanel }: { f: Extract<ListFilter, { type: 'select' }>; value: string | null; onChange: (v: string | null) => void; inPanel?: boolean }) {
  const shown = value ? valueText(f, value) : 'todos'
  return (
    <Select value={value ?? ALL} onValueChange={(v) => onChange(v === ALL ? null : v)}>
      <SelectTrigger
        id={inPanel ? `filtro-${f.key}` : undefined}
        size="sm"
        className={cn(inPanel ? 'w-full' : 'w-auto max-w-60', value && 'border-[color:var(--brand)]')}
        aria-label={inPanel ? undefined : f.label}
      >
        {/* Na barra o rótulo vai junto ("Vendedor: todos"); no painel ele já está em cima. */}
        <SelectValue>{inPanel ? (value ? shown : 'Todos') : <span className="truncate"><span className="text-muted-foreground">{f.label}:</span> {shown}</span>}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>Todos</SelectItem>
        {f.withNone && <SelectItem value="none">Sem {f.label.toLowerCase()}</SelectItem>}
        {f.items.map((i) => (
          <SelectItem key={i.id} value={i.id}>
            {i.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

function MultiFilter({ f, value, onChange, className, inPanel }: { f: Extract<ListFilter, { type: 'multi' }>; value: string | null; onChange: (v: string | null) => void; className?: string; inPanel?: boolean }) {
  return (
    <CheckPicker
      className={cn('h-8', className, value && 'border-[color:var(--brand)]')}
      items={f.items}
      value={(value ?? '').split(',').filter(Boolean)}
      onChange={(v) => onChange(v.length ? v.join(',') : null)}
      allLabel={inPanel ? 'Todos' : `${f.label}: todos`}
      noneLabel={inPanel ? 'Escolha' : `${f.label}: escolha`}
      plural={f.plural}
      searchPlaceholder={f.searchPlaceholder}
      ariaLabel={f.label}
    />
  )
}

/** Filtro à vista na barra. */
function BarFilter({ f, value, onChange }: { f: ListFilter; value: string | null; onChange: (v: string | null) => void }) {
  if (f.type === 'select') return <SelectFilter f={f} value={value} onChange={onChange} />
  if (f.type === 'multi') return <MultiFilter f={f} value={value} onChange={onChange} className="w-auto max-w-60" />
  return (
    <Button size="sm" variant={value ? 'default' : 'outline'} className="h-8" onClick={() => onChange(value ? null : 'true')} aria-pressed={!!value} title={f.hint}>
      {f.icon} {f.label}
    </Button>
  )
}

/** Filtro dentro do painel "Mais filtros": rótulo em cima, controle na largura toda. */
function PanelFilter({ f, value, onChange }: { f: ListFilter; value: string | null; onChange: (v: string | null) => void }) {
  const id = `filtro-${f.key}`
  if (f.type === 'toggle')
    return (
      <div className="flex items-start justify-between gap-3 rounded-md border p-3">
        <div className="min-w-0">
          <Label htmlFor={id} className="gap-1.5 [&_svg]:size-4 [&_svg]:text-muted-foreground">
            {f.icon}
            {f.label}
          </Label>
          {f.hint && <p className="mt-0.5 text-xs text-muted-foreground">{f.hint}</p>}
        </div>
        <Switch id={id} checked={!!value} onCheckedChange={(c) => onChange(c ? 'true' : null)} />
      </div>
    )
  return (
    <div className="space-y-1.5">
      <Label htmlFor={f.type === 'select' ? id : undefined}>{f.label}</Label>
      {f.type === 'select' ? <SelectFilter f={f} value={value} onChange={onChange} inPanel /> : <MultiFilter f={f} value={value} onChange={onChange} className="w-full" inPanel />}
    </div>
  )
}

/** Período (de/até) num botão só: "Período: todos" ou "Período: 01/12/2026 a 22/12/2026". */
function PeriodPicker({ params, period, onChange }: { params: URLSearchParams; period: { from: string; to: string; label?: string }; onChange: (u: FilterUpdates) => void }) {
  const from = params.get(period.from)
  const to = params.get(period.to)
  const text = periodText(from, to)
  const label = period.label ?? 'Período'
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button size="sm" variant="outline" className={cn('h-8 font-normal', text && 'border-[color:var(--brand)]')} aria-label={`${label}: ${text ?? 'todos'}`}>
          <CalendarIcon className="text-muted-foreground" />
          <span className="text-muted-foreground">{label}:</span> {text ?? 'todos'}
          <ChevronDownIcon className="text-muted-foreground" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 space-y-3">
        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1">
            <Label htmlFor={`${period.from}-de`} className="text-xs">
              De
            </Label>
            <Input id={`${period.from}-de`} type="date" className="h-8" value={from ?? ''} onChange={(e) => onChange({ [period.from]: e.target.value || null })} />
          </div>
          <div className="space-y-1">
            <Label htmlFor={`${period.to}-ate`} className="text-xs">
              Até
            </Label>
            <Input id={`${period.to}-ate`} type="date" className="h-8" value={to ?? ''} onChange={(e) => onChange({ [period.to]: e.target.value || null })} />
          </div>
        </div>
        {text && (
          <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => onChange({ [period.from]: null, [period.to]: null })}>
            Limpar período
          </Button>
        )}
      </PopoverContent>
    </Popover>
  )
}
