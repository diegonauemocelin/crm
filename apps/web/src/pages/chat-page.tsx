import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlarmClockIcon, AlertCircleIcon, AlertTriangleIcon, BanIcon, ChevronLeftIcon, CopyIcon, ChevronRightIcon, CircleCheckBigIcon, FileTextIcon, CheckCheckIcon, EllipsisVerticalIcon, PencilIcon, DownloadIcon, ForwardIcon, ArchiveIcon, ArchiveRestoreIcon, ArrowLeftIcon, BellIcon, BookUserIcon, BellOffIcon, CheckIcon, EyeIcon, FileIcon, HandIcon, HourglassIcon, InfoIcon, ListChecksIcon, ReplyIcon, SmilePlusIcon, SmileIcon, StickerIcon, Loader2Icon, LockIcon, MailIcon, MapPinIcon, MegaphoneIcon, MessageCircleIcon, MessageSquarePlusIcon, MicIcon, PaperclipIcon, PhoneOutgoingIcon, PhoneIcon, PhoneIncomingIcon, SearchIcon, SendIcon, SmartphoneIcon, StickyNoteIcon, Trash2Icon, UserIcon, UsersIcon, VideoIcon, Volume2Icon, VolumeXIcon, XIcon, ZapIcon, SparklesIcon } from 'lucide-react'
import { createContext, Fragment, type FormEvent, type KeyboardEvent, type ReactNode, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { toast } from 'sonner'
import { type ChatService, LastSeller, quickPrefill, ServiceButtons, StageBadge, type StageInfo } from '@/components/chat/atendimento-chat'
import { type ChatClient, ClientButton, ClientInfo } from '@/components/chat/cliente-chat'
import { ClientPanel } from '@/components/chat/painel-cliente'
import { FleetButton, FleetInfo } from '@/components/frota/frota'
import { WarrantyButton } from '@/components/garantia/garantia'
import { ContactBubble, ShareContactButton } from '@/components/chat/compartilhar-contato'
import { ForwardDialog } from '@/components/chat/encaminhar'
import { ToCallPanel } from '@/components/chat/para-chamar'
import { type ChatLabel, LabelChip, LabelPicker, ManageRepliesDialog, useLabels } from '@/components/chat/organizar'
import { isDirty, useCloseGuard, useConfirm } from '@/components/confirm'
import { ErrorState, InlineError, PageHeader, RequirePermission, TableSkeleton } from '@/components/page'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Label } from '@/components/ui/label'
import { EmojiGrid, EmojiStickerPanel } from '@/components/chat/emojis'
import { Textarea } from '@/components/ui/textarea'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Switch } from '@/components/ui/switch'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { api, errorMessage } from '@/lib/api'
import { formatPhone, maskPhone, useOptions } from '@/lib/atendimento'
import { FILIAL_COLOR_CLASS, filialOf, useFiliais } from '@/lib/filiais'
import { dateShort, dateTime, time } from '@/lib/format'
import { useAuth } from '@/lib/auth'
import { setSoundOn, soundOn, useChatAlerts } from '@/lib/chat-alerts'
import { type BusinessHours, waitingMinutes } from '@/lib/horario'
import { splitLinks, splitPhones } from '@/lib/links'
import { menuFor } from '@/lib/menu'
import { cn } from '@/lib/utils'
import { QualityBanner } from '@/components/chat/qualidade'

export interface NumberRef {
  id: string
  name: string
  /** Conversas com mensagem não lida neste número (aba atual). */
  unread?: number
  phone: string | null
  status: string
  /** Atendimento dividido entre os atendentes do número. */
  splitAttendance?: boolean
  /** A pessoa atende neste número (ligada a ele, pelo vendedor ou pelo setor). */
  attends?: boolean
}
export interface ConvItem {
  id: string
  /** Foto do perfil no WhatsApp (arquivo guardado no CRM); vazio = sem foto (mostra as iniciais). */
  photoId?: string | null
  /** Atendimento dividido: atendente da conversa (vazio = na fila). */
  assignedUserId?: string | null
  assignedUserName?: string | null
  sectorId?: string | null
  /** Nota interna nova, ainda não vista por quem atende. */
  noteUnread?: boolean
  /** Só no monitoramento: quem atende a conversa. */
  attendant?: string | null
  numberId: string
  name: string | null
  phone: string | null
  leadId: string | null
  recordId: string | null
  unread: number
  lastMessageAt: string | null
  lastPreview: string | null
  lastFromMe: boolean
  /** O cliente só agradeceu ou se despediu (ou alguém marcou "Não precisa responder"): não conta como esperando. */
  noReplyNeeded?: boolean
  /** Última mensagem do cliente: o tempo de "aguardando retorno" conta daqui. */
  lastInboundAt?: string | null
  /** Qualidade do atendimento (só para quem monitora): pior apontamento em aberto. */
  quality?: { level: 'VERMELHO' | 'AMARELO'; reason: string | null; at: string | null }
  category?: ContactCategory | 'GRUPO'
  status?: string
  /** Etiquetas que este usuário vê (padrão da empresa e as pessoais dele). */
  labels?: ChatLabel[]
  /** Fase do atendimento mais recente do contato (pré ou pós-venda). */
  stage?: StageInfo | null
}
export interface ListData {
  /** Prazos das cores de atraso de resposta (minutos desde a última mensagem do cliente). */
  responseColors?: { yellowMinutes: number; redMinutes: number; hours?: BusinessHours }
  /** Só no monitoramento: vendedores para o filtro. */
  sellers?: { id: string; name: string }[]
  total: number
  unreadConversations: number
  /** Grupos com mensagem não lida (selo da aba Grupos). */
  unreadGroups?: number
  /** Conversas aguardando o vendedor retornar. */
  waitingSeller?: number
  numbers: NumberRef[]
  items: ConvItem[]
}
interface Message {
  id: string
  fromMe: boolean
  type: 'texto' | 'imagem' | 'audio' | 'video' | 'documento' | 'figurinha' | 'localizacao' | 'contato' | 'chamada' | 'outro'
  text: string | null
  fileName: string | null
  mime: string | null
  /** Nota interna: só no CRM, o cliente não recebe. */
  internal?: boolean
  mediaStatus: 'PENDENTE' | 'OK' | 'GRANDE' | 'ERRO' | 'APAGADA' | null
  hasFile: boolean
  sentAt: string
  sentByName?: string | null
  status?: string | null
  /** Resposta (citação): o trecho da mensagem respondida e se ela era da empresa. */
  quotedText?: string | null
  quotedFromMe?: boolean | null
  /** A mensagem respondida, quando está no CRM (clicar na citação vai até ela). */
  quotedId?: string | null
  /** Reações (emoji), uma por pessoa. */
  reactions?: { emoji: string; by: 'me' | 'them'; name: string | null }[]
  /** Corrigida depois do envio e apagada para todos (o texto deixa de aparecer). */
  editedAt?: string | null
  deleted?: boolean
  /** Enviada pela empresa e ainda no prazo do WhatsApp: corrigir (15 min) e apagar para todos (2 dias). */
  canEdit?: boolean
  canDelete?: boolean
  /** Áudio transcrito (Gemini), quando alguém já pediu. */
  transcript?: string | null
  /** Menções (@) num grupo: o número que aparece no texto e o nome de quem é (quando o CRM sabe). */
  mentions?: Mention[]
}
/**
 * Pessoa mencionada (@) num grupo: o número do texto, o identificador (telefone ou @lid), o nome e o telefone quando
 * se sabe (hidden = o WhatsApp esconde o número).
 */
export interface Mention {
  id: string
  name: string | null
  jid?: string
  phone?: string | null
  hidden?: boolean
}
interface Thread {
  conversation: { id: string; name: string | null; phone: string | null; jid: string; photoId?: string | null; status: 'ABERTA' | 'ARQUIVADA'; assignedSellerId: string | null; assignedUserId?: string | null; assignedUserName?: string | null; helpers?: { id: string; name: string }[]; sectorId?: string | null; category: ContactCategory | 'GRUPO'; labels?: ChatLabel[]; noReplyNeeded?: boolean; lastInboundAt?: string | null }
  /** Contato salvo na agenda do número (ou na geral). */
  agenda?: { name: string | null; category: string; general: boolean } | null
  number: NumberRef | null
  attendance?: { split: boolean; sectors: { id: string; name: string }[]; attendants: { id: string; name: string }[] } | null
  lead: { id: string; name: string | null; email: string | null; phone: string | null } | null
  /** Pré-venda e pós-venda mais recentes do contato e o último vendedor que atendeu. */
  service?: ChatService
  /** Código e vendedor do cliente (base de leads). */
  client?: ChatClient | null
  record: { id: string; kind: 'PRE_VENDAS' | 'POS_VENDAS'; leadAt: string; saleStatus: string; adsVia: string | null; adsCampaign: string | null; adsCampaignId: string | null; entryChannel: string | null } | null
  hasMore: boolean
  messages: Message[]
  /** Finalizar atendimento: mensagem de encerramento (null = desligada) e quando/quem finalizou. */
  closeText?: string | null
  closedAt?: string | null
  closedByName?: string | null
  monitor?: boolean
}

const ALL = '__all__'
export type ContactCategory = 'CLIENTE' | 'COLEGA' | 'FORNECEDOR' | 'OUTRO'
export const CATEGORY_LABEL: Record<ContactCategory, string> = { CLIENTE: 'Cliente / lead', COLEGA: 'Colega de trabalho', FORNECEDOR: 'Fornecedor', OUTRO: 'Outro (não é venda)' }
/** Com a regra "A classificar", o contato novo fica assim até alguém marcar. */
const categoryLabel = (c: string | undefined) => (c === 'NOVO' ? 'A classificar' : c === 'GRUPO' ? 'Grupo' : (CATEGORY_LABEL[c as ContactCategory] ?? c ?? ''))
const dayKey = (iso: string) => dateShort(iso)

/** Iniciais e cor fixa por contato, como a foto vazia do WhatsApp. */
const AVATAR_COLORS = ['bg-emerald-600', 'bg-sky-600', 'bg-violet-600', 'bg-amber-600', 'bg-rose-600', 'bg-teal-600', 'bg-indigo-600', 'bg-orange-600']
export function Avatar({ name, group, className, photoId }: { name: string | null; group?: boolean; className?: string; photoId?: string | null }) {
  // Foto do WhatsApp (guardada no CRM); se não abrir, volta para as iniciais.
  const [failed, setFailed] = useState<string | null>(null)
  if (photoId && failed !== photoId) {
    return (
      <span className={cn('relative flex size-10 shrink-0 overflow-hidden rounded-full bg-muted', className)} aria-hidden>
        <img src={`/api/files/${photoId}`} alt="" loading="lazy" decoding="async" className="size-full object-cover" onError={() => setFailed(photoId)} />
      </span>
    )
  }
  const letters = (name ?? '').replace(/[^\p{L}\s]/gu, ' ').trim().split(/\s+/).filter(Boolean)
  const text = letters.length ? (letters[0]![0]! + (letters.length > 1 ? letters[letters.length - 1]![0]! : '')).toUpperCase() : ''
  const color = AVATAR_COLORS[[...(name ?? '')].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7) % AVATAR_COLORS.length]
  return (
    <span className={cn('relative flex size-10 shrink-0 items-center justify-center rounded-full text-sm font-semibold text-white', text && !group ? color : 'bg-muted text-muted-foreground', className)} aria-hidden>
      {group ? <UsersIcon className="size-4" /> : text || <UserIcon className="size-4" />}
    </span>
  )
}

/** Etiqueta do dia no meio da conversa: Hoje, Ontem ou a data. */
function dayLabel(iso: string) {
  const k = dayKey(iso)
  if (k === dateShort(new Date())) return 'Hoje'
  if (k === dateShort(new Date(Date.now() - 86_400_000))) return 'Ontem'
  return k
}

/**
 * Altura do chat até o fim da tela (como o WhatsApp Web), seja qual for a altura do topo da página: os botões podem
 * quebrar em duas linhas em telas menores.
 */
function useFillHeight<T extends HTMLElement>() {
  const ref = useRef<T | null>(null)
  const [height, setHeight] = useState<number | null>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    // Posição na página (não na tela): com a página rolada, a conta continua a mesma e o chat não passa do fim da tela.
    const update = () => setHeight(Math.max(420, Math.floor(window.innerHeight - (el.getBoundingClientRect().top + window.scrollY) - 12)))
    update()
    // Volta ao topo: o chat ocupa a tela inteira, sem precisar rolar a página.
    if (window.scrollY > 0) window.scrollTo({ top: 0 })
    window.addEventListener('resize', update)
    const ro = new ResizeObserver(update)
    if (el.parentElement) ro.observe(el.parentElement)
    return () => (window.removeEventListener('resize', update), ro.disconnect())
  })
  return [ref, height] as const
}

