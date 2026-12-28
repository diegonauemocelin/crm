import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { BellIcon, ChevronRightIcon, ClockIcon, Loader2Icon, MessageCircleIcon, RefreshCwIcon, ShoppingBagIcon, TrendingDownIcon, TrendingUpIcon, UserRoundXIcon } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { Link } from 'react-router'
import { toast } from 'sonner'
import { RecordSheet } from '@/components/atendimento/record-sheet'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { api, errorMessage } from '@/lib/api'
import { type ServiceRecord, whatsappLink } from '@/lib/atendimento'
import { useIsManager } from '@/lib/gestor'
import { money, time } from '@/lib/format'
import { cn } from '@/lib/utils'

/**
 * Painel do gestor no app do celular: vendas de hoje (com ontem até a mesma hora), a fila parada (pré-vendas novas
 * sem atendimento e clientes esperando resposta) e os vendedores sem retorno. Atualiza sozinho a cada minuto; tocar
 * num item abre a pré-venda ou a conversa.
 */

interface Sales {
  count: number
  value: number
  yesterday: { count: number; value: number }
  yesterdayUntilNow: { count: number; value: number }
  change: number | null
}

interface Panel {
  day: string
  updatedAt: string
  sales: { preVendas: Sales | null; loja: Sales | null }
  queue: {
    preVendas: { minutes: number; count: number; items: { id: string; name: string; createdAt: string; origin: string | null; channel: string | null }[] } | null
    chat: { closed: boolean; yellowMinutes: number; redMinutes: number; count: number; red: number; items: { conversationId: string; name: string; preview: string | null; since: string }[] } | null
  }
  sellers: { alertHours: number; total: number; items: { sellerId: string | null; name: string; phone: string | null; count: number; oldest: string | null; items: { id: string; name: string; forwardedAt: string | null }[] }[] } | null
  /** Só para quem vê todas as pré-vendas e todas as conversas (os números do aviso são da empresa toda). */
  aviso: { enabled: boolean; threshold: number } | null
}

const minutesSince = (iso: string) => Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 60_000))

function ago(iso: string | null) {
  if (!iso) return ''
  const m = minutesSince(iso)
  if (m < 60) return `${m} min`
  if (m < 1440) return `${Math.floor(m / 60)} h`
  return `${Math.floor(m / 1440)} dia(s)`
}

function Section({ title, icon: Icon, count, alert, children }: { title: string; icon: typeof ClockIcon; count?: number; alert?: boolean; children: ReactNode }) {
  return (
    <section className="px-4 pb-4">
      <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold text-muted-foreground uppercase">
        <Icon className="size-4" />
        <span className="flex-1">{title}</span>
        {count !== undefined && (
          <span className={cn('rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums normal-case', alert && count > 0 ? 'bg-red-100 text-red-900 dark:bg-red-500/20 dark:text-red-200' : 'bg-muted text-muted-foreground')}>{count}</span>
        )}
      </h2>
      {children}
    </section>
  )
}

function SalesCard({ label, icon: Icon, s }: { label: string; icon: typeof ClockIcon; s: Sales }) {
  const up = s.change !== null && s.change >= 0
  return (
    <div className="min-w-0 rounded-xl border bg-card p-3">
      <span className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
        <Icon className="size-3.5 shrink-0" /> <span className="min-w-0 truncate">{label}</span>
      </span>
      <span className="mt-1 block text-lg font-bold break-words tabular-nums sm:text-xl">{money(s.value)}</span>
      <span className="block text-sm text-muted-foreground tabular-nums">{s.count} venda(s)</span>
      <span className="mt-1.5 flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
        {s.change !== null && (
          <span className={cn('inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 font-semibold', up ? 'bg-emerald-100 text-emerald-900 dark:bg-emerald-500/20 dark:text-emerald-200' : 'bg-red-100 text-red-900 dark:bg-red-500/20 dark:text-red-200')}>
            {up ? <TrendingUpIcon className="size-3" /> : <TrendingDownIcon className="size-3" />}
            {s.change > 0 ? '+' : ''}
            {s.change}%
          </span>
        )}
        <span className="min-w-0 break-words tabular-nums">
          ontem até agora: {money(s.yesterdayUntilNow.value)} ({s.yesterdayUntilNow.count})
        </span>
      </span>
      <span className="block text-xs break-words text-muted-foreground tabular-nums">
        ontem no dia: {money(s.yesterday.value)} ({s.yesterday.count})
      </span>
    </div>
  )
}

