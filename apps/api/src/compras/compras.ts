/**
 * Compras (funções puras, testadas em test/compras.spec.ts): leitura da tabela do fornecedor, chaves dos códigos para
 * achar a mesma peça em fornecedores diferentes, agrupamento da busca e o texto da cotação pelo WhatsApp.
 */
import { fold } from '../tcar/tcar'

/** Colunas que a tabela do fornecedor pode ter. Código e descrição são obrigatórias. */
export const ITEM_COLUMNS = {
  code: 'Código do fornecedor',
  ref1: 'Referência (original/OEM)',
  ref2: 'Referência 2',
  ref3: 'Referência 3',
  name: 'Descrição',
  brand: 'Marca',
  unit: 'Unidade',
  price: 'Preço',
  photo: 'Foto (link)',
} as const
export type ItemColumn = keyof typeof ITEM_COLUMNS
export type ColumnMap = Partial<Record<ItemColumn, number>>

const GUESS: Record<ItemColumn, RegExp> = {
  code: /^(cod(igo)?|cod\.?|cd)( (do |da )?(fornecedor|forn|produto|prod|item|interno|peca|mercadoria))?$|^sku$|^item$|^ref(erencia)? (do )?fornecedor$|^(n|no|num|numero) (da )?peca$|^part ?(no|nr|n)$/,
  ref1: /^(ref(erencia)?|referencia original|cod(igo)? original|cod(igo)? oem|original|oem|part ?number|pn|cod(igo)? (de )?fabrica|cod(igo)? (do )?fabricante|numero original|cod(igo)? montadora|cod(igo)? genuino)( ?1)?$/,
  ref2: /^(ref(erencia)?|referencia original|cod(igo)? original|oem|part ?number|pn) ?2$|^cross|^equivalen|^similar/,
  ref3: /^(ref(erencia)?|referencia original|cod(igo)? original|oem|part ?number|pn) ?3$|^aplicacao cod/,
  name: /^(descricao|desc\.?|descr|descricao (do |da )?(produto|peca|item|mercadoria)|produto|nome|nome (do |da )?(produto|peca)|titulo|item descricao|denominacao|discriminacao|especificacao)$/,
  brand: /^(marca|fabricante|montadora)$/,
  unit: /^(un|und|unid|unidade|u\.?m\.?)$/,
  price: /^(preco|valor|vlr|vl|preco unitario|valor unitario|preco liquido|preco venda|preco (r\$|rs)|unitario|pr unit|tabela)/,
  photo: /^(foto|imagem|image|link (da )?(foto|imagem)|url (da )?(foto|imagem))/,
}

const norm = (s: string) => fold(String(s ?? '')).replace(/[^a-z0-9$ ]+/g, ' ').replace(/\s+/g, ' ').trim()

/**
 * Acha a linha de títulos e sugere a coluna de cada campo, com a planilha como veio (colunas a mais, filtro no
 * cabeçalho, títulos com acento ou maiúsculas). Sem coluna de código do fornecedor, o código original/OEM vira o código
 * (ex.: "GRUPO | CÓDIGO ORIGINAL | DESCRIÇÃO"). Sem títulos conhecidos, olha o conteúdo: a coluna com cara de código e a
 * de texto mais longo.
 */
export function guessColumns(rows: string[][]): { headerRow: number; map: ColumnMap } {
  const limit = Math.min(rows.length, 30)
  for (let i = 0; i < limit; i++) {
    const h = (rows[i] ?? []).map(norm)
    const map: ColumnMap = {}
    for (const k of Object.keys(GUESS) as ItemColumn[]) {
      const idx = h.findIndex((x, j) => x && GUESS[k].test(x) && !Object.values(map).includes(j))
      if (idx >= 0) map[k] = idx
    }
    if (map.code === undefined && map.ref1 !== undefined) {
      map.code = map.ref1
      delete map.ref1
    }
    if (map.code !== undefined && map.name !== undefined) return { headerRow: i, map }
  }
  return guessByContent(rows)
}

