import { useQuery, useQueryClient } from '@tanstack/react-query'
import { FlaskConicalIcon, Loader2Icon, SaveIcon, TruckIcon } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { toast } from 'sonner'
import { ErrorState, formatDateTime, TableSkeleton } from '@/components/page'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { api, errorMessage } from '@/lib/api'
import { useAuth } from '@/lib/auth'

type Target = 'TRANSPORTE' | 'ENTREGUE'

interface SituacaoLog {
  id: string
  shipmentCode: number | null
  invoiceNumber: string | null
  orderCode: string | null
  carrier: string | null
  target: Target
  targetLabel: string
  result: 'ENVIADO' | 'ERRO' | 'IGNORADO' | 'SEM_PEDIDO' | 'TESTE_OK' | 'TESTE_ERRO'
  message: string | null
  responseStatus: number | null
  attempts: number
  updatedAt: string
}

interface SituacaoConfig {
  enabled: boolean
  excluded: string[]
  latest: SituacaoLog[]
}

interface TestResult {
  ok: boolean
  method: string
  path: string
  requestBody: unknown
  responseStatus: number
  response: unknown
  entregaId: string
  carrier: string | null
  statusBefore: { code: number | null; name: string | null }
}

const RESULT: Record<SituacaoLog['result'], { label: string; variant: 'default' | 'secondary' | 'destructive' | 'outline' }> = {
  ENVIADO: { label: 'Enviado', variant: 'default' },
  ERRO: { label: 'Erro', variant: 'destructive' },
  IGNORADO: { label: 'Não enviado', variant: 'outline' },
  SEM_PEDIDO: { label: 'Sem pedido da Magazord', variant: 'secondary' },
  TESTE_OK: { label: 'Teste enviado', variant: 'default' },
  TESTE_ERRO: { label: 'Teste com erro', variant: 'destructive' },
}

/** Configurações › Loja virtual (Magazord): situação do pedido na Magazord pelo rastreio dos Fretes. */
export function MagazordSituacaoCard({ magazordEnabled }: { magazordEnabled: boolean }) {
  const q = useQuery({ queryKey: ['magazord-situacao'], queryFn: () => api.get<SituacaoConfig>('/integracoes/magazord/situacao-rastreio'), refetchInterval: 60_000 })
  if (q.error) return <ErrorState error={q.error} onRetry={() => q.refetch()} />
  if (!q.data) return <TableSkeleton rows={4} />
  return <SituacaoEditor key={`${q.data.enabled}-${q.data.excluded.join('|')}`} data={q.data} magazordEnabled={magazordEnabled} />
}

