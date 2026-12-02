// Leitura do print do orçamento com IA: o Gemini lê os itens (código, descrição, quantidade) e o cabeçalho; o CRM procura
// cada código no cadastro da Magazord pelo SKU (peso e medidas); só o que não estiver lá (ou estiver incompleto) o Gemini
// informa pelo próprio conhecimento (sem a pesquisa do Google, que é lenta). Sem banco e sem rede (test/fretes-pecas-ia.spec.ts).

export interface PartFromImage {
  referencia: string
  /** Código interno do item no orçamento (coluna "Código"), quando diferente da referência. */
  codigo?: string | null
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
  /** De onde vieram as medidas: cadastro da Magazord, conhecimento da IA (Gemini) ou estimativa da IA. */
  origem?: 'MAGAZORD' | 'IA' | 'ESTIMADO'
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
  /** CNPJ de quem emitiu o orçamento (a filial que vai enviar), só dígitos. */
  cnpjEmitente: string | null
  /** Texto do campo de observações do orçamento (como está). */
  observacao: string | null
}

/** Só a leitura do print (sem pesquisa): itens e cabeçalho. As medidas vêm depois (Magazord ou Gemini). */
export const PARTS_READ_PROMPT = `Você lê orçamentos de uma distribuidora de peças para máquinas pesadas (Brasil).

A imagem é o print de um orçamento. Leia:
0. O cabeçalho, se aparecer: o CNPJ da empresa que emitiu o orçamento (no topo, junto do nome da empresa e do endereço; NÃO é o CPF/CNPJ do cliente) em "cnpjEmitente", número do orçamento, vendedor, cliente (nome), CPF/CNPJ do cliente, cidade, UF, CEP, o valor total do orçamento (Total do Orçamento / total da nota) e o texto do campo de observações do orçamento (ao lado ou abaixo dos dados do cliente, ex.: "***PEDIDO ECOMMERCE 0012612935109*** ***MERCADO LIVRE***") em "observacao", exatamente como está escrito (sem os textos fixos do rodapé, como validade, chave PIX ou avisos de impostos).
1. Cada item: o código da coluna "Código" (código interno, ex.: 021839) em "codigo"; o código de referência da peça (do fabricante; muitas vezes no início do nome do produto, ex.: "2277448 - FILTRO AR PRIMARIO" tem referência 2277448) em "referencia", exatamente como está escrito; a descrição sem a referência; e a quantidade (coluna Qtde). Sem coluna Código: "codigo": null. Ignore preço, impostos e totais.
Não pesquise nem invente medidas: deixe comprimento, largura, altura e peso como null.

Responda SOMENTE com um JSON neste formato (números com ponto decimal, sem texto fora do JSON):
{"cabecalho":{"cnpjEmitente":"01.704.079/0001-02","numero":"126593","vendedor":"101 - E-COMMERCE","cliente":"NOME DO CLIENTE","documento":"303.584.618-98","cidade":"Mogi das Cruzes","uf":"SP","cep":"08717-630","valorTotal":269.70,"observacao":"***PEDIDO ECOMMERCE 0012612935109*** ***MERCADO LIVRE***"},"itens":[{"codigo":"021839","referencia":"172448-82950","descricao":"UNHA MINI ESCAVADEIRA","quantidade":3,"comprimento":null,"largura":null,"altura":null,"peso":null,"fonte":null,"estimado":true}]}
Campos do cabeçalho que não aparecem no print: null.`

/** Medidas pelo conhecimento do Gemini (sem pesquisa), só das peças que não estão (completas) no cadastro da Magazord. */
export function partsSearchPrompt(items: { referencia: string; descricao: string }[]) {
  return `Você é o assistente de embalagem de uma distribuidora de peças para máquinas pesadas (Brasil).

Para cada peça abaixo, informe pelo seu conhecimento (catálogos de fabricantes e lojas de peças que você conhece) a medida (comprimento, largura e altura em cm) e o peso (kg por unidade), pelo código + descrição (ex.: "172448-82950" unha Yanmar). Converta para cm e kg (1 pol = 2,54 cm; 1 lb = 0,4536 kg). Se for kit, use a medida do kit inteiro.
Se não achar medida confiável, NÃO invente com certeza: dê uma estimativa razoável pelo tipo de peça e marque "estimado": true. Nunca afirme compatibilidade, preço ou estoque.

Peças (JSON): ${JSON.stringify(items.slice(0, 60).map((i) => ({ referencia: i.referencia, descricao: i.descricao })))}

Responda SOMENTE com um JSON (mesma ordem e mesmas referências):
{"itens":[{"referencia":"172448-82950","descricao":"UNHA MINI ESCAVADEIRA","quantidade":1,"comprimento":17,"largura":8,"altura":7,"peso":1.2,"fonte":"catálogo ou fabricante de onde vem a medida, ou null","estimado":true}]}`
}

