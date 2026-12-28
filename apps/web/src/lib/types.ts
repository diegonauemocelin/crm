export type LayoutMode = 'MODERN' | 'CLASSIC' | 'SISTEMAS'
export type ThemeMode = 'LIGHT' | 'DARK' | 'SYSTEM'
/** Modelo das telas: ATUAL (de sempre) ou NOVO (Minha fila, quadro de pré-vendas, chat com painel do cliente). */
export type ScreenModel = 'ATUAL' | 'NOVO'
export type Action = 'view' | 'create' | 'edit' | 'delete' | 'export'

export interface ModuleDef {
  key: string
  label: string
  group: string
  /** O que cada ação libera neste módulo. */
  help?: string
}

export interface PermissionEntry {
  view: boolean
  create: boolean
  edit: boolean
  delete: boolean
  export: boolean
  scope: 'OWN' | 'UNIT' | 'ALL'
}

export interface Me {
  id: string
  name: string
  /** Como o nome aparece nas mensagens do WhatsApp (vazio = primeiro nome). */
  chatSignature?: string | null
  email: string
  avatarUrl: string | null
  totpEnabled: boolean
  mustChangePassword: boolean
  pending2faSetup: boolean
  layout: LayoutMode
  /** Antes da versão 0.50 o servidor não mandava: vale ATUAL. */
  screens?: ScreenModel
  theme: ThemeMode
  /** Avisos do chat em pop-up; false = só o número no sino. Servidor antigo não manda: vale ligado. */
  chatPopups?: boolean
  /** Avisos de pré-venda nova e de cliente a chamar em pop-up (false = só a marca no sino). */
  attendancePopups?: boolean
  allowLayoutChoice: boolean
  lastLoginAt: string | null
  role: { id: string; name: string; isSystem: boolean; require2fa: boolean }
  /** Vendedor ligado a este login (define a base do perfil "somente os próprios"). */
  seller: { id: string; name: string } | null
  permissions: Record<string, PermissionEntry>
  /** Telas do menu que o perfil não vê (endereços). Servidor antigo não manda: vê todas. */
  hiddenScreens?: string[]
  /** Cotação de frete que o perfil faz (servidor antigo não manda: as duas). */
  freightQuoteMode?: 'VENDA' | 'COMPRA' | 'AMBOS'
  modules: ModuleDef[]
}

export interface Branding {
  appName: string
  shortName: string
  primaryColor: string
  sidebarColor: string
  loginTitle: string
  loginSubtitle: string
  defaultLayout: LayoutMode
  allowLayoutChoice: boolean
  defaultScreens?: ScreenModel
  supportEmail: string
  /** Cor da marca (logo sem imagem, relatórios e e-mails); vazio = a cor de ação (primaryColor). */
  brandColor?: string
  companyInfo?: string
  logoUrl: string | null
  logoDarkUrl: string | null
  faviconUrl: string | null
  /** Ícone do app na tela inicial do celular (vazio = o ícone padrão). */
  appIconUrl?: string | null
}

export interface VersionInfo {
  version: string
  releasedAt: string | null
  commit: string
  buildDate: string
  latestAvailable: string | null
  latestUrl: string | null
  updateCheckEnabled: boolean
  updateAvailable: boolean
  upToDate: boolean
}

export type ChangeType = 'novo' | 'melhoria' | 'correcao' | 'seguranca' | 'infra'

export interface Release {
  version: string
  releasedAt: string
  installedAt: string
  title: string
  current: boolean
  changes: { type: ChangeType; area?: string; text: string }[]
}

export interface UserRow {
  id: string
  name: string
  email: string
  active: boolean
  totpEnabled: boolean
  mustChangePassword: boolean
  lastLoginAt: string | null
  createdAt: string
  locked: boolean
  avatarUrl: string | null
  role: { id: string; name: string; isSystem: boolean }
  unit: { id: string; name: string } | null
  /** Outras unidades que a pessoa acessa (módulo de fretes). */
  extraUnitIds?: string[]
}

export interface RoleRow {
  id: string
  name: string
  description: string | null
  isSystem: boolean
  require2fa: boolean
  /** Horário de acesso (null = sem limite). */
  loginHours?: { enabled: boolean; days: ({ from: string; to: string } | null)[] } | null
  /** Números de WhatsApp que o perfil monitora (vazio = todos). */
  monitorNumberIds?: string[]
  /** Telas do menu escondidas (endereços); vazio = todas as do módulo. */
  hiddenScreens?: string[]
  /** Cotação de frete: de venda, de compra ou as duas. */
  freightQuoteMode?: 'VENDA' | 'COMPRA' | 'AMBOS'
  active: boolean
  userCount: number
  permissions: (PermissionEntry & { module: string })[]
}

export interface AuditRow {
  id: string
  userEmail: string | null
  action: string
  entity: string | null
  entityId: string | null
  ip: string | null
  userAgent: string | null
  data: Record<string, unknown> | null
  createdAt: string
}
