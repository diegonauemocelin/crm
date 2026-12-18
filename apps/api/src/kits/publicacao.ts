// Kits e Combos: regras do cadastro nas lojas (configuração, código do kit e textos da IA). Sem banco e sem rede
// (testes em test/kits.spec.ts).

export const PUBLISH_KEY = 'kits.publicacao'

/** O que a Magazord pede para cadastrar um kit (ids já cadastrados na loja) e como o CRM se comporta. */
export interface PublishConfig {
  /** Id da marca do kit na Magazord (ex.: a marca da empresa). */
  marcaId: number | null
  /** Ids das categorias (a primeira é a principal), ex.: "Kits". */
  categoriaIds: number[]
  /** Id da derivação (ex.: "Padrão") e o item ou o valor dela. */
  derivacaoId: number | null
  derivacaoItemId: number | null
  derivacaoValor: string
  /** Id da tabela de preço onde vai o preço automático do kit. */
  tabelaPrecoId: number | null
  /** Kit nasce ativo na loja? Padrão: não (desativado para conferir antes de vender). */
  ativo: boolean
  /** Começo do código (SKU) do kit: "KIT-" → KIT-000123. */
  codePrefix: string
  /** Cadastrar sozinho os kits aprovados (a cada 10 minutos). */
  auto: boolean
}

const id = (v: unknown) => {
  const n = Number(v)
  return Number.isInteger(n) && n > 0 ? n : null
}

export function cleanPublishConfig(raw: unknown): PublishConfig {
  const r = (raw ?? {}) as Record<string, unknown>
  const prefix = String(r.codePrefix ?? 'KIT-')
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, '')
    .slice(0, 10)
  return {
    marcaId: id(r.marcaId),
    categoriaIds: Array.isArray(r.categoriaIds) ? [...new Set(r.categoriaIds.map(id).filter((x): x is number => x !== null))].slice(0, 10) : [],
    derivacaoId: id(r.derivacaoId),
    derivacaoItemId: id(r.derivacaoItemId),
    derivacaoValor: String(r.derivacaoValor ?? '')
      .trim()
      .slice(0, 60),
    tabelaPrecoId: id(r.tabelaPrecoId),
    ativo: r.ativo === true,
    codePrefix: prefix || 'KIT-',
    auto: r.auto !== false,
  }
}

/** Código (SKU) do kit na loja: prefixo + número do kit com 6 dígitos. */
export const kitSku = (prefix: string, code: number) => `${prefix || 'KIT-'}${String(code).padStart(6, '0')}`

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

/** Descrição em texto (parágrafos e linhas com "- ") para HTML simples da loja. */
export function kitDescriptionHtml(text: string) {
  const blocks = text
    .replace(/\r/g, '')
    .split(/\n{2,}/)
    .map((b) => b.trim())
    .filter(Boolean)
  return blocks
    .map((b) => {
      const lines = b.split('\n').map((l) => l.trim())
      if (lines.every((l) => /^[-•*]\s+/.test(l))) return `<ul>${lines.map((l) => `<li>${esc(l.replace(/^[-•*]\s+/, ''))}</li>`).join('')}</ul>`
      return `<p>${lines.map(esc).join('<br>')}</p>`
    })
    .join('\n')
}

/**
 * Pedido à IA: título e descrição do kit em português (loja Brasil) e em espanhol (loja internacional), com SEO por
 * marca, modelo da máquina e códigos das peças. Sem inventar preço, prazo, garantia ou compatibilidade além do
 * informado.
 */
export function textsPrompt(k: { name: string; machine: string | null; items: { code: string; name: string; quantity: number; refs?: string[]; application?: string | null }[] }) {
  return `Você escreve o cadastro de kits de peças para máquinas pesadas (linha amarela) de uma loja virtual brasileira, com SEO.

Kit: ${k.name}
${k.machine ? `Máquina: ${k.machine}\n` : ''}Peças (JSON): ${JSON.stringify(k.items.slice(0, 30).map((i) => ({ codigo: i.code, nome: i.name, quantidade: i.quantity, referencias: i.refs ?? [], aplicacao: i.application ?? null })))}

Escreva:
1. "titulo": título em português, até 100 caracteres, com o tipo do kit, a marca e o modelo da máquina (se houver) e o número de peças (ex.: "Kit de Filtros JCB 3CX – 4 peças").
2. "descricao": descrição em português, em texto simples: um parágrafo curto sobre para que serve o kit, depois a lista das peças (uma por linha começando com "- ", com quantidade, nome e códigos/referências), e um parágrafo final lembrando de conferir o código original da peça da máquina antes de comprar.
3. "tituloEs" e "descricaoEs": o mesmo em espanhol (América Latina), com os mesmos códigos.

Regras: use só as informações acima. Não invente preço, prazo, garantia, estoque, frete ou compatibilidade com outras máquinas. Não use emojis.
Responda SOMENTE com um JSON: {"titulo":"...","descricao":"...","tituloEs":"...","descricaoEs":"..."}`
}

export function parseKitTexts(raw: string): { title: string; description: string; titleEs: string; descriptionEs: string } | null {
  const m = /\{[\s\S]*\}/.exec(raw.replace(/```(?:json)?/g, ''))
  if (!m) return null
  try {
    const j = JSON.parse(m[0]) as Record<string, unknown>
    const s = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
    const out = { title: s(j.titulo, 100), description: s(j.descricao, 8000), titleEs: s(j.tituloEs, 160), descriptionEs: s(j.descricaoEs, 8000) }
    return out.title && out.description && out.titleEs && out.descriptionEs ? out : null
  } catch {
    return null
  }
}
