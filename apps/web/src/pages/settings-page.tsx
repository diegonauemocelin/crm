import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2Icon, ImageIcon, Loader2Icon, PlugZapIcon, SendIcon, Trash2Icon, UploadIcon, XCircleIcon } from 'lucide-react'
import { type FormEvent, type ReactNode, useRef, useState } from 'react'
import { toast } from 'sonner'
import { ColorsPreview, ColorWarnings, PalettePicker } from '@/components/branding-colors'
import { useConfirm } from '@/components/confirm'
import { LayoutPicker, type ModelChoice } from '@/components/layout-picker'
import { ErrorState, TableSkeleton } from '@/components/page'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { api, errorMessage } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { applyBranding } from '@/lib/branding'
import { emailDomain, SMTP_PROVIDERS } from '@/lib/smtp-provedores'
import type { Branding } from '@/lib/types'
import { FormError } from './auth/auth-layout'

function useBrandingSettings() {
  return useQuery({ queryKey: ['settings-branding'], queryFn: () => api.get<Branding>('/settings/branding') })
}

type BrandingForm = Omit<Branding, 'logoUrl' | 'logoDarkUrl' | 'faviconUrl' | 'appIconUrl'>

function pickForm(b: Branding): BrandingForm {
  const { logoUrl: _l, logoDarkUrl: _d, faviconUrl: _f, appIconUrl: _a, ...rest } = b
  return rest
}

function useSaveBranding() {
  const qc = useQueryClient()
  const { can } = useAuth()
  return {
    canEdit: can('configuracoes', 'edit'),
    onSaved: (b: Branding) => {
      qc.setQueryData(['settings-branding'], b)
      qc.setQueryData(['branding'], b)
      void qc.invalidateQueries({ queryKey: ['me'] })
      applyBranding(b)
    },
  }
}

function ColorField({ id, label, hint, value, onChange, disabled }: { id: string; label: string; hint?: string; value: string; onChange: (v: string) => void; disabled?: boolean }) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      <div className="flex gap-2">
        <input
          type="color"
          value={/^#[0-9a-f]{6}$/i.test(value) ? value : '#000000'}
          onChange={(e) => onChange(e.target.value)}
          disabled={disabled}
          className="h-9 w-12 cursor-pointer rounded-md border bg-transparent p-1"
          aria-label={`${label}: seletor`}
        />
        <Input id={id} value={value} onChange={(e) => onChange(e.target.value)} maxLength={7} className="font-mono" disabled={disabled} />
      </div>
    </div>
  )
}

function ImageSlot({ slot, label, hint, url, onSaved, disabled, prepare, extra }: { slot: string; label: string; hint: string; url: string | null; onSaved: (b: Branding) => void; disabled: boolean; prepare?: (f: File) => Promise<File>; extra?: (upload: (f: File) => Promise<void>, busy: boolean) => ReactNode }) {
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const confirm = useConfirm()

  const upload = async (original: File) => {
    const file = prepare ? await prepare(original).catch(() => original) : original
    if (file.size > 1024 * 1024) {
      toast.error('Arquivo maior que 1 MB.')
      return
    }
    setBusy(true)
    try {
      const form = new FormData()
      form.append('file', file)
      onSaved(await api.post<Branding>(`/settings/branding/${slot}`, form))
      toast.success(`${label} atualizado.`)
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setBusy(false)
      if (input.current) input.current.value = ''
    }
  }

  const remove = async () => {
    const ok = await confirm({
      title: `Remover ${label.toLowerCase()}?`,
      description: 'A imagem sai do sistema para todos os usuários. Para voltar a usá-la, será preciso enviar o arquivo de novo.',
      confirmLabel: `Remover ${label.toLowerCase()}`,
    })
    if (!ok) return
    setBusy(true)
    try {
      onSaved(await api.post<Branding>(`/settings/branding/${slot}/remove`))
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex items-center gap-3 rounded-md border p-3">
      <div className={`flex size-14 shrink-0 items-center justify-center rounded-md border ${slot === 'logo-dark' ? 'bg-zinc-900' : 'bg-muted/40'}`}>
        {url ? <img src={url} alt={label} className="max-h-12 max-w-12 object-contain" /> : <ImageIcon className="size-5 text-muted-foreground" />}
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">{label}</p>
        <p className="text-xs text-muted-foreground">{hint}</p>
      </div>
      <input
        ref={input}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/x-icon,.ico"
        hidden
        onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])}
      />
      {extra?.(upload, busy || disabled)}
      <Button type="button" variant="outline" size="sm" disabled={busy || disabled} onClick={() => input.current?.click()}>
        {busy ? <Loader2Icon className="animate-spin" /> : <UploadIcon />}
        Enviar
      </Button>
      {url && (
        <Button type="button" variant="ghost" size="icon" className="size-8" disabled={busy || disabled} onClick={() => void remove()} aria-label={`Remover ${label.toLowerCase()}`}>
          <Trash2Icon />
        </Button>
      )}
    </div>
  )
}