/** Hora se for hoje; senão, a data. */
/** Cor do atraso de resposta (verde, amarelo, vermelho): conta da última mensagem do cliente até o atendente marcar "Não precisa responder". */
const WAIT_COLOR = {
  verde: { dot: 'bg-[#16a34a]', text: 'text-[#15803d] dark:text-[#4ade80]', label: 'dentro do prazo' },
  amarelo: { dot: 'bg-[#eab308]', text: 'text-[#a16207] dark:text-[#facc15]', label: 'atenção' },
  vermelho: { dot: 'bg-[#dc2626]', text: 'text-[#b91c1c] dark:text-[#f87171]', label: 'atrasada' },
} as const
function waitColor(c: { noReplyNeeded?: boolean; lastInboundAt?: string | null; status?: string }, r: ListData['responseColors']) {
  if (!r || c.noReplyNeeded || !c.lastInboundAt || c.status === 'ARQUIVADA') return null
  // Só o horário comercial conta (almoço, noite e dias fechados ficam de fora).
  const min = waitingMinutes(r.hours, c.lastInboundAt)
  const k = min < r.yellowMinutes ? 'verde' : min < r.redMinutes ? 'amarelo' : 'vermelho'
  return { ...WAIT_COLOR[k], min }
}
const waitText = (m: number) => (m < 60 ? `${m} min` : m < 1440 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${Math.floor(m / 1440)} dia(s)`)

/** Tracinhos do WhatsApp nas mensagens enviadas: enviada, entregue, lida (azul) ou com erro. */
function Receipt({ status }: { status?: string | null }) {
  if (status === 'LIDA') return <CheckCheckIcon className="ml-1 inline size-3.5 text-sky-600 dark:text-sky-400" aria-label="Lida" />
  if (status === 'ENTREGUE') return <CheckCheckIcon className="ml-1 inline size-3.5" aria-label="Entregue" />
  if (status === 'ERRO') return <AlertCircleIcon className="ml-1 inline size-3.5 text-destructive" aria-label="Não enviada" />
  if (status === 'ENVIADA') return <CheckIcon className="ml-1 inline size-3.5" aria-label="Enviada" />
  return null
}

/** Aba Grupos: os grupos de cada número juntos, na ordem dos números; dentro do número, o mais recente primeiro. */
function byNumber(items: ConvItem[], numbers: NumberRef[]) {
  const order = new Map(numbers.map((n, i) => [n.id, i]))
  return [...items].sort((a, b) => (order.get(a.numberId) ?? 99) - (order.get(b.numberId) ?? 99))
}

function when(iso: string | null) {
  if (!iso) return ''
  return dayKey(iso) === dateShort(new Date()) ? time(iso) : dateShort(iso).slice(0, 5)
}

/** Telas novas: painel do cliente, pré-venda rápida e "/" nas respostas; no layout Moderno, também as cores de espera. */
function useScreens() {
  const { me } = useAuth()
  const novo = me?.screens === 'NOVO'
  return { novo, colors: novo }
}

/** Monitoramento (ler as conversas da equipe sem responder e sem marcar como lidas): a mídia usa a mesma regra. */
const MonitorContext = createContext(false)
/** Fotos da conversa aberta (da mais antiga para a mais nova), para passar de uma para outra no visualizador. */
const GalleryContext = createContext<{ id: string; alt: string }[]>([])
/** Número de WhatsApp da conversa aberta: telefone clicado na mensagem abre a conversa por ele. */
const ThreadNumberContext = createContext<string | null>(null)
/** Conversa aberta (o grupo da menção clicada). */
const ThreadIdContext = createContext<string | null>(null)

export function ChatPage() {
  const { can } = useAuth()
  // Quem só tem "Monitorar conversas" entra direto no monitoramento.
  if (!can('chat') && can('monitoramento')) return <Chat onlyMonitor />
  return (
    <RequirePermission module="chat">
      <Chat />
    </RequirePermission>
  )
}

function Chat({ onlyMonitor = false }: { onlyMonitor?: boolean }) {
  const [params, setParams] = useSearchParams()
  const openId = params.get('conversa')
  const monitor = onlyMonitor || params.get('monitorar') === '1'
  const toCall = !monitor && params.get('aba') === 'chamar'
  // Grupos ficam numa aba própria: não entram em pré-venda, avisos nem cores de espera.
  const groups = params.get('aba') === 'grupos'
  // Pré-venda repassada ao vendedor e ainda sem retorno: aba própria, separada das conversas.
  const waitingSeller = !monitor && params.get('aba') === 'vendedor'
  const [sellerId, setSellerId] = useState<string | null>(null)
  const [awaiting, setAwaiting] = useState(false)
  const [queue, setQueue] = useState(false)
  const [numberId, setNumberId] = useState<string | null>(null)
  const [unread, setUnread] = useState(() => params.get('naoLidas') === '1')
  const [archived, setArchived] = useState(false)
  const [category, setCategory] = useState<ContactCategory | null>(null)
  const [labelId, setLabelId] = useState<string | null>(null)
  // Monitorar e Minhas conversas usam números diferentes: ao trocar de modo, o filtro de número e de vendedor recomeça
  // (antes ficava o número do monitoramento, em branco no campo, e a lista continuava filtrada por ele).
  const [modeKey, setModeKey] = useState(monitor)
  if (modeKey !== monitor) {
    setModeKey(monitor)
    setNumberId(null)
    setSellerId(null)
    setAwaiting(false)
  }
  const labels = useLabels()
  // Monitorar: tudo (permissão) ou a equipe de quem é gestor (Configurações › Setores e equipes).
  const monitorAccess = useQuery({ queryKey: ['chat-monitoramento'], queryFn: () => api.get<{ scope: 'TODOS' | 'NUMEROS' | 'PESSOAS' | 'EQUIPE' | null }>('/chat/monitoramento'), staleTime: 5 * 60_000 })
  const canWatch = !!monitorAccess.data?.scope
  const [starting, setStarting] = useState(false)
  const { can } = useAuth()
  const qc = useQueryClient()
  const confirm = useConfirm()
  const { novo, colors } = useScreens()
  // Finalizar vários: escolher conversas na lista e encerrar todas de uma vez, sem a mensagem de encerramento.
  const [picked, setPicked] = useState<Set<string> | null>(null)
  const [finishing, setFinishing] = useState(false)
  const canPick = !monitor && !archived && can('chat', 'create')
  const picking = canPick && !!picked
  const [fill, fillHeight] = useFillHeight<HTMLDivElement>()
  const [search, setSearch] = useState('')
  const [q, setQ] = useState('')
  useEffect(() => {
    const t = setTimeout(() => setQ(search.trim()), 300)
    return () => clearTimeout(t)
  }, [search])
  const qs = new URLSearchParams({ ...(numberId ? { numero: numberId } : {}), ...(unread ? { naoLidas: 'true' } : {}), ...(archived ? { arquivadas: 'true' } : {}), ...(groups ? { tipo: 'GRUPO' } : category ? { tipo: category } : {}), ...(waitingSeller ? { aguardandoVendedor: 'true' } : {}), ...(q ? { busca: q } : {}), ...(monitor ? { monitorar: 'true' } : {}), ...(monitor && sellerId ? { vendedor: sellerId } : {}), ...(monitor && awaiting ? { aguardando: 'true' } : {}), ...(queue ? { fila: 'true' } : {}), ...(labelId ? { etiqueta: labelId } : {}) }).toString()
  const list = useQuery({ queryKey: ['chat-conversas', qs], queryFn: () => api.get<ListData>(`/chat/conversas?${qs}`), refetchInterval: 5000, placeholderData: keepPreviousData })
  const numbers = useMemo(() => new Map((list.data?.numbers ?? []).map((n) => [n.id, n])), [list.data?.numbers])
  // Número escolhido que não está mais na lista (ex.: veio de outro modo): volta para Todos os números.
  if (numberId && list.data && !list.isPlaceholderData && !numbers.has(numberId)) setNumberId(null)
  const open = (id: string | null) => setParams((p) => {
    const n = new URLSearchParams(p)
    if (id) n.set('conversa', id)
    else n.delete('conversa')
    return n
  })
  const setTab = (tab: 'conversas' | 'chamar' | 'grupos' | 'vendedor', conversa?: string) => setParams((p) => {
    const n = new URLSearchParams(p)
    n.delete('conversa')
    if (tab !== 'conversas') n.set('aba', tab)
    else n.delete('aba')
    if (conversa) n.set('conversa', conversa)
    return n
  })
  const setMonitor = (on: boolean) => setParams((p) => {
    const n = new URLSearchParams(p)
    n.delete('conversa')
    if (on) n.set('monitorar', '1')
    else n.delete('monitorar')
    return n
  })
  const togglePick = (id: string) =>
    setPicked((cur) => {
      const n = new Set(cur)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })
  const finishPicked = async () => {
    if (!picked?.size) return
    const n = picked.size
    const ok = await confirm({
      title: `Finalizar ${n} ${n === 1 ? 'atendimento' : 'atendimentos'}?`,
      description: 'As conversas saem do atendente e da fila e vão para as arquivadas. Nenhuma mensagem é enviada aos contatos. Se o cliente chamar de novo, é um atendimento novo.',
      confirmLabel: `Finalizar ${n}`,
      destructive: false,
    })
    if (!ok) return
    setFinishing(true)
    try {
      const r = await api.post<{ done: number; failed: { id: string; error: string }[] }>('/chat/conversas/finalizar-varias', { ids: [...picked] })
      if (r.failed.length) toast.warning(`${r.done} finalizado(s). ${r.failed.length} não: ${r.failed[0]!.error}`)
      else toast.success(`${r.done} ${r.done === 1 ? 'atendimento finalizado' : 'atendimentos finalizados'}, sem mensagem de encerramento.`)
      if (openId && picked.has(openId)) open(null)
      setPicked(null)
      void qc.invalidateQueries({ queryKey: ['chat-conversas'] })
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setFinishing(false)
    }
  }
  return (
    <div>
      <PageHeader
        compact
        title={monitor ? 'Conversas da equipe' : 'Chat WhatsApp'}
        description={monitor ? `${monitorAccess.data?.scope === 'EQUIPE' ? 'Conversas da sua equipe e dos setores que você gerencia' : monitorAccess.data?.scope === 'NUMEROS' ? 'Conversas dos números liberados para você' : monitorAccess.data?.scope === 'PESSOAS' ? 'Conversas das pessoas que você monitora' : 'Conversas de todos os números e vendedores'}, só para leitura. Abrir aqui não marca como lida: quem atende continua vendo as mensagens novas.` : undefined}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {/* Quem vê: controle segmentado neutro, para não confundir com as abas (pílulas na cor da marca) logo abaixo. */}
            {!onlyMonitor && canWatch && (
              <div role="group" aria-label="De quem são as conversas" className="inline-flex rounded-lg bg-muted p-0.5">
                {([
                  ['minhas', 'Minhas conversas', false],
                  ['equipe', 'Equipe', true],
                ] as const).map(([v, label, equipe]) => (
                  <button
                    key={v}
                    type="button"
                    aria-pressed={monitor === equipe}
                    onClick={() => setMonitor(equipe)}
                    className={cn(
                      'inline-flex min-h-8 items-center gap-1.5 rounded-md px-3 text-sm font-medium text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 pointer-coarse:min-h-11 [&_svg]:size-4',
                      monitor === equipe && 'bg-card text-foreground shadow-sm',
                    )}
                  >
                    {equipe && <UsersIcon aria-hidden />}
                    {label}
                  </button>
                ))}
              </div>
            )}
            {!monitor && <AlertSettings />}
            {!monitor && can('chat', 'create') && (
              <Button className="hidden sm:inline-flex" onClick={() => setStarting(true)}>
                <MessageSquarePlusIcon /> Nova conversa
              </Button>
            )}
          </div>
        }
      />
      {/* Abas da lista: linha própria, que rola para o lado em tela estreita (no celular a página não passa da largura). */}
      <div className="mb-3 -mx-1 overflow-x-auto px-1 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <ToggleGroup type="single" variant="outline" size="sm" className="w-max" value={toCall ? 'chamar' : groups ? 'grupos' : waitingSeller ? 'vendedor' : 'conversas'} onValueChange={(v) => v && setTab(v as 'conversas' | 'chamar' | 'grupos' | 'vendedor')} aria-label="Aba">
          <ToggleGroupItem value="conversas" className="px-3 pointer-coarse:min-h-11">
            Conversas
          </ToggleGroupItem>
          {!monitor && (
            <ToggleGroupItem value="vendedor" className="px-3 pointer-coarse:min-h-11" title="Pré-venda repassada ao vendedor, esperando ele retornar. Sai daqui quando o vendedor retorna ou a venda fecha.">
              <HourglassIcon /> Aguardando vendedor
              {!!list.data?.waitingSeller && !waitingSeller && <Badge variant="secondary" className="h-5 px-1.5 tabular-nums">{list.data.waitingSeller}</Badge>}
            </ToggleGroupItem>
          )}
          <ToggleGroupItem value="grupos" className="px-3 pointer-coarse:min-h-11" title="Grupos do WhatsApp: ficam separados e não entram no controle de pré-vendas">
            <UsersIcon /> Grupos
            {!!list.data?.unreadGroups && !groups && <Badge className="h-5 px-1.5 tabular-nums">{list.data.unreadGroups}</Badge>}
          </ToggleGroupItem>
          {!monitor && can('leads') && can('chat', 'create') && (
            <ToggleGroupItem value="chamar" className="px-3 pointer-coarse:min-h-11" title="Leads com telefone que preencheram formulário ou compraram e ainda não conversaram no WhatsApp">
              <PhoneOutgoingIcon /> Leads para chamar
            </ToggleGroupItem>
          )}
        </ToggleGroup>
      </div>
      {/* Celular: "Nova conversa" como botão flutuante (some com a conversa aberta, para não cobrir o campo de mensagem). */}
      {!monitor && can('chat', 'create') && !openId && !starting && (
        <Button
          className="fixed right-4 bottom-[calc(1.25rem+env(safe-area-inset-bottom))] z-30 h-13 rounded-2xl px-5 text-[0.9375rem] font-bold shadow-lg sm:hidden"
          onClick={() => setStarting(true)}
        >
          <MessageSquarePlusIcon /> Nova conversa
        </Button>
      )}
      {starting && <StartDialog onClose={() => setStarting(false)} onStarted={(cid) => (setStarting(false), open(cid))} />}
      {toCall && <ToCallPanel onStarted={(cid) => setTab('conversas', cid)} />}
      {!toCall && list.isLoading && <TableSkeleton rows={6} />}
      {!toCall && list.error && <ErrorState error={list.error} onRetry={() => list.refetch()} />}
      {!toCall && list.data && (
        <Card ref={fill} style={fillHeight ? { height: fillHeight } : undefined} className={cn('grid h-[calc(100dvh-13rem)] min-h-[28rem] grid-cols-1 gap-0 overflow-hidden p-0 md:grid-cols-[20rem_minmax(0,1fr)]', novo && openId && 'xl:grid-cols-[20rem_minmax(0,1fr)_19rem]')}>
          <div className={cn('flex min-h-0 flex-col border-r', openId && 'hidden md:flex')}>
            <div className="space-y-2 border-b p-3">
              <div className="relative">
                <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input className="pl-8" placeholder="Nome, telefone ou mensagem" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Buscar conversa" />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <Select value={numberId ?? ALL} onValueChange={(v) => setNumberId(v === ALL ? null : v)}>
                  <SelectTrigger size="sm" className="w-full min-w-0" aria-label="Número">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL}>Todos os números</SelectItem>
                    {list.data.numbers.map((n) => (
                      <SelectItem key={n.id} value={n.id}>
                        <span className="flex w-full items-center gap-2">
                          {n.name}
                          {!!n.unread && n.id !== numberId && (
                            <span className="ml-auto rounded-full bg-[color:var(--brand)] px-1.5 text-[10px] font-semibold text-white" aria-label={`${n.unread} conversa(s) não lida(s)`}>
                              {n.unread}
                            </span>
                          )}
                        </span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {!groups && <Select value={category ?? ALL} onValueChange={(v) => setCategory(v === ALL ? null : (v as ContactCategory))}>
                  <SelectTrigger size="sm" className="w-full min-w-0" aria-label="Filtrar por tipo de contato">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL}>Todos os contatos</SelectItem>
                    {(Object.keys(CATEGORY_LABEL) as ContactCategory[]).map((c) => (
                      <SelectItem key={c} value={c}>
                        {CATEGORY_LABEL[c]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>}
                {(labels.data ?? []).length > 0 && (
                  <Select value={labelId ?? ALL} onValueChange={(v) => setLabelId(v === ALL ? null : v)}>
                    <SelectTrigger size="sm" className="w-full min-w-0" aria-label="Filtrar por etiqueta">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={ALL}>Todas as etiquetas</SelectItem>
                      {labels.data!.map((l) => (
                        <SelectItem key={l.id} value={l.id}>
                          {l.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
                {monitor && (
                  <Select value={sellerId ?? ALL} onValueChange={(v) => setSellerId(v === ALL ? null : v)}>
                    <SelectTrigger size="sm" className="w-full min-w-0" aria-label="Vendedor">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={ALL}>Todos os vendedores</SelectItem>
                      {(list.data.sellers ?? []).map((s) => (
                        <SelectItem key={s.id} value={s.id}>
                          {s.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                {monitor && (
                  <label className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground" title="A última mensagem é do contato">
                    <Switch checked={awaiting} onCheckedChange={setAwaiting} aria-label="Só aguardando resposta" /> Aguardando resposta
                  </label>
                )}
                {list.data.numbers.some((n) => n.splitAttendance) && (
                  <label className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground" title="Clientes ainda sem atendente, nos números com atendimento dividido">
                    <Switch checked={queue} onCheckedChange={setQueue} aria-label="Só a fila" /> Fila
                  </label>
                )}
                <label className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
                  <Switch checked={archived} onCheckedChange={(v) => (setArchived(v), setPicked(null))} aria-label="Ver arquivadas" /> Arquivadas
                </label>
                <label className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
                  <Switch checked={unread} onCheckedChange={setUnread} aria-label="Só não lidas" /> Não lidas
                  {list.data.unreadConversations > 0 && <Badge className="h-5 px-1.5 tabular-nums">{list.data.unreadConversations}</Badge>}
                </label>
                {canPick && !picked && list.data.items.length > 0 && (
                  <Button size="sm" variant="ghost" className="ml-auto h-6 px-1.5 text-xs" onClick={() => setPicked(new Set())} title="Escolher várias conversas para finalizar de uma vez, sem mensagem de encerramento">
                    <ListChecksIcon /> Selecionar
                  </Button>
                )}
              </div>
            </div>
            {picking && (
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b bg-muted/50 px-3 py-2 text-xs">
                <span className="font-medium">
                  {picked!.size} {picked!.size === 1 ? 'selecionada' : 'selecionadas'}
                </span>
                <button type="button" className="text-muted-foreground underline-offset-2 hover:underline" onClick={() => setPicked(picked!.size === list.data.items.length ? new Set() : new Set(list.data.items.map((c) => c.id)))}>
                  {picked!.size === list.data.items.length ? 'Limpar' : 'Todas da lista'}
                </button>
                <span className="ml-auto flex gap-1">
                  <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => setPicked(null)}>
                    Cancelar
                  </Button>
                  <Button size="sm" className="h-7 px-2 text-xs" disabled={!picked!.size || finishing} onClick={finishPicked}>
                    {finishing ? <Loader2Icon className="animate-spin" /> : <CircleCheckBigIcon />} Finalizar sem mensagem
                  </Button>
                </span>
              </div>
            )}
            <ul className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
              {list.data.items.length === 0 && waitingSeller && !q && <li className="p-6 text-center text-sm text-muted-foreground">Nenhuma conversa aguardando vendedor. Quando a pré-venda for marcada como repassada ao vendedor, a conversa vem para cá até ele retornar.</li>}
              {list.data.items.length === 0 && groups && !q && <li className="p-6 text-center text-sm text-muted-foreground">Nenhum grupo ainda. As mensagens dos grupos do WhatsApp aparecem aqui, separadas das conversas com clientes.</li>}
              {list.data.items.length === 0 && !(groups && !q) && !(waitingSeller && !q) && <li className="p-6 text-center text-sm text-muted-foreground">Nenhuma conversa{archived ? ' arquivada' : ''}{q || unread || numberId || category || labelId || sellerId || awaiting || queue ? ' com esses filtros' : archived ? '' : ' ainda'}.</li>}
              {(groups ? byNumber(list.data.items, list.data.numbers) : list.data.items).map((c, i, arr) => {
                const wc = c.category === 'CLIENTE' || !c.category ? waitColor(c, list.data.responseColors) : null
                // Aba Grupos: cada grupo aparece debaixo do número que o recebeu (o mesmo grupo em dois números são duas conversas).
                const numberHead = groups && (i === 0 || arr[i - 1]!.numberId !== c.numberId)
                return (
                <li key={c.id}>
                  {numberHead && (
                    <p className="flex items-center gap-1.5 border-b bg-muted/60 px-3 py-1.5 text-xs font-semibold text-muted-foreground">
                      <SmartphoneIcon className="size-3.5" /> {numbers.get(c.numberId)?.name ?? 'Número'}
                      {numbers.get(c.numberId)?.phone && <span className="font-normal">· {formatPhone(numbers.get(c.numberId)!.phone)}</span>}
                    </p>
                  )}
                  <button
                    type="button"
                    onClick={() => (picking ? togglePick(c.id) : open(c.id))}
                    aria-pressed={picking ? picked!.has(c.id) : undefined}
                    className={cn(
                      'flex w-full items-start gap-3 border-b px-3 py-2.5 text-left hover:bg-muted/50',
                      c.quality?.level === 'VERMELHO' && 'border-l-4 border-l-red-500',
                      c.quality?.level === 'AMARELO' && 'border-l-4 border-l-amber-400',
                      openId === c.id && !picking && 'bg-[#f0f2f5] dark:bg-[#2a3942]',
                      picking && picked!.has(c.id) && 'bg-primary/5',
                      colors && openId !== c.id && wc?.label === 'atrasada' && 'bg-orange-50 dark:bg-orange-500/10',
                      colors && openId !== c.id && wc?.label === 'atenção' && 'bg-amber-50/70 dark:bg-amber-500/5',
                    )}
                  >
                    <span className="relative mt-0.5 shrink-0">
                      {picking ? (
                        <span className={cn('flex size-10 items-center justify-center rounded-full border-2', picked!.has(c.id) ? 'border-primary bg-primary text-primary-foreground' : 'border-muted-foreground/40')} aria-hidden>
                          <CheckIcon className={cn('size-5', !picked!.has(c.id) && 'invisible')} />
                        </span>
                      ) : (
                        <Avatar name={c.name} group={c.category === 'GRUPO'} photoId={c.photoId} />
                      )}
                      {wc && !picking && <span className={cn('absolute -right-0.5 -bottom-0.5 size-3 rounded-full ring-2 ring-background', wc.dot)} aria-label={`Sem resposta há ${waitText(wc.min)} (${wc.label})`} />}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-baseline justify-between gap-2">
                        <span className={cn('truncate text-sm', c.unread > 0 && 'font-semibold')}>{c.name || formatPhone(c.phone) || 'Contato'}</span>
                        <span className={cn('shrink-0 text-xs tabular-nums', wc ? `font-medium ${wc.text}` : c.unread > 0 ? 'font-medium text-foreground' : 'text-muted-foreground')} title={wc ? `Cliente esperando resposta há ${waitText(wc.min)}` : undefined}>
                          {wc ? `há ${waitText(wc.min)}` : when(c.lastMessageAt)}
                        </span>
                      </span>
                      <span className="flex items-center justify-between gap-2">
                        <span className="truncate text-xs text-muted-foreground">
                          {c.lastFromMe && <CheckIcon className="mr-0.5 inline size-3" aria-label="Enviada pela empresa" />}
                          {c.lastPreview}
                        </span>
                        {c.quality && (
                          <span className={cn('inline-flex shrink-0 items-center gap-0.5 rounded px-1 text-xs font-medium', c.quality.level === 'VERMELHO' ? 'bg-red-100 text-red-700 dark:bg-red-500/20 dark:text-red-300' : 'bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300')} title={`Qualidade do atendimento: ${c.quality.reason ?? ''}`}>
                            <AlertTriangleIcon className="size-3" /> Atenção
                          </span>
                        )}
                        {c.noteUnread && !monitor && (
                          <span className="inline-flex shrink-0 items-center gap-0.5 rounded bg-amber-100 px-1 text-xs font-medium text-amber-800 dark:bg-amber-500/20 dark:text-amber-300" title="Nota interna nova da gestão">
                            <StickyNoteIcon className="size-3" /> Nota
                          </span>
                        )}
                        {c.unread > 0 && <Badge className={cn('h-5 min-w-5 shrink-0 justify-center rounded-full px-1.5 tabular-nums', 'bg-[#25d366] text-white')} aria-label={`${c.unread} não lidas`}>{c.unread}</Badge>}
                      </span>
                      {((c.labels ?? []).length > 0 || c.stage) && (
                        <span className="mt-1 flex flex-wrap gap-1">
                          {c.stage && (!c.category || c.category === 'CLIENTE') && <StageBadge stage={c.stage} />}
                          {c.labels!.map((l) => (
                            <LabelChip key={l.id} label={l} />
                          ))}
                        </span>
                      )}
                      {(list.data.numbers.length > 1 || (c.category && c.category !== 'CLIENTE') || monitor || numbers.get(c.numberId)?.splitAttendance) && (
                        <span className="block truncate text-xs text-muted-foreground">
                          {[
                            numbers.get(c.numberId)?.splitAttendance && (!c.category || c.category === 'CLIENTE') ? (c.assignedUserName ? `com ${c.assignedUserName}` : 'Na fila') : null,
                            monitor && !numbers.get(c.numberId)?.splitAttendance ? c.attendant || 'sem vendedor' : null, list.data.numbers.length > 1 ? numbers.get(c.numberId)?.name : null, c.category && c.category !== 'CLIENTE' ? categoryLabel(c.category) : null].filter(Boolean).join(' · ')}
                        </span>
                      )}
                    </span>
                  </button>
                </li>
                )
              })}
            </ul>
          </div>
          <div className={cn('min-h-0', !openId && 'hidden md:block')}>
            {openId ? <ThreadView id={openId} onBack={() => open(null)} monitor={monitor} /> : (
              <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center text-sm text-muted-foreground">
                <MessageCircleIcon className="size-8" />
                Escolha uma conversa.
              </div>
            )}
          </div>
          {novo && openId && (
            <div className="hidden min-h-0 xl:block">
              <ClientPanel id={openId} monitor={monitor} />
            </div>
          )}
        </Card>
      )}
      <p className="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground">
        <InfoIcon className="size-3.5 shrink-0" /> As conversas dos números da empresa podem ser acompanhadas pela gestão comercial, conforme a política interna de uso do WhatsApp.
      </p>
    </div>
  )
}

/**
 * Conversa aberta. `compact` (app no celular): topo como o do WhatsApp (voltar, foto, nome e ⋮) e os botões da
 * conversa num menu que sobe de baixo.
 */
export function ThreadView({ id, onBack, monitor = false, compact = false }: { id: string; onBack?: () => void; monitor?: boolean; compact?: boolean }) {
  const { can } = useAuth()
  const [optionsOpen, setOptionsOpen] = useState(false)
  const mq = monitor ? 'monitorar=true' : ''
  const q = useQuery({ queryKey: ['chat-conversa', id, monitor], queryFn: () => api.get<Thread>(`/chat/conversas/${id}${mq ? `?${mq}` : ''}`), refetchInterval: 4000 })
  const { novo, colors } = useScreens()
  const options = useOptions()
  const alerts = useChatAlerts().data
  const [older, setOlder] = useState<Message[]>([])
  const [loadingOlder, setLoadingOlder] = useState(false)
  /** Encaminhar: as mensagens escolhidas (modo de seleção) e a janela de destinos. */
  const [selecting, setSelecting] = useState<string[] | null>(null)
  const [forwarding, setForwarding] = useState(false)
  /** Responder: a mensagem citada na próxima mensagem enviada. */
  const [replyTo, setReplyTo] = useState<Message | null>(null)
  /** Arrastar e soltar arquivo do computador na conversa: o arquivo solto e o aviso enquanto arrasta. */
  const [dropped, setDropped] = useState<File[] | null>(null)
  const [dragging, setDragging] = useState(false)
  const dragDepth = useRef(0)
  const end = useRef<HTMLDivElement>(null)
  const lastId = q.data?.messages.at(-1)?.id
  useEffect(() => {
    setOlder([])
    setSelecting(null)
    setReplyTo(null)
  }, [id])
  // Desce para a última mensagem quando chega uma nova.
  // Bloco com chaves: em navegadores novos scrollIntoView devolve uma Promise, e o efeito não pode devolver nada.
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' })
  }, [lastId])
  if (q.isLoading) return <div className="p-4"><TableSkeleton rows={5} /></div>
  if (q.error) return <div className="p-4"><ErrorState error={q.error} onRetry={() => q.refetch()} /></div>
  const d = q.data!
  const messages = [...older, ...d.messages]
  const gallery = messages.filter((m) => (m.type === 'imagem' || imageDocument(m)) && m.hasFile && !m.deleted).map((m) => ({ id: m.id, alt: m.text ?? m.fileName ?? 'Foto' }))
  const loadOlder = async () => {
    if (!messages[0]) return
    setLoadingOlder(true)
    try {
      const r = await api.get<Thread>(`/chat/conversas/${id}?antes=${encodeURIComponent(messages[0].sentAt)}${mq ? `&${mq}` : ''}`)
      setOlder((o) => [...r.messages, ...o])
    } finally {
      setLoadingOlder(false)
    }
  }
  const title = d.conversation.name || formatPhone(d.conversation.phone) || 'Contato'
  // Encaminhar: texto, localização, contato e arquivos que estão guardados no CRM.
  const canForward = (m: Message) => !monitor && can('chat', 'create') && !m.deleted && (['texto', 'localizacao', 'contato'].includes(m.type) ? !!m.text : ['imagem', 'video', 'audio', 'documento', 'figurinha'].includes(m.type) && m.hasFile)
  // Reagir e responder: qualquer mensagem da conversa, menos aviso de ligação.
  const canAct = (m: Message) => !monitor && can('chat', 'create') && m.type !== 'chamada' && !m.deleted
  const toggleSelect = (mid: string) => setSelecting((s) => (!s ? [mid] : s.includes(mid) ? s.filter((x) => x !== mid) : s.length >= 20 ? (toast.error('No máximo 20 mensagens por vez.'), s) : [...s, mid]))
  // Botões da conversa: na barra do topo (computador) ou no menu ⋮ (app no celular).
  const actions = (
    <>
      {d.conversation.category === 'CLIENTE' && <ServiceButtons service={d.service} contact={{ name: d.lead?.name ?? d.conversation.name, phone: d.conversation.phone, email: d.lead?.email }} prefill={novo ? () => quickPrefill({ name: d.lead?.name ?? d.conversation.name, phone: d.conversation.phone, email: d.lead?.email }, messages, options.data) : undefined} />}
      {!monitor && <LabelPicker conversationId={d.conversation.id} value={d.conversation.labels ?? []} />}
      {d.conversation.category === 'CLIENTE' && <FleetButton conversationId={d.conversation.id} readOnly={monitor} />}
      {!monitor && d.conversation.category === 'CLIENTE' && <WarrantyButton conversationId={d.conversation.id} />}
      {!monitor && can('chat', 'edit') && d.conversation.category === 'CLIENTE' && <ClientButton conversationId={d.conversation.id} client={d.client} lastSeller={d.service?.lastSeller?.name} />}
      {can('monitoramento', 'create') && <NoteButton conversationId={d.conversation.id} monitor={monitor} />}
      {!monitor && can('chat', 'create') && d.conversation.jid.endsWith('@lid') && !d.conversation.phone && <MergeButton conversationId={d.conversation.id} />}
      {d.conversation.phone && (
        <Button asChild size="sm" variant="outline" title="Ligar (pelo telefone; a ligação pelo WhatsApp é atendida no celular)" aria-label="Ligar">
          <a href={`tel:${d.conversation.phone}`}>
            <PhoneIcon /> <span className="hidden @4xl/head:inline">Ligar</span>
          </a>
        </Button>
      )}
      {d.lead && !compact && (
        <Button asChild size="sm" variant="outline" title="Abrir a ficha do lead" aria-label="Lead">
          <Link to={`/leads/${d.lead.id}`}>
            <UserIcon /> <span className="hidden @4xl/head:inline">Lead</span>
          </Link>
        </Button>
      )}
      {!compact && <span className="hidden h-5 w-px bg-border @2xl/head:block" />}
      {!monitor && d.attendance && <AttendantPicker thread={d} />}
      {!monitor && d.attendance && <HelpersPicker thread={d} />}
      {!monitor && d.conversation.category !== 'GRUPO' && d.conversation.phone && <SaveContactButton thread={d} />}
      {!monitor && can('chat', 'create') && d.conversation.category === 'CLIENTE' && d.conversation.status === 'ABERTA' && <FinishButton thread={d} />}
      {!monitor && onBack && <MarkUnreadButton id={id} onDone={onBack} />}
      {!monitor && <ConversationActions thread={d} />}
    </>
  )
  return (
    <MonitorContext.Provider value={monitor}>
    <ThreadNumberContext.Provider value={d.number?.id ?? null}>
    <ThreadIdContext.Provider value={d.conversation.category === 'GRUPO' ? d.conversation.id : null}>
    <div
      className="relative flex h-full min-h-0 flex-col"
      onDragEnter={(e) => {
        if (monitor || !can('chat', 'create') || !e.dataTransfer.types.includes('Files')) return
        dragDepth.current++
        setDragging(true)
      }}
      onDragOver={(e) => e.dataTransfer.types.includes('Files') && !monitor && e.preventDefault()}
      onDragLeave={() => {
        dragDepth.current = Math.max(0, dragDepth.current - 1)
        if (!dragDepth.current) setDragging(false)
      }}
      onDrop={(e) => {
        dragDepth.current = 0
        setDragging(false)
        if (monitor || !can('chat', 'create') || !e.dataTransfer.files.length) return
        e.preventDefault()
        setDropped([...e.dataTransfer.files])
      }}
    >
      {dragging && (
        <div className="pointer-events-none absolute inset-2 z-30 flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-[#25d366] bg-white/85 text-center dark:bg-[#111b21]/85">
          <PaperclipIcon className="size-8 text-[#25d366]" />
          <p className="font-medium">Solte para anexar</p>
          <p className="text-xs text-muted-foreground">Foto, vídeo, PDF, planilha… até 64 MB. Você confere antes de enviar.</p>
        </div>
      )}
      {compact ? (
        <div className="flex items-center gap-1.5 border-b bg-[#f0f2f5] px-1.5 pb-1.5 pt-[max(0.375rem,env(safe-area-inset-top))] dark:bg-[#202c33]">
          {onBack && (
            <Button size="icon" variant="ghost" className="size-10 shrink-0" onClick={onBack} aria-label="Voltar para as conversas">
              <ArrowLeftIcon className="size-5" />
            </Button>
          )}
          <Avatar name={d.conversation.name ?? d.lead?.name ?? null} group={d.conversation.category === 'GRUPO'} photoId={d.conversation.photoId} />
          <button type="button" className="min-w-0 flex-1 px-1 text-left" onClick={() => setOptionsOpen(true)}>
            <span className="block truncate font-medium leading-tight">{title}</span>
            <span className="block truncate text-xs text-muted-foreground">{d.conversation.assignedUserName ? `com ${d.conversation.assignedUserName}` : (d.number?.name ?? formatPhone(d.conversation.phone))}</span>
          </button>
          {!monitor && d.conversation.phone && d.conversation.category !== 'GRUPO' && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="icon" variant="ghost" className="size-10 shrink-0" aria-label="Ligar">
                  <PhoneIcon className="size-5" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-64">
                <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">Ligar para {formatPhone(d.conversation.phone)}</DropdownMenuLabel>
                <DropdownMenuItem asChild className="min-h-11">
                  {/* Abre a conversa no app do WhatsApp do celular: lá, o botão de ligação faz a chamada. */}
                  <a href={`https://wa.me/${d.conversation.phone.replace(/\D/g, '')}`} target="_blank" rel="noreferrer">
                    <MessageCircleIcon /> Ligar pelo WhatsApp
                  </a>
                </DropdownMenuItem>
                <DropdownMenuItem asChild className="min-h-11">
                  <a href={`tel:+${d.conversation.phone.replace(/\D/g, '')}`}>
                    <PhoneOutgoingIcon /> Ligar pelo telefone
                  </a>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          <Button size="icon" variant="ghost" className="size-10 shrink-0" onClick={() => setOptionsOpen(true)} aria-label="Opções da conversa">
            <EllipsisVerticalIcon className="size-5" />
          </Button>
        </div>
      ) : (
      <div className={cn('@container/head space-y-2 border-b bg-[#f0f2f5] px-3 py-2 dark:bg-[#202c33]')}>
        <div className="flex items-start gap-2">
          {onBack && (
            <Button size="icon" variant="ghost" className="size-8 shrink-0 md:hidden" onClick={onBack} aria-label="Voltar para a lista">
              <ArrowLeftIcon />
            </Button>
          )}
          <Avatar name={d.conversation.name ?? d.lead?.name ?? null} group={d.conversation.category === 'GRUPO'} photoId={d.conversation.photoId} />
          <div className="min-w-0 flex-1">
            <p className="truncate font-medium">{title}</p>
            <p className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
              {d.conversation.phone && <span className="whitespace-nowrap">{formatPhone(d.conversation.phone)}</span>}
              <FilialBadge phone={d.conversation.category === 'GRUPO' ? null : d.conversation.phone} />
              {d.number && (
                <span className="inline-flex items-center gap-1 whitespace-nowrap">
                  <SmartphoneIcon className="size-3" /> {d.number.name}
                </span>
              )}
              <LastSeller service={d.service} />
              <ClientInfo client={d.client} />
              {d.conversation.category === 'CLIENTE' && <FleetInfo conversationId={d.conversation.id} />}
              {d.record?.adsVia && (
                <span className="inline-flex items-center gap-1 whitespace-nowrap text-sky-700 dark:text-sky-300">
                  <MegaphoneIcon className="size-3" /> Google Ads{d.record.adsCampaign ? ` · ${d.record.adsCampaign}` : d.record.adsCampaignId ? ` · campanha nº ${d.record.adsCampaignId}` : ''}
                </span>
              )}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">{actions}</div>
      </div>
      )}
      {!monitor && can('chat', 'create') && d.conversation.jid.endsWith('@lid') && !d.conversation.phone && <MergeSuggestion conversationId={d.conversation.id} />}
      {compact && (
        <Sheet open={optionsOpen} onOpenChange={setOptionsOpen}>
          <SheetContent side="bottom" className="max-h-[85svh] overflow-y-auto rounded-t-2xl pb-[max(1.5rem,env(safe-area-inset-bottom))]">
            <SheetHeader className="pb-0">
              <SheetTitle className="truncate">{title}</SheetTitle>
              <SheetDescription>{[formatPhone(d.conversation.phone), d.number?.name, d.conversation.assignedUserName ? `com ${d.conversation.assignedUserName}` : null].filter(Boolean).join(' · ')}</SheetDescription>
            </SheetHeader>
            {/* As mesmas opções do computador, uma embaixo da outra (com o texto aparecendo). */}
            <div className="flex flex-col items-stretch gap-2 px-4 *:w-full *:max-w-none [&_button]:justify-start [&_span.hidden]:!inline">{actions}</div>
          </SheetContent>
        </Sheet>
      )}
      <div className={cn('wa-wallpaper min-h-0 flex-1 space-y-1 overflow-y-auto overscroll-contain px-3 py-3 sm:px-[6%]')}>
        {(d.hasMore || older.length > 0) && (
          <div className="text-center">
            <Button size="sm" variant="ghost" disabled={loadingOlder} onClick={() => void loadOlder()}>
              Mensagens anteriores
            </Button>
          </div>
        )}
        <GalleryContext.Provider value={gallery}>
        {messages.map((m, i) => {
          const showDay = i === 0 || dayKey(messages[i - 1]!.sentAt) !== dayKey(m.sentAt)
          // Primeiro balão de uma sequência do mesmo lado: ganha o "rabinho" e um respiro maior antes.
          const prev = messages[i - 1]
          const first = showDay || !prev || prev.fromMe !== m.fromMe || !!prev.internal
          return (
            <div key={m.id} id={`msg-${m.id}`} className={cn('scroll-mt-16', first && i > 0 && 'pt-2')}>
              {showDay && (
                <p className="mx-auto my-2 w-fit rounded-md bg-white px-3 py-1 text-xs font-medium text-[#54656f] shadow-[0_1px_0.5px_rgba(11,20,26,0.13)] dark:bg-[#182229] dark:text-[#8696a0]">{dayLabel(m.sentAt)}</p>
              )}
              {m.internal ? (
                <div className="mx-auto my-1 max-w-[90%] rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950 sm:max-w-[75%] dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-100">
                  <p className="mb-0.5 flex items-center gap-1 text-xs font-semibold tracking-wide uppercase">
                    <LockIcon className="size-3" /> Nota interna · o cliente não vê
                  </p>
                  <p className="break-words whitespace-pre-wrap">{waFormat(m.text ?? '', m.mentions)}</p>
                  <p className="mt-0.5 text-right text-xs tabular-nums opacity-70">
                    {m.sentByName ? `${m.sentByName} · ` : ''}
                    {time(m.sentAt)}
                  </p>
                </div>
              ) : (
              <div
                className={cn('group/msg flex items-center gap-1', m.fromMe ? 'justify-end' : 'justify-start', selecting && canForward(m) && 'cursor-pointer rounded-md', selecting?.includes(m.id) && 'bg-[color:var(--brand)]/10')}
                onClick={selecting && canForward(m) ? () => toggleSelect(m.id) : undefined}
              >
                {selecting && canForward(m) && (
                  <input type="checkbox" className="mr-1 size-4 shrink-0 accent-[color:var(--brand)]" checked={selecting.includes(m.id)} onChange={() => toggleSelect(m.id)} onClick={(e) => e.stopPropagation()} aria-label="Selecionar mensagem para encaminhar" />
                )}
                {!selecting && m.fromMe && canAct(m) && <MessageActions m={m} canForward={canForward(m)} onReply={() => setReplyTo(m)} onForward={() => setSelecting([m.id])} />}
                <div
                  className={cn(
                    'relative max-w-[85%] rounded-lg px-2.5 py-1.5 text-[14.2px] leading-[19px] shadow-[0_1px_0.5px_rgba(11,20,26,0.13)] sm:max-w-[65%]',
                    m.fromMe ? 'bg-[#d9fdd3] text-[#111b21] dark:bg-[#005c4b] dark:text-[#e9edef]' : 'bg-white text-[#111b21] dark:bg-[#202c33] dark:text-[#e9edef]',
                    first && (m.fromMe ? 'wa-tail-out rounded-tr-none' : 'wa-tail-in rounded-tl-none'),
                  )}
                >
                  {d.conversation.category === 'GRUPO' && !m.fromMe && m.sentByName && <p className="mb-0.5 text-xs font-semibold text-[color:var(--brand)]">{m.sentByName}</p>}
                  {m.quotedText && <QuotedBlock text={m.quotedText} who={m.quotedFromMe === true ? 'Você' : m.quotedFromMe === false ? title : null} targetId={m.quotedId ?? null} />}
                  <Bubble m={m} />
                  {!m.fromMe && m.type === 'texto' && canAct(m) && <MenuButtons m={m} conversationId={d.conversation.id} category={d.conversation.category} />}
                  {!!m.reactions?.length && <Reactions list={m.reactions} />}
                  <p className={cn('mt-0.5 text-right text-xs tabular-nums', m.fromMe ? 'opacity-70' : 'text-muted-foreground')}>
                    {m.fromMe && (m.sentByName ? `${m.sentByName} · ` : 'pelo celular · ')}
                    {m.editedAt && !m.deleted && <span title={`Corrigida em ${dateTime(m.editedAt)}`}>Editada · </span>}
                    {time(m.sentAt)}
                    {m.fromMe && <Receipt status={m.status} />}
                  </p>
                </div>
                {!selecting && !m.fromMe && canAct(m) && <MessageActions m={m} canForward={canForward(m)} onReply={() => setReplyTo(m)} onForward={() => setSelecting([m.id])} />}
              </div>
              )}
            </div>
          )
        })}
        </GalleryContext.Provider>
        <div ref={end} />
      </div>
      <QualityBanner conversationId={d.conversation.id} />
      {colors && !monitor && d.conversation.category === 'CLIENTE' && d.conversation.status !== 'ARQUIVADA' && !d.conversation.noReplyNeeded && <WaitingBar id={d.conversation.id} since={d.conversation.lastInboundAt ?? null} answered={!!messages.findLast((m) => !m.internal)?.fromMe} yellowMinutes={alerts?.waiting?.yellowMinutes} hours={alerts?.waiting?.hours} />}
      {monitor ? (
        <p className="flex items-center gap-2 border-t bg-muted/50 px-3 py-2.5 text-xs text-muted-foreground">
          <EyeIcon className="size-4 shrink-0" /> Só leitura: abrir aqui não marca a conversa como lida para quem atende.
        </p>
      ) : selecting ? (
        <div className="flex flex-wrap items-center gap-2 border-t bg-muted/40 px-3 py-2" role="toolbar" aria-label="Encaminhar mensagens">
          <span className="mr-auto text-sm">
            <b>{selecting.length}</b> {selecting.length === 1 ? 'mensagem selecionada' : 'mensagens selecionadas'} · toque nas outras para juntar
          </span>
          <Button size="sm" variant="ghost" onClick={() => setSelecting(null)}>
            Cancelar
          </Button>
          <Button size="sm" onClick={() => setForwarding(true)} disabled={!selecting.length}>
            <ForwardIcon /> Encaminhar
          </Button>
        </div>
      ) : (
        <Composer thread={d} replyTo={replyTo} onClearReply={() => setReplyTo(null)} dropped={dropped} onDroppedUsed={() => setDropped(null)} compact={compact} />
      )}
      {forwarding && selecting && (
        <ForwardDialog
          messageIds={selecting}
          sourceConversationId={d.conversation.id}
          preview={forwardPreview(messages.filter((x) => selecting.includes(x.id)))}
          onSent={() => setSelecting(null)}
          onClose={() => setForwarding(false)}
        />
      )}
    </div>
    </ThreadIdContext.Provider>
    </ThreadNumberContext.Provider>
    </MonitorContext.Provider>
  )
}