function SituacaoEditor({ data, magazordEnabled }: { data: SituacaoConfig; magazordEnabled: boolean }) {
  const { can } = useAuth()
  const canEdit = can('configuracoes', 'edit')
  const qc = useQueryClient()
  const [enabled, setEnabled] = useState(data.enabled)
  const [excludedText, setExcludedText] = useState(data.excluded.join(', '))
  const [busy, setBusy] = useState<'save' | 'test' | null>(null)
  const [orderCode, setOrderCode] = useState('')
  const [entregaId, setEntregaId] = useState('')
  const [target, setTarget] = useState<Target>('TRANSPORTE')
  const [test, setTest] = useState<TestResult | null>(null)
  const [testError, setTestError] = useState<string | null>(null)

  const save = async () => {
    setBusy('save')
    try {
      const saved = await api.put<SituacaoConfig>('/integracoes/magazord/situacao-rastreio', { enabled, excluded: excludedText.split(',').map((t) => t.trim()).filter(Boolean) })
      qc.setQueryData(['magazord-situacao'], saved)
      toast.success(saved.enabled ? 'Situação pelo rastreio ligada.' : 'Situação pelo rastreio salva (desligada).')
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setBusy(null)
    }
  }

  const runTest = async (e: FormEvent) => {
    e.preventDefault()
    if (!orderCode.trim()) return
    const label = target === 'ENTREGUE' ? '8 - Entregue' : '7 - Transporte'
    if (!window.confirm(`Mudar de verdade o pedido ${orderCode.trim()} para ${label} na Magazord?`)) return
    setBusy('test')
    setTest(null)
    setTestError(null)
    try {
      setTest(await api.post<TestResult>('/integracoes/magazord/situacao-rastreio/testar', { orderCode: orderCode.trim(), target, ...(entregaId.trim() ? { entregaId: entregaId.trim() } : {}) }))
    } catch (err) {
      setTestError(errorMessage(err))
    } finally {
      setBusy(null)
      void qc.invalidateQueries({ queryKey: ['magazord-situacao'] })
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <TruckIcon className="size-5" />
          Situação do pedido pelo rastreio dos Fretes
        </CardTitle>
        <CardDescription>
          Quando o rastreio de um pedido de frete mostra a mercadoria em transporte ou entregue, o CRM muda o pedido da loja ligado à nota fiscal para 7 - Transporte (transporte: Em Transporte) ou 8 - Entregue (transporte: Entregue). O pedido da Magazord é achado pela nota: o “PEDIDO ECOMMERCE” dos dados adicionais da NF-e importada nos Fretes, conferido com a chave (ou número e série) da nota no pedido. Cada situação vai uma vez só por pedido; nunca volta de Entregue para Transporte nem mexe em pedido cancelado.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="flex items-start justify-between gap-4 rounded-md border p-3">
          <div className="space-y-1">
            <Label htmlFor="mz-situacao-on">Mudar a situação na Magazord pelo rastreio</Label>
            <p className="text-xs text-muted-foreground">
              A chave da API (usuário WebService) precisa permitir alterar pedidos (PUT /api/v2/site/pedido/…/situacao). O aviso ao cliente segue o padrão da loja na Magazord (a API não documenta a opção “Envia notificação”).
            </p>
            {!magazordEnabled && <p className="text-xs text-destructive">Ligue a integração com a Magazord acima para usar.</p>}
          </div>
          <Switch id="mz-situacao-on" checked={enabled} onCheckedChange={setEnabled} disabled={!canEdit} />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="mz-situacao-excl">Transportadoras que não mudam a situação</Label>
          <Input id="mz-situacao-excl" value={excludedText} onChange={(e) => setExcludedText(e.target.value)} disabled={!canEdit} placeholder="Ebazar, shpsx, Magalu, Mercado Livre" />
          <p className="text-xs text-muted-foreground">Separadas por vírgula; vale parte do nome, sem diferença de maiúsculas e acentos. Padrão: Ebazar (Mercado Livre), shpsx (Shopee) e Magalu. Envios do Mercado Envios também ficam de fora.</p>
        </div>

        {canEdit && (
          <Button onClick={() => void save()} disabled={busy !== null}>
            {busy === 'save' ? <Loader2Icon className="animate-spin" /> : <SaveIcon />}
            Salvar
          </Button>
        )}

        {canEdit && (
          <form onSubmit={(e) => void runTest(e)} className="space-y-3 rounded-md border p-3">
            <div>
              <p className="text-sm font-medium">Testar em 1 pedido</p>
              <p className="text-xs text-muted-foreground">Muda de verdade a situação do pedido na Magazord e mostra o corpo enviado e a resposta exata. Use antes de ligar, para confirmar que a Magazord aceita o formato.</p>
            </div>
            <div className="grid gap-3 sm:grid-cols-[1fr_auto_auto_auto] sm:items-end">
              <div className="space-y-1.5">
                <Label htmlFor="mz-test-code">Código do pedido</Label>
                <Input id="mz-test-code" value={orderCode} onChange={(e) => setOrderCode(e.target.value)} placeholder="ex.: 0012610070626" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="mz-test-entrega">ID da entrega (opcional)</Label>
                <Input id="mz-test-entrega" className="sm:w-36" inputMode="numeric" value={entregaId} onChange={(e) => setEntregaId(e.target.value.replace(/\D/g, ''))} placeholder="ex.: 3469" />
              </div>
              <div className="space-y-1.5">
                <Label>Situação</Label>
                <Select value={target} onValueChange={(v) => setTarget(v as Target)}>
                  <SelectTrigger className="sm:w-44">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="TRANSPORTE">7 - Transporte</SelectItem>
                    <SelectItem value="ENTREGUE">8 - Entregue</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <Button type="submit" variant="outline" disabled={busy !== null || !orderCode.trim() || !magazordEnabled}>
                {busy === 'test' ? <Loader2Icon className="animate-spin" /> : <FlaskConicalIcon />}
                Testar
              </Button>
            </div>
            {testError && (
              <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm">
                {testError}
              </p>
            )}
            {test && (
              <div className="space-y-2 text-sm">
                <p>
                  <Badge variant={test.ok ? 'default' : 'destructive'}>{test.ok ? 'Aceito' : 'Recusado'}</Badge> {test.method} {test.path} → HTTP {test.responseStatus} · entrega {test.entregaId}
                  {test.carrier ? ` (${test.carrier})` : ''} · situação antes: {test.statusBefore.name ?? test.statusBefore.code ?? '—'}
                </p>
                <div className="grid gap-2 md:grid-cols-2">
                  <div>
                    <p className="text-xs text-muted-foreground">Corpo enviado</p>
                    <pre className="max-h-64 overflow-auto rounded-md bg-muted p-2 text-xs">{JSON.stringify(test.requestBody, null, 2)}</pre>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground">Resposta da Magazord</p>
                    <pre className="max-h-64 overflow-auto rounded-md bg-muted p-2 text-xs">{JSON.stringify(test.response, null, 2)}</pre>
                  </div>
                </div>
              </div>
            )}
          </form>
        )}

        <div className="space-y-2">
          <p className="text-sm font-medium">Últimas atualizações</p>
          {data.latest.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nenhuma ainda.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Pedido</TableHead>
                  <TableHead>Transportadora</TableHead>
                  <TableHead>Situação enviada</TableHead>
                  <TableHead>Resultado</TableHead>
                  <TableHead>Data</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.latest.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell className="whitespace-nowrap">
                      {r.orderCode ?? '—'}
                      {r.shipmentCode ? <span className="block text-xs text-muted-foreground">Frete #{r.shipmentCode}{r.invoiceNumber ? ` · NF ${r.invoiceNumber}` : ''}</span> : null}
                    </TableCell>
                    <TableCell>{r.carrier ?? '—'}</TableCell>
                    <TableCell className="whitespace-nowrap">{r.targetLabel}</TableCell>
                    <TableCell className="max-w-md">
                      <Badge variant={RESULT[r.result]?.variant ?? 'outline'}>{RESULT[r.result]?.label ?? r.result}</Badge>
                      {r.message ? <span className="block text-xs text-muted-foreground">{r.message}{r.attempts > 1 ? ` (${r.attempts} tentativas)` : ''}</span> : null}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">{formatDateTime(r.updatedAt)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </div>
      </CardContent>
    </Card>
  )
}
