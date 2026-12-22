import { describe, expect, it } from 'vitest'
import { codeKey, groupByKeys, guessColumns, parseItems, parsePrice, quoteText, waLink, waPhone } from '../src/compras/compras'

describe('compras: tabela do fornecedor', () => {
  const rows = [
    ['Tabela de preços - Dezembro'],
    [],
    ['Código', 'Referência Original', 'Descrição', 'Marca', 'Preço Unitário', 'Foto'],
    ['A-100', '320/04460', 'Resfriador de óleo JCB', 'AGR', 'R$ 1.234,56', 'https://x.com/a.jpg'],
    ['A-101', '7030833630; 7030833631', 'Reparo swivel Komatsu', '', '99,9', ''],
    ['A-100', 'x', 'Repetido', '', '', ''],
    ['', '', 'sem código', '', '', ''],
  ]

  it('acha a linha de títulos e sugere as colunas', () => {
    const g = guessColumns(rows)
    expect(g.headerRow).toBe(2)
    expect(g.map).toEqual({ code: 0, ref1: 1, name: 2, brand: 3, price: 4, photo: 5 })
  })

  it('planilha como veio: GRUPO | CÓDIGO ORIGINAL | DESCRIÇÃO (o código original vira o código)', () => {
    const t = [
      ['GRUPO', 'CÓDIGO ORIGINAL', 'DESCRIÇÃO'],
      ['01', '0058639', 'ROTULA'],
      ['01', '0093020', 'ARRUELA (2,25MM) 416'],
    ]
    const g = guessColumns(t)
    expect(g).toEqual({ headerRow: 0, map: { code: 1, name: 2 } })
    expect(parseItems(t, g.headerRow, g.map).items.map((i) => i.code)).toEqual(['0058639', '0093020'])
  })

  it('títulos desconhecidos: acha código, descrição e preço pelo conteúdo', () => {
    const t = [
      ['Grp', 'Cx', 'Peça', 'R'],
      ['01', '7Y-1234', 'Filtro de óleo motor', '123,45'],
      ['01', '1R-0750', 'Filtro de combustível', '88,10'],
      ['02', '600-211-1340', 'Filtro hidráulico', '1.234,00'],
      ['02', '4I-3948', 'Retentor da roda', '45,90'],
    ]
    expect(guessColumns(t)).toEqual({ headerRow: 0, map: { code: 1, name: 2, price: 3 } })
  })

  it('lê as peças com as chaves dos códigos', () => {
    const g = guessColumns(rows)
    const r = parseItems(rows, g.headerRow, g.map)
    expect(r.repeated).toBe(1)
    expect(r.skipped).toBe(1)
    expect(r.items).toHaveLength(2)
    expect(r.items[0]).toMatchObject({ code: 'A-100', codeKey: 'A100', refs: ['320/04460'], keys: ['A100', '32004460'], price: 1234.56, brand: 'AGR', photoUrl: 'https://x.com/a.jpg' })
    expect(r.items[1]!.refs).toEqual(['7030833630', '7030833631'])
    expect(r.items[1]!.brand).toBeNull()
  })
})

describe('compras: códigos e preços', () => {
  it('chave do código sem pontuação', () => {
    expect(codeKey(' 320-04460 ')).toBe('32004460')
    expect(codeKey('ab.12/c')).toBe('AB12C')
  })
  it('preço em vários formatos', () => {
    expect(parsePrice('R$ 1.234,56')).toBe(1234.56)
    expect(parsePrice('1,234.56')).toBe(1234.56)
    expect(parsePrice('1234.5')).toBe(1234.5)
    expect(parsePrice('1.234.567')).toBe(1234567)
    expect(parsePrice('consultar')).toBeNull()
    expect(parsePrice('')).toBeNull()
  })
})

describe('compras: agrupar a mesma peça', () => {
  it('junta peças que dividem um código ou referência', () => {
    const g = groupByKeys([
      { id: '1', keys: ['A1', 'OEM9'] },
      { id: '2', keys: ['B7', 'OEM9'] },
      { id: '3', keys: ['C3'] },
      { id: '4', keys: ['D4', 'B7'] },
    ])
    expect(g.map((x) => x.map((i) => i.id))).toEqual([['1', '2', '4'], ['3']])
  })
})

describe('compras: cotação pelo WhatsApp', () => {
  it('texto com quantidade, código e referência', () => {
    const t = quoteText({ contactName: 'João Silva', buyerName: 'Maria Souza', company: 'Usaparts', lines: [{ code: 'A-100', name: 'Resfriador', refs: ['A-100', '320/04460'], qty: 2 }] })
    expect(t).toContain('Olá, João!')
    expect(t).toContain('Aqui é Maria, do setor de Compras da Usaparts.')
    expect(t).toContain('• 2 un · A-100 - Resfriador (ref. 320/04460)')
  })
  it('telefone com 55 e link do WhatsApp Web', () => {
    expect(waPhone('(49) 98886-1936')).toBe('5549988861936')
    expect(waPhone('5549988861936')).toBe('5549988861936')
    expect(waPhone('123')).toBeNull()
    expect(waLink('5549988861936', 'a b')).toBe('https://web.whatsapp.com/send?phone=5549988861936&text=a%20b')
  })
})

describe('planilha modelo da tela (Compras › Importar tabela)', () => {
  it('os títulos do modelo são reconhecidos sozinhos', async () => {
    const { guessColumns } = await import('../src/compras/compras')
    const g = guessColumns([['Código', 'Referência', 'Referência 2', 'Referência 3', 'Descrição', 'Marca', 'Unidade', 'Preço', 'Foto'], ['A1', 'R', '', '', 'FILTRO', 'M', 'UN', '1,00', '']])
    expect(g.map).toEqual({ code: 0, ref1: 1, ref2: 2, ref3: 3, name: 4, brand: 5, unit: 6, price: 7, photo: 8 })
  })
})
