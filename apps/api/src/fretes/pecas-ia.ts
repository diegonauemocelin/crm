// Leitura do print do orçamento com IA: o Gemini lê os itens (código, descrição, quantidade) e o cabeçalho; o CRM procura
// cada código no cadastro da Magazord pelo SKU (peso e medidas); só o que não estiver lá (ou estiver incompleto) vai para
// a pesquisa do Google pela referência. Sem banco e sem rede (test/fretes-pecas-ia.spec.ts).

export interface PartFromImage {
  referencia: string
  descricao: string
  quantidade: number
  /** cm */
  comprimento: number | null
  largura: number | null
  altura: number | null
  /** kg por unidade */
  peso: number | null
  /** Site onde achou a medida, ou null quando estimada. */
  fonte: string | null
  estimado: boolean
  /** De onde vieram as medidas: cadastro da Magazord, pesquisa na internet ou estimativa da IA. */
  origem?: 'MAGAZORD' | 'INTERNET' | 'ESTIMADO'
  /** SKU da Magazord quando achou o produto pelo código. */
  sku?: string | null
}

/** Cabeçalho do orçamento (para preencher a cotação). */
export interface QuoteHeaderFromImage {
  numero: string | null
  vendedor: string | null
  cliente: string | null
  documento: string | null
  cidade: string | null
  uf: string | null
  cep: string | null
  valorTotal: number | null
}

export const PARTS_AI_PROMPT = `Você é o assistente de embalagem de uma distribuidora de peças para máquinas pesadas (Brasil).

A imagem é o print de um orçamento. Faça, nesta ordem:
0. Leia também o cabeçalho, se aparecer: número do orçamento, vendedor, cliente (nome), CPF/CNPJ do cliente, cidade, UF, CEP e o valor total do orçamento (Total do Orçamento / total da nota).
1. Leia de cada item: código de referência da peça (ex.: 172448-82950), descrição e quantidade (coluna Qtde). Ignore preço, impostos e totais.
2. Para cada código, pesquise na internet a medida da peça (comprimento, largura e altura em cm) e o peso (kg por unidade). Busque pelo código entre aspas + descrição + marca (ex.: "172448-82950" tooth Yanmar). Converta para cm e kg (1 pol = 2,54 cm; 1 lb = 0,4536 kg). Se for kit, use a medida do kit inteiro.
3. Se não achar medida confiável, NÃO invente com certeza: dê uma estimativa razoável pelo tipo de peça e marque "estimado": true. Nunca afirme compatibilidade, preço ou estoque.

Responda SOMENTE com um JSON neste formato (números com ponto decimal, sem texto fora do JSON):
{"cabecalho":{"numero":"126593","vendedor":"101 - E-COMMERCE","cliente":"NOME DO CLIENTE","documento":"303.584.618-98","cidade":"Mogi das Cruzes","uf":"SP","cep":"08717-630","valorTotal":269.70},"itens":[{"referencia":"172448-82950","descricao":"UNHA MINI ESCAVADEIRA","quantidade":3,"comprimento":17,"largura":8,"altura":7,"peso":1.2,"fonte":"site.com.br ou null","estimado":true}]}
Campos do cabeçalho que não aparecem no print: null.`

/** Só a leitura do print (sem pesquisa): itens e cabeçalho. As medidas vêm depois (Magazord ou internet). */
export const PARTS_READ_PROMPT = `Você lê orçamentos de uma distribuidora de peças para máquinas pesadas (Brasil).

A imagem é o print de um orçamento. Leia:
0. O cabeçalho, se aparecer: número do orçamento, vendedor, cliente (nome), CPF/CNPJ do cliente, cidade, UF, CEP e o valor total do orçamento (Total do Orçamento / total da nota).
1. Cada item: código de referência / SKU da peça exatamente como está escrito (ex.: 172448-82950), descrição e quantidade (coluna Qtde). Ignore preço, impostos e totais.
Não pesquise nem invente medidas: deixe comprimento, largura, altura e peso como null.

Responda SOMENTE com um JSON neste formato (números com ponto decimal, sem texto fora do JSON):
{"cabecalho":{"numero":"126593","vendedor":"101 - E-COMMERCE","cliente":"NOME DO CLIENTE","documento":"303.584.618-98","cidade":"Mogi das Cruzes","uf":"SP","cep":"08717-630","valorTotal":269.70},"itens":[{"referencia":"172448-82950","descricao":"UNHA MINI ESCAVADEIRA","quantidade":3,"comprimento":null,"largura":null,"altura":null,"peso":null,"fonte":null,"estimado":true}]}
Campos do cabeçalho que não aparecem no print: null.`