/** Código para comparar com o SKU: minúsculo, só letras e números, sem zeros à esquerda ("172448-82950" = "17244882950", "021839" = "21839"). */
export const skuKey = (v: string | null | undefined) => (v ?? '').toLowerCase().replace(/[^a-z0-9]/g, '').replace(/^0+(?=.)/, '')

/** Chaves de busca de um item na Magazord: referência e código do orçamento. */
export const partKeys = (i: Pick<PartFromImage, 'referencia' | 'codigo'>) => [...new Set([skuKey(i.referencia), skuKey(i.codigo)].filter((k) => k.length >= 2))]

export interface CatalogMeasures {
  sku: string
  code: string
  /** Nome do produto (a referência às vezes só aparece nele). */
  name?: string
  weight: number | null
  length: number | null
  width: number | null
  height: number | null
}

/**
 * Junta as três fontes: cadastro da Magazord (completo: peso e as três medidas) vence; senão a resposta do Gemini
 * (casada pela referência ou pela posição); sem nada, fica como estimado sem medida (preencher na mão).
 */
export function mergePartSources(items: PartFromImage[], catalog: CatalogMeasures[], web: PartFromImage[]): PartFromImage[] {
  const webByKey = new Map(web.map((w) => [skuKey(w.referencia), w]))
  let pending = 0
  return items.map((i) => {
    const c = catalogFor(i, catalog)
    if (c && completeMeasures(c)) return { ...i, comprimento: c.length, largura: c.width, altura: c.height, peso: c.weight, fonte: `Magazord (SKU ${c.sku})`, estimado: false, origem: 'MAGAZORD' as const, sku: c.sku }
    const w = webByKey.get(skuKey(i.referencia)) ?? web[pending]
    pending++
    if (!w) return { ...i, origem: 'ESTIMADO' as const, sku: c?.sku ?? null }
    // Cadastro incompleto: o que existe na Magazord vale mais que o Gemini.
    return {
      ...i,
      comprimento: c?.length ?? w.comprimento,
      largura: c?.width ?? w.largura,
      altura: c?.height ?? w.altura,
      peso: c?.weight ?? w.peso,
      fonte: w.fonte,
      estimado: w.estimado,
      origem: w.estimado ? ('ESTIMADO' as const) : ('IA' as const),
      sku: c?.sku ?? null,
    }
  })
}

