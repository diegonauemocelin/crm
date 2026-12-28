import { Loader2Icon } from 'lucide-react'
import { type ComponentType, lazy, type ReactNode, Suspense, useEffect } from 'react'
import { createBrowserRouter, Navigate, Outlet, useLocation, useNavigate } from 'react-router'
import { RouterProvider } from 'react-router/dom'
import { ModernLayout } from '@/components/layout/modern-layout'
import { useAuth } from '@/lib/auth'
import { ReauthDialog } from '@/components/reauth-dialog'
import { isDesktopApp, isInstalledApp } from '@/lib/app-movel'
import { NAVIGATION } from '@/lib/navigation'
import { prefsSistema, useSistemaAtual } from '@/lib/sistema-atual'
import { destinoAoEntrar } from '@/lib/sistemas'
import { LoginPage } from '@/pages/auth/login-page'

const RELOAD_FLAG = 'crm-reloaded-after-update'

/**
 * Depois de uma atualização, uma aba que ficou aberta ainda aponta para os arquivos da versão anterior,
 * que deixam de existir no servidor. Nesse caso recarrega a página uma vez para pegar a versão nova.
 */
async function loadWithReload<T>(loader: () => Promise<T>): Promise<T> {
  try {
    const mod = await loader()
    sessionStorageSafe('remove')
    return mod
  } catch (err) {
    if (sessionStorageSafe('get') !== '1') {
      sessionStorageSafe('set')
      window.location.reload()
      return new Promise<T>(() => {})
    }
    throw err
  }
}

function sessionStorageSafe(op: 'get' | 'set' | 'remove'): string | null {
  try {
    if (op === 'get') return sessionStorage.getItem(RELOAD_FLAG)
    if (op === 'set') sessionStorage.setItem(RELOAD_FLAG, '1')
    else sessionStorage.removeItem(RELOAD_FLAG)
  } catch {
    /* armazenamento indisponível: segue sem a proteção contra recarga em laço */
  }
  return null
}

/** Cada tela vira um arquivo JS separado, baixado só quando aberta. */
function page<T>(loader: () => Promise<T>, name: keyof T) {
  const Component = lazy(async () => ({ default: (await loadWithReload(loader))[name] as unknown as ComponentType }))
  return <Component />
}

/** Tela de erro amigável no lugar da mensagem técnica do roteador. */
function RouteError() {
  return (
    <div className="flex min-h-svh flex-col items-center justify-center gap-3 p-6 text-center">
      <p className="text-lg font-semibold">Não foi possível abrir esta tela</p>
      <p className="max-w-md text-sm text-muted-foreground">O sistema pode ter sido atualizado enquanto esta aba estava aberta. Recarregue a página para continuar.</p>
      <button type="button" className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground" onClick={() => window.location.reload()}>
        Recarregar
      </button>
    </div>
  )
}

