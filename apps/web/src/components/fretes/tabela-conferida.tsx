// Selo "Tabela conferida" (controle interno, marcado à mão na tabela de frete): a tabela foi conferida com a
// transportadora e está liberada conforme o contrato, para a vigência informada. Vale para a versão publicada e a
// vigência do momento da conferência; publicar outra versão, mudar a vigência ou vencer pede conferir de novo.

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { BadgeCheckIcon, Loader2Icon } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { api, errorMessage } from '@/lib/api'
import { useAuth } from '@/lib/auth'

export interface Checked {
  label: string
  by: string
  at: string
  from?: string | null
  until: string | null
  note: string | null
}

const dayBr = (d: string) => d.slice(0, 10).split('-').reverse().join('/')

const describe = (c: Checked) =>
  `Conferida com a transportadora e liberada conforme o contrato${c.from && c.until ? `, vigência de ${dayBr(c.from)} a ${dayBr(c.until)}` : c.until ? `, até ${dayBr(c.until)}` : ''}. Marcada por ${c.by} em ${dayBr(c.at)}${c.note ? `. ${c.note}` : ''}`

export function useCheckedTables() {
  return useQuery({ queryKey: ['fretes', 'tabelas-conferidas'], queryFn: () => api.get<Record<string, Checked>>('/fretes/tabelas-conferidas'), staleTime: 60_000 })
}

function Seal() {
  return (
    <Badge variant="outline" className="border-[#0ca30c]/50 text-[#006300] dark:text-[#0ca30c]">
      <BadgeCheckIcon aria-hidden /> Tabela conferida
    </Badge>
  )
}

/** Na cotação: só mostra o selo da tabela usada (a marcação é feita em Tabelas de frete). */
export function CheckedTableBadge({ tableId, map }: { tableId: string | null; map: Record<string, Checked> | undefined }) {
  const c = tableId ? map?.[tableId] : undefined
  if (!c || !tableId) return null
  return (
    <Link to={`/fretes/tabelas/${tableId}`} title={describe(c)} onClick={(e) => e.stopPropagation()}>
      <Seal />
    </Link>
  )
}

interface TableInfo {
  id: string
  name: string
  validFrom: string
  validTo: string
  publishedVersionId: string | null
}

/** Em Tabelas de frete: selo ou botão "Marcar conferida" (quem edita tabelas). */
export function TableCheckControl({ table, map }: { table: TableInfo; map: Record<string, Checked> | undefined }) {
  const { can } = useAuth()
  const [open, setOpen] = useState(false)
  const c = map?.[table.id]
  const editable = can('fretes_tabelas', 'edit')
  if (!c && (!editable || !table.publishedVersionId)) return null
  return (
    <span onClick={(e) => e.stopPropagation()}>
      {c ? (
        <button type="button" onClick={() => editable && setOpen(true)} title={describe(c)}>
          <Seal />
        </button>
      ) : (
        <button type="button" className="text-xs text-muted-foreground underline-offset-2 hover:underline" onClick={() => setOpen(true)} title="Marcar que a tabela foi conferida com a transportadora e está liberada conforme o contrato">
          Marcar conferida
        </button>
      )}
      {open && <CheckedDialog table={table} current={c} onClose={() => setOpen(false)} />}
    </span>
  )
}

function CheckedDialog({ table, current, onClose }: { table: TableInfo; current?: Checked; onClose: () => void }) {
  const qc = useQueryClient()
  const [note, setNote] = useState(current?.note ?? '')
  const save = useMutation({
    mutationFn: (remove: boolean) => api.put('/fretes/tabelas-conferidas', { tableId: table.id, note: note.trim() || null, remove }),
    onSuccess: (_, remove) => (toast.success(remove ? 'Selo removido.' : 'Tabela marcada como conferida.'), void qc.invalidateQueries({ queryKey: ['fretes', 'tabelas-conferidas'] }), onClose()),
    onError: (e) => toast.error(errorMessage(e)),
  })
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Tabela conferida</DialogTitle>
          <DialogDescription>
            Controle interno: a tabela <b>{table.name}</b> foi conferida com a transportadora e está liberada conforme o contrato, para a vigência de{' '}
            <b>
              {dayBr(table.validFrom)} a {dayBr(table.validTo)}
            </b>
            . O selo aparece nas tabelas e nas cotações até o fim da vigência. Se outra versão for publicada ou a vigência mudar, ele some para conferir de novo.
          </DialogDescription>
        </DialogHeader>
        {current && (
          <p className="text-xs text-muted-foreground">
            Marcada por {current.by} em {dayBr(current.at)}.
          </p>
        )}
        <div className="space-y-1.5">
          <Label htmlFor="tc-obs">Observação (opcional)</Label>
          <Input id="tc-obs" maxLength={300} placeholder="Ex.: conferida com o comercial da transportadora, contrato 2027" value={note} onChange={(e) => setNote(e.target.value)} />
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
          <Button disabled={save.isPending} onClick={() => save.mutate(false)}>
            {save.isPending && <Loader2Icon className="animate-spin" aria-hidden />} Marcar conferida
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
