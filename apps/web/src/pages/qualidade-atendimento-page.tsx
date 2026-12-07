// Qualidade do atendimento no WhatsApp: modo (regras, regras + IA, IA diária), números monitorados, apontamentos por
// vendedor (número) e o gasto da IA no mês.

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangleIcon, Loader2Icon } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { toast } from 'sonner'
import { MultiSelect } from '@/components/multi-select'
import { ErrorState, PageHeader, RequirePermission, TableSkeleton } from '@/components/page'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { api, errorMessage } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { cn } from '@/lib/utils'

type Mode = 'REGRAS' | 'REGRAS_IA' | 'IA_DIARIA'
interface Config {
  enabled: boolean
  mode: Mode
  numberIds: string[]
  dailyHour: number
  dailyMax: number
  audio: boolean
}
interface Flag {
  id: string
  conversationId: string
  code: string
  level: 'VERMELHO' | 'AMARELO'
  source: 'REGRA' | 'IA'
  reason: string
  snippet: string | null
  author: string | null
  aiVerdict: string | null
  createdAt: string
  resolvedAt: string | null
  resolvedByName: string | null
  conversation: { id: string; name: string | null; phone: string | null } | null
  numberName: string | null
}
interface View {
  config: Config
  codes: Record<string, string>
  audio: { hasKey: boolean }
  ai: { month: string | null; calls: number; usd: number; error: string | null; hasKey: boolean }
  numbers: { id: string; name: string }[]
  byNumber: { numberId: string; name: string; total: number; red: number; open: number; byCode: Record<string, number> }[]
  discarded: number
  flags: Flag[]
}

const MODES: { id: Mode; title: string; hint: string }[] = [
  { id: 'REGRAS', title: 'Só regras (grátis)', hint: 'Marca frases como "não tenho / sem estoque" sem alternativa e respostas secas. Sem custo; pode marcar alguns casos que não são problema.' },
  { id: 'REGRAS_IA', title: 'Regras + IA nas marcadas', hint: 'A IA (Claude Haiku) lê só as conversas que as regras marcaram e confirma ou descarta. Poucos reais por mês.' },
  { id: 'IA_DIARIA', title: 'Regras + IA em todas do dia', hint: 'Além disso, uma vez por dia a IA lê as conversas com mensagem do vendedor naquele dia (até o teto). Pega também quem não mandou orçamento ou deixou o cliente sem resposta.' },
]

export function QualidadeAtendimentoPage() {
  return (
    <RequirePermission module="monitoramento">
      <Quality />
    </RequirePermission>
  )
}