export function BrandingTab() {
  const query = useBrandingSettings()
  if (query.error) return <ErrorState error={query.error} onRetry={() => query.refetch()} />
  if (!query.data) return <TableSkeleton rows={5} />
  return <BrandingEditor data={query.data} />
}

function BrandingEditor({ data }: { data: Branding }) {
  const { canEdit, onSaved } = useSaveBranding()
  const [form, setForm] = useState<BrandingForm>(() => pickForm(data))
  const [error, setError] = useState<string | null>(null)

  const save = useMutation({
    mutationFn: (f: BrandingForm) => api.put<Branding>('/settings/branding', f),
    onSuccess: (b) => {
      onSaved(b)
      toast.success('Identidade visual salva.')
    },
    onError: (err) => setError(errorMessage(err)),
  })

  const set = <K extends keyof BrandingForm>(k: K, v: BrandingForm[K]) => setForm({ ...form, [k]: v })
  const colors = { brand: form.brandColor || form.primaryColor, action: form.primaryColor, nav: form.sidebarColor }

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <Card>
        <form
          onSubmit={(e: FormEvent) => {
            e.preventDefault()
            setError(null)
            save.mutate(form)
          }}
        >
          <CardHeader>
            <CardTitle>Marca</CardTitle>
            <CardDescription>Nome, cores e textos exibidos em todo o sistema e nos e-mails enviados por ele.</CardDescription>
          </CardHeader>
          <CardContent className="mt-4 grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="b-name" required>Nome do sistema</Label>
              <Input id="b-name" required maxLength={60} value={form.appName} onChange={(e) => set('appName', e.target.value)} disabled={!canEdit} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="b-short" required>Nome curto</Label>
              <Input id="b-short" required maxLength={30} value={form.shortName} onChange={(e) => set('shortName', e.target.value)} disabled={!canEdit} />
            </div>
            <div className="space-y-3 rounded-lg border p-3 sm:col-span-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-sm font-medium">Cores</p>
                  <p className="text-xs text-muted-foreground">Escolha uma paleta pronta ou ajuste cada cor. A prévia mostra onde cada uma aparece.</p>
                </div>
                {canEdit && (
                  <Button type="button" size="sm" variant="ghost" onClick={() => setForm({ ...form, primaryColor: '#1d4ed8', brandColor: '', sidebarColor: '#0f1e3d' })}>
                    Restaurar o padrão
                  </Button>
                )}
              </div>
              <PalettePicker value={colors} onPick={(c) => setForm({ ...form, brandColor: c.brand, primaryColor: c.action, sidebarColor: c.nav })} disabled={!canEdit} />
              <div className="grid gap-3 sm:grid-cols-3">
                <ColorField id="b-brand" label="Cor da marca" hint="Logo sem imagem, faixa e cartões dos relatórios (PDF e e-mail) e e-mails do sistema." value={form.brandColor || form.primaryColor} onChange={(v) => set('brandColor', v)} disabled={!canEdit} />
                <ColorField id="b-primary" label="Cor de ação" hint="Botões, caixas de marcação, chaves liga/desliga, opções escolhidas, links e item selecionado." value={form.primaryColor} onChange={(v) => set('primaryColor', v)} disabled={!canEdit} />
                <ColorField id="b-nav" label="Cor do menu" hint="Fundo do menu lateral (layout Clássico) e da tela de login." value={form.sidebarColor} onChange={(v) => set('sidebarColor', v)} disabled={!canEdit} />
              </div>
              <ColorWarnings colors={colors} />
              <ColorsPreview colors={colors} appName={form.shortName || form.appName} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="b-title">Título da tela de login</Label>
              <Input id="b-title" maxLength={80} value={form.loginTitle} onChange={(e) => set('loginTitle', e.target.value)} disabled={!canEdit} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="b-sub">Subtítulo da tela de login</Label>
              <Input id="b-sub" maxLength={160} value={form.loginSubtitle} onChange={(e) => set('loginSubtitle', e.target.value)} disabled={!canEdit} />
            </div>
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="b-support">E-mail de suporte (opcional)</Label>
              <Input id="b-support" type="email" maxLength={200} value={form.supportEmail} onChange={(e) => set('supportEmail', e.target.value)} disabled={!canEdit} />
            </div>
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="b-info">Dados da empresa nos relatórios (opcional)</Label>
              <Input id="b-info" maxLength={200} placeholder="Ex.: usaparts.com.br · (49) 3664-0888 · Maravilha/SC" value={form.companyInfo ?? ''} onChange={(e) => set('companyInfo', e.target.value)} disabled={!canEdit} />
              <p className="text-xs text-muted-foreground">Vai no rodapé do PDF e do e-mail dos relatórios, junto com o logo e a cor da marca.</p>
            </div>
            <div className="sm:col-span-2">
              <FormError message={error} />
            </div>
          </CardContent>
          {canEdit && (
            <CardFooter className="mt-4">
              <Button type="submit" disabled={save.isPending}>
                {save.isPending && <Loader2Icon className="animate-spin" />}
                Salvar
              </Button>
            </CardFooter>
          )}
        </form>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Imagens</CardTitle>
          <CardDescription>PNG, JPG, WEBP ou ICO de até 1 MB. SVG não é aceito por segurança.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <ImageSlot slot="logo" label="Logo" hint="Fundo claro. Ideal: quadrado, 256×256." url={data.logoUrl} onSaved={onSaved} disabled={!canEdit} />
          <ImageSlot slot="logo-dark" label="Logo para fundo escuro" hint="Usado no menu escuro e no modo escuro." url={data.logoDarkUrl} onSaved={onSaved} disabled={!canEdit} />
          <ImageSlot slot="favicon" label="Favicon" hint="Ícone da aba do navegador. 64×64 ou ICO." url={data.faviconUrl} onSaved={onSaved} disabled={!canEdit} />
          <ImageSlot
            slot="app-icon"
            label="Ícone do app no celular"
            hint="Aparece na tela inicial do celular. O sistema deixa quadrado (512×512) com fundo branco."
            url={data.appIconUrl ?? null}
            onSaved={onSaved}
            disabled={!canEdit}
            prepare={squareIcon}
            extra={(upload, busy) =>
              data.logoUrl && (
                <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => void fetch(data.logoUrl!).then((r) => r.blob()).then((b) => upload(new File([b], 'logo.png', { type: b.type })))}>
                  Usar o logo
                </Button>
              )
            }
          />
        </CardContent>
      </Card>
    </div>
  )
}

