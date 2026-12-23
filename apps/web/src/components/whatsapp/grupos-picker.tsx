import { useQuery } from '@tanstack/react-query'
import { Loader2Icon, LockIcon, SearchIcon, UsersIcon } from 'lucide-react'
import { useState } from 'react'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { api } from '@/lib/api'
import { cn } from '@/lib/utils'

export interface GroupTarget {
  jid: string
  name: string | null
}

interface WaNumber {
  id: string
  name: string
  phone: string | null
  status: string
}

interface GroupRow extends GroupTarget {
  size: number | null
  adminsOnly: boolean
}

/** Números que a pessoa usa no chat (só os de atendimento). */
export function useSendableNumbers(enabled = true) {
  return useQuery({ queryKey: ['whatsapp-grupos', 'numeros'], queryFn: () => api.get<WaNumber[]>('/whatsapp-grupos/numeros'), enabled })
}

/**
 * Escolha do número e dos grupos dele (Marketing › Grupos do WhatsApp e "também no WhatsApp" das postagens).
 * Os grupos vêm do WhatsApp do número; desconectado, aparecem os que já têm conversa no CRM.
 */
export function GroupsPicker({ numberId, groups, onNumber, onGroups, disabled }: { numberId: string; groups: GroupTarget[]; onNumber: (id: string) => void; onGroups: (g: GroupTarget[]) => void; disabled?: boolean }) {
  const numbers = useSendableNumbers()
  const list = useQuery({ queryKey: ['whatsapp-grupos', 'grupos', numberId], queryFn: () => api.get<{ groups: GroupRow[]; warning: string | null }>(`/whatsapp-grupos/numeros/${numberId}/grupos`), enabled: !!numberId, staleTime: 120_000 })
  const [search, setSearch] = useState('')
  const term = search.trim().toLocaleLowerCase('pt-BR')
  const rows = (list.data?.groups ?? []).filter((g) => !term || (g.name ?? '').toLocaleLowerCase('pt-BR').includes(term))
  const picked = new Set(groups.map((g) => g.jid))
  const toggle = (g: GroupRow, on: boolean) => onGroups(on ? [...groups, { jid: g.jid, name: g.name }] : groups.filter((x) => x.jid !== g.jid))
  const allShown = rows.length > 0 && rows.every((g) => picked.has(g.jid))

  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <Label htmlFor="wa-number">Número que envia</Label>
        <Select
          value={numberId}
          onValueChange={(v) => {
            onNumber(v)
            onGroups([])
          }}
          disabled={disabled || numbers.isLoading}
        >
          <SelectTrigger id="wa-number" className="w-full">
            <SelectValue placeholder={numbers.isLoading ? 'Carregando…' : numbers.data?.length ? 'Escolha o número' : 'Nenhum número disponível para você'} />
          </SelectTrigger>
          <SelectContent>
            {(numbers.data ?? []).map((n) => (
              <SelectItem key={n.id} value={n.id}>
                {n.name}
                {n.phone ? ` · ${n.phone}` : ''}
                {n.status !== 'CONECTADO' ? ' (desconectado)' : ''}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {numberId && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <Label>Grupos ({groups.length} escolhido{groups.length === 1 ? '' : 's'})</Label>
            {rows.length > 0 && !disabled && (
              <button type="button" className="text-xs font-medium text-primary hover:underline" onClick={() => onGroups(allShown ? groups.filter((g) => !rows.some((r) => r.jid === g.jid)) : [...groups, ...rows.filter((r) => !picked.has(r.jid)).map((r) => ({ jid: r.jid, name: r.name }))])}>
                {allShown ? 'Desmarcar os da lista' : 'Marcar os da lista'}
              </button>
            )}
          </div>
          <div className="relative">
            <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input className="pl-8" placeholder="Buscar grupo" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Buscar grupo" />
          </div>
          {list.data?.warning && <p className="text-xs text-amber-700 dark:text-amber-400">{list.data.warning}</p>}
          <div className="max-h-64 overflow-y-auto rounded-md border">
            {list.isLoading ? (
              <p className="flex items-center gap-2 p-3 text-sm text-muted-foreground">
                <Loader2Icon className="size-4 animate-spin" aria-hidden /> Buscando os grupos do número…
              </p>
            ) : list.isError ? (
              <p className="p-3 text-sm text-destructive">Não foi possível buscar os grupos.</p>
            ) : !rows.length ? (
              <p className="p-3 text-sm text-muted-foreground">{term ? 'Nenhum grupo com esse nome.' : 'O número não participa de nenhum grupo.'}</p>
            ) : (
              rows.map((g) => (
                <label key={g.jid} className={cn('flex cursor-pointer items-center gap-3 border-b px-3 py-2 text-sm last:border-b-0 hover:bg-muted/50', picked.has(g.jid) && 'bg-primary/5')}>
                  <Checkbox checked={picked.has(g.jid)} onCheckedChange={(c) => toggle(g, !!c)} disabled={disabled} />
                  <UsersIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                  <span className="min-w-0 flex-1 truncate">{g.name ?? 'Grupo sem nome'}</span>
                  {g.adminsOnly && (
                    <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground" title="Só administradores mandam mensagem: o número precisa ser administrador.">
                      <LockIcon className="size-3" aria-hidden /> só admins
                    </span>
                  )}
                  {g.size != null && <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{g.size} pessoas</span>}
                </label>
              ))
            )}
          </div>
          {groups.some((g) => !(list.data?.groups ?? []).some((r) => r.jid === g.jid)) && list.data && (
            <p className="text-xs text-muted-foreground">Alguns grupos escolhidos não aparecem mais na lista do número (o número pode ter saído deles).</p>
          )}
        </div>
      )}
    </div>
  )
}
