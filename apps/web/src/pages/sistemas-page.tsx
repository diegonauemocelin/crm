import { ChevronRightIcon, LayoutGridIcon } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { SISTEMA_ICONES, useAvisosDoSistema } from '@/components/layout/sistemas-menu'
import { UserAvatar, UserMenuContent } from '@/components/layout/user-menu'
import { Checkbox } from '@/components/ui/checkbox'
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Label } from '@/components/ui/label'
import { useAuth } from '@/lib/auth'
import { usePageTitle } from '@/lib/page-title'
import { prefsSistema, useSistemaAtual } from '@/lib/sistema-atual'
import { inicioDoSistema } from '@/lib/sistemas'
import { cn } from '@/lib/utils'

const saudacao = () => {
  const h = new Date().getHours()
  return h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite'
}

/**
 * Ícone do sistema: fundo suave e traço na cor da marca. No tema escuro o traço clareia (a cor da marca pura some sobre
 * o cartão escuro). Tudo a partir de --brand, então serve para qualquer identidade visual.
 */
const ICONE =
  'flex shrink-0 items-center justify-center bg-[color-mix(in_oklch,var(--brand)_12%,var(--card))] text-[color:var(--brand)] dark:bg-[color-mix(in_srgb,var(--brand)_28%,var(--card))] dark:text-[color-mix(in_srgb,var(--brand)_35%,white)]'

const pendencias = (n: number) => `${n} pendente${n > 1 ? 's' : ''}`

/** Visual "Por sistema": onde a pessoa escolhe em qual sistema vai trabalhar (depois do login ou pelo menu). Sem menu lateral. */
export function SistemasPage() {
  usePageTitle('Escolher o sistema')
  const { me } = useAuth()
  const { grupos, sistemas } = useSistemaAtual()
  const avisos = useAvisosDoSistema()
  const [direto, setDireto] = useState(prefsSistema.direto())
  const primeiro = me?.name?.split(' ')[0] ?? ''

  // Continuar de onde parou: o último sistema usado neste navegador e, se ainda estiver liberada, a última tela dele.
  const ultimoId = prefsSistema.ultimo()
  const ultimo = sistemas.find((s) => s.id === ultimoId) ?? null
  const telaGuardada = prefsSistema.ultimaTela()
  const tela = ultimo && telaGuardada ? (grupos.filter((g) => ultimo.grupos.includes(g.title)).flatMap((g) => g.items).find((i) => i.to === telaGuardada) ?? null) : null
  const continuarEm = ultimo ? (tela?.to ?? inicioDoSistema(grupos, ultimo.id)) : null
  const UltimoIcon = ultimo ? (SISTEMA_ICONES[ultimo.id] ?? LayoutGridIcon) : LayoutGridIcon
  const nUltimo = ultimo ? avisos(ultimo.id) : 0

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-5 py-2">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0 space-y-1">
          <h1 className="text-2xl font-extrabold tracking-tight text-balance">
            {saudacao()}
            {primeiro ? `, ${primeiro}` : ''}. Onde você vai trabalhar?
          </h1>
          <p className="text-sm text-muted-foreground">Dá para trocar de sistema a qualquer momento pelo menu ou com Ctrl + K.</p>
        </div>
        {/* Sem o menu lateral nesta tela, o menu da conta (perfil, tema, sair) fica aqui. */}
        {me && (
          <DropdownMenu>
            <DropdownMenuTrigger className="shrink-0 rounded-lg outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50" aria-label="Menu da conta">
              <UserAvatar name={me.name} url={me.avatarUrl} className="size-10 rounded-lg" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-60">
              <UserMenuContent />
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>

      {ultimo && continuarEm && (
        <Link
          to={continuarEm}
          className="group flex items-center gap-4 rounded-2xl border bg-card p-4 text-card-foreground transition-colors hover:border-[color:var(--brand)] focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none sm:p-5"
        >
          <span className="flex size-12 shrink-0 items-center justify-center rounded-xl" style={{ background: 'var(--brand)', color: 'var(--brand-foreground)' }}>
            <UltimoIcon className="size-6" aria-hidden />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-xs text-muted-foreground">Continuar de onde parou</span>
            <span className="block truncate text-lg font-extrabold">{ultimo.nome}</span>
            {tela && <span className="block truncate text-sm text-muted-foreground">Última tela: {tela.title}</span>}
          </span>
          {nUltimo > 0 && <span className="hidden rounded-full bg-destructive/10 px-2.5 py-1 text-xs font-bold text-destructive tabular-nums sm:inline">{pendencias(nUltimo)}</span>}
          <span className="inline-flex h-9 shrink-0 items-center gap-1 rounded-lg px-3 text-sm font-semibold" style={{ background: 'var(--brand)', color: 'var(--brand-foreground)' }}>
            Abrir <ChevronRightIcon className="size-4 transition-transform group-hover:translate-x-0.5" aria-hidden />
          </span>
        </Link>
      )}

      <section aria-labelledby="todos-sistemas" className="space-y-2.5">
        <h2 id="todos-sistemas" className="text-sm font-bold text-muted-foreground">
          {ultimo ? 'Todos os sistemas' : `Seus ${sistemas.length} sistemas`}
        </h2>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
          {sistemas.map((s) => {
            const Icon = SISTEMA_ICONES[s.id] ?? LayoutGridIcon
            const n = avisos(s.id)
            return (
              <Link
                key={s.id}
                to={inicioDoSistema(grupos, s.id) ?? '/'}
                title={s.descricao}
                className={cn(
                  'flex min-h-16 items-center gap-3 rounded-xl border bg-card px-3.5 py-3 text-card-foreground transition-colors hover:border-[color:var(--brand)] focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none',
                  s.id === ultimo?.id && 'border-[color:var(--brand)]',
                )}
              >
                <span className={cn(ICONE, 'size-9 rounded-[10px]')}>
                  <Icon className="size-[18px]" aria-hidden />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[0.9375rem] font-bold">{s.nome}</span>
                  <span className="block truncate text-[0.8125rem] text-muted-foreground">{s.descricao}</span>
                </span>
                {n > 0 && (
                  <span className="shrink-0 rounded-full bg-destructive/10 px-2 py-0.5 text-xs font-bold text-destructive tabular-nums" aria-label={pendencias(n)}>
                    {n}
                  </span>
                )}
              </Link>
            )
          })}
        </div>
      </section>

      <div className="flex min-h-11 items-center gap-2">
        <Checkbox
          id="sistema-direto"
          checked={direto}
          onCheckedChange={(v) => {
            setDireto(v === true)
            prefsSistema.setDireto(v === true)
          }}
        />
        <Label htmlFor="sistema-direto" className="font-normal">
          Entrar direto no último sistema usado
        </Label>
      </div>
    </div>
  )
}