export function AppearanceTab() {
  const query = useBrandingSettings()
  const { canEdit, onSaved } = useSaveBranding()
  const [model, setModel] = useState<ModelChoice | null>(null)
  const [allow, setAllow] = useState<boolean | null>(null)

  const save = useMutation({
    mutationFn: (b: Branding) => api.put<Branding>('/settings/branding', { ...pickForm(b), defaultLayout: model?.layout ?? b.defaultLayout, defaultScreens: model?.screens ?? b.defaultScreens ?? 'ATUAL', allowLayoutChoice: allow ?? b.allowLayoutChoice }),
    onSuccess: (b) => {
      onSaved(b)
      toast.success('Aparência salva.')
    },
    onError: (err) => toast.error(errorMessage(err)),
  })

  if (query.error) return <ErrorState error={query.error} onRetry={() => query.refetch()} />
  if (!query.data) return <TableSkeleton rows={3} />
  const b = query.data

  return (
    <Card className="max-w-3xl">
      <CardHeader>
        <CardTitle>Modelo padrão</CardTitle>
        <CardDescription>Como o sistema aparece para quem ainda não escolheu um modelo em Meu perfil: layout Moderno ou Clássico, com as telas de sempre ou as telas novas.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <LayoutPicker value={model ?? { layout: b.defaultLayout, screens: b.defaultScreens ?? 'ATUAL' }} onChange={setModel} disabled={!canEdit} />
        <label className="flex items-start justify-between gap-4 rounded-md border p-3 text-sm">
          <span>
            <span className="font-medium">Permitir que cada usuário escolha o próprio modelo</span>
            <span className="block text-muted-foreground">Desligado: todos usam o modelo padrão acima.</span>
          </span>
          <Switch checked={allow ?? b.allowLayoutChoice} onCheckedChange={setAllow} disabled={!canEdit} />
        </label>
      </CardContent>
      {canEdit && (
        <CardFooter>
          <Button onClick={() => save.mutate(b)} disabled={save.isPending}>
            {save.isPending && <Loader2Icon className="animate-spin" />}
            Salvar
          </Button>
        </CardFooter>
      )}
    </Card>
  )
}