/** Pesquisa na internet só das peças que não estão (completas) no cadastro da Magazord. */
export function partsSearchPrompt(items: { referencia: string; descricao: string }[]) {
  return `Você é o assistente de embalagem de uma distribuidora de peças para máquinas pesadas (Brasil).

Para cada peça abaixo, pesquise na internet a medida (comprimento, largura e altura em cm) e o peso (kg por unidade). Busque pelo código entre aspas + descrição + marca (ex.: "172448-82950" tooth Yanmar). Converta para cm e kg (1 pol = 2,54 cm; 1 lb = 0,4536 kg). Se for kit, use a medida do kit inteiro.
Se não achar medida confiável, NÃO invente com certeza: dê uma estimativa razoável pelo tipo de peça e marque "estimado": true. Nunca afirme compatibilidade, preço ou estoque.

Peças (JSON): ${JSON.stringify(items.slice(0, 60).map((i) => ({ referencia: i.referencia, descricao: i.descricao })))}

Responda SOMENTE com um JSON (mesma ordem e mesmas referências):
{"itens":[{"referencia":"172448-82950","descricao":"UNHA MINI ESCAVADEIRA","quantidade":1,"comprimento":17,"largura":8,"altura":7,"peso":1.2,"fonte":"site.com.br ou null","estimado":true}]}`
}

/** Código para comparar com o SKU: minúsculo, só letras e números ("172448-82950" = "17244882950"). */
export const skuKey = (v: string) => v.toLowerCase().replace(/[^a-z0-9]/g, '')

export interface CatalogMeasures {
  sku: string
  code: string
  weight: number | null
  length: number | null
  width: number | null
  height: number | null
}

/**
 * Junta as três fontes: cadastro da Magazord (completo: peso e as três medidas) vence; senão a pesquisa na internet
 * (casada pela referência ou pela posição); sem nada, fica como estimado sem medida (preencher na mão).
 */
export function mergePartSources(items: PartFromImage[], catalog: CatalogMeasures[], web: PartFromImage[]): PartFromImage[] {
  const byKey = new Map<string, CatalogMeasures>()
  for (const c of catalog) for (const k of [skuKey(c.sku), skuKey(c.code)]) if (k && !byKey.has(k)) byKey.set(k, c)
  const webByKey = new Map(web.map((w) => [skuKey(w.referencia), w]))
  let pending = 0
  return items.map((i) => {
    const c = byKey.get(skuKey(i.referencia))
    if (c && completeMeasures(c)) return { ...i, comprimento: c.length, largura: c.width, altura: c.height, peso: c.weight, fonte: `Magazord (SKU ${c.sku})`, estimado: false, origem: 'MAGAZORD' as const, sku: c.sku }
    const w = webByKey.get(skuKey(i.referencia)) ?? web[pending]
    pending++
    if (!w) return { ...i, origem: 'ESTIMADO' as const, sku: c?.sku ?? null }
    // Cadastro incompleto: o que existe na Magazord vale mais que a internet.
    return {
      ...i,
      comprimento: c?.length ?? w.comprimento,
      largura: c?.width ?? w.largura,
      altura: c?.height ?? w.altura,
      peso: c?.weight ?? w.peso,
      fonte: w.fonte,
      estimado: w.estimado,
      origem: w.estimado ? ('ESTIMADO' as const) : ('INTERNET' as const),
      sku: c?.sku ?? null,
    }
  })
}

