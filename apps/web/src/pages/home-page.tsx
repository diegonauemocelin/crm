import { ArrowRightIcon, CheckCircle2Icon, ChevronRightIcon, CircleCheckBigIcon, CircleDashedIcon, HistoryIcon, LayoutGridIcon, ShieldCheckIcon, UsersIcon } from 'lucide-react'
import { Link } from 'react-router'
import { useAttendanceAlerts } from '@/components/layout/alerts-bell'
import { useVersion } from '@/components/layout/app-footer'
import { SISTEMA_ICONES } from '@/components/layout/sistemas-menu'
import { PageHeader } from '@/components/page'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { KIND_INFO } from '@/lib/atendimento'
import { useAuth } from '@/lib/auth'
import { useChatAlerts } from '@/lib/chat-alerts'
import { useSuggestionAlerts, usePendingQuestions } from '@/lib/nav-badges'
import { prefsSistema, useSistemaAtual } from '@/lib/sistema-atual'
import { inicioDoSistema } from '@/lib/sistemas'
import { cn } from '@/lib/utils'
import { MinhaFila } from './minha-fila'

const PHASES = [
  { n: 1, title: 'Fundação', text: 'Acesso seguro, 2FA, perfis, whitelabel, auditoria, layouts e atualizações.' },
  { n: 2, title: 'Pré e Pós-Vendas', text: 'Registro de atendimentos, cadastros, importação da planilha, alertas e dashboard de vendedores.' },
  { n: 3, title: 'Base de leads', text: 'Leads, campos personalizados, importação do RD Station, lead scoring e LGPD. Rastreamento do site em seguida.' },
  { n: 4, title: 'Captura', text: 'Formulários, pop-ups, botão de WhatsApp e landing pages.' },
  { n: 5, title: 'Email marketing', text: 'Catálogo, Magazord, editor de e-mail, IA com aprovação e segmentação.' },
  { n: 6, title: 'Automações', text: 'Fluxos de automação e atribuição de receita.' },
  { n: 7, title: 'Análise', text: 'Dashboards, GA4 e construtor de relatórios.' },
  { n: 8, title: 'Hardening', text: 'Testes de carga, revisão de segurança, backup validado e documentação final.' },
  { n: 9, title: 'Chat WhatsApp', text: 'Atendimento pelo WhatsApp dentro do sistema (Evolution API), com acesso por usuário.' },
]

const CURRENT_PHASE = 8
/** Fase sendo entregue por etapas (já em uso). */
const IN_PROGRESS = 9

function greeting() {
  const h = Number(new Intl.DateTimeFormat('pt-BR', { hour: 'numeric', hour12: false, timeZone: 'America/Sao_Paulo' }).format(new Date()))
  return h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite'
}

interface Pendencia {
  key: string
  n: number
  text: string
  to: string
}

/**
 * Pendências da pessoa: só números que o sistema já calcula para o menu, o sino e o chat (nada estimado aqui).
 * Cada linha leva à tela filtrada.
 */