interface SmtpView {
  host: string
  port: number
  security: 'ssl' | 'starttls' | 'none'
  username: string
  fromName: string
  fromEmail: string
  replyTo: string
  maxPerMinute: number
  hasPassword: boolean
}

type TestResult = { ok: boolean; message: string } | null

type SmtpKind = 'principal' | 'avisos'

/** Dois remetentes: o principal (campanhas e e-mails a clientes) e o das notificações do CRM para a equipe. */
export function SmtpTab() {
  const [kind, setKind] = useState<SmtpKind>('principal')
  const query = useQuery({ queryKey: ['settings-smtp', kind], queryFn: () => api.get<SmtpView>(`/settings/smtp${kind === 'avisos' ? '?tipo=avisos' : ''}`) })
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Qual remetente">
        {(
          [
            ['principal', 'Campanhas e clientes'],
            ['avisos', 'Notificações do CRM'],
          ] as const
        ).map(([k, label]) => (
          <Button key={k} type="button" role="tab" aria-selected={kind === k} size="sm" variant={kind === k ? 'default' : 'outline'} onClick={() => setKind(k)}>
            {label}
          </Button>
        ))}
      </div>
      {kind === 'avisos' && (
        <p className="rounded-md border bg-muted/40 p-3 text-sm text-muted-foreground">
          E-mail próprio para as notificações do sistema à equipe: convites e senha, avisos do servidor e do WhatsApp, resumos e relatórios internos, postagens para aprovar. Crie a conta no seu provedor de e-mail (ex.: notificacoes@seudominio) e preencha abaixo. Enquanto não estiver configurado, as notificações saem pelo remetente de Campanhas e clientes.
        </p>
      )}
      {query.error ? <ErrorState error={query.error} onRetry={() => query.refetch()} /> : !query.data ? <TableSkeleton rows={5} /> : <SmtpEditor key={kind} kind={kind} initial={query.data} />}
    </div>
  )
}

