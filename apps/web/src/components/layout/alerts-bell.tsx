import { useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangleIcon, BellIcon, SparklesIcon, ClockAlertIcon, HeadsetIcon, PhoneCallIcon, PhoneIcon, Undo2Icon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import { toast } from 'sonner'
import { InlineError } from '@/components/page'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { api, errorMessage } from '@/lib/api'
import { formatPhone, int, type Kind, KIND_INFO, whatsappLink } from '@/lib/atendimento'
import { beep, systemNotify } from '@/lib/chat-alerts'
import { useAuth } from '@/lib/auth'
import type { Me } from '@/lib/types'
import { cn } from '@/lib/utils'

export interface Alerts {
  alertHours: number
  newRecordMinutes?: number
  total: number
  items: { kind: Kind; overdue: number }[]
  postSaleHours: number
  followOverdue: number
  returnedToMe: number
  /** Pré-vendas novas sem ninguém atender há mais do prazo (minutos). */
  waiting?: number
  fresh?: { id: string; name: string; leadAt: string; createdAt: string; origin: string | null; channel: string | null }[]
  overdueList?: { id: string; name: string; forwardedAt: string | null; seller: string | null; sellerPhone: string | null }[]
  /** Em negociação e passou do prazo para chamar o cliente. */
  callHours?: number
  callDue?: number
  callList?: { id: string; name: string; phone: string | null; callDueAt: string | null; seller: string | null }[]
}

export function useAttendanceAlerts() {
  const { can } = useAuth()
  const enabled = can('pre_vendas') || can('pos_vendas')
  return useQuery({
    queryKey: ['atendimento-alertas'],
    queryFn: () => api.get<Alerts>('/atendimentos/alertas'),
    enabled,
    // Pré-venda nova precisa de aviso em minutos: consulta a cada 30 s.
    refetchInterval: 30_000,
    refetchIntervalInBackground: true,
  })
}

/**
 * Aviso na hora: cada pré-venda nova (formulário, WhatsApp, chat) aparece na tela, com som e notificação do navegador.
 * A primeira consulta só guarda o que já existia; avisa o que chegar depois.
 */
export function AttendanceNotifier() {
  const q = useAttendanceAlerts()
  const { me } = useAuth()
  /** Preferência do usuário: desligado, sem pop-up, som nem notificação do navegador (fica a marca no sino). */
  const popups = me?.attendancePopups !== false
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const seen = useRef<Set<string> | null>(null)
  const seenCalls = useRef<Set<string> | null>(null)
  const fresh = q.data?.fresh
  const calls = q.data?.callList
  useEffect(() => {
    if (!fresh) return
    if (!seen.current) {
      seen.current = new Set(fresh.map((r) => r.id))
      return
    }
    for (const r of fresh.filter((x) => !seen.current!.has(x.id))) {
      seen.current.add(r.id)
      const open = () => navigate(`/pre-vendas?abrir=${r.id}`)
      const from = [r.origin, r.channel].filter(Boolean).join(' · ')
      if (!popups) continue
      beep()
      systemNotify(`Nova pré-venda: ${r.name}`, from || 'Responda o cliente o quanto antes.', open, `prevenda-${r.id}`)
      if (pathname !== '/pre-vendas') toast(`Nova pré-venda: ${r.name}`, { description: from || 'Responda o cliente o quanto antes.', action: { label: 'Abrir', onClick: open }, duration: 15000 })
    }
  }, [fresh, navigate, pathname, popups])
  // Prazo para chamar o cliente venceu agora: avisa uma vez (os que já estavam vencidos ficam só no sino).
  useEffect(() => {
    if (!calls) return
    if (!seenCalls.current) {
      seenCalls.current = new Set(calls.map((r) => r.id))
      return
    }
    for (const r of calls.filter((x) => !seenCalls.current!.has(x.id))) {
      seenCalls.current.add(r.id)
      const open = () => navigate(`/pre-vendas?abrir=${r.id}`)
      if (!popups) continue
      beep()
      systemNotify(`Chamar o cliente: ${r.name}`, 'Pré-venda em negociação passou do prazo. Chame o cliente.', open, `chamar-${r.id}`)
      toast(`Chamar o cliente: ${r.name}`, { description: 'Pré-venda em negociação passou do prazo.', action: { label: 'Abrir', onClick: open }, duration: 15000 })
    }
  }, [calls, navigate, popups])
  return null
}

/** Notificações internas: atendimentos repassados sem retorno do vendedor além do prazo configurado. */
/** Quando a pessoa abriu o sino pela última vez (neste aparelho): as pré-vendas novas depois disso ganham a marca. */
const seenKey = (userId: string) => `crm-sino-visto-${userId}`
function readSeen(userId: string | undefined) {
  if (!userId) return 0
  try {
    return Number(localStorage.getItem(seenKey(userId))) || 0
  } catch {
    return 0
  }
}

export function AlertsBell({ className }: { className?: string }) {
  const { can, me } = useAuth()
  const qc = useQueryClient()
  const enabled = can('pre_vendas') || can('pos_vendas')
  const q = useAttendanceAlerts()
  const [seenAt, setSeenAt] = useState(() => readSeen(me?.id))
  const [saving, setSaving] = useState(false)
  if (!enabled) return null
  const popups = me?.attendancePopups !== false
  // Sem pop-up: cada pré-venda nova (ainda sem ninguém atender) fica marcada no sino até a pessoa abrir o sino.
  const unseen = popups ? [] : (q.data?.fresh ?? []).filter((r) => new Date(r.createdAt).getTime() > seenAt)
  const total = (q.data?.total ?? 0) + unseen.length
  const markSeen = () => {
    if (!me?.id || popups) return
    const now = Date.now()
    try {
      localStorage.setItem(seenKey(me.id), String(now))
    } catch {
      /* navegador sem armazenamento: a marca volta ao recarregar */
    }
    setSeenAt(now)
  }
  const setPopups = async (on: boolean) => {
    setSaving(true)
    try {
      qc.setQueryData(['me'], await api.patch<Me>('/me/preferences', { attendancePopups: on }))
      if (!on) setSeenAt(Date.now())
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Popover onOpenChange={(o) => !o && markSeen()}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" className={cn('relative size-8', className)} aria-label={total ? `Notificações: ${total} pendente(s)` : 'Notificações'}>
          <BellIcon />
          {total > 0 && (
            <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-600 px-1 text-xs font-semibold text-white">
              {total > 99 ? '99+' : total}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-0">
        <div className="border-b px-4 py-3">
          <p className="font-medium">Notificações</p>
          <p className="text-xs text-muted-foreground">Pré-vendas aguardando, cliente a chamar, retorno do vendedor e pós-venda fora do prazo</p>
          <label className="mt-2 flex cursor-pointer items-center justify-between gap-3 rounded-md bg-muted/50 px-2.5 py-2 text-xs">
            <span>
              <span className="block font-medium text-foreground">Avisar na tela</span>
              <span className="block text-muted-foreground">{popups ? 'Pré-venda nova e cliente a chamar aparecem em pop-up, com som.' : 'Desligado: chegam só aqui no sino, sem pop-up e sem som.'}</span>
            </span>
            <Switch checked={popups} disabled={saving || !me} onCheckedChange={(v) => void setPopups(v)} aria-label="Avisar na tela (pop-up e som)" />
          </label>
        </div>
        {q.error && !q.data ? (
          <div className="px-4 py-6">
            <InlineError error={q.error} onRetry={() => void q.refetch()} />
          </div>
        ) : total === 0 ? (
          <p className="px-4 py-6 text-center text-sm text-muted-foreground">Nenhum atendimento fora do prazo.</p>
        ) : (
          <ul className="max-h-[70vh] divide-y overflow-y-auto">
            {unseen.length > 0 && (
              <li className="px-4 py-3 text-sm">
                <p className="flex items-center gap-2 font-medium">
                  <SparklesIcon className="size-4 shrink-0 text-primary" aria-hidden /> {unseen.length === 1 ? 'Nova pré-venda' : `${unseen.length} pré-vendas novas`}
                </p>
                <ul className="mt-1.5 space-y-1">
                  {unseen.map((r) => (
                    <li key={r.id}>
                      <Link to={`/pre-vendas?abrir=${r.id}`} className="block truncate text-xs hover:underline">
                        <span className="font-medium">{r.name}</span>
                        {(r.origin || r.channel) && <span className="text-muted-foreground"> · {[r.origin, r.channel].filter(Boolean).join(' · ')}</span>}
                      </Link>
                    </li>
                  ))}
                </ul>
              </li>
            )}
            {!!q.data?.waiting && (
              <li>
                <Link to="/pre-vendas?waiting=true" className="flex items-center gap-3 px-4 py-3 text-sm hover:bg-muted">
                  <HeadsetIcon className="size-4 shrink-0 text-rose-600" />
                  <span className="flex-1">
                    <strong>{int.format(q.data.waiting)}</strong> pré-venda(s) nova(s) aguardando atendimento há mais de {int.format(q.data.newRecordMinutes ?? 10)} min. Responda o cliente.
                  </span>
                </Link>
              </li>
            )}
            {!!q.data?.callDue && (
              <li>
                <Link to="/pre-vendas?callDue=true" className="flex items-center gap-3 px-4 py-3 text-sm hover:bg-muted">
                  <PhoneCallIcon className="size-4 shrink-0 text-violet-600" />
                  <span className="flex-1">
                    <strong>{int.format(q.data.callDue)}</strong> pré-venda(s) em negociação passaram do prazo de {int.format(q.data.callHours ?? 24)} h. Chame o cliente.
                  </span>
                </Link>
              </li>
            )}
            {(q.data?.callList ?? []).map((o) => (
              <li key={`call-${o.id}`} className="flex items-center gap-2 px-4 py-2 text-xs">
                <Link to={`/pre-vendas?abrir=${o.id}`} className="min-w-0 flex-1 hover:underline">
                  <span className="block truncate font-medium">{o.name}</span>
                  <span className="block truncate text-muted-foreground">vendedor: {o.seller ?? 'sem vendedor'}</span>
                </Link>
                {o.phone && (
                  <>
                    <a href={`tel:${o.phone}`} className="inline-flex items-center gap-1 rounded border px-1.5 py-1 hover:bg-muted" title={`Ligar para ${o.name}: ${formatPhone(o.phone)}`}>
                      <PhoneIcon className="size-3" /> Ligar
                    </a>
                    {whatsappLink(o.phone) && (
                      <a href={whatsappLink(o.phone)!} target="_blank" rel="noreferrer noopener" className="rounded border px-1.5 py-1 hover:bg-muted" title="Chamar o cliente no WhatsApp">
                        WhatsApp
                      </a>
                    )}
                  </>
                )}
              </li>
            ))}
            {q.data?.items
              .filter((i) => i.overdue > 0)
              .map((i) => (
                <li key={i.kind}>
                  <Link to={`${KIND_INFO[i.kind].path}?overdue=true`} className="flex items-center gap-3 px-4 py-3 text-sm hover:bg-muted">
                    <AlertTriangleIcon className="size-4 shrink-0 text-amber-600" />
                    <span className="flex-1">
                      <strong>{int.format(i.overdue)}</strong> em {KIND_INFO[i.kind].title} sem retorno do vendedor (há mais de {int.format(q.data.alertHours)} h). Ligue para o vendedor e confira se ele falou com o cliente.
                    </span>
                  </Link>
                </li>
              ))}
            {(q.data?.overdueList ?? []).map((o) => (
              <li key={o.id} className="flex items-center gap-2 px-4 py-2 text-xs">
                <Link to={`/pre-vendas?abrir=${o.id}`} className="min-w-0 flex-1 hover:underline">
                  <span className="block truncate font-medium">{o.name}</span>
                  <span className="block truncate text-muted-foreground">vendedor: {o.seller ?? 'sem vendedor'}</span>
                </Link>
                {o.sellerPhone && (
                  <>
                    <a href={`tel:${o.sellerPhone}`} className="inline-flex items-center gap-1 rounded border px-1.5 py-1 hover:bg-muted" title={`Ligar para ${o.seller ?? 'o vendedor'}: ${formatPhone(o.sellerPhone)}`}>
                      <PhoneIcon className="size-3" /> Ligar
                    </a>
                    {whatsappLink(o.sellerPhone) && (
                      <a href={whatsappLink(o.sellerPhone)!} target="_blank" rel="noreferrer noopener" className="rounded border px-1.5 py-1 hover:bg-muted" title="Chamar o vendedor no WhatsApp">
                        WhatsApp
                      </a>
                    )}
                  </>
                )}
              </li>
            ))}
            {!!q.data?.followOverdue && (
              <li>
                <Link to="/pos-vendas?followOverdue=true" className="flex items-center gap-3 px-4 py-3 text-sm hover:bg-muted">
                  <ClockAlertIcon className="size-4 shrink-0 text-rose-600" />
                  <span className="flex-1">
                    <strong>{int.format(q.data.followOverdue)}</strong> pós-venda(s) sem contato em {int.format(q.data.postSaleHours)} h
                  </span>
                </Link>
              </li>
            )}
            {!!q.data?.returnedToMe && (
              <li>
                <Link to="/pre-vendas?postSaleReturned=true" className="flex items-center gap-3 px-4 py-3 text-sm hover:bg-muted">
                  <Undo2Icon className="size-4 shrink-0 text-sky-600" />
                  <span className="flex-1">
                    <strong>{int.format(q.data.returnedToMe)}</strong> cliente(s) voltaram do pós-venda para você
                  </span>
                </Link>
              </li>
            )}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  )
}