const pages = {
  // App no celular (PWA): só conversas, painéis liberados e conta.
  appShell: () => page(() => import('@/pages/app/app-celular'), 'AppShell'),
  appConversas: () => page(() => import('@/pages/app/app-celular'), 'AppInicio'),
  appColetas: () => page(() => import('@/pages/app/app-celular'), 'AppColetas'),
  appConversa: () => page(() => import('@/pages/app/app-celular'), 'AppConversa'),
  appPaineis: () => page(() => import('@/pages/app/app-celular'), 'AppPaineis'),
  appMonitor: () => page(() => import('@/pages/app/app-celular'), 'AppMonitor'),
  appGestor: () => page(() => import('@/pages/app/app-gestor'), 'AppGestor'),
  appMonitorConversa: () => page(() => import('@/pages/app/app-celular'), 'AppMonitorConversa'),
  appPainelFrame: () => page(() => import('@/pages/app/app-celular'), 'AppPainelFrame'),
  appConta: () => page(() => import('@/pages/app/app-celular'), 'AppConta'),
  home: () => page(() => import('@/pages/home-page'), 'HomePage'),
  settings: () => page(() => import('@/pages/configuracoes-page'), 'ConfiguracoesPage'),
  audit: () => page(() => import('@/pages/audit-page'), 'AuditPage'),
  canal: () => page(() => import('@/pages/canal-page'), 'CanalPage'),
  monitor: () => page(() => import('@/pages/monitor-page'), 'MonitorPage'),
  updates: () => page(() => import('@/pages/updates-page'), 'UpdatesPage'),
  profile: () => page(() => import('@/pages/profile-page'), 'ProfilePage'),
  preVendas: () => page(() => import('@/pages/atendimento-page'), 'PreVendasPage'),
  prospeccao: () => page(() => import('@/pages/prospeccao-page'), 'ProspeccaoPage'),
  perdasIa: () => page(() => import('@/components/marketing/perdas-ia'), 'PerdasIaPage'),
  qualidadeAtendimento: () => page(() => import('@/pages/qualidade-atendimento-page'), 'QualidadeAtendimentoPage'),
  posVendas: () => page(() => import('@/pages/atendimento-page'), 'PosVendasPage'),
  leads: () => page(() => import('@/pages/leads-page'), 'LeadsPage'),
  leadDetail: () => page(() => import('@/pages/lead-detail-page'), 'LeadDetailPage'),
  leadImport: () => page(() => import('@/pages/lead-import-page'), 'LeadImportPage'),
  carts: () => page(() => import('@/pages/carts-page'), 'CartsPage'),
  captura: () => page(() => import('@/pages/captura-page'), 'CapturaPage'),
  email: () => page(() => import('@/pages/email-page'), 'EmailPage'),
  emailCampaign: () => page(() => import('@/pages/email-campaign-page'), 'EmailCampaignPage'),
  automacoes: () => page(() => import('@/pages/automacoes-page'), 'AutomacoesPage'),
  reativacao: () => page(() => import('@/pages/reativacao-page'), 'ReativacaoPage'),
  brindes: () => page(() => import('@/pages/marketing/brindes'), 'BrindesPage'),
  fidelidade: () => page(() => import('@/pages/marketing/fidelidade'), 'FidelidadePage'),
  meusPontos: () => page(() => import('@/pages/meus-pontos-page'), 'MeusPontosPage'),
  webPush: () => page(() => import('@/pages/marketing/web-push'), 'WebPushPage'),
  gruposWhatsapp: () => page(() => import('@/pages/marketing/grupos-whatsapp'), 'GruposWhatsappPage'),
  perdas: () => page(() => import('@/pages/perdas-page'), 'PerdasPage'),
  recompraLoja: () => page(() => import('@/pages/recompra-loja-page'), 'RecompraLojaPage'),
  appDaLoja: () => page(() => import('@/pages/marketing/app-da-loja'), 'AppDaLojaPage'),
  garantia: () => page(() => import('@/pages/garantia-page'), 'GarantiaPage'),
  recompra: () => page(() => import('@/pages/recompra-page'), 'RecompraPage'),
  meusBrindes: () => page(() => import('@/pages/meus-brindes-page'), 'MeusBrindesPage'),
  automacao: () => page(() => import('@/pages/automacao-page'), 'AutomacaoPage'),
  relatorios: () => page(() => import('@/pages/relatorios-page'), 'RelatoriosPage'),
  vendasAoVivo: () => page(() => import('@/pages/vendas-ao-vivo-page'), 'VendasAoVivoPage'),
  analises: () => page(() => import('@/pages/analises-page'), 'AnalisesPage'),
  chat: () => page(() => import('@/pages/chat-page'), 'ChatPage'),
  chatApp: () => page(() => import('@/pages/chat-app'), 'ChatAppPage'),
  privacidade: () => page(() => import('@/pages/privacidade'), 'PrivacidadePage'),
  cotacaoApp: () => page(() => import('@/pages/cotacao-app'), 'CotacaoAppShell'),
  whatsappDashboard: () => page(() => import('@/pages/whatsapp-dashboard-page'), 'WhatsappDashboardPage'),
  agenda: () => page(() => import('@/pages/agenda-page'), 'AgendaPage'),
  emailDashboard: () => page(() => import('@/pages/email-dashboard-page'), 'EmailDashboardPage'),
  landingPages: () => page(() => import('@/pages/landing-pages-page'), 'LandingPagesPage'),
  seoEcommerce: () => page(() => import('@/pages/seo-ecommerce-page'), 'SeoEcommercePage'),
  concorrentesEcommerce: () => page(() => import('@/pages/concorrentes-ecommerce-page'), 'ConcorrentesEcommercePage'),
  postagens: () => page(() => import('@/pages/postagens-page'), 'PostagensPage'),
  sistemas: () => page(() => import('@/pages/sistemas-page'), 'SistemasPage'),
  postagensIgRetorno: () => page(() => import('@/components/postagens/contas'), 'InstagramRetornoPage'),
  landingEditor: () => page(() => import('@/pages/landing-editor-page'), 'LandingEditorPage'),
  sugestoes: () => page(() => import('@/pages/sugestoes-page'), 'SugestoesPage'),
  sugestoesAnalisar: () => page(() => import('@/pages/sugestoes-page'), 'SugestoesAnalisarPage'),
  consultaProdutos: () => page(() => import('@/pages/consulta-produtos-page'), 'ConsultaProdutosPage'),
  compras: () => page(() => import('@/pages/compras-page'), 'ComprasPage'),
  kits: () => page(() => import('@/pages/kits-page'), 'KitsPage'),
  lojaTributos: () => page(() => import('@/pages/loja-tributos-page'), 'LojaTributosPage'),
  trilha: () => page(() => import('@/pages/trilha-page'), 'TrilhaPage'),
  googleAdsPainel: () => page(() => import('@/pages/google-ads-painel-page'), 'GoogleAdsPainelPage'),
  relatorio: () => page(() => import('@/pages/relatorio-page'), 'RelatorioPage'),
  capturaEditor: () => page(() => import('@/pages/captura-editor-page'), 'CapturaEditorPage'),
  produtosVistos: () => page(() => import('@/pages/produtos-vistos-page'), 'ProdutosVistosPage'),
  catalogo: () => page(() => import('@/pages/catalogo-page'), 'CatalogoPage'),
  unsubscribe: () => page(() => import('@/pages/unsubscribe-page'), 'UnsubscribePage'),
  mktVisao: () => page(() => import('@/pages/marketing/paineis'), 'VisaoGeralPage'),
  mktExecutivo: () => page(() => import('@/pages/marketing/paineis'), 'ExecutivoPage'),
  tvExecutivo: () => page(() => import('@/pages/marketing/paineis'), 'ExecutivoTvPage'),
  mktGoogle: () => page(() => import('@/pages/marketing/plataformas'), 'GoogleAdsMktPage'),
  mktMeta: () => page(() => import('@/pages/marketing/plataformas'), 'MetaAdsPage'),
  mktTiktok: () => page(() => import('@/pages/marketing/plataformas'), 'TikTokAdsPage'),
  mktSocial: () => page(() => import('@/pages/marketing/plataformas'), 'SocialPage'),
  mktInstagram: () => page(() => import('@/pages/marketing/instagram'), 'InstagramPage'),
  mktSeo: () => page(() => import('@/pages/marketing/plataformas'), 'SeoPage'),
  mktLeads: () => page(() => import('@/pages/marketing/paineis'), 'LeadsMktPage'),
  mktEmail: () => page(() => import('@/pages/marketing/paineis'), 'EmailMktPage'),
  mktFunil: () => page(() => import('@/pages/marketing/paineis'), 'FunilPage'),
  mktCampanhas: () => page(() => import('@/pages/marketing/paineis'), 'CampanhasPage'),
  mktRecs: () => page(() => import('@/pages/marketing/paineis'), 'RecomendacoesPage'),
  mktPlano: () => page(() => import('@/pages/marketing/planejamento'), 'PlanejamentoPage'),
  googleShopping: () => page(() => import('@/pages/marketing/google-shopping'), 'GoogleShoppingPage'),
  mktRelatorios: () => page(() => import('@/pages/marketing/relatorios'), 'RelatoriosMktPage'),
  mktMercado: () => page(() => import('@/pages/marketing/mercado'), 'MercadoPage'),
  mktIntegracoes: () => page(() => import('@/pages/marketing/paineis'), 'IntegracoesMktPage'),
  mktpVisao: () => page(() => import('@/pages/marketplaces'), 'MarketplacesVisaoPage'),
  mktpMl: () => page(() => import('@/pages/marketplaces'), 'MercadoLivreAdsPage'),
  mktpMlRetorno: () => page(() => import('@/pages/marketplaces'), 'MlRetornoPage'),
  mktpIntegracoes: () => page(() => import('@/pages/marketplaces'), 'MarketplacesIntegracoesPage'),
  concorrentes: () => page(() => import('@/pages/concorrentes-page'), 'ConcorrentesPage'),
  marketplacePrecos: () => page(() => import('@/pages/marketplace-precos-page'), 'MarketplacePrecosPage'),
  marketplacePlanejamento: () => page(() => import('@/pages/marketplace-planejamento-page'), 'MarketplacePlanejamentoPage'),
  seoMarketplace: () => page(() => import('@/pages/seo-marketplace-page'), 'SeoMarketplacePage'),
  assistPainel: () => page(() => import('@/pages/assistente/painel'), 'AssistentePainelPage'),
  assistPerguntas: () => page(() => import('@/pages/assistente/perguntas'), 'AssistentePerguntasPage'),
  assistPendentes: () => page(() => import('@/pages/assistente/perguntas'), 'AssistentePendentesPage'),
  assistPergunta: () => page(() => import('@/pages/assistente/perguntas'), 'AssistentePerguntaPage'),
  assistRespostas: () => page(() => import('@/pages/assistente/respostas'), 'AssistenteRespostasPage'),
  assistConhecimento: () => page(() => import('@/pages/assistente/conhecimento'), 'AssistenteConhecimentoPage'),
  assistImportar: () => page(() => import('@/pages/assistente/conhecimento'), 'AssistenteImportarPage'),
  assistAplicacoes: () => page(() => import('@/pages/assistente/aplicacoes'), 'AssistenteAplicacoesPage'),
  assistConfig: () => page(() => import('@/pages/assistente/configuracoes'), 'AssistenteConfigPage'),
  fretesPainel: () => page(() => import('@/pages/fretes/painel'), 'FretesPainelPage'),
  fretesCotacao: () => page(() => import('@/pages/fretes/cotacao'), 'FretesCotacaoPage'),
  fretesCotacoes: () => page(() => import('@/pages/fretes/cotacao'), 'FretesCotacoesPage'),
  fretesCotacaoDetalhe: () => page(() => import('@/pages/fretes/cotacao'), 'FretesCotacaoDetalhePage'),
  fretesTabelas: () => page(() => import('@/pages/fretes/tabelas'), 'FretesTabelasPage'),
  fretesTabela: () => page(() => import('@/pages/fretes/tabelas'), 'FretesTabelaPage'),
  fretesTransportadoras: () => page(() => import('@/pages/fretes/transportadoras'), 'FretesTransportadorasPage'),
  fretesCidades: () => page(() => import('@/pages/fretes/cidades'), 'FretesCidadesPage'),
  fretesCampanhas: () => page(() => import('@/pages/fretes/campanhas'), 'FretesCampanhasPage'),
  fretesMlTarifario: () => page(() => import('@/pages/fretes/ml-tarifario'), 'FretesMlTarifarioPage'),
  fretesRastreamento: () => page(() => import('@/pages/fretes/rastreamento'), 'FretesRastreamentoPage'),
  fretesEtiquetas: () => page(() => import('@/pages/fretes/etiquetas'), 'FretesEtiquetasPage'),
  fretesTv: () => page(() => import('@/pages/fretes/tv'), 'FretesTvPage'),
  fretesColetas: () => page(() => import('@/pages/fretes/coletas'), 'FretesColetasPage'),
  fretesFiliais: () => page(() => import('@/pages/fretes/filiais'), 'FretesFiliaisPage'),
  fretesPedidos: () => page(() => import('@/pages/fretes/pedidos'), 'FretesPedidosPage'),
  fretesCtes: () => page(() => import('@/pages/fretes/ctes'), 'FretesCtesPage'),
  fretesCte: () => page(() => import('@/pages/fretes/ctes'), 'FretesCteDetalhePage'),
  fretesDacte: () => page(() => import('@/pages/fretes/dacte'), 'FretesCteDactePage'),
  fretesCotacaoImpressa: () => page(() => import('@/pages/fretes/cotacao-impressa'), 'FretesCotacaoImpressaPage'),
  fretesConciliacao: () => page(() => import('@/pages/fretes/ctes'), 'FretesConciliacaoPage'),
  fretesDiagnostico: () => page(() => import('@/pages/fretes/diagnostico'), 'FretesDiagnosticoPage'),
  fretesConferencia: () => page(() => import('@/pages/fretes/conferencia'), 'FretesConferenciaPage'),
  fretesPoupanca: () => page(() => import('@/pages/fretes/poupanca'), 'FretesPoupancaPage'),
  fretesFaturas: () => page(() => import('@/pages/fretes/faturas'), 'FretesFaturasPage'),
  fretesFatura: () => page(() => import('@/pages/fretes/faturas'), 'FretesFaturaPage'),
  fretesRelatorios: () => page(() => import('@/pages/fretes/relatorios'), 'FretesRelatoriosPage'),
  fretesAlertas: () => page(() => import('@/pages/fretes/relatorios'), 'FretesAlertasPage'),
  comingSoon: () => page(() => import('@/pages/misc-pages'), 'ComingSoonPage'),
  notFound: () => page(() => import('@/pages/misc-pages'), 'NotFoundPage'),
  forgot: () => page(() => import('@/pages/auth/password-pages'), 'ForgotPasswordPage'),
  reset: () => page(() => import('@/pages/auth/password-pages'), 'ResetPasswordPage'),
  setup: () => page(() => import('@/pages/auth/account-setup-page'), 'AccountSetupPage'),
}

