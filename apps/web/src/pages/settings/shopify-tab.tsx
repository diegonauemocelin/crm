import { useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2Icon, Loader2Icon, PlugZapIcon, RefreshCwIcon, XCircleIcon } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { toast } from 'sonner'
import { ErrorState, formatDateTime, TableSkeleton } from '@/components/page'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { api, errorMessage } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { FormError } from '../auth/auth-layout'

interface ShopifyConfig {
  enabled: boolean
  shop: string
  clientId: string
  hasSecret: boolean
  hasToken: boolean
  priceMode: 'NAO_ENVIAR' | 'REGRA'
  exchangeRate: number
  rateSource: 'PTAX' | 'MANUAL'
  exchangeRateAt: string | null
  markupPct: number
  rounding: 'CENTAVOS' | 'NOVENTA' | 'INTEIRO'
  brands: string[]
  onlyInStock: boolean
  newStatus: 'DRAFT' | 'ACTIVE'
  vendor: string
  everyMin: number
  locationId: string
  aiEnabled: boolean
  aiProvider: 'gemini' | 'claude'
  language: 'pt' | 'es' | 'en'
  categoryId: string
  categoryName: string
  collections: boolean
  state: { running: boolean; lastRunAt: string | null; lastOkAt: string | null; lastError: string | null; created: number; updated: number; stocks: number; errors: number; publicationId: string | null; purging: boolean; purged: number; purgeError: string | null; waiting?: number; aiWarning?: string | null; aiDone?: number; aiFailed?: number; published?: number }
  overview: { wanted: number; linked: number; withError: number; errors: { code: string; name: string; error: string | null; at: string | null }[] }
}

interface TestResult {
  ok: boolean
  error?: string
  shop?: string
  currency?: string
  locations?: { id: string; name: string }[]
  onlineStore?: boolean
}

const KEY = ['shopify-config']
const select = 'h-9 w-full rounded-md border bg-transparent px-2 text-sm'

export function ShopifyTab() {
  const q = useQuery({
    queryKey: KEY,
    queryFn: () => api.get<ShopifyConfig>('/integracoes/shopify'),
    refetchInterval: (query) => (query.state.data?.state.running || query.state.data?.state.purging ? 5_000 : 60_000),
  })
  if (q.error) return <ErrorState error={q.error} onRetry={() => q.refetch()} />
  if (!q.data) return <TableSkeleton rows={6} />
  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <Editor key={`${q.data.enabled}-${q.data.hasSecret}-${q.data.hasToken}`} initial={q.data} />
      <Status config={q.data} />
      <PricePreview />
    </div>
  )
}