function usePendencias() {
  const { can } = useAuth()
  const chatQ = useChatAlerts()
  const attQ = useAttendanceAlerts()
  const sugQ = useSuggestionAlerts()
  const pergQ = usePendingQuestions()
  const chat = chatQ.data
  const att = attQ.data
  const out: Pendencia[] = []
  const add = (key: string, n: number | undefined, text: string, to: string) => {
    if (n && n > 0) out.push({ key, n, text, to })
  }
  if (can('chat')) {
    add('esperando', chat?.waiting?.count, 'cliente(s) esperando resposta no WhatsApp', '/chat')
    add('nao-lidas', chat?.unreadConversations, 'conversa(s) não lida(s)', '/chat')
    add('lembretes', chat?.dueReminders.length, 'lembrete(s) de retorno vencido(s)', '/chat')
  }
  add('pre-novas', att?.waiting, 'pré-venda(s) nova(s) sem ninguém atender', '/pre-vendas?waiting=true')
  add('pre-chamar', att?.callDue, 'pré-venda(s) em negociação passaram do prazo para chamar o cliente', '/pre-vendas?callDue=true')
  for (const i of att?.items ?? []) add(`sem-retorno-${i.kind}`, i.overdue, `em ${KIND_INFO[i.kind].title} sem retorno do vendedor`, `${KIND_INFO[i.kind].path}?overdue=true`)
  add('pos-contato', att?.followOverdue, 'pós-venda(s) sem contato no prazo', '/pos-vendas?followOverdue=true')
  add('voltaram', att?.returnedToMe, 'cliente(s) voltaram do pós-venda para você', '/pre-vendas?postSaleReturned=true')
  add('perguntas', pergQ.data?.pending, 'pergunta(s) do Mercado Livre para responder', '/marketplaces/assistente/pendentes')
  add('sug-respostas', sugQ.data?.unreadReplies, 'sugestão(ões) sua(s) com resposta nova', '/sugestoes')
  add('sug-novas', sugQ.data?.newSuggestions, 'sugestão(ões) nova(s) para analisar', '/sugestoes/analisar')
  // isLoading só é verdadeiro em consulta ligada (a desligada pelo perfil não segura o "Carregando").
  return { items: out, loading: out.length === 0 && [chatQ, attQ, sugQ, pergQ].some((q) => q.isLoading) }
}

