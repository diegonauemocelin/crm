import { ChevronDownIcon } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'

type Item = { id: string; name: string; hint?: string }

/**
 * Seleção de vários itens com busca, "Marcar todas" e "Desmarcar todas" (filtros das telas de fretes).
 * emptyMeansAll: lista vazia = todos marcados (transportadoras); sem ele, vazia = nenhum filtro (divergências).
 */
export function CheckPicker({
  items,
  value,
  onChange,
  allLabel,
  noneLabel,
  plural,
  searchPlaceholder,
  emptyMeansAll = true,
  sort = true,
  className,
  ariaLabel,
}: {
  items: Item[]
  value: string[]
  onChange: (v: string[]) => void
  /** Texto quando tudo vale (lista vazia). */
  allLabel: string
  /** Texto com tudo desmarcado (só com emptyMeansAll). */
  noneLabel?: string
  /** "transportadoras", "divergências": vira "3 transportadoras". */
  plural: string
  searchPlaceholder?: string
  emptyMeansAll?: boolean
  sort?: boolean
  className?: string
  ariaLabel?: string
}) {
  const [term, setTerm] = useState('')
  const [cleared, setCleared] = useState(false)
  const list = sort ? [...items].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')) : items
  const norm = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  const shown = list.filter((c) => !term.trim() || norm(`${c.name} ${c.hint ?? ''}`).includes(norm(term.trim())))
  const all = emptyMeansAll && !value.length && !cleared
  const isOn = (id: string) => all || value.includes(id)
  const toggle = (id: string) => {
    const base = all ? list.map((c) => c.id) : value
    const next = base.includes(id) ? base.filter((x) => x !== id) : [...base, id]
    if (!emptyMeansAll) return onChange(next)
    if (!next.length) {
      setCleared(true)
      onChange([])
      return
    }
    setCleared(false)
    onChange(next.length === list.length ? [] : next)
  }
  const markAll = () => {
    setCleared(false)
    onChange(emptyMeansAll ? [] : list.map((c) => c.id))
  }
  const unmarkAll = () => {
    setCleared(emptyMeansAll)
    onChange([])
  }
  const label =
    all || (!emptyMeansAll && !value.length)
      ? allLabel
      : !value.length
        ? (noneLabel ?? allLabel)
        : value.length === 1
          ? (items.find((c) => c.id === value[0])?.name ?? `1 ${plural}`)
          : `${value.length} ${plural}`
  return (
    <Popover onOpenChange={(o) => !o && cleared && !value.length && setCleared(false)}>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" className={cn('w-56 justify-between font-normal', !all && value.length > 0 && 'border-primary/60', className)} aria-label={ariaLabel ?? plural}>
          <span className="truncate">{label}</span>
          <ChevronDownIcon className="size-4 opacity-50" aria-hidden />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-80 p-2" align="start">
        {items.length > 8 && <Input className="mb-2 h-8" placeholder={searchPlaceholder ?? 'Buscar'} value={term} onChange={(e) => setTerm(e.target.value)} />}
        <div className="mb-1 flex gap-3 text-xs">
          <button type="button" className="underline underline-offset-2" onClick={markAll}>
            Marcar todas
          </button>
          <button type="button" className="underline underline-offset-2" onClick={unmarkAll}>
            Desmarcar todas
          </button>
        </div>
        <div className="max-h-72 space-y-0.5 overflow-y-auto">
          {shown.map((c) => (
            <label key={c.id} className="flex cursor-pointer items-start gap-2 rounded px-1 py-1 text-sm hover:bg-muted">
              <Checkbox checked={isOn(c.id)} onCheckedChange={() => toggle(c.id)} className="mt-0.5" />
              <span className="min-w-0">
                <span className="block truncate">{c.name}</span>
                {c.hint && <span className="block text-xs text-muted-foreground">{c.hint}</span>}
              </span>
            </label>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  )
}

/** Seletor de transportadoras (vazio = todas). */
export function CarrierPicker({ carriers, value, onChange, className }: { carriers: { id: string; name: string; hint?: string }[]; value: string[]; onChange: (v: string[]) => void; className?: string }) {
  // "!" na frente = todas menos as que vêm depois (com muitas transportadoras, o endereço fica curto).
  const selected = value[0] === '!' ? carriers.map((c) => c.id).filter((id) => !value.includes(id)) : value
  const change = (v: string[]) => {
    if (v.length > 20 && v.length > carriers.length / 2) {
      const set = new Set(v)
      onChange(['!', ...carriers.map((c) => c.id).filter((id) => !set.has(id))])
    } else onChange(v)
  }
  return (
    <CheckPicker
      items={carriers}
      value={selected}
      onChange={change}
      allLabel="Todas as transportadoras"
      noneLabel="Escolha as transportadoras"
      plural="transportadoras"
      searchPlaceholder="Buscar transportadora"
      ariaLabel="Transportadoras"
      className={className}
    />
  )
}

/** Lê e grava a lista de transportadoras no endereço (?transportadora=id1,id2). */
export const carrierParam = (v: string | null) => (v ?? '').split(',').filter((x, i) => (i === 0 && x === '!') || /^([0-9a-f-]{36}|cnpj-\d{14})$/i.test(x))