function Loader({ fullscreen = false }: { fullscreen?: boolean }) {
  return (
    <div className={fullscreen ? 'flex min-h-svh items-center justify-center' : 'flex justify-center py-16'} aria-busy="true">
      <Loader2Icon className="size-6 animate-spin text-muted-foreground" aria-label="Carregando" />
    </div>
  )
}

function Lazy({ children, fullscreen }: { children: ReactNode; fullscreen?: boolean }) {
  return <Suspense fallback={<Loader fullscreen={fullscreen} />}>{children}</Suspense>
}

/**
 * Servidor fora do ar (atualização em andamento): a sessão continua valendo, então não manda para o login.
 * Consulta o servidor a cada 5 s e recarrega a página quando ele volta (já com a versão nova, depois de um deploy).
 */
function Unavailable() {
  useEffect(() => {
    const check = () =>
      fetch('/api/health', { cache: 'no-store' })
        .then((r) => r.ok && window.location.reload())
        .catch(() => undefined)
    const t = setInterval(check, 5_000)
    return () => clearInterval(t)
  }, [])
  return (
    <div className="flex min-h-svh flex-col items-center justify-center gap-3 p-6 text-center">
      <Loader2Icon className="size-6 animate-spin text-muted-foreground" aria-hidden />
      <p className="font-medium">O sistema está sendo atualizado</p>
      <p className="max-w-sm text-sm text-muted-foreground">Volta sozinho em alguns segundos. Você continua conectado: não precisa entrar de novo.</p>
      <button type="button" className="text-sm underline" onClick={() => window.location.reload()}>
        Tentar agora
      </button>
    </div>
  )
}

