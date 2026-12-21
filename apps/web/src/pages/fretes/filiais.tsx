import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Building2Icon, Loader2Icon, PlugIcon } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { EmptyState, ErrorState, PageHeader, RequirePermission, TableSkeleton } from '@/components/page'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { api, errorMessage } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { type FreightUnit, maskCep, maskCnpj, useFreightContext } from '@/lib/fretes'

export function FretesFiliaisPage() {
  return (
    <RequirePermission module="fretes_filiais">
      <Filiais />
    </RequirePermission>
  )
}

function Filiais() {
  const ctx = useFreightContext()
  const qc = useQueryClient()
  const { can, me } = useAuth()
  const roles = useMutation({
    mutationFn: () => api.post<{ created: string[]; existing: string[] }>('/fretes/perfis/padrao'),
    onSuccess: (r) => toast.success(r.created.length ? `Perfis criados: ${r.created.join(', ')}. Ajuste em Configurações → Perfis de acesso e vincule aos usuários.` : 'Os perfis prontos já existiam (nada foi alterado).'),
    onError: (e) => toast.error(errorMessage(e)),
  })
  const seed = useMutation({
    mutationFn: () => api.post<{ created: string[]; completed: string[] }>('/fretes/filiais/padrao'),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ['fretes'] })
      toast.success(r.created.length || r.completed.length ? `Criadas: ${r.created.join(', ') || 'nenhuma'}. Completadas: ${r.completed.join(', ') || 'nenhuma'}.` : 'As quatro unidades já estavam cadastradas.')
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  return (
    <div className="space-y-4">
      <PageHeader
        title="Filiais"
        description="Dados fiscais e CEP de expedição de cada filial: a origem das cotações. Novas unidades e o acesso de cada pessoa ficam em Configurações (Listas e Usuários)."
        actions={
          <>
            {me?.role.isSystem && (
              <Button variant="outline" onClick={() => roles.mutate()} disabled={roles.isPending}>
                {roles.isPending && <Loader2Icon className="animate-spin" aria-hidden />} Criar perfis prontos de fretes
              </Button>
            )}
            {can('fretes_filiais', 'edit') && ctx.data?.global && (
              <Button variant="outline" onClick={() => seed.mutate()} disabled={seed.isPending}>
                {seed.isPending && <Loader2Icon className="animate-spin" aria-hidden />} Cadastrar as unidades da Usaparts
              </Button>
            )}
          </>
        }
      />
      {ctx.isLoading ? (
        <TableSkeleton />
      ) : ctx.error ? (
        <ErrorState error={ctx.error} onRetry={() => ctx.refetch()} />
      ) : !ctx.data?.units.length ? (
        <EmptyState icon={Building2Icon} title="Nenhuma filial liberada" />
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {ctx.data.units.map((u) => (
            <UnitCard key={u.id} unit={u} editable={can('fretes_filiais', 'edit')} />
          ))}
        </div>
      )}
      <IcmsRates editable={can('fretes_filiais', 'edit') && !!ctx.data?.global} />
      {can('fretes_cte', 'view') && <RecParams editable={can('fretes_cte', 'edit') && !!ctx.data?.global} carriers={ctx.data?.carriers ?? []} />}
      {can('fretes_cte', 'view') && <SefazCapture />}
      {can('fretes_transportadoras', 'view') && <OnlineQuotes />}
      <Integrations />
    </div>
  )
}

function UnitCard({ unit, editable }: { unit: FreightUnit; editable: boolean }) {
  const qc = useQueryClient()
  const [f, setF] = useState({ cnpj: unit.cnpj ? maskCnpj(unit.cnpj) : '', legalName: unit.legalName ?? '', zip: unit.zip ? maskCep(unit.zip) : '', address: unit.address ?? '', city: unit.city ?? '', state: unit.state ?? '' })
  const save = useMutation({
    mutationFn: () => api.patch(`/fretes/filiais/${unit.id}`, { cnpj: f.cnpj || null, legalName: f.legalName || null, zip: f.zip || null, address: f.address || null, city: f.city || null, state: f.state || null }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['fretes'] })
      toast.success(`${unit.name} salva.`)
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          {unit.name} {unit.isHeadquarters && <Badge variant="outline">Matriz</Badge>} {!unit.active && <Badge variant="outline">Inativa</Badge>}
        </CardTitle>
        {!unit.zip && <CardDescription className="text-amber-700 dark:text-amber-300">Sem CEP de expedição: a cotação pede o CEP de origem.</CardDescription>}
      </CardHeader>
      <CardContent>
        <form
          className="grid gap-3 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault()
            save.mutate()
          }}
        >
          <fieldset disabled={!editable} className="contents">
            <div className="space-y-1.5">
              <Label htmlFor={`u-cnpj-${unit.id}`}>CNPJ</Label>
              <Input id={`u-cnpj-${unit.id}`} value={f.cnpj} onChange={(e) => setF({ ...f, cnpj: maskCnpj(e.target.value) })} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`u-legal-${unit.id}`}>Razão social</Label>
              <Input id={`u-legal-${unit.id}`} value={f.legalName} onChange={(e) => setF({ ...f, legalName: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`u-zip-${unit.id}`}>CEP de expedição</Label>
              <Input id={`u-zip-${unit.id}`} value={f.zip} onChange={(e) => setF({ ...f, zip: maskCep(e.target.value) })} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`u-addr-${unit.id}`}>Endereço de origem</Label>
              <Input id={`u-addr-${unit.id}`} value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`u-city-${unit.id}`}>Cidade</Label>
              <Input id={`u-city-${unit.id}`} value={f.city} onChange={(e) => setF({ ...f, city: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`u-uf-${unit.id}`}>UF</Label>
              <Input id={`u-uf-${unit.id}`} maxLength={2} className="uppercase" value={f.state} onChange={(e) => setF({ ...f, state: e.target.value.toUpperCase() })} />
            </div>
          </fieldset>
          {editable && (
            <div className="flex justify-end sm:col-span-2">
              <Button type="submit" size="sm" disabled={save.isPending}>
                {save.isPending && <Loader2Icon className="animate-spin" aria-hidden />} Salvar
              </Button>
            </div>
          )}
        </form>
      </CardContent>
    </Card>
  )
}

/** Situação real das integrações: nenhuma aparece como ligada sem estar. */
const INTEGRATIONS = [
  { name: 'Mercado Livre (Mercado Envios 1 / ME1)', need: 'Usa a conexão do Mercado Livre que o CRM já tem. Falta definir com o comercial quais tabelas valem para a loja oficial e o formato de envio da tabela de frete ao Mercado Livre.' },
  { name: 'Google Shopping (Merchant Center)', need: 'Conta do Merchant Center com acesso de API. O frete dos produtos sai das tabelas marcadas como exclusivas para "Google Shopping".' },
  { name: 'Tcar (ERP): orçamentos, pré-notas e notas', need: 'Pronto: a cotação importa o orçamento ou a pré-nota da Tcar (itens, valor, peso pelos produtos e CEP do cliente), e as notas entram pelo .zip de XMLs do dia em Pedidos › Importar XML de NF-e. O CRM não grava nada na Tcar.', ready: true },
  { name: 'APIs das transportadoras (rastreamento e cotação on-line)', need: 'Credenciais de cada transportadora que oferecer API.' },
]

interface OnlineView {
  melhorEnvio: { enabled: boolean; hasToken: boolean; email: string; sandbox: boolean; services: number[] }
  correios: { enabled: boolean; user: string; hasAccessCode: boolean; postCard: string; products: { code: string; name: string }[] }
  braspress: { enabled: boolean; user: string; hasPassword: boolean; modal: 'R' | 'A'; units?: { unitId: string; user: string; hasPassword: boolean }[] }
  jadlog: { enabled: boolean; hasToken: boolean; cnpj: string; account: string; contract: string; modalities: { code: number; name: string }[]; delivery: 'D' | 'R'; cubageFactor: number }
  rodonaves?: { enabled: boolean; hasPassword: boolean; user: string; cnpj: string; contactName: string; contactPhone: string }
  dhl?: { enabled: boolean; hasSecret: boolean; apiKey: string; accountNumber: string; sandbox: boolean; scope: DhlScope }
  azul?: { enabled: boolean; hasPassword: boolean; email: string; sandbox: boolean; pickup: boolean; services: string[]; cubageFactor: number; displacementFee?: number }
  azulServices?: string[]
  ssw?: SswView
  /** Outras transportadoras do sistema SSW (ex.: Fabris). */
  sswMore?: SswView[]
  alfa?: { enabled: boolean; hasKey: boolean; units: { unitId: string; hasKey: boolean }[] }
  jt?: { enabled: boolean; env: 'PRODUCAO' | 'TESTE'; apiAccount: string; hasPrivateKey: boolean; customerCode: string; hasPassword: boolean; types: string[]; serviceType: '01' | '02' }
  jtTypes?: Record<string, string>
}
type SswView = { enabled: boolean; hasPassword: boolean; name: string; domain: string; login: string; cnpj: string; goods: number }

type DhlScope = 'NACIONAL' | 'INTERNACIONAL' | 'AMBOS'