function Row({ title, detail, badge, late, onClick, to }: { title: string; detail?: string | null; badge?: string; late?: boolean; onClick?: () => void; to?: string }) {
  const inner = (
    <>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{title}</span>
        {detail && <span className="block truncate text-sm text-muted-foreground">{detail}</span>}
      </span>
      {badge && <span className={cn('shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums', late ? 'bg-red-100 text-red-900 dark:bg-red-500/20 dark:text-red-200' : 'bg-amber-100 text-amber-900 dark:bg-amber-500/20 dark:text-amber-200')}>{badge}</span>}
      <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" />
    </>
  )
  const cls = 'flex min-h-12 w-full items-center gap-2 border-b px-3 py-2 text-left last:border-b-0 active:bg-muted'
  return <li>{to ? <Link to={to} className={cls}>{inner}</Link> : <button type="button" className={cls} onClick={onClick}>{inner}</button>}</li>
}

const Empty = ({ children }: { children: ReactNode }) => <p className="rounded-xl border bg-card p-3 text-sm text-muted-foreground">{children}</p>

export function AppGestor() {
  const qc = useQueryClient()
  const isManager = useIsManager()
  const [open, setOpen] = useState<ServiceRecord | null>(null)
  const [opening, setOpening] = useState<string | null>(null)
  const q = useQuery({ queryKey: ['app-gestor'], queryFn: () => api.get<Panel>('/app/gestor'), refetchInterval: 60_000, enabled: isManager })
  const aviso = useMutation({
    mutationFn: (d: { enabled: boolean; threshold?: number }) => api.put<NonNullable<Panel['aviso']>>('/app/gestor/aviso', d),
    onSuccess: (a) => {
      qc.setQueryData<Panel>(['app-gestor'], (p) => (p ? { ...p, aviso: a } : p))
      toast.success(a.enabled ? 'Aviso ligado. Ative as notificações em Conta, se ainda não ativou.' : 'Aviso desligado.')
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  const [threshold, setThreshold] = useState<string | null>(null)
  const openRecord = async (id: string) => {
    setOpening(id)
    try {
      setOpen(await api.get<ServiceRecord>(`/atendimentos/${id}`))
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setOpening(null)
    }
  }
  const d = q.data
  const pre = d?.queue.preVendas
  const chat = d?.queue.chat
  const av = d?.aviso
  return (
    <div className="min-h-full pb-6">
      <header className="sticky top-0 z-10 bg-background px-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-2">
        <div className="flex items-center gap-1">
          <Link to="/app/paineis" aria-label="Voltar para os painéis" className="-ml-2 flex size-10 items-center justify-center rounded-full active:bg-muted">
            <ChevronRightIcon className="size-5 rotate-180" />
          </Link>
          <h1 className="min-w-0 flex-1 truncate text-xl font-semibold">Painel do gestor</h1>
          <button type="button" onClick={() => void q.refetch()} aria-label="Atualizar" className="flex size-10 items-center justify-center rounded-full active:bg-muted">
            <RefreshCwIcon className={cn('size-5', q.isFetching && 'animate-spin')} />
          </button>
        </div>
        {d && <p className="text-xs text-muted-foreground">Atualizado às {time(d.updatedAt)} · atualiza sozinho a cada minuto</p>}
      </header>
      {!isManager && <p className="p-8 text-center text-sm text-muted-foreground">O painel do gestor é para quem vê todas as pré-vendas ou os relatórios.</p>}
      {q.isLoading && (
        <p className="flex items-center justify-center gap-2 p-8 text-sm text-muted-foreground">
          <Loader2Icon className="size-4 animate-spin" /> Carregando…
        </p>
      )}
      {q.error && !d && <p className="p-6 text-center text-sm text-destructive">{errorMessage(q.error)}</p>}
      {d && (
        <>
          <Section title="Vendas de hoje" icon={TrendingUpIcon}>
            <div className={cn('grid gap-2', d.sales.preVendas && d.sales.loja ? 'grid-cols-2' : 'grid-cols-1')}>
              {d.sales.preVendas && <SalesCard label="Pré-vendas ganhas" icon={TrendingUpIcon} s={d.sales.preVendas} />}
              {d.sales.loja && <SalesCard label="Pedidos pagos da loja" icon={ShoppingBagIcon} s={d.sales.loja} />}
            </div>
          </Section>

          {pre && (
            <Section title={`Pré-vendas sem atendimento (mais de ${pre.minutes} min)`} icon={ClockIcon} count={pre.count} alert>
              {pre.items.length === 0 ? (
                <Empty>Nenhuma pré-venda nova parada.</Empty>
              ) : (
                <ul className="overflow-hidden rounded-xl border bg-card">
                  {pre.items.map((r) => (
                    <Row key={r.id} title={r.name} detail={[r.origin, r.channel].filter(Boolean).join(' · ') || null} badge={opening === r.id ? 'abrindo…' : ago(r.createdAt)} late onClick={() => void openRecord(r.id)} />
                  ))}
                </ul>
              )}
              {pre.count > pre.items.length && <p className="mt-1 text-xs text-muted-foreground">Mostrando as {pre.items.length} mais antigas.</p>}
            </Section>
          )}

          {chat && (
            <Section title="Clientes esperando resposta" icon={MessageCircleIcon} count={chat.count} alert>
              {chat.closed ? (
                <Empty>Fora do horário comercial: ninguém é cobrado agora.</Empty>
              ) : chat.items.length === 0 ? (
                <Empty>Ninguém esperando resposta além de {chat.yellowMinutes} min.</Empty>
              ) : (
                <ul className="overflow-hidden rounded-xl border bg-card">
                  {chat.items.map((c) => (
                    <Row key={c.conversationId} title={c.name} detail={c.preview} badge={ago(c.since)} late={minutesSince(c.since) >= chat.redMinutes} to={`/app/conversa/${c.conversationId}`} />
                  ))}
                </ul>
              )}
              {chat.red > 0 && <p className="mt-1 text-xs text-muted-foreground">{chat.red} acima de {chat.redMinutes} min.</p>}
            </Section>
          )}

          {d.sellers && (
            <Section title={`Vendedores sem retorno (mais de ${d.sellers.alertHours} h)`} icon={UserRoundXIcon} count={d.sellers.total} alert>
              {d.sellers.items.length === 0 ? (
                <Empty>Todos os repasses com retorno dentro do prazo.</Empty>
              ) : (
                <ul className="space-y-2">
                  {d.sellers.items.map((s) => {
                    const wa = whatsappLink(s.phone)
                    return (
                      <li key={s.sellerId ?? 'none'} className="overflow-hidden rounded-xl border bg-card">
                        <div className="flex items-center gap-2 border-b bg-muted/40 px-3 py-2">
                          <span className="min-w-0 flex-1">
                            <span className="block truncate font-semibold">{s.name}</span>
                            <span className="block text-xs text-muted-foreground">
                              {s.count} sem retorno · mais antigo há {ago(s.oldest)}
                            </span>
                          </span>
                          {wa && (
                            <a href={wa} target="_blank" rel="noreferrer" className="shrink-0 rounded-full bg-[#25d366] px-3 py-1.5 text-xs font-semibold text-white active:opacity-80">
                              Cobrar
                            </a>
                          )}
                        </div>
                        <ul>
                          {s.items.map((r) => (
                            <Row key={r.id} title={r.name} badge={opening === r.id ? 'abrindo…' : ago(r.forwardedAt)} late onClick={() => void openRecord(r.id)} />
                          ))}
                        </ul>
                      </li>
                    )
                  })}
                </ul>
              )}
            </Section>
          )}

          {av && (
            <Section title="Aviso no celular" icon={BellIcon}>
            <div className="space-y-3 rounded-xl border bg-card p-3">
              <label className="flex min-h-11 items-center gap-3">
                <span className="min-w-0 flex-1 text-sm">Avisar quando a fila parar (no máximo uma vez por hora, no horário comercial)</span>
                <Switch checked={av.enabled} disabled={aviso.isPending} onCheckedChange={(on) => aviso.mutate({ enabled: on })} aria-label="Avisar quando a fila parar" />
              </label>
              <label className="flex items-center gap-3 text-sm">
                <span className="min-w-0 flex-1">A partir de quantos parados (pré-vendas novas + clientes sem resposta, empresa toda)</span>
                <Input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={500}
                  className="h-11 w-20 text-center"
                  value={threshold ?? String(av.threshold)}
                  onChange={(e) => setThreshold(e.target.value)}
                  onBlur={() => {
                    const n = Number(threshold)
                    if (threshold !== null && Number.isInteger(n) && n >= 1 && n <= 500 && n !== av.threshold) aviso.mutate({ enabled: av.enabled, threshold: n })
                    setThreshold(null)
                  }}
                  aria-label="Limite do aviso"
                />
              </label>
            </div>
            </Section>
          )}
        </>
      )}
      {open && (
        <RecordSheet
          kind="PRE_VENDAS"
          record={open}
          onClose={() => {
            setOpen(null)
            void qc.invalidateQueries({ queryKey: ['app-gestor'] })
          }}
        />
      )}
    </div>
  )
}