function Quality() {
  const { can } = useAuth()
  const edit = can('monitoramento', 'edit')
  const [days, setDays] = useState(30)
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['whatsapp', 'qualidade', days], queryFn: () => api.get<View>(`/whatsapp/qualidade?dias=${days}`) })
  const [cfg, setCfg] = useState<Config | null>(null)
  const c = cfg ?? q.data?.config ?? null
  const save = useMutation({
    mutationFn: () => api.put('/whatsapp/qualidade/config', { ...(c ?? {}) }),
    onSuccess: () => {
      toast.success('Configuração salva.')
      setCfg(null)
      void qc.invalidateQueries({ queryKey: ['whatsapp', 'qualidade'] })
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  if (q.isLoading) return <TableSkeleton />
  if (q.error || !q.data || !c) return <ErrorState error={q.error} onRetry={() => q.refetch()} />
  const d = q.data
  const set = (p: Partial<Config>) => setCfg({ ...c, ...p })
  return (
    <div className="space-y-4">
      <PageHeader
        title="Qualidade do atendimento"
        description="Analisa o que os vendedores escrevem no WhatsApp: quem diz que não tem a peça sem oferecer alternativa, responde seco ou não tenta vender. A conversa fica marcada com cor na lista e um aviso no chat (só para quem monitora)."
      />
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Como analisar</CardTitle>
          <CardDescription>Escolha o formato. Dá para trocar a qualquer momento.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <label className="flex items-center gap-3 text-sm">
            <Switch checked={c.enabled} onCheckedChange={(v) => set({ enabled: v })} disabled={!edit} /> Analisar as conversas
          </label>
          <div className="space-y-1">
            <label className="flex items-center gap-3 text-sm">
              <Switch checked={c.audio !== false} onCheckedChange={(v) => set({ audio: v })} disabled={!edit} /> Transcrever os áudios (do vendedor e do cliente)
            </label>
            <p className="pl-12 text-xs text-muted-foreground">O que é falado em áudio entra na análise, como texto. A transcrição usa o Gemini (a mesma chave da transcrição do chat), mesmo com a transcrição automática desligada.</p>
            {c.audio !== false && !d.audio.hasKey && <p className="pl-12 text-sm text-amber-700 dark:text-amber-300">Falta a chave do Gemini (Assistente ML › Configurações ou e-mail marketing): sem ela, os áudios ficam de fora.</p>}
          </div>
          <div className="grid gap-2 md:grid-cols-3">
            {MODES.map((m) => (
              <button key={m.id} type="button" disabled={!edit} onClick={() => set({ mode: m.id })} className={cn('rounded-md border p-3 text-left text-sm transition-colors', c.mode === m.id ? 'border-primary bg-primary/5' : 'hover:bg-muted/50')}>
                <span className="block font-medium">{m.title}</span>
                <span className="mt-1 block text-xs text-muted-foreground">{m.hint}</span>
              </button>
            ))}
          </div>
          <div className="grid gap-4 md:grid-cols-3">
            <div className="space-y-1.5">
              <Label>Números monitorados</Label>
              <MultiSelect items={d.numbers} value={c.numberIds} onChange={(v) => set({ numberIds: v })} placeholder="Todos os números" disabled={!edit} />
            </div>
            {c.mode === 'IA_DIARIA' && (
              <>
                <div className="space-y-1.5">
                  <Label htmlFor="q-hour">Hora da análise diária</Label>
                  <Input id="q-hour" type="number" min={0} max={23} value={c.dailyHour} onChange={(e) => set({ dailyHour: Math.min(23, Math.max(0, Number(e.target.value) || 0)) })} disabled={!edit} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="q-max">Máximo de conversas por dia (teto de custo)</Label>
                  <Input id="q-max" type="number" min={10} max={5000} value={c.dailyMax} onChange={(e) => set({ dailyMax: Math.min(5000, Math.max(10, Number(e.target.value) || 300)) })} disabled={!edit} />
                </div>
              </>
            )}
          </div>
          {c.mode !== 'REGRAS' && !d.ai.hasKey && <p className="text-sm text-amber-700 dark:text-amber-300">Falta a chave da Anthropic (a mesma do Assistente ML › Configurações › IA).</p>}
          <p className="text-xs text-muted-foreground">
            IA no mês: {d.ai.calls} análise(s), cerca de US$ {d.ai.usd.toLocaleString('pt-BR', { maximumFractionDigits: 4 })} (Claude Haiku 5.5). Antes de enviar, o CRM tira telefone, e-mail, CPF e CNPJ do texto.
            {d.ai.error ? ` Último erro: ${d.ai.error}` : ''}
          </p>
          {edit && cfg && (
            <Button onClick={() => save.mutate()} disabled={save.isPending}>
              {save.isPending && <Loader2Icon className="animate-spin" />} Salvar
            </Button>
          )}
        </CardContent>
      </Card>

      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-muted-foreground">Período:</span>
        {[7, 30, 90].map((n) => (
          <Button key={n} size="sm" variant={days === n ? 'secondary' : 'ghost'} onClick={() => setDays(n)}>
            {n} dias
          </Button>
        ))}
        {d.discarded > 0 && <span className="text-xs text-muted-foreground">{d.discarded} marcação(ões) descartada(s) pela IA (não eram problema).</span>}
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Por vendedor (número)</CardTitle>
        </CardHeader>
        <CardContent>
          {!d.byNumber.length ? (
            <p className="text-sm text-muted-foreground">Nada apontado no período.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Número</TableHead>
                  <TableHead className="text-right">Apontamentos</TableHead>
                  <TableHead className="text-right">Vermelhos</TableHead>
                  <TableHead className="text-right">Em aberto</TableHead>
                  <TableHead>Motivos</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {d.byNumber.map((n) => (
                  <TableRow key={n.numberId}>
                    <TableCell>{n.name}</TableCell>
                    <TableCell className="text-right tabular-nums">{n.total}</TableCell>
                    <TableCell className="text-right tabular-nums text-destructive">{n.red}</TableCell>
                    <TableCell className="text-right tabular-nums">{n.open}</TableCell>
                    <TableCell className="text-xs">
                      {Object.entries(n.byCode)
                        .map(([k, v]) => `${d.codes[k] ?? k}: ${v}`)
                        .join(' · ')}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Apontamentos</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {!d.flags.length && <p className="text-sm text-muted-foreground">Nenhum apontamento no período.</p>}
          {d.flags.map((f) => (
            <div key={f.id} className={cn('flex flex-wrap items-start gap-2 rounded-md border p-2 text-sm', f.resolvedAt && 'opacity-60')}>
              <AlertTriangleIcon className={cn('mt-0.5 size-4 shrink-0', f.level === 'VERMELHO' ? 'text-red-600' : 'text-amber-500')} />
              <div className="min-w-0 flex-1">
                <p>
                  <span className="font-medium">{f.reason}</span>
                  {f.snippet && <span className="text-muted-foreground"> — “{f.snippet.slice(0, 160)}”</span>}
                </p>
                <p className="text-xs text-muted-foreground">
                  {new Date(f.createdAt).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })} · {f.numberName ?? 'número'}
                  {f.author ? ` · ${f.author}` : ''} · {f.conversation?.name ?? 'cliente'}
                  {f.resolvedAt ? ` · visto por ${f.resolvedByName ?? '—'}` : ''}
                </p>
              </div>
              <Badge variant="outline">{f.source === 'IA' ? 'IA' : f.aiVerdict === 'CONFIRMADO' ? 'Regra + IA' : f.aiVerdict === 'DESCARTADO' ? 'Descartada pela IA' : 'Regra'}</Badge>
              {f.conversation && (
                <Button size="sm" variant="ghost" asChild>
                  <Link to={`/chat?monitorar=1&conversa=${f.conversation.id}`}>Abrir conversa</Link>
                </Button>
              )}
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  )
}