function Editor({ initial }: { initial: ShopifyConfig }) {
  const { can } = useAuth()
  const canEdit = can('configuracoes', 'edit')
  const qc = useQueryClient()
  const [form, setForm] = useState(initial)
  const [secret, setSecret] = useState('')
  const [brandsText, setBrandsText] = useState(initial.brands.join(', '))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [test, setTest] = useState<TestResult | null>(null)
  const [testing, setTesting] = useState(false)
  const set = <K extends keyof ShopifyConfig>(k: K, v: ShopifyConfig[K]) => setForm((f) => ({ ...f, [k]: v }))
  const example = form.priceMode === 'REGRA' && form.exchangeRate > 0 ? usd(100, form) : null

  const save = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const saved = await api.put<ShopifyConfig>('/integracoes/shopify', {
        enabled: form.enabled,
        shop: form.shop.trim(),
        clientId: form.clientId.trim(),
        ...(secret.trim() ? { clientSecret: secret.trim() } : {}),
        priceMode: form.priceMode,
        exchangeRate: Number(form.exchangeRate) || 0,
        rateSource: form.rateSource,
        markupPct: Number(form.markupPct) || 0,
        rounding: form.rounding,
        brands: brandsText.split(',').map((t) => t.trim()).filter(Boolean),
        onlyInStock: form.onlyInStock,
        newStatus: form.newStatus,
        vendor: form.vendor.trim(),
        everyMin: Number(form.everyMin) || 60,
        locationId: form.locationId,
        aiEnabled: form.aiEnabled,
        aiProvider: form.aiProvider,
        language: form.language,
        categoryId: form.categoryId,
        categoryName: form.categoryName,
        collections: form.collections,
      })
      qc.setQueryData(KEY, saved)
      setSecret('')
      toast.success(saved.enabled && !initial.enabled ? 'Integração ligada. A primeira sincronização começa em instantes.' : 'Shopify salvo.')
      if (saved.enabled && !initial.enabled) await api.post('/integracoes/shopify/sincronizar').catch(() => undefined)
      void qc.invalidateQueries({ queryKey: KEY })
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const [ptaxBusy, setPtaxBusy] = useState(false)
  const fetchPtax = async () => {
    setPtaxBusy(true)
    try {
      const p = await api.get<{ rate: number; at: string }>('/integracoes/shopify/ptax')
      set('exchangeRate', p.rate)
      toast.success(`PTAX de ${formatDateTime(p.at)}: R$ ${p.rate.toLocaleString('pt-BR', { minimumFractionDigits: 4 })}. Salve para usar.`)
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setPtaxBusy(false)
    }
  }

  const runTest = async () => {
    setTesting(true)
    try {
      setTest(await api.post<TestResult>('/integracoes/shopify/testar'))
    } catch (err) {
      setTest({ ok: false, error: errorMessage(err) })
    } finally {
      setTesting(false)
    }
  }

  return (
    <Card>
      <form onSubmit={save}>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            Loja internacional (Shopify)
            <Badge variant={initial.enabled ? 'default' : 'outline'}>{initial.enabled ? 'Ligada' : 'Desligada'}</Badge>
          </CardTitle>
          <CardDescription>
            Leva os produtos da Magazord para a loja Shopify: título, descrição, fotos, SKU, peso, preço em dólar e estoque. Produto novo na Magazord entra sozinho; preço e estoque são atualizados no intervalo escolhido. Produto que sai da Magazord fica com estoque zero no Shopify.
          </CardDescription>
        </CardHeader>
        <CardContent className="mt-4 space-y-5">
          <div className="flex items-start justify-between gap-4">
            <div>
              <Label htmlFor="sh-enabled">Integração ligada</Label>
              <p className="text-xs text-muted-foreground">Precisa da integração com a Magazord ligada, com o catálogo de produtos.</p>
            </div>
            <Switch id="sh-enabled" checked={form.enabled} onCheckedChange={(v) => set('enabled', v)} disabled={!canEdit} />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="sh-shop">Endereço da loja no Shopify</Label>
              <Input id="sh-shop" placeholder="sualoja.myshopify.com" value={form.shop} onChange={(e) => set('shop', e.target.value)} disabled={!canEdit} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="sh-client">Client ID</Label>
              <Input id="sh-client" autoComplete="off" value={form.clientId} onChange={(e) => set('clientId', e.target.value)} disabled={!canEdit} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="sh-secret">Client secret</Label>
              <Input id="sh-secret" type="password" autoComplete="new-password" placeholder={initial.hasSecret ? '•••••••• (mantido)' : ''} value={secret} onChange={(e) => setSecret(e.target.value)} disabled={!canEdit} />
            </div>
          </div>
          <div className="space-y-1 rounded-md border bg-muted/30 p-3 text-xs text-muted-foreground">
            <p className="font-medium text-foreground">Como criar o acesso</p>
            <p>
              No admin do Shopify: Configurações › Apps › Desenvolver apps › criar o app no Dev Dashboard. Na versão do app, marque os acessos <code>write_products</code>, <code>write_inventory</code>, <code>read_locations</code>, <code>read_publications</code> e <code>write_publications</code>, lance a versão e instale o app na loja. Depois copie o Client ID e o Client secret (Settings do app) para cá.
            </p>
            <p>O segredo fica guardado criptografado e nunca é mostrado de novo.</p>
          </div>

          <div className="space-y-3 rounded-md border p-3">
            <p className="text-sm font-medium">Preço em dólar</p>
            <select aria-label="Preço" className={select} value={form.priceMode} onChange={(e) => set('priceMode', e.target.value as ShopifyConfig['priceMode'])} disabled={!canEdit}>
              <option value="REGRA">Preço da Magazord convertido pelo câmbio informado</option>
              <option value="NAO_ENVIAR">Não mexer no preço (fica o do Shopify)</option>
            </select>
            {form.priceMode === 'REGRA' && (
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="space-y-1">
                  <Label htmlFor="sh-rate">Câmbio (R$ por US$ 1)</Label>
                  <select aria-label="Origem do câmbio" className={select} value={form.rateSource} onChange={(e) => set('rateSource', e.target.value as ShopifyConfig['rateSource'])} disabled={!canEdit}>
                    <option value="PTAX">Automático: PTAX do Banco Central</option>
                    <option value="MANUAL">Informado à mão</option>
                  </select>
                  <div className="flex gap-1">
                    <Input id="sh-rate" type="number" step="0.0001" min={0} value={form.exchangeRate || ''} onChange={(e) => set('exchangeRate', Number(e.target.value))} disabled={!canEdit || form.rateSource === 'PTAX'} />
                    <Button type="button" variant="outline" size="sm" onClick={() => void fetchPtax()} disabled={!canEdit || ptaxBusy} title="Buscar o último fechamento PTAX (venda) do Banco Central">
                      {ptaxBusy ? <Loader2Icon className="animate-spin" /> : 'PTAX'}
                    </Button>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {form.rateSource === 'PTAX'
                      ? `PTAX de venda do Banco Central, atualizada sozinha todo dia útil depois do fechamento (por volta das 13h); os preços são refeitos na rodada seguinte.${initial.exchangeRateAt ? ` Atual: fechamento de ${formatDateTime(initial.exchangeRateAt)}.` : ''}`
                      : initial.exchangeRateAt
                        ? `Informado em ${formatDateTime(initial.exchangeRateAt)}. O botão PTAX preenche com o último fechamento do Banco Central (confira e salve).`
                        : 'O botão PTAX preenche com o último fechamento do Banco Central (confira e salve).'}
                  </p>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="sh-markup">Margem (%)</Label>
                  <Input id="sh-markup" type="number" step="0.1" value={form.markupPct} onChange={(e) => set('markupPct', Number(e.target.value))} disabled={!canEdit} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="sh-round">Arredondar</Label>
                  <select id="sh-round" className={select} value={form.rounding} onChange={(e) => set('rounding', e.target.value as ShopifyConfig['rounding'])} disabled={!canEdit}>
                    <option value="CENTAVOS">Centavos (US$ 24,37)</option>
                    <option value="NOVENTA">Final ,90 (US$ 24,90)</option>
                    <option value="INTEIRO">Inteiro (US$ 24)</option>
                  </select>
                </div>
              </div>
            )}
            <p className="text-xs text-muted-foreground">
              {example !== null ? `Exemplo: produto de R$ 100,00 na Magazord fica US$ ${example.toFixed(2)} no Shopify. O "preço de" (riscado) segue a mesma regra. Ao mudar o câmbio ou a margem, todos os preços são refeitos na próxima rodada; confira antes em "Prévia dos preços".` : 'Escolha o câmbio (PTAX automática ou informado): todos os preços da loja são calculados a partir dele.'}
            </p>
          </div>

          <div className="space-y-3 rounded-md border p-3">
            <p className="text-sm font-medium">Cadastro no Shopify</p>
            <div className="flex items-start justify-between gap-4">
              <div>
                <Label htmlFor="sh-ai">Organizar o cadastro com o Gemini</Label>
                <p className="text-xs text-muted-foreground">
                  A loja é em espanhol: a IA traduz e organiza o cadastro da Magazord (produto novo só entra depois de traduzido). Título limpo, descrição em seções (aplicação, código original, especificações), linha, modelos, SEO e tags, só com o que está na Magazord: a IA não inventa aplicação, medida nem código. Escolha a IA ao lado (Gemini gratuito ou Claude Haiku, o Claude mais barato).
                </p>
              </div>
              <Switch id="sh-ai" checked={form.aiEnabled} onCheckedChange={(v) => set('aiEnabled', v)} disabled={!canEdit} />
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-1">
                <Label htmlFor="sh-ai-p">IA que faz o cadastro</Label>
                <select id="sh-ai-p" className={select} value={form.aiProvider} onChange={(e) => set('aiProvider', e.target.value as ShopifyConfig['aiProvider'])} disabled={!canEdit || !form.aiEnabled}>
                  <option value="gemini">Gemini (gratuito, até 60 por rodada)</option>
                  <option value="claude">Claude Haiku (pago, o mais barato; até 300 por rodada)</option>
                </select>
                <p className="text-xs text-muted-foreground">Usa a chave cadastrada em Marketplaces › Assistente ML › Configurações.</p>
              </div>
              <div className="space-y-1">
                <Label htmlFor="sh-lang">Idioma da loja</Label>
                <select id="sh-lang" className={select} value={form.language} onChange={(e) => set('language', e.target.value as ShopifyConfig['language'])} disabled={!canEdit || !form.aiEnabled}>
                  <option value="es">Espanhol</option>
                  <option value="en">Inglês</option>
                  <option value="pt">Português</option>
                </select>
              </div>
              <CategoryPicker id={form.categoryId} name={form.categoryName} onPick={(id, name) => setForm((f) => ({ ...f, categoryId: id, categoryName: name }))} disabled={!canEdit || !initial.shop} />
            </div>
            <div className="flex items-start justify-between gap-4">
              <div>
                <Label htmlFor="sh-col">Coleções por marca e linha</Label>
                <p className="text-xs text-muted-foreground">Cria e preenche sozinho as coleções da marca (ex.: Caterpillar) e da linha da marca (ex.: Eléctrico - Caterpillar). Fabricante = marca; Tipo = linha; tags com a marca, a linha, os modelos e o código original.</p>
              </div>
              <Switch id="sh-col" checked={form.collections} onCheckedChange={(v) => set('collections', v)} disabled={!canEdit} />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="sh-brands">Só estas marcas (separe por vírgula; vazio = todas)</Label>
              <Input id="sh-brands" placeholder="Caterpillar, John Deere, Komatsu" value={brandsText} onChange={(e) => setBrandsText(e.target.value)} disabled={!canEdit} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="sh-status">Produto novo entra como</Label>
              <select id="sh-status" className={select} value={form.newStatus} onChange={(e) => set('newStatus', e.target.value as ShopifyConfig['newStatus'])} disabled={!canEdit}>
                <option value="DRAFT">Rascunho (revisar antes de publicar)</option>
                <option value="ACTIVE">Publicado na loja</option>
              </select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="sh-every">Atualizar preço e estoque a cada</Label>
              <select id="sh-every" className={select} value={form.everyMin} onChange={(e) => set('everyMin', Number(e.target.value))} disabled={!canEdit}>
                {[15, 30, 60, 120, 240, 720, 1440].map((m) => (
                  <option key={m} value={m}>
                    {m < 60 ? `${m} minutos` : m === 60 ? '1 hora' : m === 1440 ? '1 dia' : `${m / 60} horas`}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="sh-vendor">Fornecedor no Shopify (vazio = marca do produto)</Label>
              <Input id="sh-vendor" placeholder="Usaparts" value={form.vendor} onChange={(e) => set('vendor', e.target.value)} disabled={!canEdit} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="sh-loc">Local de estoque</Label>
              <select id="sh-loc" className={select} value={form.locationId} onChange={(e) => set('locationId', e.target.value)} disabled={!canEdit}>
                <option value="">O primeiro local da loja</option>
                {(test?.locations ?? []).map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
                {form.locationId && !test?.locations?.some((l) => l.id === form.locationId) && <option value={form.locationId}>Local escolhido antes</option>}
              </select>
              <p className="text-xs text-muted-foreground">Use “Testar conexão” para ver os locais.</p>
            </div>
          </div>
          <div className="flex items-start justify-between gap-4">
            <div>
              <Label htmlFor="sh-stock">Só produtos com estoque</Label>
              <p className="text-xs text-muted-foreground">Sem estoque na Magazord, o produto não é criado (o que já existe fica com estoque zero).</p>
            </div>
            <Switch id="sh-stock" checked={form.onlyInStock} onCheckedChange={(v) => set('onlyInStock', v)} disabled={!canEdit} />
          </div>
          <p className="text-xs text-muted-foreground">
            Produto que já existe no Shopify com o mesmo SKU (código da Magazord) é aproveitado e passa a ser atualizado pela Magazord, sem duplicar. Tags e o status (publicado/rascunho) dos produtos que já existem não são alterados.
          </p>
          {test && (
            <div className={`rounded-md border p-3 text-sm ${test.ok ? '' : 'border-destructive/50 text-destructive'}`}>
              {test.ok ? (
                <span className="flex items-center gap-2">
                  <CheckCircle2Icon className="size-4 text-emerald-600" /> Conectado à loja {test.shop} (moeda {test.currency}). {test.onlineStore ? '' : 'A Loja Online não foi encontrada: os produtos não serão publicados sozinhos.'}
                </span>
              ) : (
                <span className="flex items-center gap-2">
                  <XCircleIcon className="size-4" /> {test.error}
                </span>
              )}
            </div>
          )}
          <FormError message={error} />
        </CardContent>
        {canEdit && (
          <CardFooter className="mt-4 flex flex-wrap gap-2">
            <Button type="submit" disabled={busy}>
              {busy && <Loader2Icon className="animate-spin" />} Salvar
            </Button>
            <Button type="button" variant="outline" onClick={() => void runTest()} disabled={testing || !initial.shop}>
              {testing ? <Loader2Icon className="animate-spin" /> : <PlugZapIcon />} Testar conexão
            </Button>
          </CardFooter>
        )}
      </form>
    </Card>
  )
}

function usd(brl: number, f: Pick<ShopifyConfig, 'exchangeRate' | 'markupPct' | 'rounding'>) {
  const raw = (brl / f.exchangeRate) * (1 + (f.markupPct || 0) / 100)
  if (f.rounding === 'INTEIRO') return Math.max(1, Math.round(raw))
  if (f.rounding === 'NOVENTA') return Math.max(0.9, Math.ceil(raw) - 0.1)
  return Math.round(raw * 100) / 100
}

function Status({ config }: { config: ShopifyConfig }) {
  const { can } = useAuth()
  const qc = useQueryClient()
  const [busy, setBusy] = useState(false)
  const st = config.state
  const o = config.overview
  const run = async () => {
    setBusy(true)
    try {
      await api.post('/integracoes/shopify/sincronizar')
      toast.success('Sincronização iniciada.')
      void qc.invalidateQueries({ queryKey: KEY })
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle>Sincronização</CardTitle>
        <CardDescription>Produtos novos vão aos poucos (até 300 por rodada), depois de ler a descrição e as fotos na Magazord.</CardDescription>
      </CardHeader>
      <CardContent className="mt-4 space-y-4 text-sm">
        <div className="grid grid-cols-3 gap-2 text-center">
          <div className="rounded-md border p-2">
            <p className="text-lg font-semibold">{o.wanted}</p>
            <p className="text-xs text-muted-foreground">para a loja</p>
          </div>
          <div className="rounded-md border p-2">
            <p className="text-lg font-semibold">{o.linked}</p>
            <p className="text-xs text-muted-foreground">no Shopify</p>
          </div>
          <div className="rounded-md border p-2">
            <p className={`text-lg font-semibold ${o.withError ? 'text-destructive' : ''}`}>{o.withError}</p>
            <p className="text-xs text-muted-foreground">com erro</p>
          </div>
        </div>
        <dl className="space-y-1">
          <div className="flex justify-between gap-2">
            <dt className="text-muted-foreground">Situação</dt>
            <dd>{st.running ? 'Sincronizando…' : config.enabled ? 'Aguardando a próxima rodada' : 'Desligada'}</dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt className="text-muted-foreground">Última rodada</dt>
            <dd>{st.lastRunAt ? formatDateTime(st.lastRunAt) : '—'}</dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt className="text-muted-foreground">Última sem erro</dt>
            <dd>{st.lastOkAt ? formatDateTime(st.lastOkAt) : '—'}</dd>
          </div>
          {st.lastOkAt && (
            <div className="flex justify-between gap-2">
              <dt className="text-muted-foreground">Na última rodada</dt>
              <dd>
                {st.created} criados · {st.updated} atualizados · {st.published ?? 0} publicados no site · {st.stocks} estoques{st.aiDone || st.aiFailed ? ` · IA: ${st.aiDone ?? 0} traduzidos${st.aiFailed ? `, ${st.aiFailed} com erro` : ''}` : ''}
              </dd>
            </div>
          )}
        </dl>
        {st.aiWarning && <p className="rounded-md border border-amber-500/50 p-2 text-xs text-amber-700 dark:text-amber-300">{st.aiWarning}</p>}
        {!!st.waiting && !st.aiWarning && <p className="text-xs text-muted-foreground">{st.waiting} produtos novos esperando o cadastro em espanhol pela IA (vão nas próximas rodadas).</p>}
        {st.lastError && <p className="rounded-md border border-destructive/50 p-2 text-xs text-destructive">{st.lastError}</p>}
        {o.errors.length > 0 && (
          <div className="space-y-1">
            <p className="text-xs font-medium">Produtos com erro</p>
            <ul className="max-h-64 space-y-1 overflow-y-auto text-xs">
              {o.errors.map((e) => (
                <li key={e.code} className="rounded border p-2">
                  <span className="font-medium">{e.code}</span> · {e.name}
                  <p className="text-destructive">{e.error}</p>
                </li>
              ))}
            </ul>
          </div>
        )}
        {st.purging && <p className="rounded-md border p-2 text-xs">Apagando os produtos do Shopify… {st.purged} apagados até agora.</p>}
        {st.purgeError && <p className="rounded-md border border-destructive/50 p-2 text-xs text-destructive">A limpeza parou depois de {st.purged} produtos: {st.purgeError}</p>}
        {can('configuracoes', 'delete') && config.shop && !st.purging && <Purge />}
      </CardContent>
      {can('configuracoes', 'edit') && config.enabled && (
        <CardFooter className="mt-4">
          <Button variant="outline" onClick={() => void run()} disabled={busy || st.running}>
            {busy || st.running ? <Loader2Icon className="animate-spin" /> : <RefreshCwIcon />} Sincronizar agora
          </Button>
        </CardFooter>
      )}
    </Card>
  )
}

function PricePreview() {
  const [open, setOpen] = useState(false)
  const q = useQuery({
    queryKey: ['shopify-precos'],
    queryFn: () => api.get<{ total: number; exchangeRate: number; exchangeRateAt: string | null; items: { code: string; name: string; brl: number | null; usd: number | null; sent: number | null }[] }>('/integracoes/shopify/precos'),
    enabled: open,
  })
  const money = (v: number | null, cur: string) => (v === null ? '—' : v.toLocaleString('pt-BR', { style: 'currency', currency: cur }))
  return (
    <Card className="xl:col-span-2">
      <CardHeader>
        <CardTitle>Prévia dos preços</CardTitle>
        <CardDescription>Preço da Magazord e o preço em dólar que vai para o Shopify, com o câmbio e a margem salvos. Salve antes de conferir.</CardDescription>
      </CardHeader>
      <CardContent className="mt-4">
        {!open ? (
          <Button variant="outline" onClick={() => setOpen(true)}>
            Ver prévia
          </Button>
        ) : q.error ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : !q.data ? (
          <TableSkeleton rows={4} />
        ) : (
          <div className="space-y-2">
            <p className="text-xs text-muted-foreground">
              {q.data.total} produtos vão para a loja{q.data.exchangeRate > 0 ? ` · câmbio R$ ${q.data.exchangeRate.toLocaleString('pt-BR', { maximumFractionDigits: 4 })}` : ' · câmbio não informado'}
              {q.data.total > q.data.items.length ? ` · mostrando os ${q.data.items.length} primeiros` : ''}
            </p>
            <div className="max-h-96 overflow-auto rounded-md border">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-background text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="p-2">Código</th>
                    <th className="p-2">Produto</th>
                    <th className="p-2 text-right">Magazord</th>
                    <th className="p-2 text-right">Shopify (novo)</th>
                    <th className="p-2 text-right">Enviado antes</th>
                  </tr>
                </thead>
                <tbody>
                  {q.data.items.map((i) => (
                    <tr key={i.code} className="border-t">
                      <td className="p-2 font-mono text-xs">{i.code}</td>
                      <td className="max-w-[24rem] truncate p-2">{i.name}</td>
                      <td className="p-2 text-right">{money(i.brl, 'BRL')}</td>
                      <td className="p-2 text-right font-medium">{money(i.usd, 'USD')}</td>
                      <td className="p-2 text-right text-muted-foreground">{money(i.sent, 'USD')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

/** Apagar todos os produtos do Shopify para recadastrar pela Magazord: só com a palavra APAGAR. */
function Purge() {
  const qc = useQueryClient()
  const [open, setOpen] = useState(false)
  const [word, setWord] = useState('')
  const [busy, setBusy] = useState(false)
  const run = async () => {
    setBusy(true)
    try {
      await api.post('/integracoes/shopify/apagar-tudo', { confirm: word })
      toast.success('Limpeza iniciada. Depois dela, a próxima rodada recadastra os produtos pela Magazord.')
      setOpen(false)
      setWord('')
      void qc.invalidateQueries({ queryKey: KEY })
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }
  if (!open)
    return (
      <Button variant="outline" size="sm" className="text-destructive" onClick={() => setOpen(true)}>
        Apagar todos os produtos do Shopify e recadastrar
      </Button>
    )
  return (
    <div className="space-y-2 rounded-md border border-destructive/50 p-3 text-xs">
      <p className="font-medium text-destructive">Isto apaga TODOS os produtos da loja Shopify, inclusive os cadastrados à mão. Não tem volta.</p>
      <p className="text-muted-foreground">
        Os pedidos antigos continuam no Shopify. Os endereços antigos dos produtos deixam de abrir (o Google leva um tempo para atualizar). Com a integração ligada, os produtos são recadastrados pela Magazord logo depois, aos poucos (até 300 por rodada).
      </p>
      <Label htmlFor="sh-purge">Digite APAGAR para confirmar</Label>
      <Input id="sh-purge" value={word} onChange={(e) => setWord(e.target.value)} autoComplete="off" />
      <div className="flex gap-2">
        <Button size="sm" variant="destructive" disabled={word !== 'APAGAR' || busy} onClick={() => void run()}>
          {busy && <Loader2Icon className="animate-spin" />} Apagar tudo
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>
          Cancelar
        </Button>
      </div>
    </div>
  )
}

function CategoryPicker({ id, name, onPick, disabled }: { id: string; name: string; onPick: (id: string, name: string) => void; disabled: boolean }) {
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState(false)
  const [list, setList] = useState<{ id: string; fullName: string }[] | null>(null)
  const search = async () => {
    if (!q.trim()) return
    setBusy(true)
    try {
      setList(await api.get<{ id: string; fullName: string }[]>(`/integracoes/shopify/categorias?busca=${encodeURIComponent(q.trim())}`))
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="space-y-1">
      <Label htmlFor="sh-cat">Categoria do Shopify</Label>
      <p className="truncate text-xs">{name || <span className="text-muted-foreground">Nenhuma escolhida</span>}</p>
      <div className="flex gap-2">
        <Input id="sh-cat" placeholder="ex.: heavy machinery" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), void search())} disabled={disabled} />
        <Button type="button" variant="outline" size="sm" onClick={() => void search()} disabled={disabled || busy}>
          {busy ? <Loader2Icon className="animate-spin" /> : 'Buscar'}
        </Button>
      </div>
      {list && (
        <ul className="max-h-40 overflow-y-auto rounded-md border text-xs">
          {list.length === 0 && <li className="p-2 text-muted-foreground">Nada encontrado. Tente em inglês (ex.: heavy machinery parts).</li>}
          {list.map((c) => (
            <li key={c.id}>
              <button type="button" className={`w-full p-2 text-left hover:bg-muted ${c.id === id ? 'font-medium' : ''}`} onClick={() => (onPick(c.id, c.fullName), setList(null))}>
                {c.fullName}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