/** Cotação online: Melhor Envio (token da conta, escolhendo quais transportadoras aparecem) e Correios (contrato). */
function OnlineQuotes() {
  const { can } = useAuth()
  const editable = can('fretes_transportadoras', 'edit')
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['fretes', 'integracoes'], queryFn: () => api.get<OnlineView>('/fretes/integracoes') })
  const save = useMutation({
    mutationFn: (body: Record<string, unknown>) => api.put<OnlineView>('/fretes/integracoes', body),
    onSuccess: (v) => (qc.setQueryData(['fretes', 'integracoes'], v), toast.success('Integração salva.')),
    onError: (e) => toast.error(errorMessage(e)),
  })
  const d = q.data
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <PlugIcon className="size-4" aria-hidden /> Cotação online: Melhor Envio, Correios, Braspress, Jadlog, J&T, Rodonaves, Azul Cargo, Alfa, transportadoras do SSW (TW, Fabris…) e DHL Express
        </CardTitle>
        <CardDescription>
          Ligadas, a cotação de frete também consulta essas APIs na hora e mostra os valores junto com as tabelas, para comparar. As chaves ficam criptografadas e nunca voltam para a tela.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        {q.isLoading ? <TableSkeleton rows={3} /> : q.error ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : d && (
          <>
            <MelhorEnvioForm v={d.melhorEnvio} editable={editable} saving={save.isPending} onSave={(m) => save.mutate({ melhorEnvio: m })} />
            <CorreiosForm v={d.correios} editable={editable} saving={save.isPending} onSave={(c) => save.mutate({ correios: c })} />
            <BraspressForm v={d.braspress} editable={editable} saving={save.isPending} onSave={(b) => save.mutate({ braspress: b })} />
            <BraspressUnits v={d.braspress} editable={editable} saving={save.isPending} onSave={(u) => save.mutate({ braspress: { unit: u } })} />
            {d.alfa && <AlfaForm v={d.alfa} editable={editable} saving={save.isPending} onSave={(a) => save.mutate({ alfa: a })} />}
            {d.jt && <JtForm v={d.jt} types={d.jtTypes ?? {}} editable={editable} saving={save.isPending} onSave={(x) => save.mutate({ jt: x })} />}
            {d.jadlog && <JadlogForm v={d.jadlog} editable={editable} saving={save.isPending} onSave={(j) => save.mutate({ jadlog: j })} />}
            {d.rodonaves && <RodonavesForm v={d.rodonaves} editable={editable} saving={save.isPending} onSave={(r) => save.mutate({ rodonaves: r })} />}
            {d.azul && <AzulForm v={d.azul} services={d.azulServices ?? []} editable={editable} saving={save.isPending} onSave={(a) => save.mutate({ azul: a })} />}
            {d.ssw && <SswForm key={`ssw-0-${d.ssw.domain}`} v={d.ssw} editable={editable} saving={save.isPending} onSave={(x) => save.mutate({ ssw: { ...x, index: 0 } })} />}
            {(d.sswMore ?? []).map((x, i) => (
              <SswForm key={`ssw-${i + 1}-${x.domain}`} v={x} editable={editable} saving={save.isPending} onSave={(b) => save.mutate({ ssw: { ...b, index: i + 1 } })} onRemove={() => confirm(`Remover a ${x.name} das cotações pelo SSW?`) && save.mutate({ ssw: { index: i + 1, remove: true } })} />
            ))}
            {editable && d.ssw && (d.sswMore?.length ?? 0) < 9 && <NewSswForm index={(d.sswMore?.length ?? 0) + 1} saving={save.isPending} onSave={(b) => save.mutate({ ssw: b })} />}
            {d.dhl && <DhlForm v={d.dhl} editable={editable} saving={save.isPending} onSave={(x) => save.mutate({ dhl: x })} />}
          </>
        )}
      </CardContent>
    </Card>
  )
}

function MelhorEnvioForm({ v, editable, saving, onSave }: { v: OnlineView['melhorEnvio']; editable: boolean; saving: boolean; onSave: (m: Record<string, unknown>) => void }) {
  const [token, setToken] = useState('')
  const [email, setEmail] = useState(v.email)
  const [sandbox, setSandbox] = useState(v.sandbox)
  const [services, setServices] = useState<number[]>(v.services)
  const list = useQuery({ queryKey: ['fretes', 'melhor-envio', 'servicos', v.hasToken], queryFn: () => api.get<{ id: number; name: string; company: string }[]>('/fretes/integracoes/melhor-envio/servicos'), enabled: v.hasToken })
  const body = (enabled: boolean) => ({ enabled, email, sandbox, services, ...(token.trim() ? { token: token.trim() } : {}) })
  return (
    <div className="space-y-3 rounded-md border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-medium">Melhor Envio</p>
        <Badge variant="outline" className={v.enabled ? 'border-[#0ca30c]/50 text-[#006300] dark:text-[#0ca30c]' : 'text-muted-foreground'}>{v.enabled ? 'Ligado' : v.hasToken ? 'Desligado' : 'Não conectado'}</Badge>
      </div>
      <p className="text-xs text-muted-foreground">No painel do Melhor Envio: Integrações › Permissões de acesso › Gerar novo token (marque a permissão de cálculo de frete). Cole o token aqui; ele não aparece de novo. LATAM Cargo e Azul Cargo entram por aqui: ative-as na sua conta do Melhor Envio e marque os serviços.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="me-token">Token {v.hasToken && <span className="text-xs text-muted-foreground">(cadastrado; em branco mantém)</span>}</Label>
          <Input id="me-token" type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} disabled={!editable} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="me-email">E-mail da conta (o Melhor Envio pede para identificar o sistema)</Label>
          <Input id="me-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} disabled={!editable} />
        </div>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={sandbox} onChange={(e) => setSandbox(e.target.checked)} disabled={!editable} /> Ambiente de testes (sandbox)
      </label>
      {v.hasToken && (
        <div className="space-y-1.5">
          <p className="text-sm font-medium">Transportadoras que aparecem na cotação {services.length ? `(${services.length})` : '(todas)'}</p>
          {list.isLoading ? (
            <p className="text-xs text-muted-foreground">Carregando os serviços do Melhor Envio…</p>
          ) : list.error ? (
            <p className="text-xs text-destructive">{errorMessage(list.error)}</p>
          ) : (
            <div className="grid max-h-64 gap-1 overflow-y-auto sm:grid-cols-2">
              {(list.data ?? []).map((s) => (
                <label key={s.id} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" disabled={!editable} checked={services.includes(s.id)} onChange={(e) => setServices((x) => (e.target.checked ? [...x, s.id] : x.filter((y) => y !== s.id)))} />
                  {s.company} · {s.name}
                </label>
              ))}
            </div>
          )}
        </div>
      )}
      {editable && (
        <div className="flex flex-wrap gap-2">
          <Button disabled={saving} onClick={() => onSave(body(v.enabled))}>
            {saving && <Loader2Icon className="animate-spin" aria-hidden />} Salvar
          </Button>
          <Button variant="outline" disabled={saving} onClick={() => onSave(body(!v.enabled))}>
            {v.enabled ? 'Desligar' : 'Salvar e ligar'}
          </Button>
        </div>
      )}
    </div>
  )
}

function CorreiosForm({ v, editable, saving, onSave }: { v: OnlineView['correios']; editable: boolean; saving: boolean; onSave: (c: Record<string, unknown>) => void }) {
  const [user, setUser] = useState(v.user)
  const [code, setCode] = useState('')
  const [card, setCard] = useState(v.postCard)
  const [products, setProducts] = useState(v.products)
  const body = (enabled: boolean) => ({ enabled, user, postCard: card, products: products.filter((p) => p.code.trim() && p.name.trim()), ...(code.trim() ? { accessCode: code.trim() } : {}) })
  return (
    <div className="space-y-3 rounded-md border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-medium">Correios (contrato)</p>
        <Badge variant="outline" className={v.enabled ? 'border-[#0ca30c]/50 text-[#006300] dark:text-[#0ca30c]' : 'text-muted-foreground'}>{v.enabled ? 'Ligado' : v.hasAccessCode ? 'Desligado' : 'Não conectado'}</Badge>
      </div>
      <p className="text-xs text-muted-foreground">
        A API dos Correios não usa a senha do site: use o usuário do Meu Correios e o <b>código de acesso à API</b>, gerado em cws.correios.com.br (Gestão de acesso a API's), e o número do cartão de postagem do contrato.
      </p>
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="space-y-1.5">
          <Label htmlFor="co-user">Usuário (Meu Correios)</Label>
          <Input id="co-user" value={user} onChange={(e) => setUser(e.target.value)} disabled={!editable} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="co-code">Código de acesso à API {v.hasAccessCode && <span className="text-xs text-muted-foreground">(em branco mantém)</span>}</Label>
          <Input id="co-code" type="password" autoComplete="off" value={code} onChange={(e) => setCode(e.target.value)} disabled={!editable} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="co-card">Cartão de postagem</Label>
          <Input id="co-card" inputMode="numeric" value={card} onChange={(e) => setCard(e.target.value)} disabled={!editable} />
        </div>
      </div>
      <div className="space-y-1.5">
        <p className="text-sm font-medium">Serviços do contrato (código do produto e nome)</p>
        {products.map((p, i) => (
          <div key={i} className="flex gap-2">
            <Input className="w-28" value={p.code} placeholder="03298" onChange={(e) => setProducts((x) => x.map((y, j) => (j === i ? { ...y, code: e.target.value } : y)))} disabled={!editable} aria-label="Código do serviço" />
            <Input className="max-w-xs" value={p.name} placeholder="PAC" onChange={(e) => setProducts((x) => x.map((y, j) => (j === i ? { ...y, name: e.target.value } : y)))} disabled={!editable} aria-label="Nome do serviço" />
            {editable && (
              <Button variant="ghost" size="sm" onClick={() => setProducts((x) => x.filter((_, j) => j !== i))}>
                Tirar
              </Button>
            )}
          </div>
        ))}
        {editable && products.length < 10 && (
          <Button variant="outline" size="sm" onClick={() => setProducts((x) => [...x, { code: '', name: '' }])}>
            Adicionar serviço
          </Button>
        )}
        <p className="text-xs text-muted-foreground">Os códigos mais comuns de contrato são 03298 (PAC) e 03220 (SEDEX); confira os do seu contrato no Meu Correios.</p>
      </div>
      {editable && (
        <div className="flex flex-wrap gap-2">
          <Button disabled={saving} onClick={() => onSave(body(v.enabled))}>
            {saving && <Loader2Icon className="animate-spin" aria-hidden />} Salvar
          </Button>
          <Button variant="outline" disabled={saving} onClick={() => onSave(body(!v.enabled))}>
            {v.enabled ? 'Desligar' : 'Salvar e ligar'}
          </Button>
        </div>
      )}
    </div>
  )
}

function BraspressForm({ v, editable, saving, onSave }: { v: OnlineView['braspress']; editable: boolean; saving: boolean; onSave: (b: Record<string, unknown>) => void }) {
  const [user, setUser] = useState(v.user)
  const [password, setPassword] = useState('')
  const [modal, setModal] = useState<'R' | 'A'>(v.modal)
  const body = (enabled: boolean) => ({ enabled, user, modal, ...(password.trim() ? { password: password.trim() } : {}) })
  return (
    <div className="space-y-3 rounded-md border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-medium">Braspress</p>
        <Badge variant="outline" className={v.enabled ? 'border-[#0ca30c]/50 text-[#006300] dark:text-[#0ca30c]' : 'text-muted-foreground'}>{v.enabled ? 'Ligado' : v.hasPassword ? 'Desligado' : 'Não conectado'}</Badge>
      </div>
      <p className="text-xs text-muted-foreground">Usuário e senha da API de cotação, pedidos à Braspress (não é o login do site). Este é o login geral; cada filial pode ter o seu logo abaixo. A cotação usa o CNPJ da filial de origem e precisa do CPF/CNPJ do destinatário na cotação.</p>
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="space-y-1.5">
          <Label htmlFor="br-user">Usuário da API</Label>
          <Input id="br-user" value={user} onChange={(e) => setUser(e.target.value)} disabled={!editable} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="br-pass">Senha da API {v.hasPassword && <span className="text-xs text-muted-foreground">(em branco mantém)</span>}</Label>
          <Input id="br-pass" type="password" autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} disabled={!editable} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="br-modal">Modal</Label>
          <select id="br-modal" className="h-9 w-full rounded-md border bg-transparent px-2" value={modal} onChange={(e) => setModal(e.target.value === 'A' ? 'A' : 'R')} disabled={!editable}>
            <option value="R">Rodoviário</option>
            <option value="A">Aéreo</option>
          </select>
        </div>
      </div>
      {editable && (
        <div className="flex flex-wrap gap-2">
          <Button disabled={saving} onClick={() => onSave(body(v.enabled))}>
            {saving && <Loader2Icon className="animate-spin" aria-hidden />} Salvar
          </Button>
          <Button variant="outline" disabled={saving} onClick={() => onSave(body(!v.enabled))}>
            {v.enabled ? 'Desligar' : 'Salvar e ligar'}
          </Button>
        </div>
      )}
    </div>
  )
}