/** Exige sessão; conta com senha provisória ou 2FA pendente vai para o assistente de primeiro acesso. */
function Protected() {
  const { me, loading, unavailable } = useAuth()
  const location = useLocation()
  if (unavailable) return <Unavailable />
  if (loading) return <Loader fullscreen />
  if (!me) return <Navigate to="/login" replace state={{ from: `${location.pathname}${location.search}` }} />
  if (me.mustChangePassword || me.pending2faSetup) return <Navigate to="/configurar-conta" replace />
  // Aberto pelo ícone da tela inicial: fica só no app do celular (conversas, painéis e conta).
  // O app de Chat do computador (/chat-app) também é instalado, mas fica nele.
  // App instalado aberto no computador: o layout do WhatsApp Web (/chat-app), também pelo ícone do app do celular.
  // "Abrir o CRM completo" (menu do app de Chat) abre uma janela com o CRM inteiro.
  const fullCrm = fullCrmWindow(location.search)
  // Impressão da cotação (iframe escondido): abre em qualquer janela, também nos apps instalados.
  const stay = (
    <>
      <Outlet />
      <ReauthDialog />
    </>
  )
  if (location.pathname.endsWith('/imprimir')) return stay
  // Janela do app de Cotação: fica só na cotação de frete.
  if (!fullCrm && (location.pathname.startsWith('/cotacao-app') || (cotacaoAppWindow() && isInstalledApp()))) {
    if (location.pathname.startsWith('/cotacao-app')) return stay
    const quote = location.pathname.match(/^\/fretes\/cotacoes\/([0-9a-f-]{36})$/)?.[1]
    return <Navigate to={quote ? `/cotacao-app/cotacoes/${quote}` : '/cotacao-app'} replace />
  }
  // Dentro do app de Chat (janela instalada), abrir uma conversa (botão Conversar, aviso, link) fica no layout do
  // WhatsApp Web, como no WhatsApp: /chat?conversa=... vira /chat-app?conversa=...
  if (!fullCrm && isInstalledApp() && (isDesktopApp() || chatAppWindow()) && location.pathname === '/chat') {
    const conv = new URLSearchParams(location.search).get('conversa')
    return <Navigate to={conv ? `/chat-app?conversa=${conv}` : '/chat-app'} replace />
  }
  if (!fullCrm && isInstalledApp() && isDesktopApp() && location.pathname.startsWith('/app')) {
    const conv = location.pathname.match(/^\/app\/(?:conversa|monitor)\/([0-9a-f-]{36})/)?.[1]
    return <Navigate to={conv ? `/chat-app?conversa=${conv}` : '/chat-app'} replace />
  }
  if (!fullCrm && isInstalledApp() && !location.pathname.startsWith('/app') && !location.pathname.startsWith('/chat-app') && !chatAppWindow()) return <Navigate to={isDesktopApp() ? '/chat-app' : '/app'} replace />
  return (
    <>
      <Outlet />
      <ReauthDialog />
    </>
  )
}

