import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { checkFormula } from '../src/fretes/formula'
import { calculate, matchRule, measure } from '../src/fretes/motor'
import { buildRules, isTodoBrasilName, readCsv, tableNotes, todoBrasilComponents, todoBrasilSettings, trustedCep, type TodoBrasilRow } from '../src/fretes/todobrasil'

const CSV = readFileSync(resolve(__dirname, '../scripts/dados/todobrasil-guarulhos-0001-2026.csv'), 'utf8')
const HEADER = 'uf;cidade;ibge;cep_inicial;cep_final;classificacao;frete_minimo;frete_kg;advalorem;advalorem_minimo;gris;gris_minimo;pedagio;fracao_pedagio;despacho;prazo'
const row = (p: Partial<TodoBrasilRow>): TodoBrasilRow => ({
  line: 2,
  uf: 'MG',
  city: 'X',
  ibge: '1',
  cepStart: '30000-000',
  cepEnd: '30000-999',
  classification: 'Interior 1',
  values: { min_freight: 100, freight_kg: 1, advalorem: 1, advalorem_min: 5.66, gris: 0.18, gris_min: 2.5, toll: 6.5, fraction: 100, dispatch: 15 },
  deadline: 5,
  ...p,
})

describe('fretes: TodoBrasil (proposta 0001/2026)', () => {
  it('reconhece o nome da transportadora', () => {
    expect(isTodoBrasilName('TodoBrasil')).toBe(true)
    expect(isTodoBrasilName('TODO BRASIL TRANSPORTES LTDA')).toBe(true)
    expect(isTodoBrasilName('Todo-Brasil Logística')).toBe(true)
    expect(isTodoBrasilName('Rodonaves')).toBe(false)
    expect(isTodoBrasilName(null)).toBe(false)
  })

  it('componentes válidos: frete peso da proposta e taxas eventuais desligadas', () => {
    const list = todoBrasilComponents()
    for (const c of list) expect(checkFormula(c.formula).ok).toBe(true)
    const active = list.filter((c) => c.active).map((c) => c.code)
    expect(active).toEqual(['FRETE_PESO', 'ADVALOREM', 'GRIS', 'PEDAGIO', 'DESPACHO'])
    expect(list.find((c) => c.code === 'FRETE_PESO')!.formula).toBe('max($freight_kg$ * $weight$, $min_freight$)')
    expect(todoBrasilSettings()).toMatchObject({ icmsMode: 'SOMADO', icmsRate: null, cubageFactor: 300, useCubage: true })
  })

  it('lê o CSV e recusa formato diferente', () => {
    const rows = readCsv(`${HEADER}\nMG;Belo Horizonte;3106200;30000-001;31999-999;Capital;127.05;1.1048;0.76;5.66;0.18;2.5;6.5;100;15;6\n`)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ line: 2, uf: 'MG', city: 'Belo Horizonte', deadline: 6, values: { min_freight: 127.05, freight_kg: 1.1048, advalorem: 0.76 } })
    expect(() => readCsv('uf;cidade\nMG;X')).toThrow(/Cabeçalho/)
    expect(() => readCsv(`${HEADER}\nMG;X;1;30000-000;30000-999;C;abc;1;1;1;1;1;1;1;1;1`)).toThrow(/não é número/)
  })

  it('faixa de CEP só quando é confiável', () => {
    const rows = [
      row({ line: 2, city: 'Boa', ibge: '1', cepStart: '30000-000', cepEnd: '30099-999' }),
      row({ line: 3, city: 'Invertida', ibge: '2', cepStart: '30200-999', cepEnd: '30200-000' }),
      row({ line: 4, city: 'Repetida A', ibge: '3', cepStart: '30300-000', cepEnd: '30300-999' }),
      row({ line: 5, city: 'Repetida B', ibge: '4', cepStart: '30300-000', cepEnd: '30300-999' }),
      row({ line: 6, city: 'Larga', ibge: '5', cepStart: '29000-000', cepEnd: '31999-999' }),
      // Mesmo município (mesmo IBGE): a faixa da capital pode englobar a do bairro.
      row({ line: 7, city: 'Capital', ibge: '9', cepStart: '40000-000', cepEnd: '40999-999' }),
      row({ line: 8, city: 'Satélite', ibge: '9', cepStart: '40500-000', cepEnd: '40599-999' }),
    ]
    const r = trustedCep(rows)
    expect([...r.keep].sort()).toEqual([2, 7, 8])
    expect(r.dropped.map((d) => d.line)).toEqual([3, 4, 5, 6])
    expect(r.dropped.find((d) => d.line === 6)!.reason).toMatch(/engloba a de Boa/)
  })

  it('tabela inteira: regras pela leitura da importação, sem SP nem Sul', () => {
    const b = buildRules(CSV)
    expect(b.rows).toBe(3754)
    expect(b.rules.length).toBe(3754)
    expect(b.errorLines).toBe(0)
    expect(new Set(b.rules.map((r) => r.uf)).has('SP')).toBe(false)
    expect(b.rules.some((r) => ['PR', 'SC', 'RS'].includes(r.uf ?? ''))).toBe(false)
    expect(b.cepDropped.map((d) => d.city)).toEqual(expect.arrayContaining(['Xique-Xique', 'Guarajuba (Camaçari)', 'Jaci Paraná', 'Cruzeiro']))
    expect(b.cepDropped.map((d) => d.city)).not.toContain('Brasília')
    expect(tableNotes(b.cepDropped.length)).toContain(`${b.cepDropped.length} cidade(s)`)
  })

  it('Belo Horizonte, 10 kg, NF R$ 1.000: frete pela proposta', () => {
    const { rules } = buildRules(CSV)
    const m = measure([], 10)
    const match = matchRule(rules, { zip: 30130000, uf: 'MG', city: 'Belo Horizonte' }, 10)
    if (!match.rule) throw new Error(match.reason)
    expect(match.by).toBe('CEP')
    expect(match.rule.deadlineDays).toBe(6)
    const res = calculate(todoBrasilComponents(), todoBrasilSettings(), match, { cargoValue: 1000, personType: 'PJ', measures: m, originUf: 'SP', destUf: 'MG', quoteDate: '2026-12-29' })
    expect(res.ok).toBe(true)
    const v = Object.fromEntries(res.components.filter((c) => !c.skipped && c.value).map((c) => [c.code, c.value]))
    // Frete peso: max(10 × 1,1048; 127,05) = 127,05. Ad valorem: max(0,76% × 1.000; 5,66) = 7,60. GRIS: max(0,18% × 1.000; 2,50) = 2,50.
    // Pedágio: 1 fração de 100 kg × 6,50. Despacho: 15,00.
    expect(v).toEqual({ FRETE_PESO: 127.05, ADVALOREM: 7.6, GRIS: 2.5, PEDAGIO: 6.5, DESPACHO: 15 })
    expect(res.subtotal).toBe(158.65)
    // ICMS SP → MG 12% por dentro: 158,65 / 0,88 − 158,65 = 21,63.
    expect(res.icms).toMatchObject({ rate: 12, value: 21.63 })
    expect(res.total).toBe(180.28)
  })

  it('peso alto: frete por kg passa do mínimo e o pedágio conta as frações', () => {
    const { rules } = buildRules(CSV)
    const m = measure([{ quantity: 1, weight: 150, length: 100, width: 100, height: 100 }], null)
    const match = matchRule(rules, { zip: 30130000, uf: 'MG', city: 'Belo Horizonte' }, 300)
    if (!match.rule) throw new Error(match.reason)
    const res = calculate(todoBrasilComponents(), todoBrasilSettings(), match, { cargoValue: 1000, personType: 'PJ', measures: m, originUf: 'SP', destUf: 'MG', quoteDate: '2026-12-29' })
    // Cubado 1 m³ × 300 = 300 kg (maior que os 150 kg reais): 300 × 1,1048 = 331,44; pedágio 3 frações × 6,50.
    expect(res.weights.taxed).toBe(300)
    expect(res.components.find((c) => c.code === 'FRETE_PESO')!.value).toBe(331.44)
    expect(res.components.find((c) => c.code === 'PEDAGIO')!.value).toBe(19.5)
  })
})