/** Login da API da Braspress por filial: a Braspress dá um usuário para cada CNPJ. */
function BraspressUnits({ v, editable, saving, onSave }: { v: OnlineView['braspress']; editable: boolean; saving: boolean; onSave: (u: Record<string, unknown>) => void }) {
  const ctx = useFreightContext()
  const units = (ctx.data?.units ?? []).filter((u) => u.active)
  if (!units.length) return null
  return (
    <div className="space-y-2 rounded-md border p-3">
      <p className="font-medium">Braspress: login por filial</p>
      <p className="text-xs text-muted-foreground">A Braspress dá um usuário da API para cada CNPJ. A cotação usa o login da filial de origem; filial sem login aqui usa o login geral de cima.</p>
      <div className="space-y-2">
        {units.map((u) => (
          <BraspressUnitRow key={u.id} unit={u} login={(v.units ?? []).find((x) => x.unitId === u.id)} editable={editable} saving={saving} onSave={onSave} />
        ))}
      </div>
    </div>
  )
}

function BraspressUnitRow({ unit, login, editable, saving, onSave }: { unit: FreightUnit; login?: { user: string; hasPassword: boolean }; editable: boolean; saving: boolean; onSave: (u: Record<string, unknown>) => void }) {
  const [user, setUser] = useState(login?.user ?? '')
  const [password, setPassword] = useState('')
  return (
    <div className="grid items-end gap-2 sm:grid-cols-[1.2fr_1fr_1fr_auto]">
      <div className="text-sm">
        <span className="font-medium">{unit.name}</span>
        <span className="block text-xs text-muted-foreground">{unit.cnpj ? maskCnpj(unit.cnpj) : 'sem CNPJ'}{login?.hasPassword ? ' · login próprio' : ' · usa o login geral'}</span>
      </div>
      <div className="space-y-1">
        <Label htmlFor={`brf-u-${unit.id}`} className="text-xs">Usuário da API</Label>
        <Input id={`brf-u-${unit.id}`} value={user} placeholder="Ex.: CNPJ_PRD" onChange={(e) => setUser(e.target.value)} disabled={!editable} />
      </div>
      <div className="space-y-1">
        <Label htmlFor={`brf-p-${unit.id}`} className="text-xs">Senha da API {login?.hasPassword && <span className="text-muted-foreground">(em branco mantém)</span>}</Label>
        <Input id={`brf-p-${unit.id}`} type="password" autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} disabled={!editable} />
      </div>
      {editable && (
        <div className="flex gap-1">
          <Button size="sm" disabled={saving || !user.trim() || (!password.trim() && !login?.hasPassword)} onClick={() => (onSave({ unitId: unit.id, user, ...(password.trim() ? { password: password.trim() } : {}) }), setPassword(''))}>
            Salvar
          </Button>
          {login && (
            <Button size="sm" variant="ghost" className="text-destructive" disabled={saving} onClick={() => confirm(`Apagar o login da Braspress da filial ${unit.name}? Ela passa a usar o login geral.`) && onSave({ unitId: unit.id, remove: true })}>
              Apagar
            </Button>
          )}
        </div>
      )}
    </div>
  )
}

/** Alfa Transportes: chave da API (idr), geral e por filial; vale para a cotação e o rastreamento dos pedidos. */
function AlfaForm({ v, editable, saving, onSave }: { v: NonNullable<OnlineView['alfa']>; editable: boolean; saving: boolean; onSave: (b: Record<string, unknown>) => void }) {
  const ctx = useFreightContext()
  const units = (ctx.data?.units ?? []).filter((u) => u.active)
  const [key, setKey] = useState('')
  const body = (enabled: boolean) => ({ enabled, ...(key.trim() ? { key: key.trim() } : {}) })
  return (
    <div className="space-y-3 rounded-md border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-medium">Alfa Transportes</p>
        <Badge variant="outline" className={v.enabled ? 'border-[#0ca30c]/50 text-[#006300] dark:text-[#0ca30c]' : 'text-muted-foreground'}>{v.enabled ? 'Ligado' : v.hasKey || v.units.length ? 'Desligado' : 'Não conectado'}</Badge>
      </div>
      <p className="text-xs text-muted-foreground">
        Chave de acesso da API (pedida ao comercial da matriz da Alfa). Vale para a cotação online e para o rastreamento dos pedidos da Alfa (pelo número da NF). Esta é a chave geral; cada filial pode ter a sua logo abaixo, e a filial sem chave usa a geral.
      </p>
      <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
        <div className="space-y-1.5">
          <Label htmlFor="alfa-key">Chave geral da API {v.hasKey && <span className="text-xs text-muted-foreground">(em branco mantém)</span>}</Label>
          <Input id="alfa-key" type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} disabled={!editable} />
        </div>
        {editable && (
          <div className="flex flex-wrap gap-2">
            <Button disabled={saving} onClick={() => (onSave(body(v.enabled)), setKey(''))}>
              {saving && <Loader2Icon className="animate-spin" aria-hidden />} Salvar
            </Button>
            <Button variant="outline" disabled={saving} onClick={() => (onSave(body(!v.enabled)), setKey(''))}>
              {v.enabled ? 'Desligar' : 'Salvar e ligar'}
            </Button>
          </div>
        )}
      </div>
      {units.length > 0 && (
        <div className="space-y-2 border-t pt-3">
          <p className="text-sm font-medium">Chave por filial</p>
          {units.map((u) => (
            <AlfaUnitRow key={u.id} unit={u} hasKey={v.units.some((x) => x.unitId === u.id && x.hasKey)} editable={editable} saving={saving} onSave={(unit) => onSave({ unit })} />
          ))}
        </div>
      )}
    </div>
  )
}

function AlfaUnitRow({ unit, hasKey, editable, saving, onSave }: { unit: FreightUnit; hasKey: boolean; editable: boolean; saving: boolean; onSave: (u: Record<string, unknown>) => void }) {
  const [key, setKey] = useState('')
  return (
    <div className="grid items-end gap-2 sm:grid-cols-[1.2fr_2fr_auto]">
      <div className="text-sm">
        <span className="font-medium">{unit.name}</span>
        <span className="block text-xs text-muted-foreground">{unit.cnpj ? maskCnpj(unit.cnpj) : 'sem CNPJ'}{hasKey ? ' · chave própria' : ' · usa a chave geral'}</span>
      </div>
      <div className="space-y-1">
        <Label htmlFor={`alfa-u-${unit.id}`} className="text-xs">Chave da API desta filial {hasKey && <span className="text-muted-foreground">(em branco mantém)</span>}</Label>
        <Input id={`alfa-u-${unit.id}`} type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} disabled={!editable} />
      </div>
      {editable && (
        <div className="flex gap-1">
          <Button size="sm" disabled={saving || !key.trim()} onClick={() => (onSave({ unitId: unit.id, key: key.trim() }), setKey(''))}>
            Salvar
          </Button>
          {hasKey && (
            <Button size="sm" variant="ghost" className="text-destructive" disabled={saving} onClick={() => confirm(`Apagar a chave da Alfa da filial ${unit.name}? Ela passa a usar a chave geral.`) && onSave({ unitId: unit.id, remove: true })}>
              Apagar
            </Button>
          )}
        </div>
      )}
    </div>
  )
}

