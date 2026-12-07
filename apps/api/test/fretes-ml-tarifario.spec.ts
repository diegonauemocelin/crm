import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { unzipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { REGION_BY_KEY } from '../src/merchant/frete-google'
import { areaName, type CarrierQuote, type CepQuote, cepRanges, fillTemplate, NF_HIGH, NF_LOW, pick, regionRows, split, tariffRows, validateTariff, WEIGHT_BANDS } from '../src/fretes/ml-tarifario'

const q = (carrierId: string, low: number, days: number | null, pct = 0.01): CarrierQuote => ({ carrierId, low, high: low + pct * (NF_HIGH - NF_LOW), days })
/** CEP com as mesmas opções em todas as faixas (o preço sobe 100 por faixa). */
const cep = (code: string, opts: (i: number) => CarrierQuote[]): CepQuote => ({ cep: code, bands: WEIGHT_BANDS.map((_, i) => opts(i)), excess: opts(WEIGHT_BANDS.length) })

describe('tarifário do Mercado Envios 1 pelas tabelas do CRM', () => {
  it('escolhe a mais barata e a mais rápida', () => {
    const opts = [q('a', 100, 8), q('b', 150, 3), q('c', 150, 2)]
    expect(pick(opts, 'BARATA')!.carrierId).toBe('a')
    expect(pick(opts, 'RAPIDA')!.carrierId).toBe('c')
    expect(pick([q('x', 90, null), q('y', 120, 5)], 'RAPIDA')!.carrierId).toBe('y')
  })

  it('separa a parte sobre a nota (Ad valorem) do valor da faixa', () => {
    const s = split({ low: 130, high: 170 })
    expect(s.pct).toBeCloseTo(0.01)
    expect(s.base).toBeCloseTo(120)
  })

  it('região: média dos CEPs, faixas encostadas, prazo e excedente iguais', () => {
    const r = REGION_BY_KEY.get('SC-INT')!
    const rows = regionRows(r, [cep('89201090', (i) => [q('a', 100 + i * 100, 4), q('b', 90 + i * 100, 6)]), cep('89801000', (i) => [q('a', 120 + i * 100, 5)])], 'BARATA')
    expect(rows[0]).toMatchObject({ area: 'SC-Interior', weightMin: 0, weightMax: 10, days: 6 })
    // Média de 80 (b em 89201090: 90 − 1% de 1.000) e 110 (a em 89801000).
    expect(rows[0]!.price).toBeCloseTo(95)
    expect(rows[0]!.advalorem).toBeCloseTo(1)
    // Excedente: (cotação a 600 kg − a 500 kg) / 100 kg, pela mesma transportadora.
    expect(rows[0]!.excessPerKg).toBe(1)
    expect(new Set(rows.map((x) => x.weightMax))).toEqual(new Set(WEIGHT_BANDS.map((b) => b[1])))
    expect(validateTariff(rows)).toEqual([])
  })

  it('para na primeira faixa sem cotação (sem buraco) e sem excedente', () => {
    const rows = regionRows(REGION_BY_KEY.get('PR-INT')!, [cep('86010030', (i) => (i < 3 ? [q('a', 100, 3)] : []))], 'BARATA')
    expect(rows.map((x) => x.weightMax)).toEqual([10, 30, 50])
    expect(rows.every((x) => x.excessPerKg === 0)).toBe(true)
  })

  it('todas as regiões sem sobreposição de CEP', () => {
    const quotes = new Map([...REGION_BY_KEY.keys()].map((k) => [k, [cep('x', () => [q('a', 100, 4)])]]))
    const rows = tariffRows(quotes, 'BARATA')
    expect(validateTariff(rows)).toEqual([])
    expect(areaName(REGION_BY_KEY.get('DF')!)).toBe('DF')
    expect(cepRanges(REGION_BY_KEY.get('SC-CAP')!)).toEqual([[88000000, 88099999]])
  })

  it('preenche o modelo oficial mantendo as abas (inclusive a oculta)', () => {
    const tpl = new Uint8Array(readFileSync(join(__dirname, 'fixtures/ml-tarifario-modelo.xlsx')))
    const rows = regionRows(REGION_BY_KEY.get('SC-CAP')!, [cep('88010000', () => [q('a', 200, 3)])], 'BARATA')
    const out = unzipSync(fillTemplate(tpl, rows, { cubage: 300 }))
    const before = unzipSync(tpl)
    expect(Object.keys(out).sort()).toEqual(Object.keys(before).sort())
    const sheet = new TextDecoder().decode(out['xl/worksheets/sheet3.xml'])
    expect(sheet).toContain('<c r="A12" s="137" t="inlineStr"><is><t>SC-Capital</t></is></c>')
    expect(sheet).toContain('<c r="B12" s="121"><v>88000000</v></c>')
    expect(sheet).toContain('<c r="E2" s="121"><v>300</v></c>')
    expect(sheet).toContain(`<c r="E${11 + rows.length}" s="121"><v>500</v></c>`)
    expect(new TextDecoder().decode(out['xl/worksheets/sheet4.xml'])).toBe(new TextDecoder().decode(before['xl/worksheets/sheet4.xml']))
  })
})
