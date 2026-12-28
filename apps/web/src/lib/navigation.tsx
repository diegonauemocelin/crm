import {
  BoxesIcon,
  PrinterIcon,
  ShieldAlertIcon,
  TractorIcon,
  ActivityIcon,
  AwardIcon,
  BarChart3Icon,
  BotIcon,
  ClipboardListIcon,
  EyeIcon,
  FileClockIcon,
  GiftIcon,
  GraduationCapIcon,
  HeadsetIcon,
  HistoryIcon,
  InboxIcon,
  LayoutDashboardIcon,
  LayoutTemplateIcon,
  CalendarClockIcon,
  BellRingIcon,
  SmartphoneIcon,
  SearchCheckIcon,
  LightbulbIcon,
  MailIcon,
  MegaphoneIcon,
  TargetIcon,
  MessageCircleIcon,
  PackageIcon,
  PackageSearchIcon,
  SettingsIcon,
  ShoppingCartIcon,
  UsersRoundIcon,
  type LucideIcon,
  BookUserIcon,
  BrainCircuitIcon,
  TelescopeIcon,
  CalendarRangeIcon,
  FilterIcon,
  GaugeIcon,
  GlobeIcon,
  MailOpenIcon,
  MusicIcon,
  PlugIcon,
  PresentationIcon,
  ScanSearchIcon,
  Share2Icon,
  CameraIcon,
  UsersIcon,
  FileBarChartIcon,
  ShoppingBagIcon,
  StoreIcon,
  SwordsIcon,
  BadgeDollarSignIcon,
  ClipboardCheckIcon,
  PiggyBankIcon,
  MessageCircleQuestionIcon,
  MessagesSquareIcon,
  SendIcon,
  BookOpenIcon,
  TruckIcon,
  MonitorIcon,
  MapPinnedIcon,
  CalculatorIcon,
  TableIcon,
  Building2Icon,
  FileTextIcon,
  FileCheck2Icon,
  ReceiptIcon,
  RouteIcon,
  RefreshCcwDotIcon,
  BellIcon,
  PieChartIcon,
  TicketPercentIcon, SparklesIcon, StethoscopeIcon, ScaleIcon, TrendingDownIcon, RefreshCcwIcon } from 'lucide-react'
import type { Action } from './types'

export interface NavItem {
  title: string
  to: string
  icon: LucideIcon
  module?: string
  action?: Action
  /** Aparece se a pessoa pode ver qualquer um destes módulos (ex.: Configurações, com seções de vários módulos). */
  anyOf?: string[]
  /** Fase do roadmap em que o módulo chega. Itens futuros aparecem com selo "Em breve". */
  phase?: number
  /** Submenu dentro do grupo (ex.: Marketplaces › Mercado Livre, Shopee...): itens seguidos com o mesmo nome ficam juntos. */
  section?: string
  /** Só o perfil Administrador vê (ex.: Monitoramento). */
  adminOnly?: boolean
}

export interface NavGroup {
  title: string
  items: NavItem[]
}

/** Módulos com seções em Configurações (a tela mostra só as seções de cada um). */
export const SETTINGS_MODULES = ['configuracoes', 'cadastros', 'usuarios', 'perfis', 'whatsapp', 'email_marketing', 'captura', 'mi_config', 'bi']