function JadlogForm({ v, editable, saving, onSave }: { v: OnlineView['jadlog']; editable: boolean; saving: boolean; onSave: (b: Record<string, unknown>) => void }) {
  const [token, setToken] = useState('')
  const [cnpj, setCnpj] = useState(v.cnpj)
  const [account, setAccount] = useState(v.account)
  const [contract, setContract] = useState(v.contract)
  const [delivery, setDelivery] = useState<'D' | 'R'>(v.delivery)
  const [cubage, setCubage] = useState(v.cubageFactor ? String(v.cubageFactor) : '')
  const [mods, setMods] = useState<{ code: string; name: string }[]>(() => (v.modalities.length ? v.modalities.map((m) => ({ code: String(m.code), name: m.name })) : [{ code: '', name: '' }]))
  const body = (enabled: boolean) => ({
    enabled,
    cnpj,
    account,
    contract,
    delivery,
    cubageFactor: Number(cubage.replace(',', '.')) || 0,
    modalities: mods.filter((m) => m.code.trim() && m.name.trim()).map((m) => ({ code: Number(m.code), name: m.name.trim() })),
    ...(token.trim() ? { token: token.trim() } : {}),
  })
  return (
    <div className="space-y-3 rounded-md border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-medium">Jadlog</p>
        <Badge variant="outline" className={v.enabled ? 'border-[#0ca30c]/50 text-[#006300] dark:text-[#0ca30c]' : 'text-muted-foreground'}>{v.enabled ? 'Ligado' : v.hasToken ? 'Desligado' : 'Não conectado'}</Badge>
      </div>
      <p className="text-xs text-muted-foreground">
        Simulador de frete da API do embarcador. O token, a conta corrente, o contrato, os códigos das modalidades e o fator de cubagem são fornecidos pela Jadlog. O peso enviado é o maior entre o real e o cubado.
      </p>
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="space-y-1.5 sm:col-span-3">
          <Label htmlFor="jl-token">Token da API {v.hasToken && <span className="text-xs text-muted-foreground">(em branco mantém)</span>}</Label>
          <Input id="jl-token" type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} disabled={!editable} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="jl-cnpj">CNPJ do tomador</Label>
          <Input id="jl-cnpj" inputMode="numeric" placeholder="Vazio = CNPJ da filial" value={cnpj} onChange={(e) => setCnpj(e.target.value)} disabled={!editable} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="jl-conta">Conta corrente</Label>
          <Input id="jl-conta" inputMode="numeric" placeholder="Só para correntistas" value={account} onChange={(e) => setAccount(e.target.value)} disabled={!editable} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="jl-contrato">Contrato</Label>
          <Input id="jl-contrato" inputMode="numeric" placeholder="Se a Jadlog fornecer" value={contract} onChange={(e) => setContract(e.target.value)} disabled={!editable} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="jl-entrega">Entrega</Label>
          <select id="jl-entrega" className="h-9 w-full rounded-md border bg-transparent px-2" value={delivery} onChange={(e) => setDelivery(e.target.value === 'R' ? 'R' : 'D')} disabled={!editable}>
            <option value="D">No endereço do cliente</option>
            <option value="R">Retira na unidade Jadlog</option>
          </select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="jl-cub">Fator de cubagem (kg/m³)</Label>
          <Input id="jl-cub" inputMode="decimal" placeholder="Vazio = só peso real" value={cubage} onChange={(e) => setCubage(e.target.value)} disabled={!editable} />
        </div>
      </div>
      <div className="space-y-1.5">
        <Label>Modalidades do contrato (até 3)</Label>
        {mods.map((m, i) => (
          <div key={i} className="flex gap-2">
            <Input aria-label="Código da modalidade" className="w-28" inputMode="numeric" placeholder="Código" value={m.code} onChange={(e) => setMods(mods.map((x, j) => (j === i ? { ...x, code: e.target.value.replace(/\D/g, '') } : x)))} disabled={!editable} />
            <Input aria-label="Nome da modalidade" placeholder="Nome (ex.: .Package)" value={m.name} onChange={(e) => setMods(mods.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} disabled={!editable} />
            {editable && mods.length > 1 && (
              <Button variant="ghost" size="sm" onClick={() => setMods(mods.filter((_, j) => j !== i))}>
                Tirar
              </Button>
            )}
          </div>
        ))}
        {editable && mods.length < 3 && (
          <Button variant="outline" size="sm" onClick={() => setMods([...mods, { code: '', name: '' }])}>
            Adicionar modalidade
          </Button>
        )}
      </div>
      {editable && (
        <div className="flex flex-wrap gap-2">
          <Button disabled={saving} onClick={() => onSave(body(v.enabled))}>
            {saving && <Loader2Icon className="animate-spin" aria-hidden />} Salvar
          </Button>
          <Button variant="outline" disabled={saving} onClick={() => onSave(body(!v.enabled))}>
            {v.enabled ? 'Desligar' : 'Salvar e ligar'}
          </Button>
        </div>
      )}
    </div>
  )
}

function JtForm({ v, types, editable, saving, onSave }: { v: NonNullable<OnlineView['jt']>; types: Record<string, string>; editable: boolean; saving: boolean; onSave: (b: Record<string, unknown>) => void }) {
  const [env, setEnv] = useState(v.env)
  const [apiAccount, setApiAccount] = useState(v.apiAccount)
  const [privateKey, setPrivateKey] = useState('')
  const [customerCode, setCustomerCode] = useState(v.customerCode)
  const [password, setPassword] = useState('')
  const [picked, setPicked] = useState<string[]>(v.types)
  const [serviceType, setServiceType] = useState(v.serviceType)
  const body = (enabled: boolean) => ({ enabled, env, apiAccount, customerCode, types: picked, serviceType, ...(privateKey.trim() ? { privateKey: privateKey.trim() } : {}), ...(password.trim() ? { password: password.trim() } : {}) })
  return (
    <div className="space-y-3 rounded-md border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-medium">J&T Express</p>
        <Badge variant="outline" className={v.enabled ? 'border-[#0ca30c]/50 text-[#006300] dark:text-[#0ca30c]' : 'text-muted-foreground'}>{v.enabled ? 'Ligado' : v.hasPrivateKey ? 'Desligado' : 'Não conectado'}</Badge>
      </div>
      <p className="text-xs text-muted-foreground">
        API da J&T Brasil (Open Platform): cotação na hora, etiqueta pela NF-e em Etiquetas e rastreio pela chave da nota. O apiAccount e a privateKey ficam no console do Open Platform (open.jtjms-br.com); o código do cliente e a senha são passados pela base da J&T que atende a empresa.
      </p>
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="space-y-1.5">
          <Label htmlFor="jt-env">Ambiente</Label>
          <select id="jt-env" className="h-9 w-full rounded-md border bg-transparent px-2" value={env} onChange={(e) => setEnv(e.target.value === 'TESTE' ? 'TESTE' : 'PRODUCAO')} disabled={!editable}>
            <option value="PRODUCAO">Produção</option>
            <option value="TESTE">Testes da J&T</option>
          </select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="jt-acc">apiAccount</Label>
          <Input id="jt-acc" inputMode="numeric" value={apiAccount} onChange={(e) => setApiAccount(e.target.value)} disabled={!editable} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="jt-key">privateKey {v.hasPrivateKey && <span className="text-xs text-muted-foreground">(em branco mantém)</span>}</Label>
          <Input id="jt-key" type="password" autoComplete="off" value={privateKey} onChange={(e) => setPrivateKey(e.target.value)} disabled={!editable} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="jt-cli">Código do cliente</Label>
          <Input id="jt-cli" placeholder="Ex.: J0086..." value={customerCode} onChange={(e) => setCustomerCode(e.target.value)} disabled={!editable} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="jt-pwd">Senha do cliente {v.hasPassword && <span className="text-xs text-muted-foreground">(em branco mantém)</span>}</Label>
          <Input id="jt-pwd" type="password" autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} disabled={!editable} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="jt-svc">Coleta</Label>
          <select id="jt-svc" className="h-9 w-full rounded-md border bg-transparent px-2" value={serviceType} onChange={(e) => setServiceType(e.target.value === '02' ? '02' : '01')} disabled={!editable}>
            <option value="01">A J&T coleta na filial</option>
            <option value="02">A empresa leva até a base/loja J&T</option>
          </select>
        </div>
      </div>
      <div className="space-y-1.5">
        <Label>Tipos de envio do contrato</Label>
        <div className="flex flex-wrap gap-3 text-sm">
          {Object.entries(types).map(([code, name]) => (
            <label key={code} className="flex items-center gap-1.5">
              <input type="checkbox" checked={picked.includes(code)} disabled={!editable} onChange={(e) => setPicked(e.target.checked ? [...picked, code] : picked.filter((x) => x !== code))} />
              {name}
            </label>
          ))}
        </div>
      </div>
      {editable && (
        <div className="flex flex-wrap gap-2">
          <Button disabled={saving} onClick={() => onSave(body(v.enabled))}>
            {saving && <Loader2Icon className="animate-spin" aria-hidden />} Salvar
          </Button>
          <Button variant="outline" disabled={saving} onClick={() => onSave(body(!v.enabled))}>
            {v.enabled ? 'Desligar' : 'Salvar e ligar'}
          </Button>
        </div>
      )}
    </div>
  )
}

function SaveButtons({ enabled, saving, onSave }: { enabled: boolean; saving: boolean; onSave: (enabled: boolean) => void }) {
  return (
    <div className="flex flex-wrap gap-2">
      <Button disabled={saving} onClick={() => onSave(enabled)}>
        {saving && <Loader2Icon className="animate-spin" aria-hidden />} Salvar
      </Button>
      <Button variant="outline" disabled={saving} onClick={() => onSave(!enabled)}>
        {enabled ? 'Desligar' : 'Salvar e ligar'}
      </Button>
    </div>
  )
}

function StatusBadge({ enabled, configured }: { enabled: boolean; configured: boolean }) {
  return (
    <Badge variant="outline" className={enabled ? 'border-[#0ca30c]/50 text-[#006300] dark:text-[#0ca30c]' : 'text-muted-foreground'}>
      {enabled ? 'Ligado' : configured ? 'Desligado' : 'Não conectado'}
    </Badge>
  )
}

function RodonavesForm({ v, editable, saving, onSave }: { v: NonNullable<OnlineView['rodonaves']>; editable: boolean; saving: boolean; onSave: (b: Record<string, unknown>) => void }) {
  const [user, setUser] = useState(v.user)
  const [password, setPassword] = useState('')
  const [cnpj, setCnpj] = useState(v.cnpj)
  const [contactName, setContactName] = useState(v.contactName)
  const [contactPhone, setContactPhone] = useState(v.contactPhone)
  const body = (enabled: boolean) => ({ enabled, user, cnpj, contactName, contactPhone, ...(password.trim() ? { password: password.trim() } : {}) })
  return (
    <div className="space-y-3 rounded-md border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-medium">Rodonaves</p>
        <StatusBadge enabled={v.enabled} configured={v.hasPassword} />
      </div>
      <p className="text-xs text-muted-foreground">
        Acesso à API pedido na filial de vínculo da Rodonaves, com os recursos de cotação e de CEP (usuário e senha da API, não o login do portal). A cotação é uma simulação (não precisa do destinatário cadastrado na Rodonaves nem dos endereços); a simulação traz o preço e o prazo.
      </p>
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="space-y-1.5">
          <Label htmlFor="rt-user">Usuário da API</Label>
          <Input id="rt-user" autoComplete="off" value={user} onChange={(e) => setUser(e.target.value)} disabled={!editable} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="rt-pass">Senha da API {v.hasPassword && <span className="text-xs text-muted-foreground">••• (mantido; em branco mantém)</span>}</Label>
          <Input id="rt-pass" type="password" autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} disabled={!editable} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="rt-cnpj">CNPJ cadastrado na Rodonaves</Label>
          <Input id="rt-cnpj" inputMode="numeric" placeholder="Vazio = CNPJ da filial" value={cnpj} onChange={(e) => setCnpj(e.target.value)} disabled={!editable} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="rt-contato">Nome do contato</Label>
          <Input id="rt-contato" value={contactName} onChange={(e) => setContactName(e.target.value)} disabled={!editable} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="rt-fone">Telefone do contato (com DDD)</Label>
          <Input id="rt-fone" inputMode="tel" value={contactPhone} onChange={(e) => setContactPhone(e.target.value)} disabled={!editable} />
        </div>
      </div>
      {editable && <SaveButtons enabled={v.enabled} saving={saving} onSave={(en) => onSave(body(en))} />}
    </div>
  )
}

