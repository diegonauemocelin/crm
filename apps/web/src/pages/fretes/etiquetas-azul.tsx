// Minutas (AWB) emitidas na Azul Cargo pelo CRM: imprimir as etiquetas de novo e baixar o pedido e a resposta da API
// (a Azul pede os dois para liberar a emissão em produção).

import { useMutation, useQuery } from '@tanstack/react-query'
import { DownloadIcon, PrinterIcon, TagIcon } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { type AzulLabel, printAzulLabels } from '@/components/fretes/azul-etiqueta'
import { EmptyState, ErrorState, PageHeader, RequirePermission, TableSkeleton } from '@/components/page'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { api, errorMessage } from '@/lib/api'

interface Row {
  id: string
  awb: string
  env: 'HOMOLOGACAO' | 'PRODUCAO'
  service: string
  originBase: string
  destBase: string
  nfeNumber: string | null
  destName: string | null
  volumes: number
  createdByName: string | null
  createdAt: string
}
interface Full extends Row {
  labels: AzulLabel[]
  request: unknown
  response: unknown
}

export function FretesEtiquetasAzulPage() {
  return (
    <RequirePermission module="fretes_cotacao">
      <EtiquetasAzul />
    </RequirePermission>
  )
}

function EtiquetasAzul() {
  const [search, setSearch] = useState('')
  const q = useQuery({ queryKey: ['fretes', 'azul', 'minutas', search], queryFn: () => api.get<Row[]>(`/fretes/azul/minutas?${new URLSearchParams(search.trim() ? { busca: search.trim() } : {})}`) })
  const load = (id: string) => api.get<Full>(`/fretes/azul/minutas/${id}`)
  const print = useMutation({ mutationFn: load, onSuccess: (r) => printAzulLabels(r.labels), onError: (e) => toast.error(errorMessage(e)) })
  const json = useMutation({
    mutationFn: load,
    onSuccess: (r) => {
      const blob = new Blob([JSON.stringify({ minuta: r.awb, ambiente: r.env, request: r.request, response: r.response }, null, 2)], { type: 'application/json' })
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = `azul-minuta-${r.awb}.json`
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 10_000)
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  return (
    <div className="space-y-4">
      <PageHeader title="Etiquetas Azul" description="Minutas emitidas na Azul Cargo pela cotação (Gerar etiqueta). Imprima as etiquetas de novo ou baixe o pedido e a resposta da API: na homologação, a Azul pede esse arquivo (para api.toolkit@voeazul.com.br) antes de liberar a emissão em produção." />
      <Input className="max-w-sm" placeholder="Buscar por minuta, NF-e ou cliente" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Buscar minutas" />
      <Card>
        <CardContent className="p-0">
          {q.isLoading ? (
            <TableSkeleton />
          ) : q.error ? (
            <ErrorState error={q.error} onRetry={() => q.refetch()} />
          ) : !q.data?.length ? (
            <EmptyState icon={TagIcon} title="Nenhuma minuta emitida" description="Na cotação de frete, a opção da Azul tem o botão Gerar etiqueta (com o XML da NF-e)." />
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Minuta</TableHead>
                    <TableHead>Serviço</TableHead>
                    <TableHead>NF-e</TableHead>
                    <TableHead>Cliente</TableHead>
                    <TableHead className="text-right">Volumes</TableHead>
                    <TableHead>Emitida</TableHead>
                    <TableHead />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {q.data.map((r) => (
                    <TableRow key={r.id}>
                      <TableCell className="font-medium">
                        {r.awb}
                        {r.env === 'HOMOLOGACAO' && (
                          <Badge variant="outline" className="ml-2 border-amber-500/60 text-amber-700 dark:text-amber-300">
                            Homologação
                          </Badge>
                        )}
                      </TableCell>
                      <TableCell>
                        {r.service}
                        <span className="block text-xs text-muted-foreground">
                          {r.originBase} → {r.destBase}
                        </span>
                      </TableCell>
                      <TableCell>{r.nfeNumber ?? '—'}</TableCell>
                      <TableCell className="max-w-56 truncate" title={r.destName ?? undefined}>
                        {r.destName ?? '—'}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{r.volumes}</TableCell>
                      <TableCell className="text-xs">
                        {new Date(r.createdAt).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}
                        {r.createdByName && <span className="block text-muted-foreground">{r.createdByName}</span>}
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex justify-end gap-1">
                          <Button size="sm" variant="outline" disabled={print.isPending} onClick={() => print.mutate(r.id)}>
                            <PrinterIcon aria-hidden /> Imprimir
                          </Button>
                          <Button size="sm" variant="ghost" disabled={json.isPending} onClick={() => json.mutate(r.id)} title="Pedido e resposta da API (JSON)">
                            <DownloadIcon aria-hidden /> JSON
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
