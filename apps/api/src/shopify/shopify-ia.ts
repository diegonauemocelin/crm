// Cadastro caprichado para o Shopify com o Gemini: reorganiza título, descrição, linha, código original (OEM), modelos
// compatíveis, SEO e tags a partir do que está na Magazord. A IA só organiza e traduz o que veio do cadastro: nunca
// inventa aplicação, medida ou código (peça errada para máquina pesada é prejuízo e devolução). Funções puras,
// testadas em test/shopify-ia.spec.ts.

import { createHash } from 'node:crypto'

export type Language = 'pt' | 'es' | 'en'

/** Linhas da Usaparts (o "Tipo" no Shopify). */
export const LINES = ['Material Rodante', 'Motor', 'Filtros', 'Vedações e Reparos', 'Hidráulico', 'Elétrico', 'Transmissão', 'Coroa de Giro', 'Motor de Tração e Giro', 'Lâminas', 'FPS (Unhas, Dentes e Suportes)', 'Cabine e Acabamento', 'Outros'] as const

/** Nome da linha na loja internacional (espanhol, para a América Latina) e em inglês. */
const LINE_NAMES: Record<string, { es: string; en: string }> = {
  'Material Rodante': { es: 'Tren de Rodaje', en: 'Undercarriage' },
  Motor: { es: 'Motor', en: 'Engine' },
  Filtros: { es: 'Filtros', en: 'Filters' },
  'Vedações e Reparos': { es: 'Sellos y Kits de Reparación', en: 'Seals and Repair Kits' },
  Hidráulico: { es: 'Hidráulico', en: 'Hydraulic' },
  Elétrico: { es: 'Eléctrico', en: 'Electrical' },
  Transmissão: { es: 'Transmisión', en: 'Transmission' },
  'Coroa de Giro': { es: 'Corona de Giro', en: 'Swing Bearing' },
  'Motor de Tração e Giro': { es: 'Motor de Traslación y Giro', en: 'Travel and Swing Motor' },
  Lâminas: { es: 'Cuchillas', en: 'Blades and Cutting Edges' },
  'FPS (Unhas, Dentes e Suportes)': { es: 'Dientes, Adaptadores y Puntas', en: 'Teeth, Adapters and Tips' },
  'Cabine e Acabamento': { es: 'Cabina y Acabados', en: 'Cab and Trim' },
  Outros: { es: 'Otros', en: 'Other' },
}

/** Linha no idioma da loja (a IA escolhe entre as linhas em português; a loja mostra no idioma escolhido). */
export function lineIn(line: string | null, lang: Language): string | null {
  if (!line) return null
  if (lang === 'pt') return line
  const key = Object.keys(LINE_NAMES).find((k) => k.toLowerCase() === line.toLowerCase())
  return key ? LINE_NAMES[key]![lang] : line
}

export interface SourceProduct {
  code: string
  name: string
  brand: string | null
  categories: string[]
  attributes: { name: string; value: string }[]
  description: string | null
}

export interface AiProduct {
  title: string
  descriptionHtml: string
  line: string
  oem: string | null
  models: string[]
  seoTitle: string
  seoDescription: string
  tags: string[]
}

const LANG: Record<Language, string> = { pt: 'português do Brasil', es: 'espanhol (América Latina)', en: 'inglês' }