/** Menu único, usado pelos dois layouts (Moderno e Clássico). Cada item respeita a permissão do perfil. */
export const NAVIGATION: NavGroup[] = [
  {
    title: 'Painéis',
    items: [
      { title: 'Início', to: '/', icon: LayoutDashboardIcon },
      { title: 'Vendas em tempo real', to: '/vendas-ao-vivo', icon: ActivityIcon, module: 'relatorios' },
      { title: 'Atendimento WhatsApp', to: '/whatsapp/dashboard', icon: MessageCircleIcon, module: 'chat' },
      { title: 'Resultados do e-mail', to: '/email-marketing/dashboard', icon: MailIcon, module: 'email_marketing' },
      { title: 'Google Ads', to: '/google-ads', icon: TargetIcon, module: 'google_ads' },
      { title: 'Mercado Livre Ads', to: '/marketplaces/mercado-livre', icon: ShoppingBagIcon, module: 'marketplaces' },
    ],
  },
  {
    title: 'Análise',
    items: [
      { title: 'Análises', to: '/analises', icon: PieChartIcon, anyOf: ['pre_vendas', 'leads', 'chat'] },
      { title: 'Relatórios', to: '/relatorios', icon: BarChart3Icon, module: 'relatorios' },
      { title: 'Produtos vistos', to: '/catalogo/vistos', icon: EyeIcon, module: 'catalogo' },
    ],
  },
  {
    title: 'Atendimento e Vendas',
    items: [
      { title: 'Pré-Vendas', to: '/pre-vendas', icon: HeadsetIcon, module: 'pre_vendas' },
      { title: 'Perdas do mês', to: '/pre-vendas/perdas', icon: TrendingDownIcon, module: 'pre_vendas' },
      { title: 'Pós-Vendas', to: '/pos-vendas', icon: ClipboardListIcon, module: 'pos_vendas' },
      { title: 'Recompra (frota)', to: '/pos-vendas/recompra', icon: TractorIcon, module: 'pos_vendas' },
      { title: 'Recompra (loja)', to: '/pos-vendas/recompra-loja', icon: RefreshCcwIcon, module: 'pos_vendas' },
      { title: 'Garantia e devoluções', to: '/pos-vendas/garantia', icon: ShieldAlertIcon, module: 'garantia' },
      { title: 'Busca de leads', to: '/atendimento/busca-de-leads', icon: SearchCheckIcon, module: 'prospeccao' },
      { title: 'Análise das perdas (IA)', to: '/atendimento/perdas-ia', icon: SparklesIcon, anyOf: ['mi_relatorios', 'cadastros'] },
      { title: 'Chat WhatsApp', to: '/chat', icon: MessageCircleIcon, module: 'chat' },
      { title: 'Agenda de contatos', to: '/agenda', icon: BookUserIcon, module: 'whatsapp' },
      { title: 'Conversas da equipe', to: '/chat?monitorar=1', icon: UsersIcon, module: 'monitoramento' },
      { title: 'Qualidade do atendimento', to: '/atendimento/qualidade', icon: ShieldAlertIcon, module: 'monitoramento' },
      { title: 'Consulta de produtos', to: '/consulta-produtos', icon: PackageSearchIcon, module: 'consulta_produtos' },
      { title: 'Meus brindes', to: '/meus-brindes', icon: GiftIcon, anyOf: ['pre_vendas', 'pos_vendas', 'chat', 'brindes'] },
    ],
  },
  {
    title: 'Compras',
    items: [{ title: 'Cotar peças', to: '/compras', icon: ShoppingBagIcon, module: 'compras' }],
  },
  {
    title: 'Kits e Combos',
    items: [{ title: 'Kits e Combos', to: '/kits', icon: BoxesIcon, module: 'kits' }],
  },
  {
    title: 'Clientes',
    items: [
      { title: 'Base de leads', to: '/leads', icon: UsersRoundIcon, module: 'leads' },
    ],
  },
  {
    title: 'Loja Virtual',
    items: [
      { title: 'Catálogo', to: '/catalogo', icon: PackageIcon, module: 'catalogo' },
      { title: 'Carrinhos abandonados', to: '/carrinhos', icon: ShoppingCartIcon, module: 'carrinhos' },
      { title: 'SEO dos produtos', to: '/seo-ecommerce', icon: SearchCheckIcon, module: 'seo_ecommerce' },
      { title: 'Concorrentes', to: '/concorrentes-ecommerce', icon: ScaleIcon, module: 'concorrentes_ecommerce' },
      { title: 'Tributos na loja', to: '/tributos-loja', icon: ReceiptIcon, module: 'catalogo' },
    ],
  },
  {
    title: 'Marketing',
    items: [
      { title: 'Captura', to: '/captura', icon: MegaphoneIcon, module: 'captura' },
      { title: 'Email marketing', to: '/email-marketing', icon: MailIcon, module: 'email_marketing' },
      { title: 'Landing pages', to: '/landing-pages', icon: LayoutTemplateIcon, module: 'email_marketing' },
      { title: 'Fidelidade', to: '/fidelidade', icon: AwardIcon, module: 'fidelidade' },
      { title: 'Postagens', to: '/postagens', icon: CalendarClockIcon, module: 'postagens' },
      { title: 'Grupos do WhatsApp', to: '/marketing/grupos-whatsapp', icon: UsersRoundIcon, module: 'whatsapp_grupos' },
      { title: 'Web Push', to: '/web-push', icon: BellRingIcon, module: 'web_push' },
      { title: 'App da loja', to: '/marketing/app-da-loja', icon: SmartphoneIcon, module: 'app_loja' },
      { title: 'Automações', to: '/automacoes', icon: BotIcon, module: 'automacoes' },
      { title: 'Reativação de clientes', to: '/reativacao', icon: RefreshCcwDotIcon, module: 'reativacao' },
      { title: 'Controle de brindes', to: '/brindes', icon: GiftIcon, module: 'brindes' },
    ],
  },
  {
    title: 'Resultados de Marketing',
    items: [
      { title: 'Visão geral', to: '/marketing', icon: GaugeIcon, module: 'mi_executivo' },
      { title: 'Dashboard executivo', to: '/marketing/executivo', icon: PresentationIcon, module: 'mi_executivo' },
      { title: 'Google Ads', to: '/marketing/google-ads', icon: TargetIcon, module: 'mi_midia' },
      { title: 'Meta Ads', to: '/marketing/meta-ads', icon: MegaphoneIcon, module: 'mi_midia' },
      { title: 'TikTok Ads', to: '/marketing/tiktok-ads', icon: MusicIcon, module: 'mi_midia' },
      { title: 'Redes sociais', to: '/marketing/redes-sociais', icon: Share2Icon, module: 'mi_social' },
      { title: 'Instagram', to: '/marketing/instagram', icon: CameraIcon, module: 'mi_social' },
      { title: 'SEO e site', to: '/marketing/seo', icon: GlobeIcon, module: 'mi_seo' },
      { title: 'CRM e leads', to: '/marketing/leads', icon: UsersIcon, module: 'mi_comercial' },
      { title: 'E-mail marketing', to: '/marketing/email', icon: MailOpenIcon, module: 'mi_comercial' },
      { title: 'Funil e atribuição', to: '/marketing/funil', icon: FilterIcon, module: 'mi_executivo' },
      { title: 'Análise de campanhas', to: '/marketing/campanhas', icon: ScanSearchIcon, module: 'mi_executivo' },
      { title: 'Recomendações', to: '/marketing/recomendacoes', icon: BrainCircuitIcon, module: 'mi_ia' },
      { title: 'Análise de mercado', to: '/marketing/mercado', icon: TelescopeIcon, module: 'mi_mercado' },
      { title: 'Planejamento', to: '/marketing/planejamento', icon: CalendarRangeIcon, module: 'mi_orcamento' },
      { title: 'Relatórios e alertas', to: '/marketing/relatorios', icon: FileBarChartIcon, module: 'mi_relatorios' },
      { title: 'Frete no Google Shopping', to: '/marketing/google-shopping', icon: TruckIcon, module: 'mi_config' },
      { title: 'Integrações', to: '/marketing/integracoes', icon: PlugIcon, module: 'mi_config' },
    ],
  },
  {
    // Um submenu por marketplace: Mercado Livre, Shopee, Amazon e TikTok Shop.
    title: 'Marketplaces',
    items: [
      { title: 'Visão geral', to: '/marketplaces', icon: StoreIcon, module: 'marketplaces' },
      { title: 'Mercado Livre Ads', to: '/marketplaces/mercado-livre', icon: ShoppingBagIcon, module: 'marketplaces', section: 'Mercado Livre' },
      { title: 'Concorrentes', to: '/marketplaces/concorrentes', icon: SwordsIcon, module: 'marketplaces', section: 'Mercado Livre' },
      { title: 'SEO Marketplace', to: '/marketplaces/seo', icon: SearchCheckIcon, module: 'seo_marketplace', section: 'Mercado Livre' },
      { title: 'Preços e promoções', to: '/marketplaces/precos', icon: BadgeDollarSignIcon, module: 'marketplace_precos', section: 'Mercado Livre' },
      { title: 'Planejamento', to: '/marketplaces/planejamento', icon: ClipboardCheckIcon, module: 'marketplace_planejamento', section: 'Mercado Livre' },
      { title: 'Assistente ML', to: '/marketplaces/assistente', icon: BotIcon, module: 'assist_atendimento', section: 'Mercado Livre' },
      { title: 'Perguntas pendentes', to: '/marketplaces/assistente/pendentes', icon: MessageCircleQuestionIcon, module: 'assist_atendimento', section: 'Mercado Livre' },
      { title: 'Perguntas e respostas', to: '/marketplaces/assistente/perguntas', icon: MessagesSquareIcon, module: 'assist_atendimento', section: 'Mercado Livre' },
      { title: 'Respostas enviadas', to: '/marketplaces/assistente/respostas', icon: SendIcon, module: 'assist_atendimento', section: 'Mercado Livre' },
      { title: 'Base de conhecimento', to: '/marketplaces/assistente/conhecimento', icon: BookOpenIcon, module: 'assist_conhecimento', section: 'Mercado Livre' },
      { title: 'Produtos e aplicações', to: '/marketplaces/assistente/aplicacoes', icon: PackageSearchIcon, module: 'assist_aplicacoes', section: 'Mercado Livre' },
      { title: 'Anúncios e preços', to: '/marketplaces/shopee', icon: BadgeDollarSignIcon, module: 'mkt_shopee', section: 'Shopee' },
      { title: 'Anúncios e preços', to: '/marketplaces/amazon', icon: BadgeDollarSignIcon, module: 'mkt_amazon', section: 'Amazon' },
      { title: 'Anúncios e preços', to: '/marketplaces/tiktok-shop', icon: BadgeDollarSignIcon, module: 'mkt_tiktok', section: 'TikTok Shop' },
    ],
  },
  {
    // Módulo separado de fretes: cada pessoa vê as suas filiais; quem tem acesso a todas vê a visão global.
    title: 'Logística e Fretes',
    items: [
      // 22 telas em seções recolhíveis (Cotação, Operação...), para o menu do sistema não virar uma lista longa.
      { title: 'Painel de fretes', to: '/fretes', icon: GaugeIcon, module: 'fretes_painel' },
      { title: 'Alertas de frete', to: '/fretes/alertas', icon: BellIcon, module: 'fretes_painel' },
      { title: 'Cotação de frete', to: '/fretes/cotacao', icon: CalculatorIcon, module: 'fretes_cotacao', action: 'create', section: 'Cotação' },
      { title: 'Histórico de cotações', to: '/fretes/cotacoes', icon: HistoryIcon, module: 'fretes_cotacao', section: 'Cotação' },
      { title: 'Campanhas de frete', to: '/fretes/campanhas', icon: TicketPercentIcon, module: 'fretes_cotacao', section: 'Cotação' },
      { title: 'Pedidos e expedição', to: '/fretes/pedidos', icon: PackageIcon, module: 'fretes_pedidos', section: 'Operação' },
      { title: 'Agendar coletas', to: '/fretes/coletas', icon: TruckIcon, module: 'fretes_coletas', section: 'Operação' },
      { title: 'Painel de coletas (TV)', to: '/fretes/painel-tv', icon: MonitorIcon, anyOf: ['fretes_painel', 'fretes_coletas'], section: 'Operação' },
      { title: 'Etiquetas (Correios e J&T)', to: '/fretes/etiquetas', icon: PrinterIcon, module: 'fretes_pedidos', section: 'Operação' },
      { title: 'Rastreamento', to: '/fretes/rastreamento', icon: RouteIcon, module: 'fretes_pedidos', section: 'Operação' },
      { title: 'CT-e', to: '/fretes/ctes', icon: FileTextIcon, module: 'fretes_cte', section: 'CT-e e financeiro' },
      { title: 'Faturas de frete', to: '/fretes/faturas', icon: ReceiptIcon, module: 'fretes_financeiro', section: 'CT-e e financeiro' },
      { title: 'Conciliação', to: '/fretes/conciliacao', icon: FileCheck2Icon, module: 'fretes_cte', section: 'CT-e e financeiro' },
      { title: 'Conferência de frete', to: '/fretes/conferencia', icon: ClipboardCheckIcon, module: 'fretes_pedidos', section: 'CT-e e financeiro' },
      { title: 'Poupança de frete', to: '/fretes/poupanca', icon: PiggyBankIcon, module: 'fretes_pedidos', section: 'CT-e e financeiro' },
      { title: 'Relatórios de frete', to: '/fretes/relatorios', icon: FileBarChartIcon, module: 'fretes_cte', section: 'CT-e e financeiro' },
      { title: 'Tabelas de frete', to: '/fretes/tabelas', icon: TableIcon, module: 'fretes_tabelas', section: 'Tabelas e cadastros' },
      { title: 'Diagnóstico das tabelas', to: '/fretes/diagnostico', icon: StethoscopeIcon, module: 'fretes_cte', section: 'Tabelas e cadastros' },
      { title: 'Frete no Mercado Livre', to: '/fretes/mercado-livre', icon: StoreIcon, module: 'fretes_tabelas', section: 'Tabelas e cadastros' },
      { title: 'Transportadoras', to: '/fretes/transportadoras', icon: TruckIcon, module: 'fretes_transportadoras', section: 'Tabelas e cadastros' },
      { title: 'Cidades atendidas', to: '/fretes/cidades-atendidas', icon: MapPinnedIcon, module: 'fretes_transportadoras', section: 'Tabelas e cadastros' },
      { title: 'Filiais e integrações', to: '/fretes/filiais', icon: Building2Icon, module: 'fretes_filiais', section: 'Tabelas e cadastros' },
    ],
  },
  {
    title: 'Sugestões',
    items: [
      { title: 'Minhas sugestões', to: '/sugestoes', icon: LightbulbIcon },
      { title: 'Analisar sugestões', to: '/sugestoes/analisar', icon: InboxIcon, module: 'sugestoes' },
    ],
  },
  {
    title: 'Administração',
    items: [
      // Um lugar só para todos os ajustes: empresa, equipe e acesso, atendimento, WhatsApp, marketing e integrações.
      { title: 'Configurações', to: '/configuracoes', icon: SettingsIcon, anyOf: SETTINGS_MODULES },
      { title: 'Auditoria', to: '/auditoria', icon: FileClockIcon, module: 'auditoria' },
      { title: 'Monitoramento', to: '/administracao/monitoramento', icon: ActivityIcon, adminOnly: true },
    ],
  },
  {
    title: 'Sistema',
    items: [
      { title: 'Trilha de conhecimento', to: '/trilha', icon: GraduationCapIcon },
      { title: 'Atualizações', to: '/atualizacoes', icon: HistoryIcon },
    ],
  },
]