/**
 * Telas novas (Moderno): faixa laranja quando a última mensagem é do cliente e já passou do prazo amarelo.
 * "Não precisa responder" tira o aviso quando a conversa já terminou (ex.: áudio de despedida).
 */
function WaitingBar({ id, since, answered, yellowMinutes = 10, hours }: { id: string; since: string | null; answered: boolean; yellowMinutes?: number; hours?: BusinessHours }) {
  const qc = useQueryClient()
  const dismiss = useMutation({
    mutationFn: () => api.post(`/chat/conversas/${id}/sem-resposta`),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['chat-conversa', id] })
      void qc.invalidateQueries({ queryKey: ['chat-conversas'] })
      void qc.invalidateQueries({ queryKey: ['chat-alertas'] })
      toast.success('Pronto: o tempo parou. Se o cliente escrever de novo, volta a contar.')
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  if (!since) return null
  if (Date.now() - Date.parse(since) > 7 * 86_400_000) return null
  const min = waitingMinutes(hours, since)
  if (min < yellowMinutes) return null
  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-orange-200 bg-orange-50 px-3 py-1 text-xs font-medium text-orange-800 dark:border-orange-500/30 dark:bg-orange-500/10 dark:text-orange-300" role="status">
      <AlarmClockIcon className="size-3.5" /> {answered ? `Retorno prometido ao cliente: aguardando há ${waitText(min)}` : `Cliente esperando resposta há ${waitText(min)}`}
      <Button size="sm" variant="ghost" className="ml-auto h-7 text-orange-800 hover:bg-orange-100 dark:text-orange-300 dark:hover:bg-orange-500/20" disabled={dismiss.isPending} onClick={() => dismiss.mutate()} title={answered ? 'Já dei o retorno ao cliente: para de contar o tempo até ele escrever de novo' : 'Não há mais o que responder ao cliente: para de contar o tempo até ele escrever de novo'}>
        {dismiss.isPending ? <Loader2Icon className="animate-spin" /> : <CheckIcon />} {answered ? 'Já retornei' : 'Não precisa responder'}
      </Button>
    </div>
  )
}

