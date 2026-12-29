import { useQuery, useQueryClient } from '@tanstack/react-query'
import { FlaskConicalIcon, Loader2Icon, SaveIcon, TruckIcon } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { toast } from 'sonner'
import { useConfirm } from '@/components/confirm'
import { ErrorState, formatDateTime, TableSkeleton } from '@/components/page'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Textarea } from '@/components/ui/textarea'
import { api, errorMessage } from '@/lib/api'
import { useAuth } from '@/lib/auth'

type Target = 'shipped' | 'delivered'

interface Me1Log {
  id: string
  shipmentCode: number | null
  invoiceNumber: string | null
  mlOrderId: string | null
  mlShipmentId: string | null
  mlMode: string | null
  mlStatus: string | null
  carrier: string | null
  target: Target
  targetLabel: string
  result: 'ENVIADO' | 'ERRO' | 'IGNORADO' | 'SEM_ENVIO' | 'TESTE_OK' | 'TESTE_ERRO'
  message: string | null
  responseStatus: number | null
  attempts: number
  updatedAt: string
}

interface Me1Config {
  enabled: boolean
  links: { carrier: string; url: string }[]
  latest: Me1Log[]
}

interface Step {
  status: Target
  method: string
  path: string
  requestBody: unknown
  responseStatus: number
  response: unknown
  ok: boolean
}

interface TestResult {
  sent: boolean
  ok?: boolean
  reason: string
  shipment: { id: string; orderId: string; mode: string | null; logisticType: string | null; status: string | null; substatus: string | null; trackingNumber: string | null }
  freightCode: number | null
  carrier: string | null
  tracking: { number: string; url: string } | null
  steps: Step[]
}

const TARGET_LABEL: Record<Target, string> = { shipped: 'Enviado', delivered: 'Entregue' }

const RESULT: Record<Me1Log['result'], { label: string; variant: 'default' | 'secondary' | 'destructive' | 'outline' }> = {
  ENVIADO: { label: 'Avisado', variant: 'default' },
  ERRO: { label: 'Erro', variant: 'destructive' },
  IGNORADO: { label: 'Não avisado', variant: 'outline' },
  SEM_ENVIO: { label: 'Sem envio do Mercado Livre', variant: 'secondary' },
  TESTE_OK: { label: 'Teste avisado', variant: 'default' },
  TESTE_ERRO: { label: 'Teste com erro', variant: 'destructive' },
}

const linksText = (l: Me1Config['links']) => l.map((x) => `${x.carrier} = ${x.url}`).join('\n')

/**
 * Configurações › Marketplaces › Conexões: situação no Mercado Livre pelo rastreio dos Fretes, para as vendas do
 * Mercado Envios 1 que a empresa despacha com a transportadora dela.
 */
export function MlMe1SituacaoCard({ connected }: { connected: boolean }) {
  const q = useQuery({ queryKey: ['ml-me1-situacao'], queryFn: () => api.get<Me1Config>('/marketplaces/mercado-livre/situacao-envio'), refetchInterval: 60_000 })
  if (q.error) return <ErrorState error={q.error} onRetry={() => q.refetch()} />
  if (!q.data) return <TableSkeleton rows={4} />
  return <Editor key={`${q.data.enabled}-${linksText(q.data.links)}`} data={q.data} connected={connected} />
}

