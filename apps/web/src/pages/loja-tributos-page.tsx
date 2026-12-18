import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CopyIcon } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { ErrorState, PageHeader, RequirePermission, TableSkeleton } from '@/components/page'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { api, errorMessage } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { money } from '@/lib/format'

interface Cfg {
  ativo: boolean
  inicio: string
  cbs: number
  ibs: number
  icms: number
  texto: string
  aviso: string
}
interface View {
  config: Cfg
  live: boolean
  exemplo: { preco: number; base: number; cbs: number; ibs: number; total: number; share: number }
}

export function LojaTributosPage() {
  return (
    <RequirePermission module="catalogo">
      <LojaTributos />
    </RequirePermission>
  )
}

const num = (s: string) => Number(s.replace(',', '.'))
const br = (n: number) => String(n).replace('.', ',')

function LojaTributos() {
  const { can } = useAuth()
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['loja', 'tributos'], queryFn: () => api.get<View>('/loja/tributos') })
  const [d, setD] = useState<Record<string, string | boolean> | null>(null)
  const editable = can('catalogo', 'edit')
  const save = useMutation({
    mutationFn: (c: Partial<Cfg>) => api.put<View>('/loja/tributos', c),
    onSuccess: (v) => {
      qc.setQueryData(['loja', 'tributos'], v)
      setD(null)
      toast.success('Salvo. A loja passa a usar em até 5 minutos.')
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  if (q.isLoading) return <TableSkeleton rows={5} />
  if (q.error) return <ErrorState error={q.error} onRetry={() => q.refetch()} />
  const v = q.data!
  const c = v.config
  const f = {
    ativo: (d?.ativo as boolean | undefined) ?? c.ativo,
    inicio: (d?.inicio as string | undefined) ?? c.inicio,
    cbs: (d?.cbs as string | undefined) ?? br(c.cbs),
    ibs: (d?.ibs as string | undefined) ?? br(c.ibs),
    icms: (d?.icms as string | undefined) ?? br(c.icms),
    texto: (d?.texto as string | undefined) ?? c.texto,
    aviso: (d?.aviso as string | undefined) ?? c.aviso,
  }
  const set = (k: string, val: string | boolean) => setD({ ...(d ?? {}), [k]: val })
  const script = `<script src="${window.location.origin}/api/loja/tributos.js" defer></script>`
  return (
    <div className="space-y-4">
      <PageHeader
        title="Tributos na loja"
        description="Transparência da CBS e do IBS incluídos no preço: aviso na vitrine e quadro na página do produto da Magazord. O script fica colado na loja e só começa a aparecer na data de início (pela data do CRM)."
      />
      <Card>
        <CardContent className="flex flex-wrap items-center gap-3 py-3 text-sm">
          <Badge variant="outline" className={v.live ? 'border-emerald-500/50 text-emerald-700 dark:text-emerald-300' : 'border-amber-500/50 text-amber-700 dark:text-amber-300'}>
            {v.live ? 'Aparecendo na loja' : c.ativo ? `Começa em ${c.inicio.split('-').reverse().join('/')}` : 'Desligado'}
          </Badge>
          <span className="text-muted-foreground">
            Para conferir antes, abra a loja logado com <code className="rounded bg-muted px-1">?tributos=teste</code> no endereço (vale até fechar a aba).
          </span>
        </CardContent>
      </Card>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardContent className="space-y-3 py-4">
            <label className="flex items-center gap-2 text-sm">
              <Switch checked={f.ativo} disabled={!editable} onCheckedChange={(x) => set('ativo', x)} /> Ligado (desligar esconde na hora, mesmo depois da data)
            </label>
            <div className="grid gap-3 sm:grid-cols-4">
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="t-inicio">Começa em</Label>
                <Input id="t-inicio" type="date" value={f.inicio} disabled={!editable} onChange={(e) => set('inicio', e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="t-cbs">CBS (%)</Label>
                <Input id="t-cbs" inputMode="decimal" value={f.cbs} disabled={!editable} onChange={(e) => set('cbs', e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="t-ibs">IBS (%)</Label>
                <Input id="t-ibs" inputMode="decimal" value={f.ibs} disabled={!editable} onChange={(e) => set('ibs', e.target.value)} />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="t-icms">ICMS descontado da base (%)</Label>
              <Input id="t-icms" className="w-32" inputMode="decimal" value={f.icms} disabled={!editable} onChange={(e) => set('icms', e.target.value)} />
              <p className="text-xs text-muted-foreground">
                Como o ERP faz na nota: base da CBS e do IBS = valor do produto − ICMS (com o DIFAL do estado de destino). O ICMS não aparece no quadro, só entra na conta. Confirme o % com a contabilidade.
              </p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="t-aviso">Aviso na vitrine</Label>
              <Input id="t-aviso" value={f.aviso} maxLength={120} disabled={!editable} onChange={(e) => set('aviso', e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="t-texto">Texto abaixo do quadro (página do produto)</Label>
              <Textarea id="t-texto" rows={4} value={f.texto} maxLength={600} disabled={!editable} onChange={(e) => set('texto', e.target.value)} />
            </div>
            {editable && (
              <Button disabled={!d || save.isPending} onClick={() => save.mutate({ ativo: f.ativo, inicio: f.inicio, cbs: num(f.cbs), ibs: num(f.ibs), icms: num(f.icms), texto: f.texto, aviso: f.aviso })}>
                Salvar
              </Button>
            )}
          </CardContent>
        </Card>
        <div className="space-y-4">
          <Card>
            <CardContent className="space-y-2 py-4 text-sm">
              <p className="font-medium">Exemplo: produto de {money(v.exemplo.preco)}</p>
              <p className="text-muted-foreground">Base (sem o ICMS): {money(v.exemplo.base)}</p>
              <p>
                CBS {br(c.cbs)}%: <b>{money(v.exemplo.cbs)}</b> · IBS {br(c.ibs)}%: <b>{money(v.exemplo.ibs)}</b> · total <b>{money(v.exemplo.total)}</b> ({br(v.exemplo.share)}% do preço)
              </p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="space-y-2 py-4 text-sm">
              <p className="font-medium">Script para colar na Magazord (uma vez só)</p>
              <p className="text-muted-foreground">Na Magazord, bloco de scripts "Body (Recomendado)", em todas as páginas. Depois disso tudo se ajusta por aqui; não precisa mexer de novo na loja.</p>
              <pre className="overflow-x-auto rounded bg-muted p-2 text-xs">{script}</pre>
              <Button size="sm" variant="outline" onClick={() => void navigator.clipboard.writeText(script).then(() => toast.success('Copiado.'))}>
                <CopyIcon /> Copiar
              </Button>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  )
}