const isCodeLike = (v: string) => /^[A-Za-z0-9][A-Za-z0-9./-]{2,24}$/.test(v) && /\d/.test(v)
const isText = (v: string) => /[A-Za-zÀ-ÿ]{3,}/.test(v) && v.length >= 4

/** Pelo conteúdo: a 1ª linha preenchida é o título; código = coluna quase toda com cara de código; descrição = texto mais longo. */
function guessByContent(rows: string[][]): { headerRow: number; map: ColumnMap } {
  const headerRow = Math.max(0, rows.findIndex((r) => r?.some((c) => String(c ?? '').trim())))
  const data = rows.slice(headerRow + 1, headerRow + 81).filter((r) => r?.some((c) => String(c ?? '').trim()))
  if (data.length < 3) return { headerRow: 0, map: {} }
  const width = Math.min(40, Math.max(...data.map((r) => r.length)))
  const stats = Array.from({ length: width }, (_, j) => {
    const vals = data.map((r) => String(r[j] ?? '').trim()).filter(Boolean)
    return {
      j,
      fill: vals.length / data.length,
      code: vals.filter(isCodeLike).length / data.length,
      text: vals.filter(isText).length / data.length,
      avg: vals.reduce((a, v) => a + v.length, 0) / Math.max(1, vals.length),
      distinct: new Set(vals).size / Math.max(1, vals.length),
      price: vals.filter((v) => parsePrice(v) !== null && /[.,]\d{2}$/.test(v)).length / data.length,
    }
  })
  const code = stats.filter((s) => s.code >= 0.8 && s.distinct >= 0.9).sort((a, b) => b.code - a.code || b.distinct - a.distinct)[0]
  const name = stats.filter((s) => s.j !== code?.j && s.text >= 0.8).sort((a, b) => b.avg - a.avg)[0]
  if (!code || !name) return { headerRow: 0, map: {} }
  const map: ColumnMap = { code: code.j, name: name.j }
  const price = stats.filter((s) => s.j !== code.j && s.j !== name.j && s.price >= 0.8)[0]
  if (price) map.price = price.j
  return { headerRow, map }
}

/** Chave do código: maiúsculo, só letras e números ("320/04460" e "320-04460" viram "32004460"). */
export function codeKey(s: string | null | undefined) {
  return fold(String(s ?? ''))
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
}

/** Preço da tabela: "R$ 1.234,56", "1234.56", "1,234.56" (null quando não é número). */
export function parsePrice(v: string | null | undefined): number | null {
  let s = String(v ?? '')
    .replace(/[R$\s]|US\$|USD|BRL/gi, '')
    .trim()
  if (!s) return null
  const lastComma = s.lastIndexOf(',')
  const lastDot = s.lastIndexOf('.')
  if (lastComma > lastDot) s = s.replace(/\./g, '').replace(',', '.')
  else if (lastDot > lastComma && lastComma >= 0) s = s.replace(/,/g, '')
  else if (lastComma < 0 && (s.match(/\./g) ?? []).length > 1) s = s.replace(/\./g, '')
  const n = Number(s)
  return Number.isFinite(n) && n >= 0 && n < 100_000_000 ? Math.round(n * 100) / 100 : null
}

export interface ParsedItem {
  code: string
  codeKey: string
  refs: string[]
  keys: string[]
  name: string
  brand: string | null
  unit: string | null
  price: number | null
  photoUrl: string | null
  searchText: string
}

