import { describe, expect, it } from 'vitest'
import { boughtTogetherKits, cleanTiers, codeKey, complements, csv, kitPricing, machineKits, machineOf, pairCounts, partOf, tierPct, type KitProduct } from '../src/kits/kits'

const P = (code: string, name: string, sold = 0, price: number | null = 100, stock: number | null = 5, application: string | null = null): KitProduct => ({ code, name, brand: null, application, price, stock, sold })

describe('kits: máquina e tipo da peça', () => {
  it('acha marca e modelo no texto do cadastro', () => {
    expect(machineOf('FILTRO AR PRIMARIO JCB 3CX 4CX')).toEqual({ brand: 'JCB', model: '3CX', engine: false })
    expect(machineOf('JOGO DE JUNTAS MOTOR PERKINS 1104C-44')).toMatchObject({ brand: 'Perkins', model: '1104C', engine: true })
    expect(machineOf('FILTRO HIDRAULICO HYUNDAI R220LC-9')).toMatchObject({ brand: 'Hyundai', model: 'R220LC' })
    expect(machineOf('FILTRO DE AR 200 MM')).toBeNull()
  })
  it('classifica a peça pelo nome', () => {
    expect(partOf('FILTRO DE AR PRIMARIO')).toBe('FILTRO_AR')
    expect(partOf('FILTRO OLEO LUBRIFICANTE')).toBe('FILTRO_OLEO')
    expect(partOf('FILTRO SEPARADOR AGUA COMBUSTIVEL')).toBe('FILTRO_COMBUSTIVEL')
    expect(partOf('JOGO DE JUNTAS COMPLETO')).toBe('JUNTA')
    expect(partOf('KIT REPARO BOMBA HIDRAULICA')).toBe('VEDACAO')
    expect(partOf('UNHA ESCAVADEIRA')).toBeNull()
  })
})

describe('kits por máquina', () => {
  it('monta filtros e manutenção da JCB 3CX com a peça que mais vende de cada tipo', () => {
    const kits = machineKits([
      P('1', 'FILTRO AR JCB 3CX', 10),
      P('2', 'FILTRO AR JCB 3CX PARALELO', 2),
      P('3', 'FILTRO OLEO MOTOR JCB 3CX', 5),
      P('4', 'FILTRO COMBUSTIVEL JCB 3CX', 4),
      P('5', 'CORREIA ALTERNADOR JCB 3CX', 1),
      P('9', 'FILTRO AR HYUNDAI R220', 1),
    ])
    const f = kits.find((k) => k.kind === 'FILTROS' && k.machineModel === '3CX')!
    expect(f.name).toBe('Kit de filtros JCB 3CX')
    expect(f.items.map((i) => i.code)).toEqual(['1', '3', '4'])
    expect(kits.find((k) => k.kind === 'MANUTENCAO')!.items.map((i) => i.code)).toEqual(['1', '3', '4', '5'])
    // Hyundai R220 só tem uma peça: não vira kit.
    expect(kits.some((k) => k.machineModel === 'R220')).toBe(false)
  })
  it('revisão de motor Perkins e bomba Kawasaki', () => {
    const kits = machineKits([P('a', 'JOGO DE JUNTAS PERKINS 1104', 3), P('b', 'BRONZINA MANCAL PERKINS 1104', 2), P('c', 'KIT REPARO BOMBA KAWASAKI K3V112', 1), P('d', 'SAPATA BOMBA KAWASAKI K3V112', 1)])
    expect(kits.find((k) => k.kind === 'REVISAO_MOTOR')!.name).toBe('Kit de revisão de motor Perkins 1104')
    expect(kits.find((k) => k.kind === 'REPARO_BOMBA')!.items).toHaveLength(2)
  })
})

describe('kits pelos comprados juntos', () => {
  it('pares, crescimento do kit e complementares', () => {
    const baskets = [...Array(4)].map(() => ['001', '002', '003']).concat([['001', '002'], ['004', '005'], ['001', '009']])
    const pairs = pairCounts(baskets)
    expect(pairs.get('1|2')).toBe(5)
    const products = new Map([['1', P('001', 'FILTRO AR A')], ['2', P('002', 'FILTRO OLEO B')], ['3', P('003', 'CORREIA C')]])
    const kits = boughtTogetherKits(pairs, products, { minTimes: 3 })
    expect(kits).toHaveLength(1)
    expect(kits[0]!.items.map((i) => i.code)).toEqual(['001', '002', '003'])
    expect(kits[0]!.score).toBe(4)
    expect(complements(pairs).get('1')![0]).toEqual({ code: '2', times: 5 })
    expect(codeKey('038526')).toBe('38526')
  })
})

describe('preço, estoque e desconto progressivo', () => {
  it('faixas da empresa e o kit', () => {
    const tiers = cleanTiers([{ minItems: 3, pct: '5,5' }, { minItems: 2, pct: 3 }, { minItems: 1, pct: 50 }, { minItems: 4, pct: 95 }])
    expect(tiers).toEqual([{ minItems: 2, pct: 3 }, { minItems: 3, pct: 5.5 }])
    expect(tierPct(tiers, 5)).toBe(5.5)
    const items = [{ code: 'a', name: 'A', quantity: 2, price: 50, stock: 9 }, { code: 'b', name: 'B', quantity: 1, price: 100, stock: 3 }]
    expect(kitPricing(items, tiers)).toEqual({ full: 200, pct: 3, price: 194, stock: 3, missingPrice: [] })
    expect(kitPricing(items, tiers, 10).price).toBe(180)
    expect(kitPricing([{ ...items[0]!, price: null }], tiers).full).toBeNull()
    expect(csv([['a;b', 1, null]])).toBe('\ufeff"a;b";1;')
  })
})

describe('cadastro dos kits nas lojas', () => {
  it('configuração, código e textos', async () => {
    const { cleanPublishConfig, kitSku, kitDescriptionHtml, parseKitTexts } = await import('../src/kits/publicacao')
    const c = cleanPublishConfig({ marcaId: '12', categoriaIds: [3, '3', 'x', 9], derivacaoId: 1, tabelaPrecoId: 2, codePrefix: 'kit_', ativo: 'sim' })
    expect(c).toMatchObject({ marcaId: 12, categoriaIds: [3, 9], derivacaoId: 1, tabelaPrecoId: 2, codePrefix: 'KIT', ativo: false, auto: true })
    expect(cleanPublishConfig({}).codePrefix).toBe('KIT-')
    expect(kitSku('KIT-', 123)).toBe('KIT-000123')
    expect(kitDescriptionHtml('Kit <b>bom</b>\n\n- 1x Filtro\n- 2x Correia')).toBe('<p>Kit &#60;b&#62;bom&#60;/b&#62;</p>\n<ul><li>1x Filtro</li><li>2x Correia</li></ul>')
    expect(parseKitTexts('```json\n{"titulo":"Kit","descricao":"d","tituloEs":"Kit es","descricaoEs":"d es"}\n```')).toEqual({ title: 'Kit', description: 'd', titleEs: 'Kit es', descriptionEs: 'd es' })
    expect(parseKitTexts('{"titulo":"Kit"}')).toBeNull()
  })
})