/** Telas "Em breve" só aparecem para o administrador do sistema: para os outros, seriam um clique sem resultado. */
export function visibleNavigation(can: (module: string, action?: Action) => boolean, isAdmin = false, hidden: string[] = []): NavGroup[] {
  const allowed = (i: NavItem) => !hidden.includes(i.to) && (!i.phase || isAdmin) && (!i.adminOnly || isAdmin) && (i.anyOf ? i.anyOf.some((m) => can(m, 'view')) : !i.module || can(i.module, i.action ?? 'view'))
  return NAVIGATION.map((g) => ({ ...g, items: g.items.filter(allowed) })).filter(
    (g) => g.items.length > 0,
  )
}

/**
 * Telas do menu de um módulo, para o perfil escolher quais vê (Perfis de acesso). Fica de fora o que não depende de
 * módulo (Início, Minhas sugestões) e Configurações (as seções já seguem cada módulo).
 */
export function screensOfModule(module: string): { to: string; title: string; group: string; section?: string }[] {
  const out: { to: string; title: string; group: string; section?: string }[] = []
  for (const g of NAVIGATION)
    for (const i of g.items) {
      if (i.adminOnly || i.to === '/configuracoes' || out.some((x) => x.to === i.to)) continue
      if (i.module === module || i.anyOf?.includes(module)) out.push({ to: i.to, title: i.title, group: g.title, section: i.section })
    }
  return out
}