function Editor({ data, connected }: { data: Me1Config; connected: boolean }) {
  const { can } = useAuth()
  const canEdit = can('marketplaces', 'edit')
  const qc = useQueryClient()
  const confirm = useConfirm()
  const [enabled, setEnabled] = useState(data.enabled)
  const [links, setLinks] = useState(linksText(data.links))
  const [busy, setBusy] = useState<'save' | 'test' | null>(null)
  const [order, setOrder] = useState('')
  const [target, setTarget] = useState<Target>('shipped')
  const [understood, setUnderstood] = useState(false)
  const [test, setTest] = useState<TestResult | null>(null)
  const [testError, setTestError] = useState<string | null>(null)

  const save = async () => {
    setBusy('save')
    try {
      const saved = await api.put<Me1Config>('/marketplaces/mercado-livre/situacao-envio', { enabled, links })
      qc.setQueryData(['ml-me1-situacao'], saved)
      toast.success(saved.enabled ? 'Situação no Mercado Livre pelo rastreio ligada.' : 'Situação no Mercado Livre salva (desligada).')
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setBusy(null)
    }
  }

  const runTest = async (e: FormEvent) => {
    e.preventDefault()
    const code = order.trim()
    if (!code) return
    const ok =
      target === 'delivered'
        ? await confirm({
            title: 'Marcar como ENTREGUE no Mercado Livre?',
            description: (
              <span className="space-y-2">
                <span className="block font-medium text-destructive">“Entregue” é definitivo: o Mercado Livre não deixa voltar atrás.</span>
                <span className="block">Use só num pedido que o cliente já recebeu de verdade. Se o envio ainda não estiver como enviado lá, o CRM avisa “enviado” antes. Pedido {code}.</span>
              </span>
            ),
            confirmLabel: 'Marcar como entregue de verdade',
          })
        : await confirm({ title: 'Avisar o Mercado Livre que o pedido foi enviado?', description: `Manda de verdade o aviso “enviado” do pedido ${code} (só se o envio for do Mercado Envios 1).`, confirmLabel: 'Avisar enviado', destructive: false })
    if (!ok) return
    setBusy('test')
    setTest(null)
    setTestError(null)
    try {
      setTest(await api.post<TestResult>('/marketplaces/mercado-livre/situacao-envio/testar', { order: code, target, ...(target === 'delivered' ? { confirmDelivered: understood } : {}) }))
    } catch (err) {
      setTestError(errorMessage(err))
    } finally {
      setBusy(null)
      void qc.invalidateQueries({ queryKey: ['ml-me1-situacao'] })
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <TruckIcon className="size-4" />
          Situação no Mercado Livre pelo rastreio dos Fretes (Mercado Envios 1)
        </CardTitle>
        <CardDescription>
          Nas vendas do Mercado Livre que a empresa despacha com a transportadora dela (Mercado Envios 1, ex.: “Vendido por Mercado Livre” levado pela Atual Cargas), o CRM avisa o Mercado Livre pelo rastreio do pedido de frete: “enviado” quando a mercadoria sai e “entregue” só quando o rastreio da transportadora confirma a entrega. O envio é achado pela nota: “PEDIDO ECOMMERCE” da NF-e → pedido da Magazord vindo do Mercado Livre → pedido lá → envio. Envios do Mercado Envios 2 (coleta, agência, Full, Flex) o próprio Mercado Livre atualiza e ficam de fora. Cada aviso vai uma vez só e nunca volta.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5 text-sm">
        <div className="flex items-start justify-between gap-4 rounded-md border p-3">
          <div className="space-y-1">
            <Label htmlFor="ml-me1-on">Avisar o Mercado Livre pelo rastreio</Label>
            <p className="text-xs text-muted-foreground">O aplicativo do Mercado Livre precisa ter Vendas e envios com escrita. Comece com o “Testar em 1 pedido” abaixo.</p>
            {!connected && <p className="text-xs text-destructive">Conecte a conta do Mercado Livre acima para usar.</p>}
          </div>
          <Switch id="ml-me1-on" checked={enabled} onCheckedChange={setEnabled} disabled={!canEdit} />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="ml-me1-links">Link de rastreio por transportadora (opcional)</Label>
          <Textarea id="ml-me1-links" rows={3} value={links} onChange={(e) => setLinks(e.target.value)} disabled={!canEdit} placeholder="Atual Cargas = https://site-da-transportadora/rastreio?nf={nf}" className="font-mono text-xs" />
          <p className="text-xs text-muted-foreground">
            Uma linha por transportadora: parte do nome, “=”, e o endereço (https) com {'{rastreio}'} (código de rastreio ou número da NF), {'{nf}'} ou {'{chave}'}. Com link, vão o número e o link de rastreio; sem link, vai só a situação.
          </p>
        </div>

        {canEdit && (
          <Button size="sm" onClick={() => void save()} disabled={busy !== null}>
            {busy === 'save' ? <Loader2Icon className="animate-spin" /> : <SaveIcon />}
            Salvar
          </Button>
        )}

        {canEdit && (
          <form onSubmit={(e) => void runTest(e)} className="space-y-3 rounded-md border p-3">
            <div>
              <p className="font-medium">Testar em 1 pedido</p>
              <p className="text-xs text-muted-foreground">Acha o envio, mostra o modo e a situação no Mercado Livre e, se for Mercado Envios 1, manda o aviso de verdade, com o corpo enviado e a resposta exata. Use antes de ligar, para confirmar que o Mercado Livre aceita o formato.</p>
            </div>
            <div className="grid gap-3 sm:grid-cols-[1fr_auto_auto] sm:items-end">
              <div className="space-y-1.5">
                <Label htmlFor="ml-me1-order">Pedido do Mercado Livre ou da Magazord</Label>
                <Input id="ml-me1-order" value={order} onChange={(e) => setOrder(e.target.value)} placeholder="ex.: 2000012345678901 ou 0012610070626" />
              </div>
              <div className="space-y-1.5">
                <Label>Aviso</Label>
                <Select
                  value={target}
                  onValueChange={(v) => {
                    setTarget(v as Target)
                    setUnderstood(false)
                  }}
                >
                  <SelectTrigger className="sm:w-40" aria-label="Aviso">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="shipped">Enviado</SelectItem>
                    <SelectItem value="delivered">Entregue</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <Button type="submit" variant={target === 'delivered' ? 'destructive' : 'outline'} disabled={busy !== null || !order.trim() || !connected || (target === 'delivered' && !understood)}>
                {busy === 'test' ? <Loader2Icon className="animate-spin" /> : <FlaskConicalIcon />}
                Testar
              </Button>
            </div>
            {target === 'delivered' && (
              <label className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm">
                <Checkbox checked={understood} onCheckedChange={(v) => setUnderstood(v === true)} className="mt-0.5" />
                <span>
                  <span className="font-medium text-destructive">Entregue é definitivo e não tem volta no Mercado Livre.</span> Entendo e confirmo que o cliente já recebeu este pedido.
                </span>
              </label>
            )}
            {testError && (
              <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 p-3">
                {testError}
              </p>
            )}
            {test && (
              <div className="space-y-2">
                <p>
                  Envio <span className="font-mono">{test.shipment.id}</span> do pedido <span className="font-mono">{test.shipment.orderId}</span> · modo {test.shipment.mode ?? '—'}
                  {test.shipment.logisticType ? ` / ${test.shipment.logisticType}` : ''} · situação {test.shipment.status ?? '—'}
                  {test.shipment.substatus ? ` (${test.shipment.substatus})` : ''}
                  {test.shipment.trackingNumber ? ` · rastreio ${test.shipment.trackingNumber}` : ''}
                  {test.freightCode ? ` · frete #${test.freightCode}` : ''}
                  {test.carrier ? ` (${test.carrier})` : ''}
                  {test.tracking ? ` · link ${test.tracking.url}` : ' · sem link de rastreio'}
                </p>
                {!test.sent && (
                  <p className="rounded-md border p-3">
                    <Badge variant="outline">Não avisado</Badge> {test.reason}
                  </p>
                )}
                {test.steps.map((s, i) => (
                  <div key={i} className="space-y-1">
                    <p>
                      <Badge variant={s.ok ? 'default' : 'destructive'}>{s.ok ? 'Aceito' : 'Recusado'}</Badge> {TARGET_LABEL[s.status]}: {s.method} {s.path} → HTTP {s.responseStatus}
                    </p>
                    <div className="grid gap-2 md:grid-cols-2">
                      <div>
                        <p className="text-xs text-muted-foreground">Corpo enviado</p>
                        <pre className="max-h-64 overflow-auto rounded-md bg-muted p-2 text-xs">{JSON.stringify(s.requestBody, null, 2)}</pre>
                      </div>
                      <div>
                        <p className="text-xs text-muted-foreground">Resposta do Mercado Livre</p>
                        <pre className="max-h-64 overflow-auto rounded-md bg-muted p-2 text-xs">{JSON.stringify(s.response, null, 2)}</pre>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </form>
        )}

        <div className="space-y-2">
          <p className="font-medium">Últimas atualizações</p>
          {data.latest.length === 0 ? (
            <p className="text-muted-foreground">Nenhuma ainda.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Envio</TableHead>
                  <TableHead>Transportadora</TableHead>
                  <TableHead>Aviso</TableHead>
                  <TableHead>Resultado</TableHead>
                  <TableHead>Data</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.latest.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell className="whitespace-nowrap">
                      {r.mlShipmentId ?? r.mlOrderId ?? '—'}
                      <span className="block text-xs text-muted-foreground">
                        {[r.shipmentCode ? `Frete #${r.shipmentCode}` : null, r.invoiceNumber ? `NF ${r.invoiceNumber}` : null, r.mlMode, r.mlStatus ? `estava ${r.mlStatus}` : null].filter(Boolean).join(' · ')}
                      </span>
                    </TableCell>
                    <TableCell>{r.carrier ?? '—'}</TableCell>
                    <TableCell className="whitespace-nowrap">{r.targetLabel}</TableCell>
                    <TableCell className="max-w-md">
                      <Badge variant={RESULT[r.result]?.variant ?? 'outline'}>{RESULT[r.result]?.label ?? r.result}</Badge>
                      {r.message ? (
                        <span className="block text-xs text-muted-foreground">
                          {r.message}
                          {r.attempts > 1 ? ` (${r.attempts} tentativas)` : ''}
                        </span>
                      ) : null}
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