function AzulForm({ v, services: all, editable, saving, onSave }: { v: NonNullable<OnlineView['azul']>; services: string[]; editable: boolean; saving: boolean; onSave: (b: Record<string, unknown>) => void }) {
  const [email, setEmail] = useState(v.email)
  const [password, setPassword] = useState('')
  const [sandbox, setSandbox] = useState(v.sandbox)
  const [pickup, setPickup] = useState(v.pickup)
  const [services, setServices] = useState<string[]>(v.services)
  const [cubage, setCubage] = useState(v.cubageFactor ? String(v.cubageFactor) : '')
  const [fee, setFee] = useState(v.displacementFee ? String(v.displacementFee).replace('.', ',') : '')
  const body = (enabled: boolean) => ({ enabled, email, sandbox, pickup, services, cubageFactor: Number(cubage.replace(',', '.')) || 0, displacementFee: Number(fee.replace(/\./g, '').replace(',', '.')) || 0, ...(password.trim() ? { password: password.trim() } : {}) })
  return (
    <div className="space-y-3 rounded-md border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-medium">Azul Cargo Express</p>
        <StatusBadge enabled={v.enabled} configured={v.hasPassword} />
      </div>
      <p className="text-xs text-muted-foreground">
        API Integração Fácil da Azul. O acesso é pedido no site da Azul Cargo Express (rodapé › Serviços › Integração Fácil, com os recursos Cotação e Rastreio ligados), e o e-mail e a senha da API chegam por e-mail. A cotação mostra um preço e um prazo por serviço (Expresso, Standard, Ecomm…); o Premium não tem prazo. Entrega no domicílio. Os pedidos enviados pela Azul são rastreados pela chave da NF-e com o mesmo acesso.
      </p>
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="space-y-1.5">
          <Label htmlFor="az-email">E-mail da API</Label>
          <Input id="az-email" type="email" autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} disabled={!editable} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="az-pass">Senha da API {v.hasPassword && <span className="text-xs text-muted-foreground">••• (mantido; em branco mantém)</span>}</Label>
          <Input id="az-pass" type="password" autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} disabled={!editable} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="az-cub">Fator de cubagem (kg/m³)</Label>
          <Input id="az-cub" inputMode="decimal" placeholder="Vazio = a Azul calcula pelas medidas" value={cubage} onChange={(e) => setCubage(e.target.value)} disabled={!editable} />
        </div>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="az-ds">Taxa de deslocamento (R$ por CT-e)</Label>
        <Input id="az-ds" inputMode="decimal" className="max-w-40" placeholder="ex.: 45,00" value={fee} onChange={(e) => setFee(e.target.value)} disabled={!editable} />
        <p className="text-xs text-muted-foreground">
          Valor fixo que a Azul cobra na entrega fora da base (DS/DESLOCAMENTO no CT-e). Na conciliação, o CT-e da Azul é recotado na API (origem, destino, peso e valor do CT-e) e, quando o CT-e traz o deslocamento, soma esta taxa. A recotação usa o preço de hoje da Azul.
        </p>
      </div>
      <div className="space-y-1.5">
        <Label>Serviços na cotação</Label>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
          {all.map((s) => (
            <label key={s} className="flex items-center gap-1.5">
              <input type="checkbox" disabled={!editable} checked={services.includes(s)} onChange={(e) => setServices((x) => (e.target.checked ? [...x, s] : x.filter((y) => y !== s)))} /> {s}
            </label>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">Nenhum marcado = todos os serviços que a Azul devolver para o trecho. Os _CORP são de contrato corporativo.</p>
      </div>
      <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={pickup} onChange={(e) => setPickup(e.target.checked)} disabled={!editable} /> Coleta na filial pela Azul (soma a taxa de coleta)
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={sandbox} onChange={(e) => setSandbox(e.target.checked)} disabled={!editable} /> Ambiente de homologação (testes)
        </label>
      </div>
      {editable && <SaveButtons enabled={v.enabled} saving={saving} onSave={(en) => onSave(body(en))} />}
    </div>
  )
}

function SswForm({ v, editable, saving, onSave, onRemove }: { v: SswView; editable: boolean; saving: boolean; onSave: (b: Record<string, unknown>) => void; onRemove?: () => void }) {
  const [name, setName] = useState(v.name)
  const [domain, setDomain] = useState(v.domain)
  const [login, setLogin] = useState(v.login)
  const [password, setPassword] = useState('')
  const [cnpj, setCnpj] = useState(v.cnpj)
  const [goods, setGoods] = useState(String(v.goods))
  const body = (enabled: boolean) => ({ enabled, name, domain, login, cnpj, goods: Math.max(1, Math.trunc(Number(goods)) || 1), ...(password.trim() ? { password: password.trim() } : {}) })
  return (
    <div className="space-y-3 rounded-md border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-medium">{v.name || 'TW Transportes'} (sistema SSW)</p>
        <span className="flex items-center gap-2">
          <StatusBadge enabled={v.enabled} configured={v.hasPassword} />
          {editable && onRemove && (
            <Button size="sm" variant="ghost" className="text-destructive" disabled={saving} onClick={onRemove}>
              Remover
            </Button>
          )}
        </span>
      </div>
      <p className="text-xs text-muted-foreground">
        Domínio, login, senha e CNPJ do pagador vêm da transportadora depois da solicitação de acesso à API de cotação do SSW. Com o CNPJ do destinatário na cotação, ela confere contribuinte e entrega difícil. O rastreamento pelo SSW (chave da NF-e) já vale para todas as transportadoras do sistema.
      </p>
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="space-y-1.5">
          <Label htmlFor="sw-name">Nome na cotação</Label>
          <Input id="sw-name" value={name} onChange={(e) => setName(e.target.value)} disabled={!editable} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="sw-dom">Domínio</Label>
          <Input id="sw-dom" className="uppercase" autoComplete="off" value={domain} onChange={(e) => setDomain(e.target.value.toUpperCase())} disabled={!editable} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="sw-login">Login da API</Label>
          <Input id="sw-login" className="lowercase" autoComplete="off" value={login} onChange={(e) => setLogin(e.target.value.toLowerCase())} disabled={!editable} />
          <p className="text-xs text-muted-foreground">Em minúsculas, como no portal do SSW (em maiúsculas o SSW responde "usuário inválido").</p>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="sw-pass">Senha da API {v.hasPassword && <span className="text-xs text-muted-foreground">••• (mantido; em branco mantém)</span>}</Label>
          <Input id="sw-pass" type="password" autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} disabled={!editable} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="sw-cnpj">CNPJ do pagador</Label>
          <Input id="sw-cnpj" inputMode="numeric" placeholder="Vazio = CNPJ da filial" value={cnpj} onChange={(e) => setCnpj(e.target.value)} disabled={!editable} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="sw-merc">Código da mercadoria</Label>
          <Input id="sw-merc" inputMode="numeric" value={goods} onChange={(e) => setGoods(e.target.value.replace(/\D/g, ''))} disabled={!editable} />
          <p className="text-xs text-muted-foreground">1 = diversos (padrão da TW)</p>
        </div>
      </div>
      {editable && <SaveButtons enabled={v.enabled} saving={saving} onSave={(en) => onSave(body(en))} />}
    </div>
  )
}

/** Mais uma transportadora do sistema SSW (ex.: Fabris): nome, domínio, login e senha que ela fornecer. */
function NewSswForm({ index, saving, onSave }: { index: number; saving: boolean; onSave: (b: Record<string, unknown>) => void }) {
  const [open, setOpen] = useState(false)
  if (!open)
    return (
      <Button variant="outline" onClick={() => setOpen(true)}>
        + Outra transportadora do SSW (ex.: Fabris)
      </Button>
    )
  return <SswForm key={`novo-${index}`} v={{ enabled: false, hasPassword: false, name: '', domain: '', login: '', cnpj: '', goods: 1 }} editable saving={saving} onSave={(b) => onSave({ ...b, index })} onRemove={() => setOpen(false)} />
}

const DHL_SCOPES: { value: DhlScope; label: string }[] = [
  { value: 'NACIONAL', label: 'Só nacional' },
  { value: 'INTERNACIONAL', label: 'Só internacional' },
  { value: 'AMBOS', label: 'Nacional e internacional' },
]

