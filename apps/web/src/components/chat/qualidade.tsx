// Qualidade do atendimento no chat: aviso com o que foi apontado na conversa (regras ou IA), para quem monitora.

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangleIcon, CheckIcon, Loader2Icon, SparklesIcon } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { api, errorMessage } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { cn } from '@/lib/utils'

export interface QualityFlag {
  id: string
  code: string
  level: 'VERMELHO' | 'AMARELO'
  source: 'REGRA' | 'IA'
  reason: string
  snippet: string | null
  author: string | null
  aiVerdict: string | null
  createdAt: string
}

export function QualityBanner({ conversationId }: { conversationId: string }) {
  const { can } = useAuth()
  const allowed = can('monitoramento', 'view')
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['chat', 'qualidade', conversationId], queryFn: () => api.get<QualityFlag[]>(`/whatsapp/qualidade/conversa/${conversationId}`), enabled: allowed, staleTime: 60_000 })
  const done = () => {
    void qc.invalidateQueries({ queryKey: ['chat', 'qualidade', conversationId] })
    void qc.invalidateQueries({ queryKey: ['chat'] })
  }
  const seen = useMutation({ mutationFn: () => api.post(`/whatsapp/qualidade/conversa/${conversationId}/visto`, {}), onSuccess: done, onError: (e) => toast.error(errorMessage(e)) })
  const ai = useMutation({
    mutationFn: () => api.post<{ ok: boolean; message?: string; result?: { problema: boolean; motivo: string } }>(`/whatsapp/qualidade/conversa/${conversationId}/analisar`, {}),
    onSuccess: (r) => {
      if (!r.ok) toast.error(r.message ?? 'A IA não respondeu.')
      else toast[r.result?.problema ? 'warning' : 'success'](r.result?.problema ? `IA: ${r.result.motivo}` : 'IA: nenhum problema no atendimento desta conversa.')
      done()
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  const flags = q.data ?? []
  if (!allowed || !flags.length) return null
  const red = flags.some((f) => f.level === 'VERMELHO')
  return (
    <div className={cn('flex flex-wrap items-start gap-2 border-t px-3 py-2 text-sm', red ? 'bg-red-50 text-red-800 dark:bg-red-500/10 dark:text-red-200' : 'bg-amber-50 text-amber-900 dark:bg-amber-500/10 dark:text-amber-200')}>
      <AlertTriangleIcon className="mt-0.5 size-4 shrink-0" />
      <div className="min-w-0 flex-1 space-y-0.5">
        {flags.slice(0, 3).map((f) => (
          <p key={f.id}>
            <span className="font-medium">{f.reason}</span>
            {f.snippet && <span className="opacity-80"> — “{f.snippet.slice(0, 140)}”</span>}
            <span className="text-xs opacity-70">
              {' '}
              ({f.source === 'IA' ? 'IA' : f.aiVerdict === 'CONFIRMADO' ? 'regra, confirmada pela IA' : 'regra'}
              {f.author ? ` · ${f.author}` : ''})
            </span>
          </p>
        ))}
      </div>
      <Button size="sm" variant="ghost" className="h-7" disabled={ai.isPending} onClick={() => ai.mutate()} title="A IA lê a conversa agora (Claude Haiku)">
        {ai.isPending ? <Loader2Icon className="animate-spin" /> : <SparklesIcon />} Analisar com IA
      </Button>
      <Button size="sm" variant="outline" className="h-7" disabled={seen.isPending} onClick={() => seen.mutate()}>
        <CheckIcon /> Visto
      </Button>
    </div>
  )
}