/** Visual Por sistema, o único da Usaparts desde 22/12/2026 (Moderno e Clássico saíram). */
function AppShell() {
  useEntradaPorSistema(true)
  useEffect(() => {
    document.documentElement.classList.add('layout-sistemas')
  }, [])
  return <ModernLayout porSistema />
}

/**
 * Visual "Por sistema": logo depois de entrar (uma vez por aba), quem tem vários sistemas vai para a escolha, ou direto
 * para o último usado se marcou essa opção; quem tem um só vai direto para ele.
 */
function useEntradaPorSistema(ativo: boolean) {
  const { grupos } = useSistemaAtual()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  useEffect(() => {
    if (!ativo || pathname !== '/') return
    try {
      if (sessionStorage.getItem('crm-sistema-entrada')) return
      sessionStorage.setItem('crm-sistema-entrada', '1')
    } catch {
      return
    }
    const destino = destinoAoEntrar(grupos, { ultimo: prefsSistema.ultimo(), direto: prefsSistema.direto() })
    if (destino && destino !== '/') navigate(destino, { replace: true })
    // só na primeira tela depois do login
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ativo])
}

const comingSoon = NAVIGATION.flatMap((g) => g.items)
  .filter((i) => i.phase)
  .map((i) => ({ path: `${i.to.slice(1)}/*`, element: <Lazy>{pages.comingSoon()}</Lazy> }))

