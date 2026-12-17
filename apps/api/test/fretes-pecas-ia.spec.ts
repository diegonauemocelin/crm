import { describe, expect, it } from 'vitest'
import { imageMime, parsePartsAi } from '../src/fretes/pecas-ia'

describe('leitura do orçamento por imagem (IA)', () => {
  it('lê itens, medidas e peso; sem fonte ou medida vira estimado', () => {
    const r = parsePartsAi('Aqui está:\n```json\n{"itens":[{"referencia":"172448-82950","descricao":"UNHA","quantidade":"3","comprimento":17,"largura":"8,5","altura":7,"peso":1.2,"fonte":null,"estimado":false},{"referencia":"6I-2501","descricao":"FILTRO","quantidade":2,"comprimento":15,"largura":10,"altura":10,"peso":0.9,"fonte":"parts.cat.com"}]}\n```')
    expect(r).toHaveLength(2)
    expect(r[0]).toMatchObject({ referencia: '172448-82950', quantidade: 3, largura: 8.5, estimado: true, fonte: null })
    expect(r[1]).toMatchObject({ referencia: '6I-2501', estimado: false, fonte: 'parts.cat.com' })
  })
  it('valores absurdos viram vazio e o item fica estimado', () => {
    const r = parsePartsAi('{"itens":[{"referencia":"X","descricao":"Y","quantidade":1,"comprimento":-5,"largura":9999,"altura":3,"peso":0,"fonte":"site"}]}')
    expect(r[0]).toMatchObject({ comprimento: null, largura: null, peso: null, estimado: true })
  })
  it('sem itens ou sem JSON: erro claro', () => {
    expect(() => parsePartsAi('não consegui ler')).toThrow(/print mais nítido/)
    expect(() => parsePartsAi('{"itens":[]}')).toThrow(/Nenhum item/)
  })
  it('reconhece PNG e JPEG pelos bytes', () => {
    expect(imageMime(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))).toBe('image/png')
    expect(imageMime(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg')
    expect(imageMime(Buffer.from('%PDF-1.7'))).toBeNull()
  })
})

describe('cabeçalho do orçamento (IA)', () => {
  it('lê número, vendedor, cliente, documento, CEP e total', async () => {
    const { parseQuoteHeader } = await import('../src/fretes/pecas-ia')
    const h = parseQuoteHeader('{"cabecalho":{"numero":"126593","vendedor":"101 - E-COMMERCE","cliente":"CLAUDIO","documento":"303.584.618-98","cidade":"Mogi das Cruzes","uf":"sp","cep":"08.717-630","valorTotal":"269,70"},"itens":[]}')
    expect(h).toEqual({ numero: '126593', vendedor: '101 - E-COMMERCE', cliente: 'CLAUDIO', documento: '30358461898', cidade: 'Mogi das Cruzes', uf: 'SP', cep: '08717630', valorTotal: 269.7, cnpjEmitente: null, observacao: null })
    expect(parseQuoteHeader('{"itens":[]}')).toBeNull()
  })
})

describe('medidas das peças: Magazord primeiro, Gemini depois', () => {
  const item = (referencia: string) => ({ referencia, descricao: 'PEÇA', quantidade: 2, comprimento: null, largura: null, altura: null, peso: null, fonte: null, estimado: true })
  const web = (referencia: string, estimado = false) => ({ ...item(referencia), comprimento: 10, largura: 5, altura: 4, peso: 1.5, fonte: estimado ? null : 'loja.com', estimado })

  it('código igual ao SKU sem traço usa o cadastro; o resto vem do Gemini, casado pela referência', async () => {
    const { mergePartSources, skuKey } = await import('../src/fretes/pecas-ia')
    expect(skuKey(' 172448-82950 ')).toBe('17244882950')
    const out = mergePartSources(
      [item('172448-82950'), item('ABC.123'), item('X9')],
      [{ sku: '17244882950', code: 'P1', weight: 1.2, length: 17, width: 8, height: 7 }, { sku: 'ABC123', code: 'P2', weight: 3, length: null, width: null, height: null }],
      [web('ABC.123'), web('X9', true)],
    )
    expect(out[0]).toMatchObject({ origem: 'MAGAZORD', sku: '17244882950', comprimento: 17, peso: 1.2, estimado: false })
    // Cadastro incompleto: o peso da Magazord fica, as medidas vêm do Gemini.
    expect(out[1]).toMatchObject({ origem: 'IA', sku: 'ABC123', peso: 3, comprimento: 10, fonte: 'loja.com' })
    expect(out[2]).toMatchObject({ origem: 'ESTIMADO', estimado: true, comprimento: 10 })
  })

  it('sem pesquisa (cota acabou): fica sem medida para preencher na mão', async () => {
    const { mergePartSources } = await import('../src/fretes/pecas-ia')
    expect(mergePartSources([item('Z1')], [], [])[0]).toMatchObject({ origem: 'ESTIMADO', comprimento: null, estimado: true })
  })
})

describe('Magazord: código do orçamento = SKU, referência no nome', () => {
  it('acha pelo código (sem zero à esquerda) e pela referência no nome', async () => {
    const { catalogFor, skuKey } = await import('../src/fretes/pecas-ia')
    expect(skuKey('021839')).toBe('21839')
    const cat = [
      { sku: '021839', code: 'A', name: '2277448 - FILTRO AR PRIMARIO', weight: 1, length: 30, width: 20, height: 20 },
      { sku: 'B', code: 'B', name: 'FILTRO 2277449 SECUNDARIO', weight: null, length: null, width: null, height: null },
    ]
    expect(catalogFor({ referencia: '2277448', codigo: '21839' }, cat)?.sku).toBe('021839')
    expect(catalogFor({ referencia: '2277449', codigo: '099999' }, cat)?.sku).toBe('B')
    expect(catalogFor({ referencia: '123', codigo: null }, cat)).toBeUndefined()
  })
})

describe('cabeçalho do orçamento: CNPJ de quem emitiu e observação', () => {
  it('lê o CNPJ da filial e a observação', async () => {
    const { parseQuoteHeader } = await import('../src/fretes/pecas-ia')
    const h = parseQuoteHeader('{"cabecalho":{"cnpjEmitente":"01.704.079/0001-02","cliente":"BEATRIZ","documento":"356.177.578-06","observacao":"***PEDIDO ECOMMERCE 0012612935109***\\n***MERCADO LIVRE***"},"itens":[]}')
    expect(h).toMatchObject({ cnpjEmitente: '01704079000102', documento: '35617757806', observacao: '***PEDIDO ECOMMERCE 0012612935109*** ***MERCADO LIVRE***' })
    expect(parseQuoteHeader('{"cabecalho":{"cnpjEmitente":"123","cliente":"X"}}')).toMatchObject({ cnpjEmitente: null })
  })
})

describe('sugestão de embalagem da IA', () => {
  it('lê peso com faixa, volumes, como embalar e avisos', async () => {
    const { packingPrompt, parsePacking } = await import('../src/fretes/pecas-ia')
    const p = parsePacking('```json\n{"pesoLiquido":76,"pesoBruto":81,"faixa":[55,115],"volumes":[{"descricao":"Meio palete","quantidade":1,"comprimento":80,"largura":60,"altura":40,"peso":81},{"descricao":"sem medida","quantidade":1}],"embalagem":["Unhas no palete"],"alternativa":"3 caixas Nº07","avisos":["Cobrança pelo peso real"]}\n```')
    expect(p).toMatchObject({ netWeight: 76, grossWeight: 81, range: [55, 115], steps: ['Unhas no palete'], alternative: '3 caixas Nº07', notes: ['Cobrança pelo peso real'] })
    expect(p!.volumes).toEqual([{ label: 'Meio palete', quantity: 1, length: 80, width: 60, height: 40, weight: 81 }])
    expect(parsePacking('sem json')).toBeNull()
    expect(packingPrompt([{ descricao: 'UNHA', referencia: 'XHGET', quantidade: 12, comprimento: null, largura: null, altura: null, peso: 6, origem: 'ESTIMADO' }], [{ name: 'Nº07', length: 55, width: 42, height: 35, tare: 0.8, maxWeight: null }])).toMatch(/Caixas cadastradas \(JSON\): \[\{"name":"Nº07"/)
  })
})

describe('peso: cadastro da Tcar e conferência com peças parecidas da Magazord', () => {
  const item = (codigo: string, descricao: string) => ({ referencia: codigo, codigo, descricao, quantidade: 2, comprimento: null, largura: null, altura: null, peso: null, fonte: null, estimado: true })
  const rodas = [
    { sku: 'RG1', name: 'RODA GUIA CASE CX220 47889133', weight: 110, length: 60, width: 40, height: 40 },
    { sku: 'RG2', name: 'Roda Guia Komatsu PC200 Mancal Curto', weight: 125, length: 62, width: 42, height: 40 },
    { sku: 'RG3', name: 'RODA GUIA CAT 320', weight: 137, length: null, width: null, height: null },
    { sku: 'F1', name: 'FILTRO AR PRIMARIO', weight: 1, length: 30, width: 20, height: 20 },
  ]

  it('acha parecidas pelo tipo da peça, as mais próximas primeiro', async () => {
    const { similarParts, partTypeWords, medianWeight } = await import('../src/fretes/pecas-ia')
    expect(partTypeWords('RODA GUIA MANCAL CURTO 124MM')).toEqual(['roda', 'guia'])
    const s = similarParts('RODA GUIA MANCAL CURTO 124MM', rodas)
    expect(s.map((x) => x.sku)).toEqual(['RG2', 'RG1', 'RG3'])
    expect(medianWeight(s)).toBe(125)
  })

  it('IA com 3 kg numa roda guia: vale o peso das parecidas (e as medidas da mais parecida)', async () => {
    const { checkAgainstSimilar, similarParts } = await import('../src/fretes/pecas-ia')
    const ia = { ...item('038526', 'RODA GUIA MANCAL CURTO 124MM'), comprimento: 13, largura: 13, altura: 12, peso: 3, origem: 'ESTIMADO' as const }
    const out = checkAgainstSimilar(ia, similarParts(ia.descricao, rodas))
    expect(out).toMatchObject({ peso: 125, comprimento: 62, largura: 42, altura: 40, origem: 'PARECIDA', estimado: true })
    expect(out.aviso).toContain('3 kg')
    // Perto do cadastro (dentro de metade a dobro): fica o da IA.
    const ok = { ...ia, peso: 100 }
    expect(checkAgainstSimilar(ok, similarParts(ia.descricao, rodas)).peso).toBe(100)
  })

  it('peso bruto da Tcar pelo código do orçamento vence a IA e não é corrigido', async () => {
    const { mergePartSources, checkAgainstSimilar, similarParts } = await import('../src/fretes/pecas-ia')
    const it0 = item('038526', 'RODA GUIA MANCAL CURTO 124MM')
    const web = [{ ...it0, comprimento: 13, largura: 13, altura: 12, peso: 3, fonte: null, estimado: true }]
    const [m] = mergePartSources([it0], [], web, [{ code: '38526', refs: [], weight: 118 }])
    expect(m).toMatchObject({ origem: 'TCAR', peso: 118, pesoCadastro: true })
    expect(checkAgainstSimilar(m!, similarParts(it0.descricao, rodas)).peso).toBe(118)
  })

  it('peso da Magazord pelo SKU (mesmo sem medidas) não é trocado', async () => {
    const { mergePartSources, checkAgainstSimilar, similarParts } = await import('../src/fretes/pecas-ia')
    const it0 = item('038526', 'RODA GUIA MANCAL CURTO 124MM')
    const [m] = mergePartSources([it0], [{ sku: '038526', code: 'X', weight: 40, length: null, width: null, height: null }], [])
    expect(checkAgainstSimilar(m!, similarParts(it0.descricao, rodas)).peso).toBe(40)
  })
})
