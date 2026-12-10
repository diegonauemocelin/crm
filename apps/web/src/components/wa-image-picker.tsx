import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'

/** Imagem do WhatsApp: escolhida na biblioteca de imagens do marketing (E-mail marketing › imagens); o texto vira a legenda. */
export function WaImagePicker({ value, onChange, disabled }: { value: string | null; onChange: (id: string | null) => void; disabled?: boolean }) {
  const q = useQuery({ queryKey: ['email-images'], queryFn: () => api.get<{ id: string; name: string | null; url: string }[]>('/email/imagens'), staleTime: 60_000 })
  const list = q.data ?? []
  const cur = list.find((i) => i.id === value)
  return (
    <div className="space-y-1.5">
      <p className="text-sm font-medium">Imagem (opcional)</p>
      <div className="flex flex-wrap items-center gap-2">
        {cur && <img src={cur.url} alt="" className="size-14 rounded-md border object-cover" />}
        <select className="h-9 min-w-0 flex-1 rounded-md border bg-transparent px-2 text-sm" value={value ?? ''} onChange={(e) => onChange(e.target.value || null)} disabled={disabled} aria-label="Imagem do WhatsApp">
          <option value="">Sem imagem (só o texto)</option>
          {list.map((i, n) => (
            <option key={i.id} value={i.id}>
              {i.name ?? `Imagem ${n + 1}`}
            </option>
          ))}
          {value && !cur && !q.isLoading && <option value={value}>Imagem apagada</option>}
        </select>
      </div>
      <p className="text-xs text-muted-foreground">As imagens vêm da biblioteca do marketing (envie em E-mail marketing, no editor, aba Imagens). Com imagem, a mensagem vai como legenda dela.</p>
    </div>
  )
}