export function HomePage() {
  const { me, can } = useAuth()
  const { data: version } = useVersion()
  const { grupos, sistemas } = useSistemaAtual()
  const pend = usePendencias()
  if (!me) return null
  // Telas novas: o início é a Minha fila.
  if (me.screens === 'NOVO') return <MinhaFila />

  // Atalhos: o último sistema usado primeiro, depois os demais que a pessoa pode abrir.
  const ultimo = prefsSistema.ultimo()
  const ordenados = [...sistemas].sort((a, b) => Number(b.id === ultimo) - Number(a.id === ultimo))
  const atalhos = ordenados.slice(0, 6)

  return (
    <div className="space-y-5">
      <PageHeader title={`${greeting()}, ${me.name.split(' ')[0]}!`} description={`Você está conectado como ${me.role.name}.`} />

      {/* Avisos da conta numa faixa só. */}
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-xl border bg-card px-4 py-3 text-sm">
        <span className="flex items-center gap-2">
          <ShieldCheckIcon className={cn('size-4', me.totpEnabled ? 'text-muted-foreground' : 'text-destructive')} aria-hidden />
          {me.totpEnabled ? 'Verificação em duas etapas (2FA) ativa.' : <strong className="font-semibold">Verificação em duas etapas (2FA) desativada.</strong>}
          <Link to="/meu-perfil" className="font-medium text-[color:var(--brand)] underline-offset-4 hover:underline dark:text-[color-mix(in_oklch,var(--brand)_40%,white)]">
            {me.totpEnabled ? 'Gerenciar' : 'Ativar agora'}
          </Link>
        </span>
        <span className="flex items-center gap-2 text-muted-foreground">
          <HistoryIcon className="size-4" aria-hidden />
          Versão {version ? `v${version.version}` : '…'}
          <Link to="/atualizacoes" className="font-medium text-[color:var(--brand)] underline-offset-4 hover:underline dark:text-[color-mix(in_oklch,var(--brand)_40%,white)]">
            Ver o que mudou
          </Link>
        </span>
      </div>

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
        <Card className="gap-0 py-0">
          <CardHeader className="border-b py-4">
            <CardTitle>Suas pendências</CardTitle>
            <CardDescription>Os mesmos números do menu e do sino. Clique para abrir a lista.</CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            {pend.loading ? (
              <p className="px-6 py-6 text-sm text-muted-foreground">Carregando…</p>
            ) : pend.items.length === 0 ? (
              <p className="flex items-center gap-2 px-6 py-6 text-sm text-muted-foreground">
                <CircleCheckBigIcon className="size-4" aria-hidden /> Nada pendente agora.
              </p>
            ) : (
              <ul className="divide-y">
                {pend.items.map((p) => (
                  <li key={p.key}>
                    <Link to={p.to} className="flex min-h-12 items-center gap-3 px-6 py-3 text-sm transition-colors hover:bg-muted focus-visible:bg-muted focus-visible:outline-none">
                      <span className="min-w-8 text-right text-base font-extrabold tabular-nums">{p.n}</span>
                      <span className="flex-1">{p.text}</span>
                      <ChevronRightIcon className="size-4 text-muted-foreground" aria-hidden />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card className="gap-0 py-0">
          <CardHeader className="border-b py-4">
            <CardTitle>Atalhos</CardTitle>
          </CardHeader>
          <CardContent className="p-2">
            <ul className="grid gap-0.5">
              {atalhos.map((s) => {
                const Icon = SISTEMA_ICONES[s.id] ?? LayoutGridIcon
                return (
                  <li key={s.id}>
                    <Link to={inicioDoSistema(grupos, s.id) ?? '/'} className="flex min-h-11 items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors hover:bg-muted focus-visible:bg-muted focus-visible:outline-none">
                      <Icon className="size-4 text-muted-foreground" aria-hidden />
                      <span className="flex-1 truncate font-medium">{s.nome}</span>
                      {s.id === ultimo && <span className="text-xs text-muted-foreground">último usado</span>}
                    </Link>
                  </li>
                )
              })}
              {ordenados.length > atalhos.length && (
                <li>
                  <Link to="/sistemas" className="flex min-h-11 items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors hover:bg-muted focus-visible:bg-muted focus-visible:outline-none">
                    <LayoutGridIcon className="size-4 text-muted-foreground" aria-hidden />
                    <span className="flex-1 font-medium">Todos os {ordenados.length} sistemas</span>
                    <ArrowRightIcon className="size-4 text-muted-foreground" aria-hidden />
                  </Link>
                </li>
              )}
              {can('usuarios') && (
                <li>
                  <Link to="/usuarios" className="flex min-h-11 items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors hover:bg-muted focus-visible:bg-muted focus-visible:outline-none">
                    <UsersIcon className="size-4 text-muted-foreground" aria-hidden />
                    <span className="flex-1 font-medium">Usuários e acessos</span>
                    <ArrowRightIcon className="size-4 text-muted-foreground" aria-hidden />
                  </Link>
                </li>
              )}
            </ul>
          </CardContent>
        </Card>
      </div>

      {/* Histórico da implantação: fica para quem administra, recolhido. */}
      {can('usuarios') && (
        <Collapsible className="group/roteiro rounded-xl border bg-card">
          <CollapsibleTrigger className="flex w-full items-center gap-2 px-4 py-3 text-left text-sm font-semibold outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">
            <ChevronRightIcon className="size-4 transition-transform group-data-[state=open]/roteiro:rotate-90" aria-hidden />
            Roteiro de implantação
            <span className="font-normal text-muted-foreground">· histórico das fases</span>
          </CollapsibleTrigger>
          <CollapsibleContent className="px-4 pb-4">
            <ol className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {PHASES.map((p) => {
                const done = p.n <= CURRENT_PHASE
                const doing = p.n === IN_PROGRESS
                return (
                  <li key={p.n} className="rounded-lg border p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5 text-sm font-medium">
                        {done ? <CheckCircle2Icon className="size-4 text-muted-foreground" /> : <CircleDashedIcon className="size-4 text-muted-foreground" />}
                        Fase {p.n}
                      </span>
                      <Badge variant={done ? 'secondary' : 'outline'} className="text-xs">
                        {done ? 'Entregue' : doing ? 'Em andamento' : 'Planejada'}
                      </Badge>
                    </div>
                    <p className="mt-1 font-medium">{p.title}</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">{p.text}</p>
                  </li>
                )
              })}
            </ol>
          </CollapsibleContent>
        </Collapsible>
      )}
    </div>
  )
}