function SmtpEditor({ initial, kind }: { initial: SmtpView; kind: SmtpKind }) {
  const qs = kind === 'avisos' ? '?tipo=avisos' : ''
  const { me, can } = useAuth()
  const canEdit = can('configuracoes', 'edit')
  const qc = useQueryClient()
  const [form, setForm] = useState<SmtpView>(initial)
  // Provedor reconhecido pelo servidor já salvo (HostGator: mail.<domínio>).
  const [provider, setProvider] = useState(() => SMTP_PROVIDERS.find((p) => p.host === initial.host)?.id ?? (/^mail\./.test(initial.host) ? 'hostgator' : ''))
  const [password, setPassword] = useState('')
  /** Usuário da conta: no HostGator monta o servidor pelo domínio; o remetente vazio recebe o mesmo e-mail. */
  const onUser = (username: string) => {
    const p = SMTP_PROVIDERS.find((x) => x.id === provider)
    const domain = emailDomain(username)
    setForm((f) => ({
      ...f,
      username,
      ...(p?.hostFromDomain && domain ? { host: p.hostFromDomain(domain) } : {}),
      ...(!f.fromEmail || f.fromEmail === f.username ? { fromEmail: username } : {}),
    }))
  }
  const [testTo, setTestTo] = useState(me?.email ?? '')
  const [result, setResult] = useState<TestResult>(null)
  const [busy, setBusy] = useState<'save' | 'conn' | 'mail' | null>(null)
  const [error, setError] = useState<string | null>(null)

  const set = <K extends keyof SmtpView>(k: K, v: SmtpView[K]) => setForm({ ...form, [k]: v })
  const payload = () => {
    const { hasPassword: _h, ...rest } = form
    return { ...rest, ...(password ? { password } : {}) }
  }

  const run = async (kind: 'conn' | 'mail') => {
    setBusy(kind)
    setResult(null)
    try {
      const res =
        kind === 'conn'
          ? await api.post<TestResult>(`/settings/smtp/test-connection${qs}`, payload())
          : await api.post<TestResult>(`/settings/smtp/test-email${qs}`, { ...payload(), to: testTo })
      setResult(res)
    } catch (err) {
      setResult({ ok: false, message: errorMessage(err) })
    } finally {
      setBusy(null)
    }
  }

  const save = async (e: FormEvent) => {
    e.preventDefault()
    setBusy('save')
    setError(null)
    try {
      const saved = await api.put<SmtpView>(`/settings/smtp${qs}`, payload())
      qc.setQueryData(['settings-smtp', kind], saved)
      setForm(saved)
      setPassword('')
      toast.success('Servidor de e-mail salvo.')
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <Card>
        <form onSubmit={save}>
          <CardHeader>
            <CardTitle>{kind === 'avisos' ? 'Remetente das notificações do CRM' : 'Servidor de envio (SMTP)'}</CardTitle>
            <CardDescription>{kind === 'avisos' ? 'Convites, senha, avisos do servidor, resumos e relatórios internos.' : 'Campanhas de e-mail marketing, carrinho abandonado e e-mails aos clientes (e as notificações, quando não há remetente próprio para elas).'}</CardDescription>
          </CardHeader>
          <CardContent className="mt-4 space-y-4">
            {canEdit && (
              <div className="space-y-2 rounded-md border bg-muted/40 p-3 text-sm">
                <Label htmlFor="s-provider">Seu e-mail é de qual provedor?</Label>
                <select
                  id="s-provider"
                  className="h-9 w-full rounded-md border bg-background px-2"
                  value={provider}
                  onChange={(e) => {
                    const p = SMTP_PROVIDERS.find((x) => x.id === e.target.value)
                    setProvider(e.target.value)
                    if (!p) return
                    const domain = emailDomain(form.username)
                    setForm({ ...form, host: p.hostFromDomain && domain ? p.hostFromDomain(domain) : p.host, port: p.port, security: p.security })
                    setTimeout(() => document.getElementById('s-user')?.focus(), 0)
                  }}
                >
                  <option value="">Outro (preencher à mão)</option>
                  {SMTP_PROVIDERS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </select>
                <p className="text-xs text-muted-foreground">{SMTP_PROVIDERS.find((x) => x.id === provider)?.hint ?? 'Escolha o provedor para preencher servidor, porta e segurança; depois informe o usuário e a senha da conta.'}</p>
              </div>
            )}
            <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_7rem_10rem]">
              <div className="space-y-2">
                <Label htmlFor="s-host" required>Servidor</Label>
                <Input id="s-host" required placeholder="email-ssl.com.br" value={form.host} onChange={(e) => set('host', e.target.value.trim())} disabled={!canEdit} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="s-port" required>Porta</Label>
                <Input id="s-port" type="number" required min={1} max={65535} value={form.port} onChange={(e) => set('port', Number(e.target.value))} disabled={!canEdit} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="s-sec">Segurança</Label>
                <Select value={form.security} onValueChange={(v) => set('security', v as SmtpView['security'])} disabled={!canEdit}>
                  <SelectTrigger id="s-sec" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="ssl">SSL/TLS (465)</SelectItem>
                    <SelectItem value="starttls">STARTTLS (587)</SelectItem>
                    <SelectItem value="none">Nenhuma</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="s-user">Usuário</Label>
                <Input id="s-user" autoComplete="off" placeholder="contato@usaparts.com.br" value={form.username} onChange={(e) => onUser(e.target.value.trim())} disabled={!canEdit} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="s-pass">Senha</Label>
                <Input
                  id="s-pass"
                  type="password"
                  autoComplete="new-password"
                  placeholder={form.hasPassword ? '•••••••• (mantida)' : ''}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  disabled={!canEdit}
                />
                <p className="text-xs text-muted-foreground">Guardada criptografada. Deixe em branco para manter a atual.</p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="s-fromname">Nome do remetente</Label>
                <Input id="s-fromname" placeholder="Nome da empresa" value={form.fromName} onChange={(e) => set('fromName', e.target.value)} disabled={!canEdit} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="s-from" required>E-mail do remetente</Label>
                <Input id="s-from" type="email" required value={form.fromEmail} onChange={(e) => set('fromEmail', e.target.value.trim())} disabled={!canEdit} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="s-reply">Responder para (opcional)</Label>
                <Input id="s-reply" type="email" value={form.replyTo} onChange={(e) => set('replyTo', e.target.value.trim())} disabled={!canEdit} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="s-rate">Limite de envios por minuto</Label>
                <Input id="s-rate" type="number" min={0} value={form.maxPerMinute} onChange={(e) => set('maxPerMinute', Number(e.target.value))} disabled={!canEdit} />
                <p className="text-xs text-muted-foreground">0 = sem limite.</p>
              </div>
            </div>
            <FormError message={error} />
          </CardContent>
          {canEdit && (
            <CardFooter className="mt-4">
              <Button type="submit" disabled={busy !== null}>
                {busy === 'save' && <Loader2Icon className="animate-spin" />}
                Salvar
              </Button>
            </CardFooter>
          )}
        </form>
      </Card>

      {canEdit && (
        <Card>
          <CardHeader>
            <CardTitle>Testar</CardTitle>
            <CardDescription>Os testes usam os dados do formulário, mesmo antes de salvar.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <Button type="button" variant="outline" className="w-full" disabled={busy !== null || !form.host} onClick={() => run('conn')}>
              {busy === 'conn' ? <Loader2Icon className="animate-spin" /> : <PlugZapIcon />}
              Testar conexão
            </Button>
            <div className="space-y-2">
              <Label htmlFor="s-to">Enviar e-mail de teste para</Label>
              <div className="flex gap-2">
                <Input id="s-to" type="email" value={testTo} onChange={(e) => setTestTo(e.target.value)} />
                <Button type="button" disabled={busy !== null || !testTo || !form.host} onClick={() => run('mail')}>
                  {busy === 'mail' ? <Loader2Icon className="animate-spin" /> : <SendIcon />}
                  Enviar
                </Button>
              </div>
            </div>
            {result && (
              <p
                role="status"
                className={`flex gap-2 rounded-md border p-3 text-sm ${result.ok ? 'border-emerald-500/40 bg-emerald-500/10' : 'border-destructive/40 bg-destructive/10'}`}
              >
                {result.ok ? <CheckCircle2Icon className="mt-0.5 size-4 shrink-0 text-emerald-600" /> : <XCircleIcon className="mt-0.5 size-4 shrink-0 text-destructive" />}
                {result.message}
              </p>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  )
}

/** Ícone do app: a imagem centralizada num quadrado de 512×512 com fundo branco e margem (o celular arredonda os cantos). */
async function squareIcon(file: File): Promise<File> {
  const img = await createImageBitmap(file)
  const size = 512
  const pad = 56
  const c = document.createElement('canvas')
  c.width = size
  c.height = size
  const ctx = c.getContext('2d')!
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, size, size)
  const s = Math.min((size - pad * 2) / img.width, (size - pad * 2) / img.height)
  const w = img.width * s
  const h = img.height * s
  ctx.drawImage(img, (size - w) / 2, (size - h) / 2, w, h)
  const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/png'))
  if (!blob) throw new Error('Não deu para preparar o ícone.')
  return new File([blob], 'icone-app.png', { type: 'image/png' })
}