/** Produto da Magazord do item: SKU ou código igual à referência ou ao código do orçamento; senão a referência (5+ caracteres) no nome. Entre vários, o que tem medida completa. */
export function catalogFor(i: Pick<PartFromImage, 'referencia' | 'codigo'>, catalog: CatalogMeasures[]) {
  const keys = partKeys(i)
  const exact = catalog.filter((c) => keys.includes(skuKey(c.sku)) || keys.includes(skuKey(c.code)))
  const pool = exact.length ? exact : catalog.filter((c) => keys.some((k) => k.length >= 5 && skuKey(c.name).includes(k)))
  return pool.find(completeMeasures) ?? pool[0]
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
    cnpjEmitente: digits(h.cnpjEmitente).length === 14 ? digits(h.cnpjEmitente) : null,
    observacao: text(h.observacao, 1000).replace(/\s+/g, ' ') || null,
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
        referencia: text(i.referencia, 60) || text(i.codigo, 60),
        codigo: text(i.codigo, 60) || null,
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

/** Sugestão de embalagem da IA: peso estimado (com faixa), como embalar e os volumes para cotar. */
export interface PackingAdvice {
  /** Peso líquido somado (kg) e o bruto com a embalagem. */
  netWeight: number | null
  grossWeight: number | null
  /** Faixa do peso bruto quando há peças estimadas. */
  range: [number, number] | null
  /** Volumes sugeridos para a cotação (caixas cadastradas ou palete). */
  volumes: { label: string; quantity: number; length: number; width: number; height: number; weight: number }[]
  /** Como embalar: uma frase por item ou grupo. */
  steps: string[]
  /** Alternativa (ex.: em caixas em vez de palete), quando houver. */
  alternative: string | null
  /** Aviso sobre a cobrança (peso cubado × real) e o que conferir. */
  notes: string[]
}

/** Pedido da sugestão de embalagem: itens com peso/medidas (e de onde vieram) e as caixas cadastradas. */
export function packingPrompt(items: { descricao: string; referencia: string; quantidade: number; comprimento: number | null; largura: number | null; altura: number | null; peso: number | null; origem: string }[], boxes: { name: string; length: number; width: number; height: number; tare: number; maxWeight: number | null }[]) {
  return `Você é o responsável pela expedição de uma distribuidora de peças para máquinas pesadas (Brasil).

Sugira como embalar o pedido abaixo para cotar o frete: peso líquido e bruto (com a embalagem), a faixa do peso quando houver peças estimadas, como embalar cada item, e os volumes (quantidade, medidas externas em cm e peso em kg de cada volume).
Prefira as caixas cadastradas (medidas internas em cm, peso da caixa vazia); use palete (ex.: meio palete 60 x 80 cm, ~5 kg, ou palete 100 x 120 cm, ~20 kg) só para peças pesadas, pontiagudas ou que não caibam bem em caixa. Se houver uma alternativa razoável (ex.: em caixas em vez de palete), descreva em "alternativa".
Peças com origem ESTIMADO não têm medida confiável: diga isso e dê a faixa. Calcule o peso cubado (C x L x A em cm / 6000 por volume) e diga se a cobrança deve ser pelo peso real ou pelo cubado. Não invente preço, prazo ou transportadora.

Itens (JSON; origem MAGAZORD = cadastro da loja, IA = medida da IA, ESTIMADO = estimativa): ${JSON.stringify(items.slice(0, 60))}
Caixas cadastradas (JSON): ${JSON.stringify(boxes.slice(0, 30))}

Responda SOMENTE com um JSON (números com ponto decimal):
{"pesoLiquido":76,"pesoBruto":81,"faixa":[55,115],"volumes":[{"descricao":"Meio palete com as unhas","quantidade":1,"comprimento":80,"largura":60,"altura":40,"peso":81}],"embalagem":["Unhas: deitadas no meio palete, em camadas, com papelão grosso entre elas, cintadas.","Travas: ensacadas numa caixa pequena por cima."],"alternativa":"3 a 4 caixas Nº07 (55 x 42 x 35 cm) com ~20 kg cada.","avisos":["Peso cubado ~50 kg, menor que o real: cobrança pelo peso real.","Pese o volume antes de despachar."]}`
}

/** Lê a sugestão de embalagem; null se não vier JSON utilizável. */
export function parsePacking(raw: string): PackingAdvice | null {
  const m = /\{[\s\S]*\}/.exec(raw.replace(/```(?:json)?/g, ''))
  if (!m) return null
  let d: Record<string, unknown>
  try {
    d = JSON.parse(m[0]) as Record<string, unknown>
  } catch {
    return null
  }
  const list = (v: unknown) => (Array.isArray(v) ? v : [])
  const volumes = list(d.volumes)
    .map((v: Record<string, unknown>) => ({ label: text(v?.descricao, 120) || 'Volume', quantity: Math.round(num(v?.quantidade, 500) ?? 0), length: num(v?.comprimento, 1000) ?? 0, width: num(v?.largura, 1000) ?? 0, height: num(v?.altura, 1000) ?? 0, weight: num(v?.peso, 30000) ?? 0 }))
    .filter((v) => v.quantity > 0 && v.length > 0 && v.width > 0 && v.height > 0 && v.weight > 0)
    .slice(0, 20)
  const r = list(d.faixa).map((x) => num(x, 100000))
  const steps = list(d.embalagem).map((s) => text(s, 300)).filter(Boolean).slice(0, 12)
  if (!volumes.length && !steps.length) return null
  return {
    netWeight: num(d.pesoLiquido, 100000),
    grossWeight: num(d.pesoBruto, 100000),
    range: r.length === 2 && typeof r[0] === 'number' && typeof r[1] === 'number' && r[0] <= r[1] ? [r[0], r[1]] : null,
    volumes,
    steps,
    alternative: text(d.alternativa, 400) || null,
    notes: list(d.avisos).map((s) => text(s, 300)).filter(Boolean).slice(0, 6),
  }
}
