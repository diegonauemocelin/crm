export interface FieldCatalogItem {
  key: string
  label: string
  type: string
  options?: string[]
  custom: boolean
}

export interface FormField {
  key: string
  label: string
  required: boolean
  type?: string
  options?: string[]
}

export type AfterSubmit = 'mensagem' | 'whatsapp' | 'redirect'

export interface CaptureForm {
  id: string
  name: string
  fields: FormField[]
  submitLabel: string
  successMessage: string
  /** Idioma dos textos fixos (avisos, "Selecione", privacidade): pt, es ou en. */
  language?: 'pt' | 'es' | 'en'
  afterSubmit: AfterSubmit
  redirectUrl: string | null
  consentText: string | null
  originName: string
  ownerId: string | null
  customerTypeId: string | null
  brandIds: string[]
  tags: string[]
  createRecord: boolean
  active: boolean
  submissions: number
  popups?: number
  createdAt: string
  /** Códigos para colar no site (vêm prontos do servidor, com a chave do site). */
  embedScript?: string
  embedDiv?: string
  trackingEnabled?: boolean
}

export type Trigger = 'delay' | 'exit' | 'scroll'
export type DeviceRule = 'todos' | 'celular' | 'computador'

export interface CapturePopup {
  id: string
  name: string
  formId: string
  title: string
  text: string | null
  imageUrl: string | null
  trigger: Trigger
  delaySec: number
  scrollPct: number
  include: string[]
  exclude: string[]
  device: DeviceRule
  frequencyDays: number
  color: string
  /** Vazio = usa o do formulário. */
  ownerId: string | null
  customerTypeId: string | null
  brandIds: string[]
  active: boolean
  views: number
  submissions: number
}

export interface WhatsappButton {
  id: string
  name: string
  active: boolean
  sortOrder: number
  submissions: number
  phone: string
  buttonText: string
  title: string
  subtitle: string
  askEmail: boolean
  requireName: boolean
  requireEmail: boolean
  originName: string
  message: string
  position: 'direita' | 'esquerda'
  color: string
  include: string[]
  exclude: string[]
  device: DeviceRule
  ownerId: string | null
  customerTypeId: string | null
  brandIds: string[]
  tags: string[]
  createRecord: boolean
}

export interface AdsTag {
  tagId: string
  formSendTo: string
  whatsappSendTo: string
  loadTag: boolean
}

export interface CaptureSettings {
  privacyUrl: string
  adsTag?: AdsTag
}

export interface Submission {
  id: string
  channel: 'formulario' | 'popup' | 'whatsapp' | 'landing'
  formId: string | null
  popupId: string | null
  leadId: string | null
  recordId: string | null
  data: Record<string, unknown>
  pageUrl: string | null
  device: string | null
  createdAt: string
  form: { name: string } | null
}

export const CHANNEL_LABEL: Record<Submission['channel'], string> = { formulario: 'Formulário no site', popup: 'Pop-up', whatsapp: 'Botão de WhatsApp', landing: 'Landing page' }
export const TRIGGER_LABEL: Record<Trigger, string> = { delay: 'Depois de alguns segundos', exit: 'Ao tentar sair da página', scroll: 'Ao rolar a página' }
export const DEVICE_RULE_LABEL: Record<DeviceRule, string> = { todos: 'Celular e computador', celular: 'Só celular', computador: 'Só computador' }

/** Texto padrão do consentimento (LGPD); {empresa} vira o nome cadastrado em Identidade da empresa. */
/**
 * Modelo do formulário da loja internacional (cliente final da América Latina, em espanhol): pede o país, e o lead
 * entra na região Internacional (segmentos, automações e pré-vendas de fora do Brasil).
 */
export const INTERNATIONAL_FORM = (company: string) => ({
  name: 'Loja internacional · cliente final',
  fields: [
    { key: 'name', label: 'Nombre', required: true },
    { key: 'country', label: 'País', required: true },
    { key: 'phone', label: 'WhatsApp', required: true },
    { key: 'email', label: 'Correo electrónico', required: false },
    { key: 'message', label: '¿Qué pieza buscas? (marca, modelo y código)', required: false },
  ],
  submitLabel: 'Quiero mi cotización',
  successMessage: '¡Gracias! Nuestro equipo te contactará por WhatsApp en breve.',
  language: 'es' as const,
  afterSubmit: 'mensagem' as AfterSubmit,
  consentText: `Quiero recibir ofertas y novedades${company ? ` de ${company}` : ''} por correo electrónico. Puedo cancelar cuando quiera.`,
  originName: 'Loja internacional',
  tags: ['internacional'],
})

export const consentText = (company: string) => `Quero receber ofertas e novidades${company ? ` da ${company}` : ''} por e-mail. Posso cancelar quando quiser.`

/** Uma linha por padrão de página (o painel guarda como lista). */
export const linesOf = (text: string) => text.split('\n').map((l) => l.trim()).filter(Boolean)