/** Texto puro da descrição da Magazord (sem HTML), para o prompt. */
export function plainText(html: string | null | undefined, max = 4000) {
  return (html ?? '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h\d)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim()
    .slice(0, max)
}

export function aiPrompt(p: SourceProduct, lang: Language) {
  return `Você é especialista em cadastro de produtos no Shopify para uma importadora de peças de máquinas pesadas da linha amarela (escavadeiras, retroescavadeiras, pás carregadeiras, tratores de esteira, motoniveladoras). Organize o cadastro abaixo para a loja internacional, escrito em ${LANG[lang]}.

REGRAS (obrigatórias):
- Use SOMENTE as informações do cadastro abaixo. Não invente aplicação, modelo de máquina, medida, material, código ou garantia. Se algo não estiver no cadastro, deixe de fora.
- Não fale de preço, prazo, estoque ou frete.
- Título: tipo da peça + marca da máquina + modelos (se houver) + código original. Sem CAIXA ALTA, sem erros de digitação (ex.: "JHON DEERE" → "John Deere"). Até 120 caracteres.
- Descrição em HTML simples (<p>, <ul>, <li>, <strong>): um parágrafo curto do que é a peça e seções "Aplicação" (modelos do cadastro), "Código original" e "Especificações" (atributos do cadastro), só as que tiverem dado.
- "line": escolha UMA destas linhas: ${LINES.join(', ')}.
- "oem": código original/de referência que aparece no cadastro (ex.: 2612207, AH16683), ou null.
- "models": modelos de máquina citados no cadastro (ex.: "416E", "310K"), sem inventar.
- "seoTitle" até 70 caracteres; "seoDescription" até 160 caracteres.
- "tags": até 8 palavras-chave úteis para busca (marca, linha, modelos, código), sem repetir.

CADASTRO:
Código (SKU): ${p.code}
Nome: ${p.name}
Marca: ${p.brand ?? '-'}
Categorias na loja do Brasil: ${p.categories.join(' > ') || '-'}
Atributos: ${p.attributes.map((a) => `${a.name}: ${a.value}`).join('; ') || '-'}
Descrição atual:
${plainText(p.description) || '-'}

Responda SOMENTE com um JSON: {"title","descriptionHtml","line","oem","models":[],"seoTitle","seoDescription","tags":[]}`
}

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '')

/** Lê a resposta da IA; o que vier fora do formato é descartado (fica o cadastro da Magazord). */
export function parseAi(text: string): AiProduct | null {
  const json = /```(?:json)?\s*([\s\S]*?)```/.exec(text)?.[1] ?? text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)
  let d: Record<string, unknown>
  try {
    d = JSON.parse(json) as Record<string, unknown>
  } catch {
    return null
  }
  const title = str(d.title, 255)
  if (!title) return null
  const line = LINES.find((l) => l.toLowerCase() === str(d.line, 80).toLowerCase()) ?? 'Outros'
  const list = (v: unknown, n: number, max: number) => [...new Set((Array.isArray(v) ? v : []).map((x) => str(x, max)).filter(Boolean))].slice(0, n)
  return {
    title,
    descriptionHtml: typeof d.descriptionHtml === 'string' ? d.descriptionHtml.trim().slice(0, 20_000) : '',
    line,
    oem: str(d.oem, 60) || null,
    models: list(d.models, 20, 40),
    seoTitle: str(d.seoTitle, 70),
    seoDescription: str(d.seoDescription, 160),
    tags: list(d.tags, 8, 40),
  }
}

/**
 * A IA não pode trazer código nem modelo que não esteja no cadastro: OEM e modelos que não aparecem no texto de origem
 * são descartados.
 */
export function keepOnlyKnown(ai: AiProduct, p: SourceProduct): AiProduct {
  const source = `${p.code} ${p.name} ${p.categories.join(' ')} ${p.attributes.map((a) => `${a.name} ${a.value}`).join(' ')} ${plainText(p.description, 20_000)}`.toLowerCase().replace(/[\s\-./]/g, '')
  const known = (v: string) => source.includes(v.toLowerCase().replace(/[\s\-./]/g, ''))
  return { ...ai, oem: ai.oem && known(ai.oem) ? ai.oem : null, models: ai.models.filter(known) }
}

/** Resumo do cadastro de origem + idioma: muda → a IA refaz. */
export function sourceHash(p: SourceProduct, lang: Language) {
  return createHash('sha256').update(JSON.stringify([p, lang])).digest('hex').slice(0, 32)
}