/** Resumo do que vai ser encaminhado: o texto da mensagem, ou quantas são de cada tipo. */
function forwardPreview(list: Message[]) {
  const label = (m: Message) => ({ imagem: 'Foto', video: 'Vídeo', audio: 'Áudio', documento: m.fileName ?? 'Documento', figurinha: 'Figurinha', contato: 'Contato', localizacao: 'Localização' })[m.type as string] ?? 'Mensagem'
  if (list.length === 1) return `“${list[0]!.text || label(list[0]!)}”`
  const counts = new Map<string, number>()
  for (const m of list) {
    const k = m.type === 'texto' ? 'texto' : label(m).toLowerCase()
    counts.set(k, (counts.get(k) ?? 0) + 1)
  }
  return `${list.length} mensagens, na ordem da conversa: ${[...counts.entries()].map(([k, n]) => `${n} ${k === 'texto' && n > 1 ? 'textos' : k}`).join(', ')}.`
}

const REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏']

/** Assinatura que o número coloca nas mensagens ("*Nome:*" na primeira linha): o servidor mantém ao corrigir. */
const SIGNATURE = /^\*[^*\n]{1,40}:\*\n/

/** Corrigir o texto de uma mensagem enviada (o WhatsApp mostra "Editada" para o cliente). */
function EditMessageDialog({ m, onClose }: { m: Message; onClose: () => void }) {
  const qc = useQueryClient()
  const [text, setText] = useState(() => (m.text ?? '').replace(SIGNATURE, ''))
  const [initial] = useState(text)
  const guard = useCloseGuard(isDirty(initial, text), onClose, 'a correção')
  const save = useMutation({
    mutationFn: () => api.patch(`/chat/mensagens/${m.id}`, { text: text.trim() }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['chat-conversa'] })
      void qc.invalidateQueries({ queryKey: ['chat-conversas'] })
      toast.success('Mensagem corrigida.')
      onClose()
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  return (
    <Dialog open onOpenChange={(o) => !o && void guard()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Corrigir mensagem</DialogTitle>
          <DialogDescription>O cliente vê a mensagem corrigida com a marca “Editada”. O WhatsApp só deixa corrigir até 15 minutos depois do envio.</DialogDescription>
        </DialogHeader>
        <Textarea rows={5} maxLength={4000} value={text} onChange={(e) => setText(e.target.value)} aria-label="Texto da mensagem" autoFocus />
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => void guard()}>
            Cancelar
          </Button>
          <Button type="button" onClick={() => save.mutate()} disabled={save.isPending || !text.trim()}>
            {save.isPending && <Loader2Icon className="animate-spin" />}
            Salvar correção
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Ações ao lado da mensagem (aparecem ao passar o mouse; no celular ficam à vista, mais claras): responder, reagir, encaminhar, corrigir e apagar. */
function MessageActions({ m, canForward, onReply, onForward }: { m: Message; canForward: boolean; onReply: () => void; onForward: () => void }) {
  const qc = useQueryClient()
  const [open, setOpen] = useState(false)
  const [change, setChange] = useState<'editar' | null>(null)
  const [moreEmojis, setMoreEmojis] = useState(false)
  const confirm = useConfirm()
  const { can } = useAuth()
  const canSaveSticker = m.type === 'figurinha' && m.hasFile && !m.deleted && can('chat', 'create')
  const saveSticker = useMutation({
    mutationFn: () => api.post<{ message: string }>(`/chat/mensagens/${m.id}/salvar-figurinha`),
    onSuccess: (r) => (toast.success(r.message), void qc.invalidateQueries({ queryKey: ['chat-figurinhas'] })),
    onError: (err) => toast.error(errorMessage(err)),
  })
  const mine = m.reactions?.find((r) => r.by === 'me')?.emoji ?? ''
  const react = useMutation({
    mutationFn: (emoji: string) => api.post(`/chat/mensagens/${m.id}/reacao`, { emoji }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['chat-conversa'] }),
    onError: (err) => toast.error(errorMessage(err)),
  })
  // Apagar para todos: some do WhatsApp do cliente e no CRM fica "Mensagem apagada".
  const remove = useMutation({
    mutationFn: () => api.delete(`/chat/mensagens/${m.id}`),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['chat-conversa'] })
      void qc.invalidateQueries({ queryKey: ['chat-conversas'] })
      toast.success('Mensagem apagada para todos.')
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  const askRemove = async () => {
    const ok = await confirm({
      title: 'Apagar a mensagem para todos?',
      description: (
        <>
          <span className="block">A mensagem some do WhatsApp do cliente e, aqui, fica “Mensagem apagada”. Não dá para desfazer. O WhatsApp só deixa apagar até 2 dias depois do envio.</span>
          {m.text && <span className="mt-2 line-clamp-4 block rounded-md border bg-muted/40 p-2 whitespace-pre-wrap text-foreground">{m.text}</span>}
        </>
      ),
      confirmLabel: 'Apagar para todos',
    })
    if (ok) remove.mutate()
  }
  const cls = 'size-7 shrink-0 opacity-50 group-hover/msg:opacity-100 focus-visible:opacity-100 md:opacity-0'
  return (
    <span className={cn('flex shrink-0 items-center', m.fromMe ? 'flex-row' : 'flex-row-reverse')}>
      {change === 'editar' && <EditMessageDialog m={m} onClose={() => setChange(null)} />}
      {(m.canEdit || m.canDelete || canSaveSticker) && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" size="icon" variant="ghost" className={cls} aria-label="Mais ações da mensagem">
              <EllipsisVerticalIcon className="size-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align={m.fromMe ? 'end' : 'start'}>
            {canSaveSticker && (
              <DropdownMenuItem disabled={saveSticker.isPending} onSelect={() => saveSticker.mutate()}>
                <StickerIcon /> Salvar figurinha
              </DropdownMenuItem>
            )}
            {m.canEdit && (
              <DropdownMenuItem onSelect={() => setChange('editar')}>
                <PencilIcon /> Corrigir mensagem
              </DropdownMenuItem>
            )}
            {m.canDelete && (
              <DropdownMenuItem variant="destructive" disabled={remove.isPending} onSelect={() => void askRemove()}>
                <Trash2Icon /> Apagar para todos
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {canForward && (
        <Button type="button" size="icon" variant="ghost" className={cls} onClick={onForward} aria-label="Encaminhar mensagem">
          <ForwardIcon className="size-4" />
        </Button>
      )}
      <Popover open={open} onOpenChange={(v) => (setOpen(v), v || setMoreEmojis(false))}>
        <PopoverTrigger asChild>
          <Button type="button" size="icon" variant="ghost" className={cn(cls, open && 'opacity-100')} aria-label="Reagir à mensagem">
            <SmilePlusIcon className="size-4" />
          </Button>
        </PopoverTrigger>
        <PopoverContent side="top" className={cn('p-1.5', moreEmojis ? 'w-80' : 'flex w-auto gap-1')}>
          {moreEmojis ? (
            <EmojiGrid
              onPick={(e) => {
                setOpen(false)
                setMoreEmojis(false)
                react.mutate(mine === e ? '' : e)
              }}
            />
          ) : (
            <>
              {REACTIONS.map((e) => (
                <button
                  key={e}
                  type="button"
                  className={cn('rounded-full px-1.5 py-0.5 text-xl transition-transform hover:scale-125', mine === e && 'bg-[color:var(--brand)]/15')}
                  onClick={() => {
                    setOpen(false)
                    react.mutate(mine === e ? '' : e)
                  }}
                  aria-label={mine === e ? `Tirar a reação ${e}` : `Reagir com ${e}`}
                >
                  {e}
                </button>
              ))}
              <button type="button" className="rounded-full px-1.5 py-0.5 text-muted-foreground hover:bg-muted" onClick={() => setMoreEmojis(true)} aria-label="Mais emojis" title="Mais emojis">
                <SmilePlusIcon className="size-5" />
              </button>
            </>
          )}
        </PopoverContent>
      </Popover>
      <Button type="button" size="icon" variant="ghost" className={cls} onClick={onReply} aria-label="Responder mensagem">
        <ReplyIcon className="size-4" />
      </Button>
    </span>
  )
}

/** Mensagem citada (resposta) no topo do balão. */
function QuotedBlock({ text, who, targetId = null }: { text: string; who: string | null; targetId?: string | null }) {
  const body = (
    <>
      <p className="flex items-center gap-1 font-semibold text-[color:var(--brand)]">
        <ReplyIcon className="size-3" /> {who ? `Em resposta a ${who === 'Você' ? 'você' : who}` : 'Resposta a uma mensagem'}
      </p>
      {/* Sem as linhas de botões que só funcionam no celular (▸): a citação fica só com o texto. */}
      <p className="line-clamp-3 opacity-80">{waStyles(text.split('\n').filter((l) => !l.startsWith('▸ ')).join(' '))}</p>
    </>
  )
  const box = 'mb-1 block w-full rounded border-l-4 border-l-[color:var(--brand)] bg-black/5 px-2 py-1 text-left text-xs dark:bg-white/10'
  // Clicar vai até a mensagem respondida e pisca o balão; se ela é mais antiga que as carregadas, avisa.
  const go = (e: React.MouseEvent) => {
    e.stopPropagation()
    const el = targetId ? document.getElementById(`msg-${targetId}`) : null
    if (!el) {
      toast.info('A mensagem respondida é mais antiga: clique em "Mensagens anteriores", no alto da conversa, para carregar.')
      return
    }
    el.scrollIntoView({ block: 'center', behavior: 'smooth' })
    el.animate([{ backgroundColor: 'rgba(37, 211, 102, 0.28)' }, { backgroundColor: 'transparent' }], { duration: 1800, easing: 'ease-out' })
  }
  return targetId ? (
    <button type="button" className={cn(box, 'cursor-pointer hover:bg-black/10 dark:hover:bg-white/15')} onClick={go} title="Ir para a mensagem respondida">
      {body}
    </button>
  ) : (
    <div className={box}>{body}</div>
  )
}

/**
 * Menu de robô recebido ("1 Marketing / 2 Conversas..."): as opções viram botões. Clicar responde à mensagem do menu
 * com o nome da opção, que é o que o robô recebe quando a pessoa toca no botão no celular (responder só "1" ele recusa).
 */
function MenuButtons({ m, conversationId, category }: { m: Message; conversationId: string; category: string }) {
  const qc = useQueryClient()
  const options = useMemo(() => menuFor(m.text, category), [m.text, category])
  const send = useMutation({
    mutationFn: (label: string) => api.post(`/chat/conversas/${conversationId}/mensagens`, { text: label, quotedId: m.id }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['chat-conversa', conversationId] })
      void qc.invalidateQueries({ queryKey: ['chat-conversas'] })
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  if (!options.length) return null
  return (
    <div className="mt-1.5 -mx-1 flex flex-col gap-1 border-t border-black/10 pt-1.5 dark:border-white/10">
      {options.map((o) => (
        <button
          key={o.n}
          type="button"
          disabled={send.isPending}
          onClick={(e) => {
            e.stopPropagation()
            send.mutate(o.label)
          }}
          className="rounded px-2 py-1 text-center text-sm font-medium text-[#027eb5] hover:bg-black/5 disabled:opacity-50 dark:text-[#53bdeb] dark:hover:bg-white/10"
          title={`Responder ao menu com "${o.label}"`}
        >
          {send.isPending && send.variables === o.label ? <Loader2Icon className="mr-1 inline size-3.5 animate-spin" /> : null}
          {o.label}
        </button>
      ))}
    </div>
  )
}

/** Reações embaixo do balão, agrupadas por emoji, com quem reagiu no título. */
function Reactions({ list }: { list: { emoji: string; by: 'me' | 'them'; name: string | null }[] }) {
  const groups = new Map<string, string[]>()
  for (const r of list) groups.set(r.emoji, [...(groups.get(r.emoji) ?? []), r.by === 'me' ? (r.name ? `${r.name} (empresa)` : 'Empresa') : r.name || 'Contato'])
  return (
    <div className="-mb-1 mt-0.5 flex flex-wrap gap-1">
      {[...groups.entries()].map(([emoji, who]) => (
        <span key={emoji} className="rounded-full border bg-background px-1.5 text-sm leading-6" title={who.join(', ')}>
          {emoji}
          {who.length > 1 && <span className="ml-0.5 text-xs text-muted-foreground tabular-nums">{who.length}</span>}
        </span>
      ))}
    </div>
  )
}


/**
 * Quem atende a conversa: assumir da fila (atendimento dividido) e transferir para outro atendente ou para a fila de
 * um setor. Só aparecem os atendentes do mesmo número de WhatsApp.
 */
function AttendantPicker({ thread }: { thread: Thread }) {
  const qc = useQueryClient()
  const { me, can } = useAuth()
  const a = thread.attendance!
  const id = thread.conversation.id
  const mine = thread.conversation.assignedUserId === me?.id
  const free = !thread.conversation.assignedUserId
  const save = useMutation({
    mutationFn: (d: { userId?: string | null; sectorId?: string | null }) => api.post(`/chat/conversas/${id}/atendente`, d),
    onSuccess: (_r, d) => {
      void qc.invalidateQueries({ queryKey: ['chat-conversa', id] })
      void qc.invalidateQueries({ queryKey: ['chat-conversas'] })
      toast.success(d.userId === me?.id ? 'Conversa assumida: agora ela é sua.' : d.userId ? 'Conversa transferida.' : 'Conversa devolvida para a fila.')
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  const canMove = can('chat', 'edit') || mine || free
  const value = thread.conversation.assignedUserId ? `u:${thread.conversation.assignedUserId}` : thread.conversation.sectorId ? `s:${thread.conversation.sectorId}` : 'fila'
  return (
    <>
      {free && a.split && thread.conversation.category === 'CLIENTE' && can('chat', 'create') && (
        <Button size="sm" onClick={() => save.mutate({ userId: me?.id ?? null })} disabled={save.isPending}>
          <HandIcon /> Assumir
        </Button>
      )}
      {canMove ? (
        <Select
          value={value}
          onValueChange={(v) => save.mutate(v === 'fila' ? { userId: null, sectorId: null } : v.startsWith('s:') ? { userId: null, sectorId: v.slice(2) } : { userId: v.slice(2) })}
        >
          <SelectTrigger size="sm" className="w-auto max-w-48" aria-label="Transferir a conversa" title="Transferir para outro atendente ou setor deste número">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="fila">{a.split ? 'Na fila (todos)' : 'Sem atendente'}</SelectItem>
            {a.sectors.map((s) => (
              <SelectItem key={s.id} value={`s:${s.id}`}>
                Fila: {s.name}
              </SelectItem>
            ))}
            {a.attendants.map((u) => (
              <SelectItem key={u.id} value={`u:${u.id}`}>
                {u.id === me?.id ? `${u.name} (você)` : u.name}
              </SelectItem>
            ))}
            {thread.conversation.assignedUserId && !a.attendants.some((u) => u.id === thread.conversation.assignedUserId) && (
              <SelectItem value={`u:${thread.conversation.assignedUserId}`}>{thread.conversation.assignedUserName ?? 'Atendente'}</SelectItem>
            )}
          </SelectContent>
        </Select>
      ) : (
        <Badge variant="outline">com {thread.conversation.assignedUserName ?? 'outro atendente'}</Badge>
      )}
    </>
  )
}

/**
 * Participantes: outros atendentes do mesmo número que também veem e respondem a conversa. O cliente continua
 * de quem atende; quem atende (ou quem pode editar o chat) escolhe.
 */
function HelpersPicker({ thread }: { thread: Thread }) {
  const qc = useQueryClient()
  const { me, can } = useAuth()
  const id = thread.conversation.id
  const current = thread.conversation.helpers ?? []
  const [open, setOpen] = useState(false)
  const [picked, setPicked] = useState<string[]>([])
  const mine = thread.conversation.assignedUserId === me?.id
  const allowed = mine || !thread.conversation.assignedUserId || can('chat', 'edit')
  const options = (thread.attendance?.attendants ?? []).filter((a) => a.id !== thread.conversation.assignedUserId)
  const save = useMutation({
    mutationFn: (userIds: string[]) => api.post(`/chat/conversas/${id}/participantes`, { userIds }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['chat-conversa', id] })
      void qc.invalidateQueries({ queryKey: ['chat-conversas'] })
      setOpen(false)
      toast.success('Participantes atualizados.')
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  if (!allowed && !current.length) return null
  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o)
        if (o) setPicked(current.map((h) => h.id))
      }}
    >
      <PopoverTrigger asChild>
        <Button size="sm" variant="outline" title={current.length ? `Participantes: ${current.map((h) => h.name).join(', ')}` : 'Adicionar outro atendente deste número na conversa'} aria-label="Participantes">
          <UsersIcon /> <span className="hidden @4xl/head:inline">{current.length ? `+${current.length}` : 'Participantes'}</span>
          {current.length > 0 && <span className="@4xl/head:hidden">+{current.length}</span>}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 space-y-2">
        <p className="text-sm font-medium">Participantes da conversa</p>
        <p className="text-xs text-muted-foreground">Atendentes deste número que também veem e respondem. O cliente continua com {thread.conversation.assignedUserName ?? 'quem atende'}.</p>
        {options.length === 0 && <p className="text-sm text-muted-foreground">Não há outros atendentes neste número. Quem atende em outro número não entra nesta conversa.</p>}
        <ul className="max-h-56 space-y-1 overflow-y-auto">
          {options.map((a) => (
            <li key={a.id}>
              <label className={cn('flex items-center gap-2 rounded px-1.5 py-1 text-sm', allowed ? 'cursor-pointer hover:bg-muted' : 'opacity-70')}>
                <input
                  type="checkbox"
                  className="size-4 accent-[color:var(--brand)]"
                  checked={picked.includes(a.id)}
                  disabled={!allowed}
                  onChange={(e) => setPicked((p) => (e.target.checked ? [...p, a.id] : p.filter((x) => x !== a.id)))}
                />
                {a.id === me?.id ? `${a.name} (você)` : a.name}
              </label>
            </li>
          ))}
        </ul>
        {allowed && (
          <Button size="sm" className="w-full" onClick={() => save.mutate(picked)} disabled={save.isPending}>
            {save.isPending && <Loader2Icon className="animate-spin" />} Salvar participantes
          </Button>
        )}
      </PopoverContent>
    </Popover>
  )
}

/** Salvar o número da conversa como contato na agenda do número (nome e tipo). Já na agenda: edita. */
function SaveContactButton({ thread }: { thread: Thread }) {
  const qc = useQueryClient()
  const { can } = useAuth()
  const id = thread.conversation.id
  const saved = thread.agenda
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [category, setCategory] = useState<ContactCategory>('CLIENTE')
  const save = useMutation({
    mutationFn: () => api.post(`/chat/conversas/${id}/salvar-contato`, { name: name.trim(), category }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['chat-conversa', id] })
      void qc.invalidateQueries({ queryKey: ['chat-conversas'] })
      setOpen(false)
      toast.success(`Contato salvo na agenda do número ${thread.number?.name ?? ''}.`)
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o)
        if (o) {
          setName(saved?.name ?? thread.lead?.name ?? thread.conversation.name ?? '')
          setCategory(((saved?.category ?? thread.conversation.category) as ContactCategory) || 'CLIENTE')
        }
      }}
    >
      <PopoverTrigger asChild>
        <Button size="sm" variant="outline" title={saved && !saved.general ? `Na agenda: ${saved.name ?? 'sem nome'}` : 'Salvar este número como contato na agenda'} aria-label={saved && !saved.general ? 'Editar contato da agenda' : 'Salvar contato'}>
          <BookUserIcon /> <span className="hidden @4xl/head:inline">{saved && !saved.general ? 'Na agenda' : 'Salvar contato'}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72">
        <form
          className="space-y-2"
          onSubmit={(e: FormEvent) => {
            e.preventDefault()
            if (name.trim()) save.mutate()
          }}
        >
          <p className="text-sm font-medium">{saved && !saved.general ? 'Contato da agenda' : 'Salvar na agenda'}</p>
          <p className="text-xs text-muted-foreground">
            {formatPhone(thread.conversation.phone)} · agenda do número {thread.number?.name}. Telefone já salvo é atualizado, não duplica.
          </p>
          <div className="space-y-1">
            <Label htmlFor="sc-name" required>Nome</Label>
            <Input id="sc-name" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} autoFocus />
          </div>
          <div className="space-y-1">
            <Label htmlFor="sc-cat">Tipo</Label>
            <Select value={category} onValueChange={(v) => setCategory(v as ContactCategory)} disabled={!can('chat', 'edit')}>
              <SelectTrigger id="sc-cat" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(Object.keys(CATEGORY_LABEL) as ContactCategory[]).map((c) => (
                  <SelectItem key={c} value={c}>
                    {CATEGORY_LABEL[c]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {!can('chat', 'edit') && <p className="text-xs text-muted-foreground">Mudar o tipo é com quem pode editar o chat.</p>}
          </div>
          <Button type="submit" size="sm" className="w-full" disabled={!name.trim() || save.isPending}>
            {save.isPending && <Loader2Icon className="animate-spin" />} Salvar
          </Button>
        </form>
      </PopoverContent>
    </Popover>
  )
}

/** Nota interna: orientação da gestão na conversa (liberação de desconto, advertência). Fica só no CRM. */
/**
 * Conversa "Contato" sem telefone: o WhatsApp mandou só o código escondido (@lid), sem o número. Junta com a conversa
 * do telefone certo (do mesmo número de WhatsApp); as mensagens passam para lá e as próximas também caem lá.
 */
function MergeButton({ conversationId }: { conversationId: string }) {
  const qc = useQueryClient()
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const list = useQuery({
    queryKey: ['chat-juntar', conversationId, q],
    queryFn: () => api.get<{ id: string; name: string | null; phone: string | null; lastMessageAt: string | null; lastPreview: string | null; samePhoto?: boolean }[]>(`/chat/conversas/${conversationId}/juntar?busca=${encodeURIComponent(q)}`),
    enabled: open,
  })
  const merge = useMutation({
    mutationFn: (target: string) => api.post<{ id: string }>(`/chat/conversas/${conversationId}/juntar/${target}`),
    onSuccess: (r) => {
      toast.success('Conversas juntadas: as mensagens passaram para a conversa do telefone.')
      setOpen(false)
      void qc.invalidateQueries({ queryKey: ['chat-conversas'] })
      void qc.invalidateQueries({ queryKey: ['chat-conversa'] })
      navigate(`/chat?conversa=${r.id}`)
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button size="sm" variant="outline" className="border-amber-500/60" title="O WhatsApp não mandou o telefone deste contato: junte com a conversa certa" aria-label="Juntar com a conversa certa">
          <UsersIcon /> <span className="hidden @4xl/head:inline">Juntar com a conversa certa</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-96 space-y-2">
        <p className="text-sm font-medium">Juntar com a conversa do telefone</p>
        <p className="text-xs text-muted-foreground">O WhatsApp mandou só um código escondido, sem o telefone. Escolha a conversa certa deste mesmo número: as mensagens passam para lá e as próximas também.</p>
        <Input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nome ou telefone" aria-label="Buscar conversa" />
        <div className="max-h-72 space-y-1 overflow-y-auto">
          {list.isLoading ? (
            <p className="p-2 text-sm text-muted-foreground">Buscando…</p>
          ) : !list.data?.length ? (
            <p className="p-2 text-sm text-muted-foreground">Nenhuma conversa com telefone encontrada.</p>
          ) : (
            list.data.map((c) => (
              <button
                key={c.id}
                type="button"
                disabled={merge.isPending}
                className="w-full rounded-md border p-2 text-left text-sm hover:bg-muted disabled:opacity-50"
                onClick={() => confirm(`Juntar esta conversa com ${c.name ?? c.phone}? As mensagens passam para lá.`) && merge.mutate(c.id)}
              >
                <span className="font-medium">{c.name ?? c.phone}</span>
                {c.phone && <span className="text-muted-foreground"> · {c.phone}</span>}
                {c.samePhoto && <span className="ml-1 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">mesma foto</span>}
                {c.lastPreview && <span className="block truncate text-xs text-muted-foreground">{c.lastPreview}</span>}
              </button>
            ))
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}

/** Conversa "Contato" (só @lid): a conversa com telefone de mesma foto de perfil, para juntar num clique. */
function MergeSuggestion({ conversationId }: { conversationId: string }) {
  const qc = useQueryClient()
  const navigate = useNavigate()
  const q = useQuery({ queryKey: ['chat-juntar-sugestao', conversationId], queryFn: () => api.get<{ suggestion: { id: string; name: string | null; phone: string | null } | null }>(`/chat/conversas/${conversationId}/juntar-sugestao`), staleTime: 60_000 })
  const merge = useMutation({
    mutationFn: (target: string) => api.post<{ id: string }>(`/chat/conversas/${conversationId}/juntar/${target}`),
    onSuccess: (r) => {
      toast.success('Conversas juntadas: as mensagens passaram para a conversa do telefone, e as próximas também caem lá.')
      void qc.invalidateQueries({ queryKey: ['chat-conversas'] })
      void qc.invalidateQueries({ queryKey: ['chat-conversa'] })
      navigate(`/chat?conversa=${r.id}`)
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  const s = q.data?.suggestion
  if (!s) return null
  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm">
      <UsersIcon className="size-4 shrink-0 text-amber-600" aria-hidden />
      <span className="min-w-0 flex-1">
        Parece ser <strong>{s.name ?? s.phone}</strong>
        {s.name && s.phone ? ` (${s.phone})` : ''}: mesma foto de perfil. O WhatsApp mandou esta conversa sem o telefone.
      </span>
      <Button size="sm" disabled={merge.isPending} onClick={() => merge.mutate(s.id)}>
        {merge.isPending ? <Loader2Icon className="animate-spin" /> : <UsersIcon />} Juntar
      </Button>
    </div>
  )
}

function NoteButton({ conversationId, monitor }: { conversationId: string; monitor: boolean }) {
  const qc = useQueryClient()
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const save = useMutation({
    mutationFn: () => api.post(`/chat/conversas/${conversationId}/notas`, { text: text.trim() }),
    onSuccess: () => {
      setText('')
      setOpen(false)
      toast.success('Nota interna salva. O cliente não recebe; quem atende vê na conversa.')
      void qc.invalidateQueries({ queryKey: ['chat-conversa', conversationId] })
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button size="sm" variant="outline" title="Nota interna: só aparece no CRM" aria-label="Nota interna">
          <StickyNoteIcon /> <span className="hidden @4xl/head:inline">Nota interna</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 space-y-2">
        <p className="flex items-center gap-1.5 text-sm font-medium">
          <LockIcon className="size-3.5" /> Nota interna
        </p>
        <p className="text-xs text-muted-foreground">Só aparece aqui no CRM, para quem atende{monitor ? ' (o vendedor é avisado na lista de conversas)' : ''}. O cliente nunca recebe.</p>
        <Textarea rows={4} maxLength={4000} value={text} onChange={(e) => setText(e.target.value)} placeholder="Ex.: desconto de 5% liberado para este pedido." aria-label="Texto da nota interna" />
        <div className="flex justify-end gap-2">
          <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>
            Cancelar
          </Button>
          <Button size="sm" onClick={() => save.mutate()} disabled={!text.trim() || save.isPending}>
            {save.isPending && <Loader2Icon className="animate-spin" />} Salvar nota
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}

/** Caixa de envio: texto (Enter envia, Shift+Enter quebra linha), arquivo com legenda e respostas rápidas. */
/** Botão redondo verde de enviar/gravar, como no WhatsApp (app no celular). */
const ROUND_SEND = 'size-11 shrink-0 rounded-full bg-[#00a884] text-white hover:bg-[#008f6f] [&_svg]:size-5'

/** Arquivos por envio no chat (cada um sai como uma mensagem). */
const MAX_FILES = 10

function Composer({ thread, replyTo, onClearReply, dropped, onDroppedUsed, compact = false }: { thread: Thread; replyTo?: Message | null; onClearReply?: () => void; dropped?: File[] | null; onDroppedUsed?: () => void; compact?: boolean }) {
  const [suggesting, setSuggesting] = useState(false)
  /** Produtos do catálogo que a IA achou na conversa (o link entra na mensagem com um clique). */
  const [catalog, setCatalog] = useState<{ code: string; name: string; url: string | null; image: string | null; inStock: boolean | null }[]>([])
  const { can } = useAuth()
  const qc = useQueryClient()
  const [text, setText] = useState('')
  const [files, setFiles] = useState<File[]>([])
  const file = files[0] ?? null
  const input = useRef<HTMLInputElement>(null)
  const id = thread.conversation.id
  // Outra conversa: as peças sugeridas da anterior saem.
  useEffect(() => setCatalog([]), [id])
  // Prévia das fotos anexadas ou coladas (some ao trocar ou tirar o arquivo).
  const previews = useMemo(() => files.map((f) => (f.type.startsWith('image/') ? URL.createObjectURL(f) : null)), [files])
  useEffect(() => () => previews.forEach((u) => u && URL.revokeObjectURL(u)), [previews])
  /**
   * Arquivos escolhidos, colados (Ctrl+V) ou arrastados: entram como anexo (até MAX_FILES), com o texto digitado
   * virando a legenda do primeiro. Cada arquivo sai como uma mensagem, como no WhatsApp.
   */
  const attach = (list: File[] | null | undefined) => {
    if (!list?.length) return false
    const ok = list.filter((f) => f.size <= 64 * 1024 * 1024)
    if (ok.length < list.length) toast.error('Arquivo maior que 64 MB ficou de fora. Para arquivos maiores, envie um link (ex.: Google Drive).')
    // Imagem copiada da tela vem como "image.png": ganha um nome com a hora, para aparecer na conversa.
    const named = ok.map((f, i) =>
      f.type.startsWith('image/') && /^image\.\w+$/i.test(f.name) ? new File([f], `imagem-${new Date().toLocaleTimeString('pt-BR').replace(/:/g, '')}${i ? `-${i + 1}` : ''}.${f.type.split('/')[1] === 'jpeg' ? 'jpg' : f.type.split('/')[1]}`, { type: f.type }) : f,
    )
    setFiles((cur) => {
      const all = [...cur, ...named]
      if (all.length > MAX_FILES) toast.info(`Vão até ${MAX_FILES} arquivos por vez: os outros ficaram de fora.`)
      return all.slice(0, MAX_FILES)
    })
    setReplyFile(null)
    return true
  }
  // Arquivo solto em qualquer lugar da conversa (arrastado do computador): entra como anexo aqui.
  useEffect(() => {
    if (!dropped) return
    attach(dropped)
    onDroppedUsed?.()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dropped])
  const voice = useVoiceRecorder(async (file) => {
    const fd = new FormData()
    fd.append('file', file)
    try {
      await api.post(`/chat/conversas/${id}/audio`, fd)
      void qc.invalidateQueries({ queryKey: ['chat-conversa', id] })
      void qc.invalidateQueries({ queryKey: ['chat-conversas'] })
    } catch (err) {
      toast.error(`Áudio não enviado: ${errorMessage(err)}`, { duration: 10_000 })
    }
  })
  const replies = useQuery({ queryKey: ['chat-respostas', id], queryFn: () => api.get<{ id: string; title: string; preview: string; standard: boolean; fileName?: string | null }[]>(`/chat/respostas?conversa=${id}`), enabled: can('chat', 'create'), staleTime: 60_000 })
  const [managing, setManaging] = useState(false)
  /** Resposta rápida com arquivo escolhida: o arquivo já está no servidor; o texto da caixa vira a legenda. */
  const [replyFile, setReplyFile] = useState<{ id: string; fileName: string } | null>(null)
  const applyReply = (r: { id: string; preview: string; fileName?: string | null }, append = false) => {
    if (r.fileName) {
      setFiles([])
      setReplyFile({ id: r.id, fileName: r.fileName })
      setText(r.preview)
    } else setText((t) => (append && t ? `${t}\n${r.preview}` : r.preview))
    setPick(0)
  }
  const { novo } = useScreens()
  const [pick, setPick] = useState(0)
  // Menções (@pessoa) em grupo: digitar @ abre a lista de participantes; no envio "@Nome" vira "@número".
  const isGroup = thread.conversation.category === 'GRUPO'
  const [mentionQ, setMentionQ] = useState<string | null>(null)
  const [tagged, setTagged] = useState<{ label: string; jid: string }[]>([])
  const participants = useQuery({
    queryKey: ['chat-grupo-participantes', id],
    queryFn: () => api.get<{ jid: string; phone: string | null; name: string | null }[]>(`/chat/conversas/${id}/participantes-grupo`),
    enabled: isGroup && mentionQ !== null,
    staleTime: 5 * 60_000,
  })
  const mentionList =
    mentionQ === null
      ? []
      : (participants.data ?? [])
          .filter((p) => {
            const q = mentionQ.toLowerCase()
            return !q || (p.name ?? '').toLowerCase().includes(q) || (p.phone ?? '').includes(q.replace(/\D/g, '') || '§')
          })
          .slice(0, 8)
  const trackMention = (value: string, caret: number | null) => {
    if (!isGroup) return
    const m = /(^|\s)@([^\s@]{0,30})$/.exec(value.slice(0, caret ?? value.length))
    setMentionQ(m ? m[2]! : null)
  }
  const mentionLabel = (p: { jid: string; phone: string | null; name: string | null }) => (p.name ?? (p.phone ? `+${p.phone}` : p.jid.split('@')[0]!)).replace(/\s+/g, ' ').trim()
  const applyMention = (p: { jid: string; phone: string | null; name: string | null }) => {
    const el = box.current
    const caret = el?.selectionStart ?? text.length
    const before = text.slice(0, caret).replace(/@([^\s@]{0,30})$/, '')
    const label = mentionLabel(p)
    const next = `${before}@${label} ${text.slice(caret)}`
    setText(next)
    setTagged((t) => [...t.filter((x) => x.label !== label), { label, jid: p.jid }])
    setMentionQ(null)
    setPick(0)
    requestAnimationFrame(() => {
      const pos = before.length + label.length + 2
      el?.focus()
      el?.setSelectionRange(pos, pos)
    })
  }
  /** Texto que vai para o WhatsApp: cada "@Nome" escolhido vira "@número", com a lista de quem foi mencionado. */
  const withMentions = (raw: string) => {
    let out = raw
    const used: { jid: string; name: string }[] = []
    for (const t of [...tagged].sort((a, b) => b.label.length - a.label.length)) {
      const tag = `@${t.label}`
      if (!out.includes(tag)) continue
      out = out.split(tag).join(`@${t.jid.split('@')[0]}`)
      used.push({ jid: t.jid, name: t.label })
    }
    return { text: out, mentions: used }
  }
  const slash = novo && !file && !replyFile && text.startsWith('/') && !text.includes('\n') ? text.slice(1).trim().toLowerCase() : null
  const slashList = slash === null ? [] : (replies.data ?? []).filter((r) => !slash || r.title.toLowerCase().includes(slash) || r.preview.toLowerCase().includes(slash)).slice(0, 8)
  /**
   * Envio sem prender a tela: a caixa limpa na hora e a mensagem vai numa fila (uma de cada vez, na ordem). Se o
   * WhatsApp demorar, dá para continuar digitando; se falhar, o texto e os anexos voltam para a caixa.
   */
  type Draft = { text: string; files: File[]; replyFile: { id: string; fileName: string } | null; replyTo: Message | null; mentions: ReturnType<typeof withMentions> }
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const [sending, setSending] = useState(0)
  /** Um arquivo por vez, na ordem; a legenda vai no primeiro. Falhando no meio, os que não foram voltam como anexo. */
  const sendFiles = async (d: Draft) => {
    for (let i = 0; i < d.files.length; i++) {
      const fd = new FormData()
      fd.append('file', d.files[i]!)
      if (i === 0 && d.text.trim()) fd.append('legenda', d.text.trim())
      try {
        await api.post(`/chat/conversas/${id}/arquivos`, fd)
      } catch (err) {
        if (i > 0) throw Object.assign(new Error(`${i} de ${d.files.length} arquivos enviados. Os que faltam voltaram como anexo: ${errorMessage(err)}`), { rest: { ...d, text: '', files: d.files.slice(i) } })
        throw err
      }
    }
  }
  const sendDraft = (d: Draft) => {
    if (d.replyFile) return api.post(`/chat/conversas/${id}/respostas/${d.replyFile.id}/enviar`, { legenda: d.text.trim() || undefined })
    if (d.files.length) return sendFiles(d)
    return api.post(`/chat/conversas/${id}/mensagens`, { text: d.mentions.text, ...(d.replyTo ? { quotedId: d.replyTo.id } : {}), ...(d.mentions.mentions.length ? { mentions: d.mentions.mentions } : {}) })
  }
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['chat-conversa', id] })
    void qc.invalidateQueries({ queryKey: ['chat-conversas'] })
  }
  /** Devolve o que não foi para a caixa, sem apagar o que a pessoa já começou a digitar de novo. */
  const restore = (d: Draft) => {
    setText((t) => (t.trim() ? t : d.text))
    setFiles((f) => (f.length ? f : d.files))
    setReplyFile((r) => r ?? d.replyFile)
  }
  const send = (d: Draft) => {
    setSending((n) => n + 1)
    queue.current = queue.current
      .then(() => sendDraft(d))
      .then(refresh, (err: unknown) => {
        const rest = (err as { rest?: Draft }).rest
        restore(rest ?? d)
        if (rest) refresh()
        toast.error(`Mensagem não enviada: ${errorMessage(err)}`, { duration: 10_000 })
      })
      .finally(() => setSending((n) => n - 1))
  }
  const box = useRef<HTMLTextAreaElement>(null)
  const [emojiOpen, setEmojiOpen] = useState(false)
  /** Emoji entra onde está o cursor (ou no fim), e o cursor fica depois dele. */
  const insertEmoji = (emoji: string) => {
    const el = box.current
    const start = el?.selectionStart ?? text.length
    const end = el?.selectionEnd ?? text.length
    setText((t) => t.slice(0, start) + emoji + t.slice(end))
    requestAnimationFrame(() => {
      el?.focus()
      el?.setSelectionRange(start + emoji.length, start + emoji.length)
    })
  }
  const sticker = useMutation({
    mutationFn: (stickerId: string) => api.post(`/chat/conversas/${id}/figurinhas/${stickerId}`),
    onSuccess: () => {
      setEmojiOpen(false)
      void qc.invalidateQueries({ queryKey: ['chat-conversa', id] })
      void qc.invalidateQueries({ queryKey: ['chat-conversas'] })
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  if (!can('chat', 'create')) return <p className="border-t px-3 py-2 text-xs text-muted-foreground">Seu perfil só permite ler as conversas.</p>
  if (thread.number?.status !== 'CONECTADO') {
    return <p className="border-t px-3 py-2 text-xs text-muted-foreground">O número {thread.number?.name} está desconectado: conecte de novo em Configurações → Números de WhatsApp para responder por aqui.</p>
  }
  const submit = (e?: FormEvent) => {
    e?.preventDefault()
    if (!text.trim() && !file && !replyFile) return
    send({ text, files, replyFile, replyTo: replyTo ?? null, mentions: withMentions(text) })
    setText('')
    setTagged([])
    setMentionQ(null)
    setFiles([])
    setReplyFile(null)
    onClearReply?.()
  }
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (mentionList.length > 0) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        setPick((p) => (p + (e.key === 'ArrowDown' ? 1 : mentionList.length - 1)) % mentionList.length)
        return
      }
      if ((e.key === 'Enter' || e.key === 'Tab') && !e.shiftKey) {
        e.preventDefault()
        applyMention(mentionList[Math.min(pick, mentionList.length - 1)]!)
        return
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        setMentionQ(null)
        return
      }
    }
    if (slashList.length > 0) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        setPick((p) => (p + (e.key === 'ArrowDown' ? 1 : slashList.length - 1)) % slashList.length)
        return
      }
      if ((e.key === 'Enter' || e.key === 'Tab') && !e.shiftKey) {
        e.preventDefault()
        applyReply(slashList[Math.min(pick, slashList.length - 1)]!)
        return
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        setText('')
        return
      }
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      submit()
    }
  }
  // Botões da caixa de escrever: no app do celular ficam dentro do campo, como no WhatsApp.
  const clipButton = (
    <Button type="button" size="icon" variant="ghost" onClick={() => input.current?.click()} aria-label="Anexar foto, vídeo, áudio ou documento">
      <PaperclipIcon />
    </Button>
  )
  // Resposta sugerida pela IA (Gemini): vai para a caixa de mensagem, o atendente revisa e envia.
  const suggest = async () => {
    setSuggesting(true)
    try {
      const r = await api.post<{ text: string; catalog?: { code: string; name: string; url: string | null; image: string | null; inStock: boolean | null }[] }>(`/chat/conversas/${id}/sugerir`)
      setText(r.text)
      setCatalog(r.catalog ?? [])
      toast.success('Sugestão da IA na caixa de mensagem: revise antes de enviar.')
    } catch (e) {
      toast.error(errorMessage(e))
    } finally {
      setSuggesting(false)
    }
  }
  const suggestButton = can('chat', 'create') ? (
    <Button type="button" size="icon" variant="ghost" disabled={suggesting} onClick={() => void suggest()} aria-label="Sugerir resposta com a IA" title="Sugerir resposta com a IA">
      {suggesting ? <Loader2Icon className="animate-spin" /> : <SparklesIcon />}
    </Button>
  ) : null
  const repliesMenu = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" size="icon" variant="ghost" aria-label="Respostas rápidas">
          <ZapIcon />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-80 w-72 overflow-y-auto">
        <DropdownMenuLabel>Respostas rápidas</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {(replies.data ?? []).length === 0 && <p className="px-2 py-1.5 text-xs text-muted-foreground">Nenhuma ainda. Crie as suas em “Gerenciar respostas”.</p>}
        {replies.data?.map((r) => (
          <DropdownMenuItem key={r.id} onSelect={() => applyReply(r, true)} className="flex-col items-start gap-0.5">
            <span className="flex items-center gap-1 font-medium">
              {r.fileName && <PaperclipIcon className="size-3.5" aria-label="Com arquivo" />}
              {r.title}
            </span>
            <span className="line-clamp-2 text-xs text-muted-foreground">{r.preview}</span>
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => setManaging(true)}>Gerenciar respostas</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
  const emojiPicker = (
    <Popover open={emojiOpen} onOpenChange={setEmojiOpen}>
      <PopoverTrigger asChild>
        <Button type="button" size="icon" variant="ghost" aria-label="Emojis e figurinhas">
          <SmileIcon />
        </Button>
      </PopoverTrigger>
      <PopoverContent side="top" align="start" className="w-80 p-2" onCloseAutoFocus={(e) => e.preventDefault()}>
        <EmojiStickerPanel onEmoji={insertEmoji} onSticker={(sid) => sticker.mutate(sid)} sending={sticker.isPending} />
      </PopoverContent>
    </Popover>
  )
  const messageBox = (
    <Textarea
      ref={box}
      value={text}
      onChange={(e) => (setText(e.target.value), setPick(0), trackMention(e.target.value, e.target.selectionStart))}
      onKeyDown={onKey}
      onClick={(e) => trackMention(e.currentTarget.value, e.currentTarget.selectionStart)}
      onPaste={(e) => {
        // Imagem copiada (print, foto do site, do Explorer): vira anexo; texto colado segue normal.
        if (attach([...e.clipboardData.files])) e.preventDefault()
      }}
      rows={1}
      maxLength={file || replyFile ? 1000 : 4000}
      placeholder={file || replyFile ? (compact ? 'Legenda' : 'Legenda (opcional) · Enter envia') : compact ? 'Mensagem' : novo ? 'Escreva a mensagem (Enter envia, / abre as respostas rápidas)' : 'Escreva a mensagem (Enter envia, Shift+Enter pula linha)'}
      className={cn('max-h-40 min-h-9 flex-1 resize-none rounded-lg border-transparent bg-white shadow-none dark:bg-[#2a3942]', compact && 'max-h-32 min-h-11 rounded-none border-0 bg-transparent px-1 py-3 text-[16px] shadow-none outline-none focus-visible:border-0 focus-visible:ring-0 dark:bg-transparent')}
      aria-label="Mensagem"
    />
  )
  return (
    <>
    <form
      onSubmit={submit}
      className={cn('relative space-y-2 border-t bg-[#f0f2f5] p-2 dark:bg-[#202c33]', compact && 'border-t-0 bg-[#efeae2] px-1.5 pt-1 pb-[calc(0.375rem+env(safe-area-inset-bottom))] dark:bg-[#0b141a]')}
    >
      {replyTo && (
        <div className="flex items-start gap-2 rounded-md border-l-4 border-l-[color:var(--brand)] bg-muted/60 px-2.5 py-1.5 text-xs">
          <ReplyIcon className="mt-0.5 size-3.5 shrink-0 text-[color:var(--brand)]" />
          <span className="min-w-0 flex-1">
            <span className="block font-medium">Respondendo {replyTo.fromMe ? 'a você' : thread.conversation.category === 'GRUPO' && replyTo.sentByName ? `a ${replyTo.sentByName}` : 'ao cliente'}</span>
            <span className="line-clamp-2 text-muted-foreground">{replyTo.text || ({ imagem: 'Foto', video: 'Vídeo', audio: 'Áudio', documento: replyTo.fileName ?? 'Documento', figurinha: 'Figurinha' } as Record<string, string>)[replyTo.type] || 'Mensagem'}</span>
            {file && <span className="block text-amber-700 dark:text-amber-400">Com arquivo, a resposta vai sem a citação.</span>}
          </span>
          <button type="button" className="rounded p-0.5 hover:bg-background" onClick={onClearReply} aria-label="Cancelar resposta">
            <XIcon className="size-3.5" />
          </button>
        </div>
      )}
      {mentionQ !== null && (
        <div className="absolute bottom-full left-2 z-10 mb-1 w-[min(22rem,calc(100%-1rem))] rounded-lg border bg-popover p-1 text-popover-foreground shadow-lg" role="listbox" aria-label="Mencionar participante">
          <p className="px-2 py-1 text-xs text-muted-foreground">Mencionar · digite para filtrar, ↑↓ escolhe, Enter usa</p>
          {participants.isLoading && <p className="px-2 py-1.5 text-sm text-muted-foreground">Carregando participantes…</p>}
          {participants.error && <p className="px-2 py-1.5 text-sm text-destructive">{errorMessage(participants.error)}</p>}
          {participants.data && mentionList.length === 0 && <p className="px-2 py-1.5 text-sm text-muted-foreground">Ninguém com esse nome no grupo.</p>}
          {mentionList.map((p, i) => (
            <button
              key={p.jid}
              type="button"
              role="option"
              aria-selected={i === Math.min(pick, mentionList.length - 1)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => applyMention(p)}
              className={cn('flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-sm', i === Math.min(pick, mentionList.length - 1) ? 'bg-accent' : 'hover:bg-muted')}
            >
              <span className="truncate font-medium">{p.name ?? (p.phone ? `+${p.phone}` : 'Participante')}</span>
              {p.name && p.phone && <span className="shrink-0 text-xs text-muted-foreground">+{p.phone}</span>}
            </button>
          ))}
        </div>
      )}
      {slash !== null && (
        <div className="absolute bottom-full left-2 z-10 mb-1 w-[min(28rem,calc(100%-1rem))] rounded-lg border bg-popover p-1 text-popover-foreground shadow-lg" role="listbox" aria-label="Respostas rápidas">
          <p className="px-2 py-1 text-xs text-muted-foreground">Respostas rápidas · digite para filtrar, ↑↓ escolhe, Enter usa</p>
          {slashList.length === 0 && <p className="px-2 py-1.5 text-sm text-muted-foreground">Nenhuma resposta com esse nome.</p>}
          {slashList.map((r, i) => (
            <button
              key={r.id}
              type="button"
              role="option"
              aria-selected={i === Math.min(pick, slashList.length - 1)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => applyReply(r)}
              className={cn('flex w-full flex-col items-start rounded-md px-2 py-1.5 text-left text-sm', i === Math.min(pick, slashList.length - 1) ? 'bg-accent' : 'hover:bg-muted')}
            >
              <span className="flex items-center gap-1 font-medium">
                {r.fileName && <PaperclipIcon className="size-3.5" aria-label="Com arquivo" />}
                {r.title}
              </span>
              <span className="line-clamp-1 text-xs text-muted-foreground">{r.fileName ? `${r.fileName} · ` : ''}{r.preview}</span>
            </button>
          ))}
        </div>
      )}
      {replyFile && (
        <div className="flex items-center gap-2 rounded-md border bg-muted/40 px-2 py-1 text-xs">
          <PaperclipIcon className="size-3.5" />
          <span className="min-w-0 flex-1 truncate">{replyFile.fileName}</span>
          <span className="text-muted-foreground">resposta rápida</span>
          <Button type="button" size="sm" variant="ghost" className="h-6 px-2" onClick={() => (setReplyFile(null), setText(''))} aria-label="Remover a resposta rápida com arquivo">
            Remover
          </Button>
        </div>
      )}
      {files.map((f, i) => (
        <div key={`${f.name}-${i}`} className="flex items-center gap-2 rounded-md border bg-muted/40 px-2 py-1 text-xs">
          {previews[i] ? <img src={previews[i]!} alt="Prévia da imagem" className="size-12 rounded object-cover" /> : <PaperclipIcon className="size-3.5" />}
          <span className="min-w-0 flex-1 truncate">{f.name}</span>
          <span className="text-muted-foreground tabular-nums">{(f.size / 1024 / 1024).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB</span>
          <Button type="button" size="sm" variant="ghost" className="h-6 px-2" onClick={() => setFiles((cur) => cur.filter((_, j) => j !== i))} aria-label={`Remover o anexo ${f.name}`}>
            Remover
          </Button>
        </div>
      ))}
      {catalog.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs" aria-label="Produtos do catálogo sugeridos pela IA">
          <span className="text-muted-foreground">Peças do catálogo:</span>
          {catalog.map((p) => (
            <button
              key={p.code}
              type="button"
              className="flex max-w-64 items-center gap-1.5 rounded-full border bg-card px-2 py-1 hover:bg-muted"
              title={`${p.code} · ${p.name}${p.inStock === false ? ' · sem estoque' : ''}${p.url ? ' · clique para pôr o link na mensagem' : ''}`}
              onClick={() => {
                setText((t) => `${t.trim()}${t.trim() ? '\n\n' : ''}${p.name} (cód. ${p.code})${p.url ? `\n${p.url}` : ''}`)
                setCatalog((c) => c.filter((x) => x.code !== p.code))
              }}
            >
              {p.image && <img src={p.image} alt="" className="size-5 shrink-0 rounded object-cover" />}
              <span className="truncate">{p.name}</span>
              {p.inStock === false && <span className="shrink-0 text-amber-700">sem estoque</span>}
            </button>
          ))}
          <button type="button" className="text-muted-foreground hover:underline" onClick={() => setCatalog([])}>
            Fechar
          </button>
        </div>
      )}
      <div className="flex items-end gap-1.5">
        <input
          ref={input}
          type="file"
          multiple
          className="hidden"
          accept="image/jpeg,image/png,image/webp,video/mp4,audio/ogg,audio/mpeg,audio/mp4,.m4a,application/pdf,.doc,.docx,.xls,.xlsx,.csv,.txt,.xml"
          onChange={(e) => {
            const list = [...(e.target.files ?? [])]
            e.target.value = ''
            attach(list)
          }}
        />
        {compact ? (
          <div className="flex min-h-11 min-w-0 flex-1 items-end rounded-3xl bg-white px-1 shadow-sm dark:bg-[#2a3942]">
            {emojiPicker}
            {messageBox}
            {repliesMenu}
            {suggestButton}
            {clipButton}
          </div>
        ) : (
          <>
            {clipButton}
            {repliesMenu}
            {suggestButton}
            {emojiPicker}
          <ShareContactButton conversationId={id} disabled={!!file} />
            {messageBox}
          </>
        )}
        {voice.recording ? (
          <div className="flex items-center gap-1.5">
            <span className="flex items-center gap-1.5 text-sm tabular-nums text-destructive" aria-live="polite">
              <span className="size-2 animate-pulse rounded-full bg-destructive" /> {voice.elapsed}
            </span>
            <Button type="button" size="icon" variant="ghost" onClick={voice.cancel} aria-label="Descartar áudio">
              <Trash2Icon />
            </Button>
            <Button type="button" size="icon" onClick={voice.stop} aria-label="Enviar áudio">
              <SendIcon />
            </Button>
          </div>
        ) : !text.trim() && !file ? (
          <Button type="button" size="icon" className={cn(compact && ROUND_SEND)} onClick={() => void voice.start()} disabled={voice.sending} aria-label="Gravar mensagem de voz">
            {voice.sending ? <Loader2Icon className="animate-spin" /> : <MicIcon />}
          </Button>
        ) : (
          <Button type="submit" size="icon" className={cn(compact && ROUND_SEND)} aria-label={sending ? 'Enviando… (pode continuar escrevendo)' : 'Enviar mensagem'} title={sending ? 'Enviando… (pode continuar escrevendo)' : undefined}>
            {sending ? <Loader2Icon className="animate-spin" /> : <SendIcon />}
          </Button>
        )}
      </div>
    </form>
    {managing && <ManageRepliesDialog onClose={() => setManaging(false)} />}
    </>
  )
}

/**
 * Finalizar atendimento: manda (se quiser) a mensagem de encerramento, tira a conversa do atendente e da fila e
 * arquiva. Se o cliente chamar de novo, começa outro atendimento (fila ou robô).
 */
function FinishButton({ thread }: { thread: Thread }) {
  const qc = useQueryClient()
  const [open, setOpen] = useState(false)
  const [send, setSend] = useState(true)
  const id = thread.conversation.id
  const finish = useMutation({
    mutationFn: () => api.post(`/chat/conversas/${id}/finalizar`, { enviarMensagem: !!thread.closeText && send }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['chat-conversa', id] })
      void qc.invalidateQueries({ queryKey: ['chat-conversas'] })
      toast.success('Atendimento finalizado. Se o cliente chamar de novo, começa um atendimento novo.')
      setOpen(false)
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)} title="Finalizar o atendimento desta conversa">
        <CircleCheckBigIcon /> <span className="hidden @4xl/head:inline">Finalizar</span>
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Finalizar atendimento</DialogTitle>
            <DialogDescription>A conversa sai de quem atende e da fila e vai para as arquivadas. Se o cliente chamar de novo, começa um atendimento novo.</DialogDescription>
          </DialogHeader>
          {thread.closeText ? (
            <label className="flex items-start gap-3 rounded-md border p-3 text-sm">
              <Switch checked={send} onCheckedChange={setSend} className="mt-0.5" aria-label="Enviar a mensagem de encerramento" />
              <span>
                Enviar a mensagem de encerramento
                <span className="mt-1 block text-xs whitespace-pre-wrap text-muted-foreground">“{thread.closeText}”</span>
              </span>
            </label>
          ) : (
            <p className="text-xs text-muted-foreground">A mensagem de encerramento está desligada (Configurações › Regras e horário).</p>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              Cancelar
            </Button>
            <Button onClick={() => finish.mutate()} disabled={finish.isPending}>
              {finish.isPending && <Loader2Icon className="animate-spin" />}
              Finalizar atendimento
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

/** Passar a conversa para um vendedor e arquivar/reabrir. */
/**
 * Marcar como não lida (como no WhatsApp): a conversa fecha e volta a aparecer como não lida na lista. Só onde dá para
 * fechar a conversa, porque abrir de novo marca como lida.
 */
function MarkUnreadButton({ id, onDone }: { id: string; onDone: () => void }) {
  const qc = useQueryClient()
  const mark = useMutation({
    mutationFn: () => api.post(`/chat/conversas/${id}/nao-lida`),
    onSuccess: () => {
      onDone()
      void qc.invalidateQueries({ queryKey: ['chat-conversas'] })
      void qc.invalidateQueries({ queryKey: ['chat-alertas'] })
      toast.success('Conversa marcada como não lida.')
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  return (
    <Button size="sm" variant="outline" disabled={mark.isPending} onClick={() => mark.mutate()} title="Marcar como não lida: fecha a conversa e ela volta a aparecer como não lida" aria-label="Marcar como não lida">
      {mark.isPending ? <Loader2Icon className="animate-spin" /> : <MailIcon />} <span className="hidden @4xl/head:inline">Não lida</span>
    </Button>
  )
}

function ConversationActions({ thread }: { thread: Thread }) {
  const { can } = useAuth()
  const qc = useQueryClient()
  const options = useOptions()
  const id = thread.conversation.id
  const save = useMutation({
    mutationFn: (d: { assignedSellerId?: string | null; status?: 'ABERTA' | 'ARQUIVADA' }) => api.patch(`/chat/conversas/${id}`, d),
    onSuccess: (_r, d) => {
      void qc.invalidateQueries({ queryKey: ['chat-conversa', id] })
      void qc.invalidateQueries({ queryKey: ['chat-conversas'] })
      toast.success(d.status === 'ARQUIVADA' ? 'Conversa arquivada. Se o cliente escrever de novo, ela volta para a lista.' : d.status === 'ABERTA' ? 'Conversa reaberta.' : 'Conversa passada para o vendedor.')
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  if (!can('chat', 'edit')) return null
  const archived = thread.conversation.status === 'ARQUIVADA'
  return (
    <>
      {thread.conversation.category !== 'GRUPO' && <CategoryPicker thread={thread} />}
      <Select value={thread.conversation.assignedSellerId ?? ALL} onValueChange={(v) => save.mutate({ assignedSellerId: v === ALL ? null : v })}>
        <SelectTrigger size="sm" className="w-auto max-w-48" aria-label="Responsável pela conversa">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>Sem responsável</SelectItem>
          {options.data?.sellers.filter((s) => s.active || s.id === thread.conversation.assignedSellerId).map((s) => (
            <SelectItem key={s.id} value={s.id}>
              {s.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Button size="sm" variant="outline" disabled={save.isPending} onClick={() => save.mutate({ status: archived ? 'ABERTA' : 'ARQUIVADA' })} title={archived ? 'Reabrir a conversa' : 'Arquivar a conversa'} aria-label={archived ? 'Reabrir' : 'Arquivar'}>
        {archived ? <ArchiveRestoreIcon /> : <ArchiveIcon />} <span className="hidden @4xl/head:inline">{archived ? 'Reabrir' : 'Arquivar'}</span>
      </Button>
    </>
  )
}

/** Começar conversa com um telefone (o lead, se existir, é ligado pela conversa). */
export function StartDialog({ onClose, onStarted, leadId, phone: initialPhone, external, numberId: initialNumber, name: initialName, sameNumber = false }: { onClose: () => void; onStarted: (id: string) => void; leadId?: string | null; phone?: string | null; external?: string | null; numberId?: string | null; name?: string | null; sameNumber?: boolean }) {
  // Do lead/atendimento (telefone já conhecido) com um número só conectado: abre direto, sem perguntar.
  const autoStart = !!initialPhone
  const numbers = useQuery({ queryKey: ['chat-numeros-envio'], queryFn: () => api.get<NumberRef[]>('/chat/numeros') })
  const connected = (numbers.data ?? []).filter((n) => n.status === 'CONECTADO')
  const [numberId, setNumberId] = useState<string | null>(null)
  const [phone, setPhone] = useState(initialPhone ? (initialPhone.startsWith('+55') ? formatPhone(initialPhone) : initialPhone) : '')
  const [error, setError] = useState<string | null>(null)
  const [initialTyped] = useState(phone)
  // Agenda: o número da agenda do contato vem escolhido (se estiver conectado).
  const chosen = numberId ?? (initialNumber && connected.some((n) => n.id === initialNumber) ? initialNumber : null) ?? connected[0]?.id ?? null
  // Busca pelo nome: na agenda do número escolhido (e na geral), nos vendedores e nos leads.
  const [query, setQuery] = useState('')
  const [pickedName, setPickedName] = useState<string | null>(initialName ?? null)
  const [q, setQ] = useState('')
  useEffect(() => {
    const t = setTimeout(() => setQ(query.trim()), 250)
    return () => clearTimeout(t)
  }, [query])
  const found = useQuery({
    queryKey: ['chat-nova-conversa-busca', chosen, q],
    queryFn: () => api.get<{ key: string; name: string; phone: string; source: string }[]>(`/chat/contatos-para-compartilhar?busca=${encodeURIComponent(q)}${chosen ? `&numero=${chosen}` : ''}`),
    enabled: q.length >= 2,
    placeholderData: keepPreviousData,
  })
  const typing = (v: string) => {
    setPickedName(null)
    // Com letras é busca pelo nome; só números (e símbolos de telefone) é o WhatsApp digitado.
    if (/[a-zA-ZÀ-ÿ]/.test(v)) {
      setQuery(v)
      setPhone('')
    } else {
      setQuery('')
      setPhone(v.trim().startsWith('+') ? v : maskPhone(v))
    }
  }
  const pick = (o: { name: string; phone: string }) => {
    setPickedName(o.name)
    setQuery('')
    setPhone(o.phone.startsWith('+55') ? formatPhone(o.phone) : o.phone)
  }
  const start = useMutation({
    mutationFn: () => api.post<{ id: string }>('/chat/conversas', { numberId: chosen, phone: phone || undefined, leadId: leadId ?? undefined }),
    // Conversa nova: o servidor confere no WhatsApp se o telefone tem conta (leva alguns segundos).
    onMutate: () => toast.loading('Conferindo o número no WhatsApp…', { id: 'chat-start' }),
    onSettled: () => toast.dismiss('chat-start'),
    onSuccess: (r) => onStarted(r.id),
    onError: (err) => setError(errorMessage(err)),
  })
  // Nome ou telefone digitado: pergunta antes de fechar.
  const guard = useCloseGuard(!!query.trim() || isDirty(initialTyped, phone), onClose, 'o contato digitado')
  const tried = useRef(false)
  // Abre direto só com um número conectado e, vindo da agenda de um número, se for esse mesmo número.
  // Telefone clicado numa conversa (sameNumber): direto pelo número da conversa, se o usuário pode usá-lo.
  const direct = autoStart && (sameNumber && !!initialNumber && connected.some((n) => n.id === initialNumber) ? true : connected.length === 1 && (!initialNumber || connected[0]!.id === initialNumber))
  useEffect(() => {
    if (direct && !tried.current && chosen) {
      tried.current = true
      start.mutate()
    }
  }, [direct, chosen, start])
  if (direct && !error) return null
  return (
    <Dialog open onOpenChange={(o) => !o && void guard()}>
      <DialogContent>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            setError(null)
            start.mutate()
          }}
        >
          <DialogHeader>
            <DialogTitle>{autoStart ? 'Conversar no WhatsApp' : 'Nova conversa'}</DialogTitle>
            <DialogDescription>Abre a conversa no chat do CRM (se já existir, continua de onde parou). Use para clientes que pediram contato, nunca para envio em massa.</DialogDescription>
          </DialogHeader>
          {numbers.isLoading ? (
            <TableSkeleton rows={2} />
          ) : numbers.error ? (
            <InlineError error={numbers.error} onRetry={() => void numbers.refetch()} />
          ) : connected.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Nenhum número seu está conectado agora.
              {external && (
                <>
                  {' '}
                  <a href={external} target="_blank" rel="noreferrer noopener" className="font-medium text-foreground underline underline-offset-4">
                    Abrir no WhatsApp do computador
                  </a>
                </>
              )}
            </p>
          ) : (
            <>
              <div className="space-y-1.5">
                <Label htmlFor="chat-start-number">Enviar pelo número</Label>
                <Select value={chosen ?? undefined} onValueChange={setNumberId}>
                  <SelectTrigger id="chat-start-number" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {connected.map((n) => (
                      <SelectItem key={n.id} value={n.id}>
                        {n.name}
                        {n.phone ? ` · ${formatPhone(n.phone)}` : ''}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="chat-start-phone" required>Nome ou WhatsApp do cliente</Label>
                <Input
                  id="chat-start-phone"
                  required={!query}
                  placeholder="Digite o nome (busca na agenda) ou (47) 99999-9999"
                  value={query || phone}
                  onChange={(e) => typing(e.target.value)}
                  autoFocus={!initialPhone}
                  autoComplete="off"
                />
                {pickedName && phone && (
                  <p className="text-xs text-muted-foreground">
                    <span className="font-medium text-foreground">{pickedName}</span> · {phone}
                  </p>
                )}
                {query && (
                  <ul className="max-h-52 overflow-y-auto rounded-md border" aria-label="Contatos encontrados">
                    {q.length < 2 && <li className="p-2.5 text-sm text-muted-foreground">Digite pelo menos 2 letras.</li>}
                    {q.length >= 2 && found.isLoading && <li className="p-2.5 text-sm text-muted-foreground">Buscando…</li>}
                    {q.length >= 2 && found.data?.length === 0 && <li className="p-2.5 text-sm text-muted-foreground">Ninguém com esse nome na agenda deste número, nos vendedores ou nos leads. Digite o WhatsApp.</li>}
                    {found.data?.map((o) => (
                      <li key={o.key}>
                        <button type="button" onClick={() => pick(o)} className="flex w-full items-center gap-2 border-b px-3 py-2 text-left text-sm last:border-b-0 hover:bg-muted">
                          <span className="min-w-0 flex-1">
                            <span className="block truncate font-medium">{o.name}</span>
                            <span className="block text-xs text-muted-foreground">{o.phone.startsWith('+55') ? formatPhone(o.phone) : o.phone}</span>
                          </span>
                          <span className="shrink-0 rounded bg-muted px-1.5 text-xs text-muted-foreground">{o.source}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </>
          )}
          {error && <p className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => void guard()}>
              Cancelar
            </Button>
            <Button type="submit" disabled={!chosen || start.isPending || (!phone && !leadId)}>
              Abrir conversa
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** Formatação do WhatsApp (*negrito*, _itálico_, ~riscado~) como elementos do React (nunca HTML vindo da mensagem). */
/** Texto da mensagem: links clicáveis, formatação do WhatsApp, telefones e as menções (@número vira @Nome). */
function waFormat(text: string, mentions?: Mention[]) {
  const list = mentions ?? []
  if (!list.length) return waFormatBase(text)
  const byId = new Map(list.map((x) => [x.id, x]))
  return text.split(/(@\d{5,20}\b)/).map((part, i) => {
    const m = /^@\d{5,20}$/.test(part) ? byId.get(part.slice(1)) : undefined
    return m ? <MentionChip key={`m${i}`} m={m} /> : <span key={`p${i}`}>{waFormatBase(part)}</span>
  })
}

/**
 * Pessoa mencionada no grupo: clicar abre o menu "Abrir conversa com…" (pelo mesmo número do grupo) e, quando o
 * telefone é conhecido, "Copiar número". O @lid (número escondido pelo WhatsApp) nunca aparece como se fosse telefone.
 */
function MentionChip({ m }: { m: Mention }) {
  const monitor = useContext(MonitorContext)
  const groupId = useContext(ThreadIdContext)
  const { can } = useAuth()
  const navigate = useNavigate()
  const hidden = m.hidden ?? !m.phone
  const phone = m.phone ? formatPhone(m.phone) : null
  const label = m.name ?? (hidden ? 'Participante' : (phone ?? m.id))
  const tip = phone ?? 'número oculto pelo WhatsApp'
  const open = useMutation({
    mutationFn: () => api.post<{ id: string }>(`/chat/conversas/${groupId}/abrir-mencao`, { jid: m.jid ?? `${m.id}@s.whatsapp.net` }),
    onSuccess: (r) => navigate(`/chat?conversa=${r.id}`),
    onError: (e) => toast.error(errorMessage(e), { duration: 8000 }),
  })
  const canOpen = !monitor && !!groupId && can('chat', 'create')
  const chip = (
    <span className="font-medium text-sky-700 dark:text-sky-300" title={tip}>
      @{label}
    </span>
  )
  if (!canOpen && !m.phone) return chip
  return (
    // O clique na menção não marca o balão (modo de encaminhar).
    <span className="contents" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <span role="button" tabIndex={0} className="cursor-pointer rounded font-medium text-sky-700 hover:underline dark:text-sky-300" title={tip}>
            @{label}
          </span>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-64">
          <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
            {m.name ?? 'Participante'} · {tip}
          </DropdownMenuLabel>
          {canOpen && (
            <DropdownMenuItem disabled={open.isPending} onSelect={() => open.mutate()}>
              <MessageCircleIcon /> {open.isPending ? 'Abrindo…' : `Abrir conversa com ${m.name ?? 'esta pessoa'}`}
            </DropdownMenuItem>
          )}
          {m.phone && (
            <DropdownMenuItem
              onSelect={() =>
                void navigator.clipboard.writeText(m.phone!).then(
                  () => toast.success('Número copiado.'),
                  () => toast.error('Não foi possível copiar.'),
                )
              }
            >
              <CopyIcon /> Copiar número
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </span>
  )
}

function waFormatBase(text: string) {
  return splitLinks(text).map((part, i) =>
    part.href ? (
      <a key={`l${i}`} href={part.href} target="_blank" rel="noopener noreferrer nofollow" className="break-all text-sky-700 underline underline-offset-2 hover:text-sky-900 dark:text-sky-300 dark:hover:text-sky-100" title={`Abrir em nova aba: ${part.href}`}>
        {part.text}
      </a>
    ) : (
      <span key={`t${i}`}>{waStyles(part.text, phoneLinks)}</span>
    ),
  )
}

/**
 * Telefone escrito na mensagem ou no cartão de contato: clicar confere se tem WhatsApp e abre a conversa com ele pelo
 * mesmo número da conversa, sem precisar salvar o contato. No monitoramento (só leitura) é só o link de ligar.
 */
function PhoneLink({ phone, children, button = false }: { phone: string; children: ReactNode; button?: boolean }) {
  const monitor = useContext(MonitorContext)
  const numberId = useContext(ThreadNumberContext)
  const { can } = useAuth()
  const navigate = useNavigate()
  const [starting, setStarting] = useState(false)
  const timer = useRef<number | null>(null)
  if (monitor || !can('chat', 'create')) {
    return button ? null : (
      <a href={`tel:${phone}`} className="underline underline-offset-2">
        {children}
      </a>
    )
  }
  // Não passa o clique para o balão (no modo de encaminhar, clicar no balão marca a mensagem).
  const start = (e: React.MouseEvent | React.KeyboardEvent) => {
    e.stopPropagation()
    if (timer.current) window.clearTimeout(timer.current)
    // Duplo/triplo clique é para selecionar e copiar o número; arrastar também. Só o clique simples abre a conversa.
    if ('detail' in e && e.detail > 1) return
    timer.current = window.setTimeout(() => {
      timer.current = null
      if (!button && window.getSelection()?.toString()) return
      setStarting(true)
    }, button ? 0 : 250)
  }
  return (
    <>
      {button ? (
        <Button type="button" size="sm" variant="outline" className="h-7 shrink-0 px-2 text-xs" onClick={start} title={`Conversar no WhatsApp com ${formatPhone(phone)}`}>
          <MessageCircleIcon /> Conversar
        </Button>
      ) : (
        <span
          role="button"
          tabIndex={0}
          onClick={start}
          onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), start(e))}
          className="cursor-pointer text-sky-700 underline underline-offset-2 hover:text-sky-900 dark:text-sky-300 dark:hover:text-sky-100"
          title="Conversar no WhatsApp com este número"
        >
          {children}
        </span>
      )}
      {starting && (
        // A janela é filha do balão no React: os cliques dentro dela não podem marcar a mensagem.
        <span className="contents" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
        <StartDialog
          phone={phone}
          numberId={numberId}
          sameNumber
          onClose={() => setStarting(false)}
          onStarted={(id) => {
            setStarting(false)
            navigate(`/chat?conversa=${id}`)
          }}
        />
        </span>
      )}
    </>
  )
}

/** Trecho de texto com os telefones clicáveis (dentro do negrito/itálico, se for o caso). */
function phoneLinks(text: string): ReactNode[] {
  return splitPhones(text).map((p, i) =>
    p.phone ? (
      <PhoneLink key={i} phone={p.phone}>
        {p.text}
      </PhoneLink>
    ) : (
      p.text
    ),
  )
}

/** *negrito*, _itálico_ e ~riscado~ do WhatsApp; leaf transforma cada pedaço de texto (ex.: telefones clicáveis). */
function waStyles(raw: string, leaf: (t: string) => ReactNode[] = (t) => [t]) {
  // Barra de escape antes de pontuação ("491293622\.", texto vindo de robôs): o WhatsApp não mostra a barra.
  const text = raw.replace(/\\([.!#()+\-|>[\]{}\\])/g, '$1')
  const out: React.ReactElement[] = []
  const re = /([*_~])([^*_~\n]+?)\1/g
  let last = 0
  let k = 0
  const plain = (t: string) => out.push(<Fragment key={k++}>{leaf(t)}</Fragment>)
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m.index > last) plain(text.slice(last, m.index))
    const inner = leaf(m[2]!)
    out.push(m[1] === '*' ? <strong key={k++}>{inner}</strong> : m[1] === '_' ? <em key={k++}>{inner}</em> : <s key={k++}>{inner}</s>)
    last = m.index + m[0].length
  }
  if (last < text.length) plain(text.slice(last))
  return out
}

const SPEEDS = [1, 1.5, 2]
const SPEED_KEY = 'chat-audio-velocidade'
const savedSpeed = () => {
  try {
    const v = Number(localStorage.getItem(SPEED_KEY))
    return SPEEDS.includes(v) ? v : 1
  } catch {
    return 1
  }
}

/** Áudio com velocidade 1x, 1,5x e 2x (como no WhatsApp); a última escolhida vale para os próximos áudios. */
function AudioPlayer({ src }: { src: string }) {
  const ref = useRef<HTMLAudioElement>(null)
  const [speed, setSpeed] = useState(savedSpeed)
  useEffect(() => {
    if (!ref.current) return
    ref.current.defaultPlaybackRate = speed
    ref.current.playbackRate = speed
  }, [speed])
  const next = () => {
    const v = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length]!
    setSpeed(v)
    try {
      localStorage.setItem(SPEED_KEY, String(v))
    } catch {
      // Sem armazenamento: a velocidade vale só para este áudio.
    }
  }
  return (
    <div className="flex max-w-full items-center gap-1.5">
      <audio ref={ref} controls preload="none" src={src} className="max-w-full min-w-0" onPlay={(e) => (e.currentTarget.playbackRate = speed)} />
      <Button type="button" size="sm" variant="secondary" className="h-7 min-w-11 shrink-0 rounded-full px-2 text-xs tabular-nums" onClick={next} title="Velocidade do áudio" aria-label={`Velocidade do áudio: ${String(speed).replace('.', ',')}x`}>
        {String(speed).replace('.', ',')}x
      </Button>
    </div>
  )
}

/** Transcrição do áudio: o texto, se já existe; senão o botão "Transcrever" (Gemini, com a chave do e-mail marketing). */
function Transcript({ m }: { m: Message }) {
  const monitor = useContext(MonitorContext)
  const qc = useQueryClient()
  const [text, setText] = useState<string | null>(m.transcript ?? null)
  const run = useMutation({
    mutationFn: () => api.post<{ transcript: string }>(`/chat/mensagens/${m.id}/transcrever${monitor ? '?monitorar=true' : ''}`),
    onSuccess: (r) => {
      setText(r.transcript)
      void qc.invalidateQueries({ queryKey: ['chat-conversa'] })
    },
    onError: (err) => toast.error(errorMessage(err), { duration: 8000 }),
  })
  const shown = text ?? m.transcript
  if (shown) {
    return (
      <p className="max-w-80 border-l-2 border-current/30 pl-2 text-[13px] break-words whitespace-pre-wrap opacity-90">
        <span className="mb-0.5 block text-xs font-semibold tracking-wide uppercase">Transcrição</span>
        {shown}
      </p>
    )
  }
  return (
    <button type="button" onClick={() => run.mutate()} disabled={run.isPending} className="inline-flex items-center gap-1 text-xs font-medium text-[color:var(--brand)] hover:underline disabled:opacity-60">
      {run.isPending ? <Loader2Icon className="size-3.5 animate-spin" /> : <FileTextIcon className="size-3.5" />}
      {run.isPending ? 'Transcrevendo…' : 'Transcrever'}
    </button>
  )
}

/** Foto da conversa: abre grande por cima do chat (sem sair do CRM), com zoom, botão para baixar e setas para as outras fotos. */
function ImageViewer({ id, src, alt, sticker }: { id: string; src: string; alt: string; sticker?: boolean }) {
  const monitor = useContext(MonitorContext)
  const gallery = useContext(GalleryContext)
  const [open, setOpen] = useState(false)
  const [zoom, setZoom] = useState(false)
  const [index, setIndex] = useState(0)
  // Figurinha não entra na galeria: abre sozinha.
  const list = sticker ? [{ id, alt }] : gallery.length ? gallery : [{ id, alt }]
  const at = Math.min(Math.max(index, 0), list.length - 1)
  const cur = list[at] ?? { id, alt }
  const curSrc = cur.id === id ? src : `/api/chat/midias/${cur.id}${monitor ? '?monitorar=true' : ''}`
  const go = (step: number) => {
    setZoom(false)
    setIndex((i) => Math.min(Math.max(i + step, 0), list.length - 1))
  }
  const openIt = () => {
    setZoom(false)
    setIndex(Math.max(list.findIndex((x) => x.id === id), 0))
    setOpen(true)
  }
  const many = list.length > 1
  return (
    <>
      <button type="button" onClick={openIt} className="block cursor-zoom-in rounded focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none" aria-label="Ver a foto maior">
        <img src={src} alt={alt} className={cn('rounded', sticker ? 'size-32 object-contain' : 'max-h-72 w-auto')} loading="lazy" />
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          className="flex max-h-[95vh] w-auto max-w-[95vw] flex-col gap-2 p-3 sm:max-w-[95vw]"
          onKeyDown={(e) => {
            if (e.key === 'ArrowLeft') go(-1)
            else if (e.key === 'ArrowRight') go(1)
          }}
        >
          <DialogHeader className="sr-only">
            <DialogTitle>Foto da conversa</DialogTitle>
            <DialogDescription>{cur.alt}</DialogDescription>
          </DialogHeader>
          <div className="relative min-h-0 flex-1">
            <div className={cn('h-full overflow-auto rounded bg-muted/40', zoom ? 'cursor-zoom-out' : 'cursor-zoom-in')} onClick={() => setZoom((z) => !z)}>
              <img src={curSrc} alt={cur.alt} className={cn('mx-auto', zoom ? 'max-w-none' : 'max-h-[80vh] max-w-full object-contain')} />
            </div>
            {many && (
              <>
                <Button type="button" size="icon" variant="secondary" className="absolute top-1/2 left-2 size-11 -translate-y-1/2 rounded-full shadow" onClick={() => go(-1)} disabled={at === 0} aria-label="Foto anterior">
                  <ChevronLeftIcon className="size-6" />
                </Button>
                <Button type="button" size="icon" variant="secondary" className="absolute top-1/2 right-2 size-11 -translate-y-1/2 rounded-full shadow" onClick={() => go(1)} disabled={at === list.length - 1} aria-label="Próxima foto">
                  <ChevronRightIcon className="size-6" />
                </Button>
              </>
            )}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-muted-foreground">
              {many && <span className="mr-2 font-semibold text-foreground tabular-nums">{at + 1} de {list.length}</span>}
              {zoom ? 'Tamanho real: clique para ajustar à tela.' : many ? 'Use as setas (ou as do teclado) para passar as fotos.' : 'Clique na foto para ver no tamanho real.'}
            </p>
            <div className="flex gap-2">
              <Button asChild size="sm" variant="outline">
                <a href={curSrc} download>
                  <DownloadIcon /> Baixar
                </a>
              </Button>
              <Button size="sm" onClick={() => setOpen(false)}>
                Fechar
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}

/** Documento que é uma foto (ex.: banner enviado como documento para não perder qualidade): mostra como imagem. */
function imageDocument(m: Pick<Message, 'type' | 'mime' | 'fileName'>) {
  if (m.type !== 'documento') return false
  if (m.mime && /^image\/(jpe?g|pjpeg|png|webp|gif)$/.test(m.mime)) return true
  return (!m.mime || m.mime === 'application/octet-stream') && /\.(jpe?g|png|webp|gif)$/i.test(m.fileName ?? '')
}

/** Vídeo que chegou como documento (vídeo grande ou gravação de tela enviados como arquivo): toca na conversa. */
function videoDocument(m: Pick<Message, 'type' | 'mime' | 'fileName'>) {
  if (m.type !== 'documento') return false
  if (m.mime && /^video\/(mp4|quicktime|webm|3gpp|x-m4v)$/.test(m.mime)) return true
  return (!m.mime || m.mime === 'application/octet-stream') && /\.(mp4|mov|m4v|webm|3gp)$/i.test(m.fileName ?? '')
}

function Bubble({ m }: { m: Message }) {
  const monitor = useContext(MonitorContext)
  if (m.deleted) {
    return (
      <p className="flex items-center gap-1.5 italic opacity-70">
        <BanIcon className="size-3.5" /> {m.fromMe ? 'Você apagou esta mensagem' : 'O contato apagou esta mensagem'}
      </p>
    )
  }
  const src = `/api/chat/midias/${m.id}${monitor ? '?monitorar=true' : ''}`
  const text = m.text && <p className="break-words whitespace-pre-wrap">{waFormat(m.text, m.mentions)}</p>
  const pending = m.mediaStatus === 'PENDENTE' && <p className="text-xs italic opacity-70">Baixando a mídia…</p>
  const missing = (m.mediaStatus === 'GRANDE' || m.mediaStatus === 'ERRO' || m.mediaStatus === 'APAGADA') && (
    <p className="text-xs italic opacity-70">{m.mediaStatus === 'GRANDE' ? 'Arquivo grande (mais de 64 MB): veja no celular.' : m.mediaStatus === 'APAGADA' ? 'Arquivo apagado pelo prazo de guarda (LGPD).' : 'Não foi possível baixar a mídia: veja no celular.'}</p>
  )
  if (m.type === 'imagem' || m.type === 'figurinha') {
    return (
      <div className="space-y-1">
        {m.hasFile ? (
          <ImageViewer id={m.id} src={src} alt={m.text ?? (m.type === 'figurinha' ? 'Figurinha' : 'Foto')} sticker={m.type === 'figurinha'} />
        ) : (
          pending || missing || <p className="text-xs italic opacity-70">Foto</p>
        )}
        {text}
      </div>
    )
  }
  if (m.type === 'audio') {
    return m.hasFile ? (
      <div className="space-y-1">
        <AudioPlayer src={src} />
        <Transcript m={m} />
      </div>
    ) : (
      pending || missing || <p className="text-xs italic">Áudio</p>
    )
  }
  // Vídeo do iPhone (.mov/HEVC) nem sempre toca no navegador: o link baixa o arquivo para abrir no computador.
  if (m.type === 'video')
    return (
      <div className="space-y-1">
        {m.hasFile ? (
          <>
            <video controls preload="metadata" src={src} className="max-h-72 max-w-full rounded" />
            <a href={src} download={m.fileName ?? undefined} className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:underline">
              <DownloadIcon className="size-3" /> Baixar vídeo
            </a>
          </>
        ) : (
          pending || missing
        )}
        {text}
      </div>
    )
  if (m.type === 'contato') return <ContactBubble text={m.text} chat={(phone) => <PhoneLink phone={phone} button>{phone}</PhoneLink>} />
  if (imageDocument(m) && m.hasFile) {
    return (
      <div className="space-y-1">
        <ImageViewer id={m.id} src={src} alt={m.fileName ?? 'Imagem'} />
        <a href={src} download={m.fileName ?? undefined} onClick={(e) => e.stopPropagation()} className="flex items-center gap-2 rounded border bg-background/60 px-2 py-1 text-xs underline-offset-4 hover:underline" title="Baixar o arquivo original">
          <DownloadIcon className="size-3.5 shrink-0" /> <span className="truncate">{m.fileName ?? 'Imagem'}</span>
        </a>
        {text}
      </div>
    )
  }
  if (videoDocument(m) && m.hasFile) {
    return (
      <div className="space-y-1">
        <video controls preload="metadata" src={src} className="max-h-72 max-w-full rounded" />
        <a href={src} download={m.fileName ?? undefined} onClick={(e) => e.stopPropagation()} className="flex items-center gap-2 rounded border bg-background/60 px-2 py-1 text-xs underline-offset-4 hover:underline" title="Baixar o arquivo">
          <DownloadIcon className="size-3.5 shrink-0" /> <span className="truncate">{m.fileName ?? 'Vídeo'}</span>
        </a>
        {text}
      </div>
    )
  }
  if (m.type === 'documento') {
    return (
      <div className="space-y-1">
        {m.hasFile ? (
          <a href={src} target="_blank" rel="noopener noreferrer" className="flex items-center gap-2 rounded border bg-background/60 px-2 py-1.5 underline-offset-4 hover:underline">
            <FileIcon className="size-4 shrink-0" /> <span className="truncate">{m.fileName ?? 'Documento'}</span>
          </a>
        ) : (
          pending || missing || <p className="text-xs italic">{m.fileName ?? 'Documento'}</p>
        )}
        {text}
      </div>
    )
  }
  if (m.type === 'chamada') {
    const video = /vídeo/i.test(m.text ?? '')
    return (
      <p className="flex items-center gap-1.5 font-medium text-amber-800 dark:text-amber-300">
        {video ? <VideoIcon className="size-4 shrink-0" /> : <PhoneIncomingIcon className="size-4 shrink-0" />}
        {m.text}
      </p>
    )
  }
  if (m.type === 'localizacao') {
    const coords = m.text?.match(/(-?\d+\.\d+), (-?\d+\.\d+)$/)
    return (
      <p className="flex items-start gap-1.5">
        <MapPinIcon className="mt-0.5 size-4 shrink-0" />
        {coords ? (
          <a href={`https://www.google.com/maps?q=${coords[1]},${coords[2]}`} target="_blank" rel="noopener noreferrer" className="underline underline-offset-4">
            {m.text}
          </a>
        ) : (
          m.text
        )}
      </p>
    )
  }
  return text ?? <p className="text-xs italic opacity-70">Mensagem</p>
}

/** Tipo do contato: quem não é cliente não vira lead nem pré-venda (em nenhum número). */
function CategoryPicker({ thread }: { thread: Thread }) {
  const qc = useQueryClient()
  const { can } = useAuth()
  const [pending, setPending] = useState<ContactCategory | null>(null)
  const [removeAuto, setRemoveAuto] = useState(true)
  const id = thread.conversation.id
  const save = useMutation({
    mutationFn: (d: { category: ContactCategory; removeAuto?: boolean }) => api.put<{ removedRecord: boolean; removedLead: boolean }>(`/chat/conversas/${id}/tipo`, d),
    onSuccess: (r, d) => {
      setPending(null)
      void qc.invalidateQueries({ queryKey: ['chat-conversa', id] })
      void qc.invalidateQueries({ queryKey: ['chat-conversas'] })
      const extra = [r.removedLead && 'o lead', r.removedRecord && 'a pré-venda'].filter(Boolean).join(' e ')
      toast.success(`Contato marcado como ${CATEGORY_LABEL[d.category].toLowerCase()}.${extra ? ` Excluído(s): ${extra}.` : ''}`)
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  const canRemove = !!(thread.lead || thread.record) && (can('leads', 'delete') || can('pre_vendas', 'delete'))
  return (
    <>
      <Select
        value={thread.conversation.category === ('NOVO' as ContactCategory) ? undefined : thread.conversation.category}
        onValueChange={(v) => {
          const c = v as ContactCategory
          // Outro (não é venda): a pré-venda aberta sai na hora, sem perguntar.
          if (c === 'OUTRO') save.mutate({ category: c, removeAuto: true })
          else if (c !== 'CLIENTE' && canRemove) setPending(c)
          else save.mutate({ category: c })
        }}
      >
        <SelectTrigger size="sm" className="w-auto max-w-48" aria-label="Tipo de contato">
          <SelectValue placeholder="A classificar" />
        </SelectTrigger>
        <SelectContent>
          {(Object.keys(CATEGORY_LABEL) as ContactCategory[]).map((c) => (
            <SelectItem key={c} value={c}>
              {CATEGORY_LABEL[c]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {pending && (
        <Dialog open onOpenChange={(o) => !o && setPending(null)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Marcar como {CATEGORY_LABEL[pending].toLowerCase()}?</DialogTitle>
              <DialogDescription>As próximas mensagens deste telefone não viram lead nem pré-venda, em nenhum número. A conversa continua no chat.</DialogDescription>
            </DialogHeader>
            <label className="flex items-start gap-2 rounded-md border p-3 text-sm">
              <input type="checkbox" className="mt-0.5 size-4" checked={removeAuto} onChange={(e) => setRemoveAuto(e.target.checked)} />
              <span>
                Excluir a pré-venda aberta e o lead que esta conversa criou sozinha
                <span className="block text-xs text-muted-foreground">A pré-venda sai se ainda não foi repassada ao vendedor. O lead só se foi criado pelo WhatsApp, sem outros atendimentos.</span>
              </span>
            </label>
            <DialogFooter>
              <Button variant="outline" onClick={() => setPending(null)}>
                Cancelar
              </Button>
              <Button disabled={save.isPending} onClick={() => save.mutate({ category: pending, removeAuto })}>
                Marcar como {CATEGORY_LABEL[pending].toLowerCase()}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </>
  )
}

/** Aba da ficha do lead: todas as conversas de WhatsApp dele, com a conversa aberta ao lado. */
export function LeadConversations({ leadId }: { leadId: string }) {
  const list = useQuery({ queryKey: ['chat-conversas', 'lead', leadId], queryFn: () => api.get<ListData>(`/chat/conversas?lead=${leadId}`), refetchInterval: 10_000 })
  const [openId, setOpenId] = useState<string | null>(null)
  if (list.isLoading) return <TableSkeleton rows={4} />
  if (list.error) return <ErrorState error={list.error} onRetry={() => list.refetch()} />
  const items = list.data?.items ?? []
  if (!items.length) return <p className="py-6 text-center text-sm text-muted-foreground">Nenhuma conversa de WhatsApp com este lead ainda.</p>
  const current = openId ?? items[0]!.id
  const numbers = new Map((list.data?.numbers ?? []).map((n) => [n.id, n.name]))
  return (
    <div className="space-y-3">
      {items.length > 1 && (
        <div className="flex flex-wrap gap-2">
          {items.map((c) => (
            <Button key={c.id} size="sm" variant={c.id === current ? 'default' : 'outline'} onClick={() => setOpenId(c.id)}>
              <SmartphoneIcon /> {numbers.get(c.numberId) ?? 'Número'} · {when(c.lastMessageAt)}
              {c.unread > 0 && <Badge variant="secondary" className="ml-1 h-5 px-1.5">{c.unread}</Badge>}
            </Button>
          ))}
        </div>
      )}
      <Card className="h-[34rem] gap-0 overflow-hidden p-0">
        <ThreadView id={current} />
      </Card>
    </div>
  )
}

/**
 * Gravação de voz no navegador (microfone só com permissão da pessoa). Chrome grava WebM, Firefox OGG e Safari MP4;
 * o servidor manda como mensagem de voz do WhatsApp. Até 5 minutos.
 */
function useVoiceRecorder(onDone: (file: File) => Promise<void>) {
  const [recording, setRecording] = useState(false)
  const [sending, setSending] = useState(false)
  const [seconds, setSeconds] = useState(0)
  const rec = useRef<MediaRecorder | null>(null)
  const chunks = useRef<Blob[]>([])
  const discard = useRef(false)
  const timer = useRef<ReturnType<typeof setInterval> | null>(null)
  const cleanup = () => {
    if (timer.current) clearInterval(timer.current)
    timer.current = null
    rec.current?.stream.getTracks().forEach((tr) => tr.stop())
    rec.current = null
    setRecording(false)
  }
  useEffect(() => () => {
    discard.current = true
    if (rec.current?.state === 'recording') rec.current.stop()
    cleanup()
  }, [])
  const start = async () => {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') return void toast.error('Este navegador não grava áudio.')
    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    } catch (err) {
      const name = (err as { name?: string })?.name
      return void toast.error(
        name === 'NotFoundError'
          ? 'Nenhum microfone encontrado neste computador. Ligue um microfone (ou fone com microfone) e tente de novo.'
          : name === 'NotReadableError'
            ? 'O microfone está sendo usado por outro programa (ex.: Teams, Meet, WhatsApp Desktop). Feche o outro programa e tente de novo.'
            : 'Sem acesso ao microfone. Clique no cadeado ao lado do endereço do site, permita o microfone e recarregue a página.',
        { duration: 10_000 },
      )
    }
    const type = ['audio/ogg;codecs=opus', 'audio/webm;codecs=opus', 'audio/mp4'].find((m) => MediaRecorder.isTypeSupported(m))
    const r = new MediaRecorder(stream, type ? { mimeType: type } : undefined)
    chunks.current = []
    discard.current = false
    r.ondataavailable = (e) => e.data.size && chunks.current.push(e.data)
    r.onerror = () => {
      discard.current = true
      toast.error('A gravação parou com erro no navegador. Tente de novo; se repetir, confira o microfone escolhido nas configurações do navegador.')
      cleanup()
    }
    r.onstop = () => {
      const mime = r.mimeType || type || 'audio/webm'
      const blob = new Blob(chunks.current, { type: mime })
      cleanup()
      if (discard.current) return
      // Antes sumia sem aviso: gravação vazia (microfone mudo, microfone errado escolhido ou muito curta).
      if (blob.size < 1000) return void toast.error('O áudio ficou vazio: o microfone não captou som. Segure para gravar um pouco mais e confira se o microfone certo está escolhido no navegador.', { duration: 10_000 })
      const ext = mime.includes('ogg') ? 'ogg' : mime.includes('mp4') ? 'm4a' : 'webm'
      setSending(true)
      void onDone(new File([blob], `audio.${ext}`, { type: mime })).finally(() => setSending(false))
    }
    rec.current = r
    r.start(1000)
    setSeconds(0)
    setRecording(true)
    timer.current = setInterval(() => {
      setSeconds((s) => {
        if (s + 1 >= 300) rec.current?.stop()
        return s + 1
      })
    }, 1000)
  }
  return {
    recording,
    sending,
    elapsed: `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`,
    start,
    stop: () => rec.current?.stop(),
    cancel: () => {
      discard.current = true
      rec.current?.stop()
    },
  }
}

/** Som dos avisos e notificação do navegador (preferências deste computador). */
function AlertSettings() {
  const [sound, setSound] = useState(soundOn())
  const [perm, setPerm] = useState(typeof Notification === 'undefined' ? 'unsupported' : Notification.permission)
  return (
    <>
      <Button
        size="sm"
        variant="outline"
        onClick={() => {
          setSoundOn(!sound)
          setSound(!sound)
        }}
        title={sound ? 'Desligar o som dos avisos' : 'Ligar o som dos avisos'}
        aria-label={sound ? 'Desligar o som dos avisos' : 'Ligar o som dos avisos'}
      >
        {sound ? <Volume2Icon /> : <VolumeXIcon />} Som
      </Button>
      {perm === 'default' && (
        <Button size="sm" variant="outline" onClick={() => void Notification.requestPermission().then(setPerm)} title="Avisar mensagem nova mesmo com o CRM em outra aba">
          <BellIcon /> Ativar notificações
        </Button>
      )}
      {perm === 'denied' && (
        <span className="inline-flex items-center gap-1 text-xs text-muted-foreground" title="Libere as notificações para este site nas configurações do navegador">
          <BellOffIcon className="size-3.5" /> Notificações bloqueadas no navegador
        </span>
      )}
    </>
  )
}

/** Filial sugerida pelo DDD do contato (Configurações › Números de WhatsApp). Só sinaliza: não transfere. */
function FilialBadge({ phone }: { phone: string | null | undefined }) {
  const q = useFiliais()
  const f = filialOf(phone, q.data?.rules)
  if (!f) return null
  return (
    <span className={cn('inline-flex items-center whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-medium', FILIAL_COLOR_CLASS[f.color] ?? FILIAL_COLOR_CLASS.azul)} title={`Sugestão pelo DDD ${f.ddd}: atendimento da ${f.name}`}>
      {f.name} · DDD {f.ddd}
    </span>
  )
}