/** Cadastro com peso e as três medidas (maiores que zero). */
export const completeMeasures = (c: Pick<CatalogMeasures, 'weight' | 'length' | 'width' | 'height'>) => [c.weight, c.length, c.width, c.height].every((v) => v !== null && v > 0)

const num = (v: unknown, max: number) => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v.replace(',', '.')) : NaN
  return Number.isFinite(n) && n > 0 && n <= max ? Math.round(n * 1000) / 1000 : null
}
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : v === null || v === undefined ? '' : String(v).slice(0, max))

/** Cabeçalho lido pela IA, normalizado (CEP e documento só com dígitos válidos). */
export function parseQuoteHeader(raw: string): QuoteHeaderFromImage | null {
  const m = /\{[\s\S]*\}/.exec(raw.replace(/```(?:json)?/g, ''))
  if (!m) return null
  let h: Record<string, unknown> | undefined
  try {
    h = (JSON.parse(m[0]) as { cabecalho?: Record<string, unknown> }).cabecalho
  } catch {
    return null
  }
  if (!h || typeof h !== 'object') return null
  const digits = (v: unknown) => text(v, 40).replace(/\D/g, '')
  const doc = digits(h.documento)
  const cep = digits(h.cep)
  const uf = text(h.uf, 2).toUpperCase()
  const out = {
    numero: text(h.numero, 30) || null,
    vendedor: text(h.vendedor, 80) || null,
    cliente: text(h.cliente, 120) || null,
    documento: doc.length === 11 || doc.length === 14 ? doc : null,
    cidade: text(h.cidade, 80) || null,
    uf: /^[A-Z]{2}$/.test(uf) ? uf : null,
    cep: cep.length === 8 ? cep : null,
    valorTotal: num(h.valorTotal, 100_000_000),
  }
  return Object.values(out).some((v) => v !== null) ? out : null
}

/** Lê a resposta da IA (JSON, às vezes dentro de ```json ou com texto em volta). */
export function parsePartsAi(raw: string): PartFromImage[] {
  const m = /\{[\s\S]*\}/.exec(raw.replace(/```(?:json)?/g, ''))
  if (!m) throw new Error('A IA não conseguiu ler o orçamento. Envie um print mais nítido, com o código, a descrição e a quantidade.')
  let data: { itens?: unknown }
  try {
    data = JSON.parse(m[0]) as { itens?: unknown }
  } catch {
    throw new Error('A IA não conseguiu ler o orçamento. Tente de novo.')
  }
  const items = (Array.isArray(data.itens) ? (data.itens as Record<string, unknown>[]) : [])
    .slice(0, 60)
    .map((i) => {
      const dims = [num(i.comprimento, 600), num(i.largura, 600), num(i.altura, 600)]
      const peso = num(i.peso, 5000)
      const fonte = text(i.fonte, 200)
      return {
        referencia: text(i.referencia, 60),
        descricao: text(i.descricao, 120),
        quantidade: Math.max(1, Math.min(9999, Math.round(num(i.quantidade, 9999) ?? 1))),
        comprimento: dims[0]!,
        largura: dims[1]!,
        altura: dims[2]!,
        peso,
        fonte: fonte && !/^(null|estimado|-)$/i.test(fonte) ? fonte : null,
        // Sem medida completa ou sem fonte: tratar como estimado (medir antes de despachar).
        estimado: i.estimado === true || dims.some((d) => d === null) || peso === null || !fonte || /^(null|estimado)$/i.test(fonte),
      }
    })
    .filter((i) => i.referencia || i.descricao)
  if (!items.length) throw new Error('Nenhum item encontrado no print. Confira se aparecem o código, a descrição e a quantidade.')
  return items
}

/** Tipo da imagem pelos bytes (PNG, JPEG ou WEBP); null para outros arquivos. */
export function imageMime(buf: Buffer): string | null {
  if (buf.length > 8 && buf[0] === 0x89 && buf.toString('ascii', 1, 4) === 'PNG') return 'image/png'
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg'
  if (buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp'
  return null
}