function DhlForm({ v, editable, saving, onSave }: { v: NonNullable<OnlineView['dhl']>; editable: boolean; saving: boolean; onSave: (b: Record<string, unknown>) => void }) {
  const [apiKey, setApiKey] = useState(v.apiKey)
  const [secret, setSecret] = useState('')
  const [account, setAccount] = useState(v.accountNumber)
  const [sandbox, setSandbox] = useState(v.sandbox)
  const [scope, setScope] = useState<DhlScope>(v.scope)
  const body = (enabled: boolean) => ({ enabled, apiKey, accountNumber: account, sandbox, scope, ...(secret.trim() ? { apiSecret: secret.trim() } : {}) })
  return (
    <div className="space-y-3 rounded-md border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-medium">DHL Express</p>
        <StatusBadge enabled={v.enabled} configured={v.hasSecret} />
      </div>
      <p className="text-xs text-muted-foreground">
        MyDHL API: a API Key e a API Secret são liberadas pela DHL no portal de desenvolvedores (developer.dhl.com), junto com o número da conta DHL Express. Nacional entra na cotação normal; internacional tem um quadro próprio na tela de cotação.
      </p>
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="space-y-1.5">
          <Label htmlFor="dhl-key">API Key</Label>
          <Input id="dhl-key" autoComplete="off" value={apiKey} onChange={(e) => setApiKey(e.target.value)} disabled={!editable} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="dhl-secret">API Secret {v.hasSecret && <span className="text-xs text-muted-foreground">••• (mantido; em branco mantém)</span>}</Label>
          <Input id="dhl-secret" type="password" autoComplete="off" value={secret} onChange={(e) => setSecret(e.target.value)} disabled={!editable} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="dhl-conta">Número da conta DHL</Label>
          <Input id="dhl-conta" inputMode="numeric" value={account} onChange={(e) => setAccount(e.target.value)} disabled={!editable} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="dhl-escopo">Cotar envios</Label>
          <select id="dhl-escopo" className="h-9 w-full rounded-md border bg-transparent px-2" value={scope} onChange={(e) => setScope(e.target.value as DhlScope)} disabled={!editable}>
            {DHL_SCOPES.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </div>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={sandbox} onChange={(e) => setSandbox(e.target.checked)} disabled={!editable} /> Ambiente de teste
      </label>
      {editable && <SaveButtons enabled={v.enabled} saving={saving} onSave={(en) => onSave(body(en))} />}
    </div>
  )
}

function Integrations() {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <PlugIcon className="size-4" aria-hidden /> Integrações do módulo de fretes
        </CardTitle>
        <CardDescription>Situação atual. O cálculo usa só as tabelas cadastradas aqui; nenhuma integração está sendo simulada.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {INTEGRATIONS.map((i) => (
          <div key={i.name} className="flex flex-wrap items-start justify-between gap-2 border-b pb-3 last:border-0 last:pb-0">
            <div className="max-w-2xl">
              <p className="text-sm font-medium">{i.name}</p>
              <p className="text-xs text-muted-foreground">{i.need}</p>
            </div>
            <Badge variant="outline" className={'ready' in i && i.ready ? 'border-[#006300]/40 text-[#006300] dark:text-[#0ca30c]' : 'text-muted-foreground'}>
              {'ready' in i && i.ready ? 'Em uso' : 'Não conectada'}
            </Badge>
          </div>
        ))}
      </CardContent>
    </Card>
  )
}

const UFS = ['AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO']

/** Alíquotas internas de ICMS do frete por UF. A interestadual o sistema calcula pela legislação. */
interface RecSettings {
  valor: number
  percentual: number
  porTransportadora: Record<string, { valor: number; percentual: number }>
  diasSemCte: number
  diasFatura: number
  nfePesoPercentual: number
  nfePesoKg: number
  nfeValor: number
}

const br = (v: number | undefined) => (v === undefined ? '' : String(v).replace('.', ','))
const nb = (v: string) => Number(v.trim().replace(',', '.'))