/** A tela do menu está escondida para o perfil? Só a própria tela: as de detalhe (ex.: /fretes/ctes/:id) seguem o módulo. */
export function screenHidden(hidden: string[] | undefined, pathname: string, search = ''): boolean {
  if (!hidden?.length) return false
  const it = findNavItem(pathname, search)?.item
  return !!it && hidden.includes(it.to) && pathname === (it.to.split('?')[0] ?? '')
}

/**
 * Item do menu da tela atual: o de endereço mais específico (/email-marketing/dashboard ganha de /email-marketing).
 * Item com parâmetros (/chat?monitorar=1) só vale quando o endereço tem os mesmos parâmetros (search).
 */
export function findNavItem(pathname: string, search = ''): { group: NavGroup; item: NavItem } | null {
  const current = new URLSearchParams(search)
  let best: { group: NavGroup; item: NavItem } | null = null
  for (const group of NAVIGATION) {
    for (const item of group.items) {
      const [path = '', query] = item.to.split('?')
      const params = [...new URLSearchParams(query ?? '').entries()]
      const pathHit = path === '/' ? pathname === '/' : pathname === path || pathname.startsWith(`${path}/`)
      const hit = pathHit && params.every(([k, v]) => current.get(k) === v)
      if (hit && (!best || item.to.length > best.item.to.length)) best = { group, item }
    }
  }
  return best
}