/** Lê as peças da tabela com as colunas escolhidas. Linhas sem código ou descrição e códigos repetidos ficam de fora. */
export function parseItems(rows: string[][], headerRow: number, map: ColumnMap): { items: ParsedItem[]; skipped: number; repeated: number } {
  const items: ParsedItem[] = []
  const seen = new Set<string>()
  let skipped = 0
  let repeated = 0
  const get = (r: string[], k: ItemColumn) => {
    const i = map[k]
    return i === undefined || i < 0 ? '' : String(r[i] ?? '').trim()
  }
  for (const r of rows.slice(headerRow + 1)) {
    if (!r || r.every((c) => !String(c ?? '').trim())) continue
    const code = get(r, 'code').replace(/\.0$/, '').slice(0, 80)
    const name = get(r, 'name').replace(/\s+/g, ' ').slice(0, 300)
    const key = codeKey(code)
    if (!key || !name) {
      skipped++
      continue
    }
    if (seen.has(key)) {
      repeated++
      continue
    }
    seen.add(key)
    // Uma célula pode ter vários códigos ("123 / 456; 789").
    const refs = [...new Set((['ref1', 'ref2', 'ref3'] as const).flatMap((k) => get(r, k).split(/[;|\n]|\s\/\s|,\s/)).map((x) => x.replace(/\.0$/, '').trim()).filter((x) => codeKey(x).length >= 3))].slice(0, 20)
    const keys = [...new Set([key, ...refs.map(codeKey)].filter((x) => x.length >= 3))]
    const photo = get(r, 'photo')
    const brand = get(r, 'brand').slice(0, 80) || null
    items.push({
      code,
      codeKey: key,
      refs,
      keys,
      name,
      brand,
      unit: get(r, 'unit').slice(0, 10) || null,
      price: parsePrice(get(r, 'price')),
      photoUrl: /^https?:\/\/\S+$/i.test(photo) ? photo.slice(0, 500) : null,
      searchText: fold([code, ...refs, name, brand ?? ''].join(' ')),
    })
  }
  return { items, skipped, repeated }
}

/**
 * Junta as peças da busca que são a mesma (dividem um código ou referência): cada grupo é uma peça com os fornecedores
 * que a têm. A ordem dos grupos segue a ordem das peças.
 */
export function groupByKeys<T extends { id: string; keys: string[] }>(items: T[]): T[][] {
  const parent = new Map<string, string>()
  const find = (x: string): string => {
    let r = x
    while (parent.get(r) !== r) r = parent.get(r)!
    parent.set(x, r)
    return r
  }
  const owner = new Map<string, string>()
  for (const it of items) {
    parent.set(it.id, it.id)
    for (const k of it.keys) {
      const o = owner.get(k)
      if (o) parent.set(find(it.id), find(o))
      else owner.set(k, it.id)
    }
  }
  const groups = new Map<string, T[]>()
  for (const it of items) {
    const r = find(it.id)
    const g = groups.get(r)
    if (g) g.push(it)
    else groups.set(r, [it])
  }
  return [...groups.values()]
}

export interface QuoteLine {
  code: string
  name: string
  refs: string[]
  qty: number
}

/** Texto da cotação para o WhatsApp do fornecedor. */
export function quoteText(d: { contactName: string | null; buyerName: string; company: string; lines: QuoteLine[]; note?: string | null }) {
  const hi = d.contactName?.trim() ? `Olá, ${d.contactName.trim().split(/\s+/)[0]}! Tudo bem?` : 'Olá! Tudo bem?'
  const lines = d.lines.map((l) => {
    const ref = l.refs.filter((r) => codeKey(r) !== codeKey(l.code)).slice(0, 2)
    return `• ${l.qty} un · ${l.code} - ${l.name}${ref.length ? ` (ref. ${ref.join(', ')})` : ''}`
  })
  return [
    hi,
    `Aqui é ${d.buyerName.split(/\s+/)[0]}, do setor de Compras da ${d.company}.`,
    'Por favor, me passe preço, disponibilidade e prazo de entrega destes itens:',
    '',
    ...lines,
    ...(d.note?.trim() ? ['', d.note.trim()] : []),
    '',
    'Obrigado!',
  ].join('\n')
}

/** Telefone do WhatsApp (só números, com 55 quando é número do Brasil sem o código do país). */
export function waPhone(phone: string | null | undefined) {
  const d = String(phone ?? '').replace(/\D/g, '')
  if (!d) return null
  if ((d.length === 10 || d.length === 11) && !d.startsWith('55')) return `55${d}`
  return d.length >= 10 && d.length <= 15 ? d : null
}

/** Link do WhatsApp Web com a mensagem pronta. */
export function waLink(phone: string, text: string) {
  return `https://web.whatsapp.com/send?phone=${phone}&text=${encodeURIComponent(text)}`
}