/** Tolerâncias da conciliação (geral e por transportadora) e prazos dos alertas. */
function RecParams({ editable, carriers }: { editable: boolean; carriers: { id: string; name: string }[] }) {
  // Transportadoras com tabela ativa e vigente hoje: as outras não têm o que conciliar pela tabela.
  const vigentes = useQuery({ queryKey: ['fretes', 'tabelas', 'vigentes-ativas'], queryFn: () => api.get<{ carrier: { id: string } }[]>('/fretes/tabelas?situacao=ATIVA&vigencia=VIGENTE'), staleTime: 60_000 })
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['fretes', 'conciliacao', 'parametros'], queryFn: () => api.get<RecSettings>('/fretes/ctes/parametros') })
  const [draft, setDraft] = useState<Record<string, string> | null>(null)
  const d = q.data
  const values: Record<string, string> =
    draft ??
    (d
      ? {
          valor: br(d.valor),
          percentual: br(d.percentual),
          diasSemCte: String(d.diasSemCte),
          diasFatura: String(d.diasFatura),
          nfePesoPercentual: br(d.nfePesoPercentual),
          nfePesoKg: br(d.nfePesoKg),
          nfeValor: br(d.nfeValor),
          ...Object.fromEntries(carriers.flatMap((c) => [[`v:${c.id}`, br(d.porTransportadora[c.id]?.valor)], [`p:${c.id}`, br(d.porTransportadora[c.id]?.percentual)]])),
        }
      : {})
  const set = (k: string, v: string) => setDraft({ ...values, [k]: v })
  const vigIds = new Set((vigentes.data ?? []).map((t) => t.carrier.id))
  const withTable = carriers.filter((c) => vigIds.has(c.id) || !!d?.porTransportadora[c.id] || !!values[`v:${c.id}`]?.trim() || !!values[`p:${c.id}`]?.trim()).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
  const save = useMutation({
    mutationFn: () => {
      const porTransportadora: RecSettings['porTransportadora'] = {}
      for (const c of carriers) {
        const v = values[`v:${c.id}`]?.trim()
        const p = values[`p:${c.id}`]?.trim()
        if (v || p) porTransportadora[c.id] = { valor: v ? nb(v) : 0, percentual: p ? nb(p) : 0 }
      }
      const body = { valor: nb(values.valor ?? ''), percentual: nb(values.percentual ?? ''), diasSemCte: Number(values.diasSemCte), diasFatura: Number(values.diasFatura), nfePesoPercentual: nb(values.nfePesoPercentual ?? ''), nfePesoKg: nb(values.nfePesoKg ?? ''), nfeValor: nb(values.nfeValor ?? ''), porTransportadora }
      if ([body.valor, body.percentual, body.diasSemCte, body.diasFatura, body.nfePesoPercentual, body.nfePesoKg, body.nfeValor, ...Object.values(porTransportadora).flatMap((t) => [t.valor, t.percentual])].some((x) => !Number.isFinite(x))) throw new Error('Confira os números.')
      return api.put<RecSettings>('/fretes/ctes/parametros', body)
    },
    onSuccess: (r) => {
      qc.setQueryData(['fretes', 'conciliacao', 'parametros'], r)
      setDraft(null)
      toast.success('Parâmetros da conciliação salvos. Valem para os próximos CT-es (use Conciliar de novo nos antigos).')
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Conciliação de CT-e e alertas</CardTitle>
        <CardDescription>Diferença aceita entre o cobrado e o esperado: vale a maior entre o valor em reais e o percentual. A da transportadora substitui a geral.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {q.isLoading ? (
          <TableSkeleton />
        ) : q.error ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : (
          <fieldset disabled={!editable} className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-4">
              <div className="space-y-1.5">
                <Label htmlFor="rec-v">Tolerância (R$)</Label>
                <Input id="rec-v" inputMode="decimal" value={values.valor ?? ''} onChange={(e) => set('valor', e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="rec-p">Tolerância (%)</Label>
                <Input id="rec-p" inputMode="decimal" value={values.percentual ?? ''} onChange={(e) => set('percentual', e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="rec-dc">Alerta sem CT-e após (dias)</Label>
                <Input id="rec-dc" inputMode="numeric" value={values.diasSemCte ?? ''} onChange={(e) => set('diasSemCte', e.target.value.replace(/\D/g, ''))} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="rec-df">Alerta de fatura (dias antes)</Label>
                <Input id="rec-df" inputMode="numeric" value={values.diasFatura ?? ''} onChange={(e) => set('diasFatura', e.target.value.replace(/\D/g, ''))} />
              </div>
            </div>
            <div className="space-y-2">
              <p className="text-sm font-medium">Confronto NF-e × CT-e (XML da nota importado em Pedidos)</p>
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="space-y-1.5">
                  <Label htmlFor="rec-nfe-pp">Folga de peso (%)</Label>
                  <Input id="rec-nfe-pp" inputMode="decimal" value={values.nfePesoPercentual ?? ''} onChange={(e) => set('nfePesoPercentual', e.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="rec-nfe-pk">Folga de peso (kg)</Label>
                  <Input id="rec-nfe-pk" inputMode="decimal" value={values.nfePesoKg ?? ''} onChange={(e) => set('nfePesoKg', e.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="rec-nfe-v">Folga do valor da carga (R$)</Label>
                  <Input id="rec-nfe-v" inputMode="decimal" value={values.nfeValor ?? ''} onChange={(e) => set('nfeValor', e.target.value)} />
                </div>
              </div>
              <p className="text-xs text-muted-foreground">Peso: vale a maior folga entre o percentual e os quilos. Fora da folga, o CT-e mostra “Peso cobrado maior que o da nota” (ou menor) e “Valor da carga maior/menor que o das notas”.</p>
            </div>
            {withTable.length > 0 && (
              <div className="space-y-2">
                <p className="text-sm font-medium">Por transportadora (deixe em branco para usar a geral)</p>
                <p className="text-xs text-muted-foreground">Só as transportadoras com tabela de frete ativa e vigente (e as que já têm tolerância própria).</p>
                {withTable.map((c) => (
                  <div key={c.id} className="grid grid-cols-[1fr_7rem_7rem] items-center gap-2 text-sm">
                    <span>{c.name}</span>
                    <Input aria-label={`Tolerância em reais de ${c.name}`} inputMode="decimal" placeholder="R$" value={values[`v:${c.id}`] ?? ''} onChange={(e) => set(`v:${c.id}`, e.target.value)} />
                    <Input aria-label={`Tolerância em % de ${c.name}`} inputMode="decimal" placeholder="%" value={values[`p:${c.id}`] ?? ''} onChange={(e) => set(`p:${c.id}`, e.target.value)} />
                  </div>
                ))}
              </div>
            )}
            {editable && (
              <div className="flex justify-end">
                <Button onClick={() => save.mutate()} disabled={!draft || save.isPending}>
                  {save.isPending && <Loader2Icon className="animate-spin" aria-hidden />} Salvar parâmetros
                </Button>
              </div>
            )}
          </fieldset>
        )}
        {!editable && <p className="text-xs text-muted-foreground">Só quem tem acesso a todas as filiais e pode editar CT-e altera estes parâmetros.</p>}
      </CardContent>
    </Card>
  )
}

function IcmsRates({ editable }: { editable: boolean }) {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['fretes', 'icms'], queryFn: () => api.get<{ internas: Record<string, number>; origem?: Record<string, { fonte: string; cte?: string | null; data?: string | null; nota?: string | null }> }>('/fretes/icms') })
  const [learned, setLearned] = useState<{ read: number; updated: { uf: string; from: number | null; to: number }[]; ignored: { file: string; reason: string }[] } | null>(null)
  const learn = useMutation({
    mutationFn: (files: FileList) => {
      const fd = new FormData()
      for (const f of Array.from(files)) fd.append('arquivos', f)
      return api.post<{ read: number; updated: { uf: string; from: number | null; to: number }[]; ignored: { file: string; reason: string }[] }>('/fretes/icms/cte', fd)
    },
    onSuccess: (r) => {
      setDraft(null)
      setLearned(r)
      qc.invalidateQueries({ queryKey: ['fretes', 'icms'] })
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  const origin = (u: string) => {
    const o = q.data?.origem?.[u]
    if (!o) return null
    return o.fonte === 'cte' ? `Lida do ${o.cte?.length === 44 ? `CT-e ${o.cte.slice(25, 34)}` : (o.cte ?? 'CT-e')}${o.data ? ` em ${o.data.split('-').reverse().join('/')}` : ''}${o.nota ? ` (${o.nota})` : ''}` : `Cadastro manual${o.data ? ` em ${o.data.split('-').reverse().join('/')}` : ''}`
  }
  const [draft, setDraft] = useState<Record<string, string> | null>(null)
  const values = draft ?? Object.fromEntries(UFS.map((u) => [u, q.data?.internas[u] !== undefined ? String(q.data.internas[u]).replace('.', ',') : '']))
  const save = useMutation({
    mutationFn: () => {
      const internas: Record<string, number | null> = {}
      for (const u of UFS) {
        const v = values[u]!.trim()
        if (!v) continue
        const n = Number(v.replace(',', '.'))
        if (!Number.isFinite(n)) throw new Error(`Alíquota de ${u} inválida.`)
        internas[u] = n
      }
      return api.put('/fretes/icms', { internas })
    },
    onSuccess: () => {
      setDraft(null)
      qc.invalidateQueries({ queryKey: ['fretes', 'icms'] })
      toast.success('Alíquotas salvas.')
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">ICMS do frete</CardTitle>
        <CardDescription>
          Interestadual: automático pela Resolução do Senado 22/1989 (7% saindo do Sul/Sudeste, menos ES, para Norte, Nordeste, Centro-Oeste e ES; 12% nos demais). Dentro do mesmo estado: a alíquota interna abaixo. UF em branco fica em aberto: o ICMS não é calculado e a cotação avisa. A tabela de frete pode fixar outra alíquota na aba Componentes.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-6 lg:grid-cols-9">
          {UFS.map((u) => (
            <label key={u} className="space-y-1 text-xs">
              <span className="font-medium">{u}</span>
              <Input aria-label={`Alíquota interna de ${u}`} title={origin(u) ?? undefined} inputMode="decimal" className="h-8" disabled={!editable} placeholder="aberta" value={values[u]} onChange={(e) => setDraft({ ...values, [u]: e.target.value })} />
              {q.data?.origem?.[u]?.fonte === 'cte' && <span className="block text-[10px] text-muted-foreground">pelo CT-e</span>}
            </label>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">
          Preencha à mão (contador) ou envie XMLs de CT-e: cada frete dentro de um mesmo estado com ICMS tributado atualiza a alíquota daquela UF (vale o CT-e mais recente). Passe o mouse sobre a alíquota para ver de onde ela veio.
        </p>
        {learned && (
          <div className="rounded-md border p-2 text-xs">
            <p className="font-medium">
              {learned.read} CT-e(s) lido(s). {learned.updated.length ? `Atualizadas: ${learned.updated.map((x) => `${x.uf} ${x.from ?? 'aberta'} → ${x.to}%`).join(', ')}.` : 'Nenhuma alíquota mudou.'}
            </p>
            {learned.ignored.slice(0, 8).map((i, k) => (
              <p key={k} className="text-muted-foreground">
                {i.file}: {i.reason}
              </p>
            ))}
          </div>
        )}
        {editable && (
          <div className="flex flex-wrap justify-end gap-2">
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border px-3 py-1.5 text-sm">
              {learn.isPending && <Loader2Icon className="size-4 animate-spin" aria-hidden />} Atualizar pelos CT-e (XML)
              <input type="file" multiple className="sr-only" accept=".xml,text/xml,application/xml" onChange={(e) => e.target.files?.length && learn.mutate(e.target.files)} />
            </label>
            <Button size="sm" onClick={() => save.mutate()} disabled={save.isPending || !draft}>
              {save.isPending && <Loader2Icon className="animate-spin" aria-hidden />} Salvar alíquotas
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  )
}


interface SefazView {
  branches?: { id: string; cnpj: string; unitName: string | null; ufCode: number; lastNsu: string; maxNsu: string | null; nextAllowedAt: string | null; lastRunAt: string | null; lastStatus: string | null; lastMessage: string | null; catchUp?: boolean }[]
  headquarters: { id: string; name: string; cnpj: string | null; uf: string | null } | null
  config: {
    cnpj: string
    env: 'PRODUCAO' | 'HOMOLOGACAO'
    ufCode: number
    intervalHours: number
    lookbackDays: number
    hasCertificate: boolean
    certSubject: string | null
    certCnpj: string | null
    certValidTo: string | null
    lastNsu: string
    maxNsu: string | null
    catchUp?: boolean
    nextAllowedAt: string | null
    lastRunAt: string | null
    lastStatus: string | null
    lastMessage: string | null
  } | null
  runs: { id: string; cnpj?: string | null; trigger: string; byName: string | null; startedAt: string; finishedAt: string | null; status: string; message: string | null; documents: number; imported: number; duplicated: number; cancelled: number; skippedOld: number; ignored: number; details?: { nsu: string; schema: string; key: string | null; reason: string }[] | null }[]
  intervals: number[]
  maxLookbackDays: number
  lookbackOptions?: number[]
  canManage: boolean
}

const UF_CODES: [string, number][] = [['AC', 12], ['AL', 27], ['AM', 13], ['AP', 16], ['BA', 29], ['CE', 23], ['DF', 53], ['ES', 32], ['GO', 52], ['MA', 21], ['MG', 31], ['MS', 50], ['MT', 51], ['PA', 15], ['PB', 25], ['PE', 26], ['PI', 22], ['PR', 41], ['RJ', 33], ['RN', 24], ['RO', 11], ['RR', 14], ['RS', 43], ['SC', 42], ['SE', 28], ['SP', 35], ['TO', 17]]
const RUN_STATUS: Record<string, string> = { OK: 'Concluída', SEM_DOCUMENTOS: 'Sem CT-e novo', AGUARDANDO: 'SEFAZ pediu pausa', ERRO: 'Erro', RODANDO: 'Em andamento' }
const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '—')

/** Captura de CT-e na SEFAZ (Distribuição DF-e) com o certificado A1 da matriz. */
function SefazCapture() {
  const qc = useQueryClient()
  const { can } = useAuth()
  const q = useQuery({ queryKey: ['fretes', 'sefaz'], queryFn: () => api.get<SefazView>('/fretes/sefaz') })
  const [file, setFile] = useState<File | null>(null)
  const [password, setPassword] = useState('')
  const d = q.data
  const c = d?.config
  const refresh = (v: SefazView) => qc.setQueryData(['fretes', 'sefaz'], v)
  const upload = useMutation({
    mutationFn: () => {
      const fd = new FormData()
      fd.append('arquivo', file!)
      fd.append('senha', password)
      return api.post<SefazView>('/fretes/sefaz/certificado', fd)
    },
    onSuccess: (v) => {
      refresh(v)
      setFile(null)
      setPassword('')
      toast.success('Certificado conferido e guardado.')
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  const save = useMutation({
    mutationFn: (body: Partial<{ env: string; ufCode: number; intervalHours: number; lookbackDays: number }>) => api.put<SefazView>('/fretes/sefaz', body),
    onSuccess: (v) => (refresh(v), toast.success('Configuração salva.')),
    onError: (e) => toast.error(errorMessage(e)),
  })
  const remove = useMutation({
    mutationFn: () => api.delete<SefazView>('/fretes/sefaz/certificado'),
    onSuccess: (v) => (refresh(v), toast.success('Certificado removido. A busca automática foi desligada.')),
    onError: (e) => toast.error(errorMessage(e)),
  })
  const run = useMutation({
    mutationFn: () => api.post<{ status: string; cnpjs: number; paused: number }>('/fretes/sefaz/buscar'),
    onSuccess: (r) => {
      toast.success(`Busca iniciada em ${r.cnpjs} CNPJ(s)${r.paused ? ` (${r.paused} na pausa de 1 hora da SEFAZ)` : ''}. Acompanhe em Últimas buscas; os CT-es entram conforme chegam.`)
      // Atualiza a tela enquanto a busca roda.
      for (const s of [20, 60, 120, 240, 420]) setTimeout(() => void qc.invalidateQueries({ queryKey: ['fretes'] }), s * 1000)
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  const restart = useMutation({
    mutationFn: () => api.post<SefazView>('/fretes/sefaz/reler'),
    onSuccess: (v) => (refresh(v), toast.success('Pronto: a próxima busca lê de novo desde o começo do que a SEFAZ guarda. Clique em Buscar agora.')),
    onError: (e) => toast.error(errorMessage(e)),
  })
  const days = c?.certValidTo ? Math.floor((new Date(c.certValidTo).getTime() - Date.now()) / 86_400_000) : null
  // Libera o botão quando algum CNPJ (matriz ou filial) já saiu da pausa de 1 hora da SEFAZ.
  const pauses = [c?.nextAllowedAt ?? null, ...(d?.branches ?? []).map((b) => b.nextAllowedAt)].map((x) => (x ? Math.ceil((new Date(x).getTime() - Date.now()) / 60_000) : 0))
  const waitMin = c ? Math.max(0, Math.min(...pauses)) : 0
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <PlugIcon className="size-4" aria-hidden /> SEFAZ: captura de CT-e (Distribuição DF-e)
          <Badge variant="outline" className={c?.hasCertificate ? 'border-[#0ca30c]/50 text-[#006300] dark:text-[#0ca30c]' : 'text-muted-foreground'}>
            {c?.hasCertificate ? (c.intervalHours ? `Automática a cada ${c.intervalHours} h` : 'Só manual') : 'Não conectada'}
          </Badge>
        </CardTitle>
        <CardDescription>
          Busca na SEFAZ os CT-es em que a empresa aparece (tomador, remetente, destinatário, expedidor ou recebedor) com o certificado A1 da matriz. A SEFAZ entrega os documentos de cada CNPJ separadamente: o CRM consulta a matriz e cada filial com a mesma raiz de CNPJ (cadastradas em Filiais, ativas e com CNPJ), usando o mesmo certificado. Os CT-es entram como na importação de XML e já são conciliados.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        {q.isLoading ? (
          <TableSkeleton rows={3} />
        ) : q.error ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : (
          d && (
            <>
              {c?.hasCertificate ? (
                <div className="space-y-1 rounded-md border p-3">
                  <p>
                    <span className="font-medium">{c.certSubject}</span> · CNPJ {maskCnpj(c.certCnpj ?? c.cnpj)}
                  </p>
                  <p className={days !== null && days <= 30 ? 'font-medium text-destructive' : 'text-muted-foreground'}>
                    Válido até {c.certValidTo ? new Date(c.certValidTo).toLocaleDateString('pt-BR') : '—'}
                    {days !== null && days <= 30 ? ` · vence em ${days} dia(s): renove e envie o novo` : ''}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Último NSU lido {c.lastNsu}
                    {c.maxNsu ? ` de ${c.maxNsu}` : ''} · última busca {fmt(c.lastRunAt)}
                    {c.lastMessage ? ` · ${c.lastMessage}` : ''}
                  </p>
                  {c.maxNsu && BigInt(c.lastNsu || '0') < BigInt(c.maxNsu) && (
                    <p className="text-xs font-medium text-amber-700 dark:text-amber-300">
                      Ainda há {(BigInt(c.maxNsu) - BigInt(c.lastNsu || '0')).toLocaleString('pt-BR')} documento(s) na SEFAZ para ler (a leitura começa pelos mais antigos). Com a busca automática ligada, o CRM continua sozinho a cada 10 minutos até chegar aos de hoje; sem ela, clique em Buscar agora de novo.
                    </p>
                  )}
                  {d.canManage && c.lastNsu !== '0' && (
                    <p className="text-xs text-muted-foreground">
                      Aumentou os dias e quer os CT-es que ficaram para trás?{' '}
                      <button
                        type="button"
                        className="font-medium underline disabled:opacity-50"
                        disabled={restart.isPending || run.isPending}
                        onClick={() => confirm(`Ler de novo desde o começo do que a SEFAZ guarda, na matriz e nas filiais? Entram todos os CT-es que a SEFAZ ainda tem (até 90 dias); os que já estão no CRM contam como repetidos.`) && restart.mutate()}
                      >
                        Ler de novo desde o começo
                      </button>
                    </p>
                  )}
                </div>
              ) : (
                <p className="text-muted-foreground">
                  Envie o certificado A1 (e-CNPJ) da matriz{d.headquarters ? ` (${d.headquarters.name}${d.headquarters.cnpj ? `, ${maskCnpj(d.headquarters.cnpj)}` : ''})` : ''}. A senha e o arquivo ficam criptografados e nunca voltam para a tela.
                </p>
              )}
              {d.canManage && (
                <form
                  className="flex flex-wrap items-end gap-2"
                  onSubmit={(e) => {
                    e.preventDefault()
                    if (file) upload.mutate()
                  }}
                >
                  <div className="space-y-1.5">
                    <Label htmlFor="sefaz-cert">{c?.hasCertificate ? 'Trocar o certificado A1' : 'Certificado A1 (.pfx ou .p12)'}</Label>
                    <Input id="sefaz-cert" type="file" accept=".pfx,.p12" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="w-72" />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="sefaz-pass">Senha do certificado</Label>
                    <Input id="sefaz-pass" type="password" autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} className="w-48" />
                  </div>
                  <Button type="submit" disabled={!file || !password || upload.isPending}>
                    {upload.isPending && <Loader2Icon className="animate-spin" aria-hidden />} Conferir e guardar
                  </Button>
                  {c?.hasCertificate && (
                    <Button type="button" variant="ghost" className="text-destructive" disabled={remove.isPending} onClick={() => remove.mutate()}>
                      Remover certificado
                    </Button>
                  )}
                </form>
              )}
              {c && (
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <div className="space-y-1.5">
                    <Label htmlFor="sefaz-int">Busca automática</Label>
                    <select id="sefaz-int" className="h-9 w-full rounded-md border bg-transparent px-2" disabled={!d.canManage || save.isPending} value={c.intervalHours} onChange={(e) => save.mutate({ intervalHours: Number(e.target.value) })}>
                      {d.intervals.map((h) => (
                        <option key={h} value={h}>
                          {h ? `A cada ${h} horas` : 'Desligada (só Buscar agora)'}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="sefaz-dias">CT-es emitidos nos últimos</Label>
                    <select id="sefaz-dias" className="h-9 w-full rounded-md border bg-transparent px-2" disabled={!d.canManage || save.isPending} value={c.lookbackDays} onChange={(e) => save.mutate({ lookbackDays: Number(e.target.value) })}>
                      {[...new Set([...(d.lookbackOptions ?? Array.from({ length: d.maxLookbackDays }, (_, i) => i + 1)), c.lookbackDays])].sort((a, b) => a - b).map((n) => (
                        <option key={n} value={n}>
                          {n} dia(s)
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="sefaz-uf">UF da matriz</Label>
                    <select id="sefaz-uf" className="h-9 w-full rounded-md border bg-transparent px-2" disabled={!d.canManage || save.isPending} value={c.ufCode} onChange={(e) => save.mutate({ ufCode: Number(e.target.value) })}>
                      {UF_CODES.map(([uf, code]) => (
                        <option key={code} value={code}>
                          {uf}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="sefaz-env">Ambiente</Label>
                    <select id="sefaz-env" className="h-9 w-full rounded-md border bg-transparent px-2" disabled={!d.canManage || save.isPending} value={c.env} onChange={(e) => save.mutate({ env: e.target.value })}>
                      <option value="PRODUCAO">Produção</option>
                      <option value="HOMOLOGACAO">Homologação (testes)</option>
                    </select>
                  </div>
                </div>
              )}
              {c?.hasCertificate && can('fretes_cte', 'create') && (
                <div className="flex flex-wrap items-center gap-3">
                  <Button onClick={() => run.mutate()} disabled={run.isPending || waitMin > 0}>
                    {run.isPending && <Loader2Icon className="animate-spin" aria-hidden />} Buscar agora
                  </Button>
                  <span className="text-xs text-muted-foreground">
                    {waitMin > 0 ? `A SEFAZ pede 1 hora entre consultas sem CT-e novo: libera em ${waitMin} minuto(s).` : 'Busca os CT-es novos desde a última consulta.'}
                  </span>
                </div>
              )}
              {c?.hasCertificate && (
                <div className="space-y-1">
                  <p className="font-medium">CNPJs consultados</p>
                  <ul className="space-y-1 text-xs">
                    <li className="flex flex-wrap gap-x-3 border-b pb-1">
                      <span className="font-medium">Matriz · {maskCnpj(c.cnpj)}</span>
                      <span className="text-muted-foreground">NSU {c.lastNsu}{c.maxNsu ? ` de ${c.maxNsu}` : ''} · última busca {fmt(c.lastRunAt)}</span>
                      {c.catchUp && <span className="font-medium text-amber-700 dark:text-amber-300">Leitura completa em andamento (até 90 dias)</span>}
                    </li>
                    {(d.branches ?? []).map((b) => (
                      <li key={b.id} className="flex flex-wrap gap-x-3 border-b pb-1 last:border-0">
                        <span className="font-medium">{b.unitName ?? 'Filial'} · {maskCnpj(b.cnpj)}</span>
                        <span className="text-muted-foreground">
                          NSU {b.lastNsu}{b.maxNsu ? ` de ${b.maxNsu}` : ''} · última busca {fmt(b.lastRunAt)}
                          {b.nextAllowedAt && new Date(b.nextAllowedAt).getTime() > Date.now() ? ' · na pausa de 1 hora da SEFAZ' : ''}
                        </span>
                        {b.catchUp && <span className="font-medium text-amber-700 dark:text-amber-300">Primeira leitura completa em andamento (até 90 dias)</span>}
                        {b.lastStatus && <span className={b.lastStatus === 'ERRO' ? 'font-medium text-destructive' : ''}>{RUN_STATUS[b.lastStatus] ?? b.lastStatus}{b.lastStatus === 'ERRO' && b.lastMessage ? `: ${b.lastMessage}` : ''}</span>}
                      </li>
                    ))}
                    {!(d.branches ?? []).length && <li className="text-muted-foreground">Nenhuma filial com a mesma raiz de CNPJ. Cadastre o CNPJ de cada unidade em Filiais para buscar os CT-es delas.</li>}
                  </ul>
                </div>
              )}
              {d.runs.length > 0 && (
                <div className="space-y-1">
                  <p className="font-medium">Últimas buscas</p>
                  <ul className="space-y-1 text-xs">
                    {d.runs.map((r) => (
                      <li key={r.id} className="flex flex-wrap gap-x-3 border-b pb-1 last:border-0">
                        <span>{fmt(r.startedAt)}</span>
                        {r.cnpj && <span className="font-medium">{maskCnpj(r.cnpj)}</span>}
                        <span>{r.trigger === 'AUTO' ? 'Automática' : `Manual${r.byName ? ` (${r.byName})` : ''}`}</span>
                        <span className={r.status === 'ERRO' ? 'font-medium text-destructive' : ''}>{RUN_STATUS[r.status] ?? r.status}</span>
                        <span className="text-muted-foreground">
                          {r.documents} documento(s) · {r.imported} novo(s) · {r.duplicated} repetido(s) · {r.cancelled} cancelado(s) · {r.skippedOld} fora do período{r.ignored ? ` · ${r.ignored} evento(s) ou resumo(s) sem uso` : ''}
                        </span>
                        {r.message && <span className="text-muted-foreground">{r.message}</span>}
                        {!!r.details?.length && (
                          <details className="w-full">
                            <summary className="cursor-pointer text-muted-foreground underline">Ver o que não entrou ({r.details.length})</summary>
                            <ul className="mt-1 space-y-0.5 pl-3">
                              {r.details.map((x, i) => (
                                <li key={i} className="font-mono text-[11px] break-all">
                                  NSU {x.nsu || '—'} · {x.schema || 'sem tipo'}
                                  {x.key ? ` · CT-e nº ${Number(x.key.slice(25, 34))} · chave ${x.key}` : ''} — <span className="font-sans">{x.reason}</span>
                                </li>
                              ))}
                            </ul>
                          </details>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          )
        )}
      </CardContent>
    </Card>
  )
}
