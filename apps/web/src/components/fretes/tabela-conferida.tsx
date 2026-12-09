// Selo "Tabela conferida" (controle interno, marcado à mão): o operador sabe que a tabela (ou a cotação online) já foi
// conferida com a transportadora para o ano. Some sozinho depois da data escolhida.

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { BadgeCheckIcon, Loader2Icon } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { api, errorMessage } from '@/lib/api'
import { useAuth } from '@/lib/auth'

interface Checked {
  label: string
  by: string
  at: string
  until: string | null
  note: string | null
}

const dayBr = (d: string) => d.slice(0, 10).split('-').reverse().join('/')

export function useCheckedTables() {
  return useQuery({ queryKey: ['fretes', 'tabelas-conferidas'], queryFn: () => api.get<Record<string, Checked>>('/fretes/tabelas-conferidas'), staleTime: 60_000 })
}

/** Chave do selo: a tabela do CRM ou a opção da cotação online. */
export const checkedKey = (r: { tableId: string | null; online?: string | null; quoteName: string }) => r.tableId ?? `online:${r.online ?? ''}:${r.quoteName}`

export function CheckedTableBadge({ r, map }: { r: { tableId: string | null; online?: string | null; quoteName: string; tableName?: string | null }; map: Record<string, Checked> | undefined }) {
  const { can } = useAuth()
  const [open, setOpen] = useState(false)
  const c = map?.[checkedKey(r)]
  const editable = can('fretes_tabelas', 'edit')
  if (!c && !editable) return null
  return (
    <>
      {c ? (
        <button type="button" onClick={() => editable && setOpen(true)} title={`Conferida com a transportadora por ${c.by} em ${dayBr(c.at)}${c.until ? `, vale até ${dayBr(c.until)}` : ''}${c.note ? `. ${c.note}` : ''}`}>
          <Badge variant="outline" className="border-[#0ca30c]/50 text-[#006300] dark:text-[#0ca30c]">
            <BadgeCheckIcon aria-hidden /> Tabela conferida
          </Badge>
        </button>
      ) : (
        <button type="button" className="text-[11px] text-muted-foreground underline-offset-2 hover:underline print:hidden" onClick={() => setOpen(true)} title="Marcar como conferida com a transportadora (controle interno)">
          Marcar conferida
        </button>
      )}
      {open && <CheckedDialog r={r} current={c} onClose={() => setOpen(false)} />}
    </>
  )
}

function CheckedDialog({ r, current, onClose }: { r: { tableId: string | null; online?: string | null; quoteName: string; tableName?: string | null }; current?: Checked; onClose: () => void }) {
  const qc = useQueryClient()
  const year = new Date().getFullYear()
  const [until, setUntil] = useState(current?.until ?? `${year}-12-31`)
  const [note, setNote] = useState(current?.note ?? '')
  const label = [r.quoteName, r.tableName].filter(Boolean).join(' · ')
  const save = useMutation({
    mutationFn: (remove: boolean) => api.put('/fretes/tabelas-conferidas', { key: checkedKey(r), label, until, note: note.trim() || null, remove }),
    onSuccess: (_, remove) => (toast.success(remove ? 'Selo removido.' : 'Tabela marcada como conferida.'), void qc.invalidateQueries({ queryKey: ['fretes', 'tabelas-conferidas'] }), onClose()),
    onError: (e) => toast.error(errorMessage(e)),
  })
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Tabela conferida</DialogTitle>
          <DialogDescription>Controle interno: marca que a tabela ({label}) foi conferida com a transportadora. O selo aparece na cotação até a data escolhida e some depois, para conferir de novo.</DialogDescription>
        </DialogHeader>
        {current && (
          <p className="text-xs text-muted-foreground">
            Marcada por {current.by} em {dayBr(current.at)}.
          </p>
        )}
        <div className="grid gap-3 sm:grid-cols-[10rem_1fr]">
          <div className="space-y-1.5">
            <Label htmlFor="tc-ate">Vale até</Label>
            <Input id="tc-ate" type="date" value={until ?? ''} onChange={(e) => setUntil(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="tc-obs">Observação (opcional)</Label>
            <Input id="tc-obs" maxLength={300} placeholder="Ex.: tabela 2027 confirmada com o comercial" value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
        </div>
        <DialogFooter>
          {current && (
            <Button variant="ghost" className="mr-auto text-destructive" disabled={save.isPending} onClick={() => save.mutate(true)}>
              Tirar o selo
            </Button>
          )}
          <Button variant="outline" onClick={onClose}>
            Cancelar
          </Button>
          <Button disabled={save.isPending || !until} onClick={() => save.mutate(false)}>
            {save.isPending && <Loader2Icon className="animate-spin" aria-hidden />} Marcar conferida
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