const router = createBrowserRouter([
  { path: '/login', element: <LoginPage /> },
  { path: '/esqueci-senha', element: <Lazy fullscreen>{pages.forgot()}</Lazy> },
  { path: '/redefinir-senha', element: <Lazy fullscreen>{pages.reset()}</Lazy> },
  { path: '/configurar-conta', element: <Lazy fullscreen>{pages.setup()}</Lazy> },
  { path: '/descadastro/:token', element: <Lazy fullscreen>{pages.unsubscribe()}</Lazy> },
  // Página do cliente no programa de fidelidade (sem login do CRM: link assinado ou código).
  { path: '/meus-pontos', element: <Lazy fullscreen>{pages.meusPontos()}</Lazy> },
  // Política de privacidade e exclusão de dados (pública: pedida pela Meta na análise do app do Instagram).
  { path: '/privacidade', element: <Lazy fullscreen>{pages.privacidade()}</Lazy> },
  {
    element: <Protected />,
    errorElement: <RouteError />,
    children: [
      // Dashboard executivo na TV, em tela cheia (com login; o link de TV sem login foi retirado).
      { path: 'tv/executivo', element: <Lazy fullscreen>{pages.tvExecutivo()}</Lazy> },
      // App de Chat do computador (instalado pelo Chrome/Edge): só as conversas, com a cara do WhatsApp Web.
      { path: 'chat-app', element: <Lazy fullscreen>{pages.chatApp()}</Lazy> },
      // App de Cotação do computador (instalado pelo Chrome/Edge): só a cotação de frete e o histórico.
      {
        path: 'cotacao-app',
        element: <Lazy fullscreen>{pages.cotacaoApp()}</Lazy>,
        children: [
          { index: true, element: <Lazy>{pages.fretesCotacao()}</Lazy> },
          { path: '/cotacao-app/cotacao', element: <Navigate to="/cotacao-app" replace /> },
          { path: '/cotacao-app/cotacoes', element: <Lazy>{pages.fretesCotacoes()}</Lazy> },
          { path: '/cotacao-app/cotacoes/:id', element: <Lazy>{pages.fretesCotacaoDetalhe()}</Lazy> },
          { path: '*', element: <Navigate to="/cotacao-app" replace /> },
        ],
      },
      {
        // Caminhos completos (/app/...) nas telas de dentro: a trilha de ajuda cobre todas pelo começo /app.
        path: 'app',
        element: <Lazy fullscreen>{pages.appShell()}</Lazy>,
        children: [
          { index: true, element: <Lazy>{pages.appConversas()}</Lazy> },
          { path: '/app/conversa/:id', element: <Lazy>{pages.appConversa()}</Lazy> },
          { path: '/app/monitor/:id', element: <Lazy>{pages.appMonitorConversa()}</Lazy> },
          {
            path: '/app/paineis',
            children: [
              { index: true, element: <Lazy>{pages.appPaineis()}</Lazy> },
              { path: '/app/paineis/monitoramento', element: <Lazy>{pages.appMonitor()}</Lazy> },
              { path: '/app/paineis/gestor', element: <Lazy>{pages.appGestor()}</Lazy> },
              {
                element: <Lazy>{pages.appPainelFrame()}</Lazy>,
                children: [
                  { path: '/app/paineis/vendas', element: <Lazy>{pages.vendasAoVivo()}</Lazy> },
                  { path: '/app/paineis/atendimento', element: <Lazy>{pages.whatsappDashboard()}</Lazy> },
                  { path: '/app/paineis/executivo', element: <Lazy>{pages.mktExecutivo()}</Lazy> },
                  { path: '/app/paineis/email', element: <Lazy>{pages.emailDashboard()}</Lazy> },
                ],
              },
            ],
          },
          { path: '/app/coletas', element: <Lazy>{pages.appColetas()}</Lazy> },
          // Cotação de frete no celular: as mesmas telas da Logística e Fretes, dentro do app.
          { path: '/app/cotacao', element: <div className="p-3 pb-6"><Lazy>{pages.fretesCotacao()}</Lazy></div> },
          { path: '/app/cotacoes', element: <div className="p-3 pb-6"><Lazy>{pages.fretesCotacoes()}</Lazy></div> },
          { path: '/app/cotacoes/:id', element: <div className="p-3 pb-6"><Lazy>{pages.fretesCotacaoDetalhe()}</Lazy></div> },
          { path: '/app/conta', element: <Lazy>{pages.appConta()}</Lazy> },
          { path: '*', element: <Navigate to="/app" replace /> },
        ],
      },
      {
        element: <AppShell />,
        children: [
          { index: true, element: <Lazy>{pages.home()}</Lazy> },
          // Telas de ajuste antigas: agora são seções de Configurações.
          { path: 'usuarios', element: <Navigate to="/configuracoes?secao=usuarios" replace /> },
          { path: 'perfis', element: <Navigate to="/configuracoes?secao=perfis" replace /> },
          { path: 'configuracoes', element: <Lazy>{pages.settings()}</Lazy> },
          { path: 'auditoria', element: <Lazy>{pages.audit()}</Lazy> },
          { path: 'administracao/monitoramento', element: <Lazy>{pages.monitor()}</Lazy> },
          { path: 'atualizacoes', element: <Lazy>{pages.updates()}</Lazy> },
          { path: 'meu-perfil', element: <Lazy>{pages.profile()}</Lazy> },
          { path: 'sistemas', element: <Lazy>{pages.sistemas()}</Lazy> },
          { path: 'pre-vendas', element: <Lazy>{pages.preVendas()}</Lazy> },
          { path: 'atendimento/busca-de-leads', element: <Lazy>{pages.prospeccao()}</Lazy> },
          { path: 'atendimento/perdas-ia', element: <Lazy>{pages.perdasIa()}</Lazy> },
          { path: 'atendimento/qualidade', element: <Lazy>{pages.qualidadeAtendimento()}</Lazy> },
          { path: 'pos-vendas', element: <Lazy>{pages.posVendas()}</Lazy> },
          { path: 'pos-vendas/recompra', element: <Lazy>{pages.recompra()}</Lazy> },
          { path: 'pos-vendas/garantia', element: <Lazy>{pages.garantia()}</Lazy> },
          { path: 'cadastros-atendimento', element: <Navigate to="/configuracoes?secao=listas" replace /> },
          { path: 'leads', element: <Lazy>{pages.leads()}</Lazy> },
          { path: 'leads/importar', element: <Lazy>{pages.leadImport()}</Lazy> },
          { path: 'carrinhos', element: <Lazy>{pages.carts()}</Lazy> },
          { path: 'captura', element: <Lazy>{pages.captura()}</Lazy> },
          { path: 'catalogo/vistos', element: <Lazy>{pages.produtosVistos()}</Lazy> },
          { path: 'catalogo', element: <Lazy>{pages.catalogo()}</Lazy> },
          { path: 'captura/editor/:tipo/:id', element: <Lazy>{pages.capturaEditor()}</Lazy> },
          { path: 'email-marketing', element: <Lazy>{pages.email()}</Lazy> },
          { path: 'email-marketing/dashboard', element: <Lazy>{pages.emailDashboard()}</Lazy> },
          { path: 'email-marketing/:id', element: <Lazy>{pages.emailCampaign()}</Lazy> },
          { path: 'landing-pages', element: <Lazy>{pages.landingPages()}</Lazy> },
          { path: 'landing-pages/:id', element: <Lazy>{pages.landingEditor()}</Lazy> },
          { path: 'seo-ecommerce', element: <Lazy>{pages.seoEcommerce()}</Lazy> },
          { path: 'concorrentes-ecommerce', element: <Lazy>{pages.concorrentesEcommerce()}</Lazy> },
          { path: 'postagens', element: <Lazy>{pages.postagens()}</Lazy> },
          { path: 'postagens/instagram/retorno', element: <Lazy>{pages.postagensIgRetorno()}</Lazy> },
          { path: 'automacoes', element: <Lazy>{pages.automacoes()}</Lazy> },
          { path: 'reativacao', element: <Lazy>{pages.reativacao()}</Lazy> },
          { path: 'brindes', element: <Lazy>{pages.brindes()}</Lazy> },
          { path: 'fidelidade', element: <Lazy>{pages.fidelidade()}</Lazy> },
          { path: 'web-push', element: <Lazy>{pages.webPush()}</Lazy> },
          { path: 'marketing/grupos-whatsapp', element: <Lazy>{pages.gruposWhatsapp()}</Lazy> },
          { path: 'pre-vendas/perdas', element: <Lazy>{pages.perdas()}</Lazy> },
          { path: 'pos-vendas/recompra-loja', element: <Lazy>{pages.recompraLoja()}</Lazy> },
          { path: 'marketing/app-da-loja', element: <Lazy>{pages.appDaLoja()}</Lazy> },
          { path: 'meus-brindes', element: <Lazy>{pages.meusBrindes()}</Lazy> },
          { path: 'automacoes/:id', element: <Lazy>{pages.automacao()}</Lazy> },
          { path: 'relatorios', element: <Lazy>{pages.relatorios()}</Lazy> },
          { path: 'vendas-ao-vivo', element: <Lazy>{pages.vendasAoVivo()}</Lazy> },
          { path: 'analises', element: <Lazy>{pages.analises()}</Lazy> },
          { path: 'google-ads', element: <Lazy>{pages.googleAdsPainel()}</Lazy> },
          { path: 'marketing', element: <Lazy>{pages.mktVisao()}</Lazy> },
          { path: 'marketing/executivo', element: <Lazy>{pages.mktExecutivo()}</Lazy> },
          { path: 'marketing/google-ads', element: <Lazy>{pages.mktGoogle()}</Lazy> },
          { path: 'marketing/meta-ads', element: <Lazy>{pages.mktMeta()}</Lazy> },
          { path: 'marketing/tiktok-ads', element: <Lazy>{pages.mktTiktok()}</Lazy> },
          { path: 'marketing/redes-sociais', element: <Lazy>{pages.mktSocial()}</Lazy> },
          { path: 'marketing/instagram', element: <Lazy>{pages.mktInstagram()}</Lazy> },
          { path: 'marketing/seo', element: <Lazy>{pages.mktSeo()}</Lazy> },
          { path: 'marketing/leads', element: <Lazy>{pages.mktLeads()}</Lazy> },
          { path: 'marketing/email', element: <Lazy>{pages.mktEmail()}</Lazy> },
          { path: 'marketing/funil', element: <Lazy>{pages.mktFunil()}</Lazy> },
          { path: 'marketing/campanhas', element: <Lazy>{pages.mktCampanhas()}</Lazy> },
          { path: 'marketing/recomendacoes', element: <Lazy>{pages.mktRecs()}</Lazy> },
          { path: 'marketing/planejamento', element: <Lazy>{pages.mktPlano()}</Lazy> },
          { path: 'marketing/google-shopping', element: <Lazy>{pages.googleShopping()}</Lazy> },
          { path: 'marketing/relatorios', element: <Lazy>{pages.mktRelatorios()}</Lazy> },
          { path: 'marketing/mercado', element: <Lazy>{pages.mktMercado()}</Lazy> },
          { path: 'fretes/analise-de-mercado', element: <Navigate to="/marketing/mercado" replace /> },
          { path: 'marketing/integracoes', element: <Lazy>{pages.mktIntegracoes()}</Lazy> },
          { path: 'marketplaces', element: <Lazy>{pages.mktpVisao()}</Lazy> },
          { path: 'marketplaces/mercado-livre', element: <Lazy>{pages.mktpMl()}</Lazy> },
          { path: 'marketplaces/mercado-livre/retorno', element: <Lazy>{pages.mktpMlRetorno()}</Lazy> },
          { path: 'marketplaces/integracoes', element: <Lazy>{pages.mktpIntegracoes()}</Lazy> },
          { path: 'marketplaces/concorrentes', element: <Lazy>{pages.concorrentes()}</Lazy> },
          { path: 'marketplaces/precos', element: <Lazy>{pages.marketplacePrecos()}</Lazy> },
          { path: 'marketplaces/shopee', element: <Lazy>{pages.canal()}</Lazy> },
          { path: 'marketplaces/shopee/retorno', element: <Lazy>{pages.canal()}</Lazy> },
          { path: 'marketplaces/amazon', element: <Lazy>{pages.canal()}</Lazy> },
          { path: 'marketplaces/amazon/retorno', element: <Lazy>{pages.canal()}</Lazy> },
          { path: 'marketplaces/amazon/login', element: <Lazy>{pages.canal()}</Lazy> },
          { path: 'marketplaces/tiktok-shop', element: <Lazy>{pages.canal()}</Lazy> },
          { path: 'marketplaces/tiktok-shop/retorno', element: <Lazy>{pages.canal()}</Lazy> },
          { path: 'marketplaces/planejamento', element: <Lazy>{pages.marketplacePlanejamento()}</Lazy> },
          { path: 'marketplaces/seo', element: <Lazy>{pages.seoMarketplace()}</Lazy> },
          { path: 'marketplaces/assistente', element: <Lazy>{pages.assistPainel()}</Lazy> },
          { path: 'marketplaces/assistente/perguntas', element: <Lazy>{pages.assistPerguntas()}</Lazy> },
          { path: 'marketplaces/assistente/perguntas/:id', element: <Lazy>{pages.assistPergunta()}</Lazy> },
          { path: 'marketplaces/assistente/pendentes', element: <Lazy>{pages.assistPendentes()}</Lazy> },
          { path: 'marketplaces/assistente/respostas', element: <Lazy>{pages.assistRespostas()}</Lazy> },
          { path: 'marketplaces/assistente/conhecimento', element: <Lazy>{pages.assistConhecimento()}</Lazy> },
          { path: 'marketplaces/assistente/conhecimento/importar', element: <Lazy>{pages.assistImportar()}</Lazy> },
          { path: 'marketplaces/assistente/aplicacoes', element: <Lazy>{pages.assistAplicacoes()}</Lazy> },
          { path: 'marketplaces/assistente/configuracoes', element: <Lazy>{pages.assistConfig()}</Lazy> },
          { path: 'fretes', element: <Lazy>{pages.fretesPainel()}</Lazy> },
          { path: 'fretes/cotacao', element: <Lazy>{pages.fretesCotacao()}</Lazy> },
          { path: 'fretes/cotacoes', element: <Lazy>{pages.fretesCotacoes()}</Lazy> },
          { path: 'fretes/cotacoes/:id', element: <Lazy>{pages.fretesCotacaoDetalhe()}</Lazy> },
          { path: 'fretes/cotacoes/:id/imprimir', element: <Lazy>{pages.fretesCotacaoImpressa()}</Lazy> },
          { path: 'fretes/tabelas', element: <Lazy>{pages.fretesTabelas()}</Lazy> },
          { path: 'fretes/tabelas/:id', element: <Lazy>{pages.fretesTabela()}</Lazy> },
          { path: 'fretes/transportadoras', element: <Lazy>{pages.fretesTransportadoras()}</Lazy> },
          { path: 'fretes/cidades-atendidas', element: <Lazy>{pages.fretesCidades()}</Lazy> },
          { path: 'fretes/campanhas', element: <Lazy>{pages.fretesCampanhas()}</Lazy> },
          { path: 'fretes/mercado-livre', element: <Lazy>{pages.fretesMlTarifario()}</Lazy> },
          { path: 'fretes/rastreamento', element: <Lazy>{pages.fretesRastreamento()}</Lazy> },
          { path: 'fretes/etiquetas', element: <Lazy>{pages.fretesEtiquetas()}</Lazy> },
          { path: 'fretes/painel-tv', element: <Lazy>{pages.fretesTv()}</Lazy> },
          { path: 'fretes/coletas', element: <Lazy>{pages.fretesColetas()}</Lazy> },
          { path: 'fretes/filiais', element: <Lazy>{pages.fretesFiliais()}</Lazy> },
          { path: 'fretes/pedidos', element: <Lazy>{pages.fretesPedidos()}</Lazy> },
          { path: 'fretes/ctes', element: <Lazy>{pages.fretesCtes()}</Lazy> },
          { path: 'fretes/ctes/:id', element: <Lazy>{pages.fretesCte()}</Lazy> },
          { path: 'fretes/ctes/:id/dacte', element: <Lazy>{pages.fretesDacte()}</Lazy> },
          { path: 'fretes/conciliacao', element: <Lazy>{pages.fretesConciliacao()}</Lazy> },
          { path: 'fretes/diagnostico', element: <Lazy>{pages.fretesDiagnostico()}</Lazy> },
          { path: 'fretes/conferencia', element: <Lazy>{pages.fretesConferencia()}</Lazy> },
          { path: 'fretes/poupanca', element: <Lazy>{pages.fretesPoupanca()}</Lazy> },
          { path: 'fretes/faturas', element: <Lazy>{pages.fretesFaturas()}</Lazy> },
          { path: 'fretes/faturas/:id', element: <Lazy>{pages.fretesFatura()}</Lazy> },
          { path: 'fretes/relatorios', element: <Lazy>{pages.fretesRelatorios()}</Lazy> },
          { path: 'fretes/alertas', element: <Lazy>{pages.fretesAlertas()}</Lazy> },
          { path: 'whatsapp/numeros', element: <Navigate to="/configuracoes?secao=whatsapp-numeros" replace /> },
          { path: 'agenda', element: <Lazy>{pages.agenda()}</Lazy> },
          { path: 'chat', element: <Lazy>{pages.chat()}</Lazy> },
          { path: 'trilha', element: <Lazy>{pages.trilha()}</Lazy> },
          { path: 'consulta-produtos', element: <Lazy>{pages.consultaProdutos()}</Lazy> },
          { path: 'compras', element: <Lazy>{pages.compras()}</Lazy> },
          { path: 'kits', element: <Lazy>{pages.kits()}</Lazy> },
          { path: 'tributos-loja', element: <Lazy>{pages.lojaTributos()}</Lazy> },
          { path: 'sugestoes', element: <Lazy>{pages.sugestoes()}</Lazy> },
          { path: 'sugestoes/analisar', element: <Lazy>{pages.sugestoesAnalisar()}</Lazy> },
          { path: 'whatsapp/dashboard', element: <Lazy>{pages.whatsappDashboard()}</Lazy> },
          { path: 'relatorios/:id', element: <Lazy>{pages.relatorio()}</Lazy> },
          { path: 'leads/configuracoes', element: <Navigate to="/configuracoes?secao=leads-campos" replace /> },
          { path: 'leads/:id', element: <Lazy>{pages.leadDetail()}</Lazy> },
          ...comingSoon,
          { path: '*', element: <Lazy>{pages.notFound()}</Lazy> },
        ],
      },
    ],
  },
])

export default function App() {
  const { loading, unavailable } = useAuth()
  if (unavailable) return <Unavailable />
  if (loading) return <Loader fullscreen />
  return <RouterProvider router={router} />
}

/** Janela aberta pelo app de Cotação do computador (abriu /cotacao-app nesta janela). */
function cotacaoAppWindow() {
  try {
    return sessionStorage.getItem('crm-cotacao-app') === '1'
  } catch {
    return false
  }
}

/** Janela aberta pelo app de Chat do computador (abriu /chat-app nesta janela). */
function chatAppWindow() {
  try {
    return sessionStorage.getItem('crm-chat-app') === '1'
  } catch {
    return false
  }
}

/** Janela aberta por "Abrir o CRM completo" no app de Chat (?completo=1): fica no CRM inteiro, sem voltar ao Chat. */
function fullCrmWindow(search: string) {
  try {
    if (new URLSearchParams(search).get('completo') === '1') sessionStorage.setItem('crm-completo', '1')
    return sessionStorage.getItem('crm-completo') === '1'
  } catch {
    return false
  }
}
