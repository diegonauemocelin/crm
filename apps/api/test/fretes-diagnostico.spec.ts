import { describe, expect, it } from 'vitest'
import { applyFix, type DiagCte, diagnose, diagnoseCarrier } from '../src/fretes/diagnostico'
import { DEFAULT_COMPONENTS, DEFAULT_SETTINGS } from '../src/fretes/catalogo'

let seq = 0
const cte = (p: Partial<DiagCte> & { lines?: NonNullable<DiagCte['recDetail']>['lines']; notes?: string[] }): DiagCte => {
  seq++
  const { lines, notes, ...rest } = p
  return {
    id: `id${seq}`,
    number: String(seq),
    carrierId: 'c1',
    carrierName: 'Transp',
    recStatus: 'DIVERGENTE',
    recTypes: [],
    total: 100,
    expectedTotal: 100,
    difference: 0,
    icms: null,
    cityFim: 'Chapecó',
    ufFim: 'SC',
    recDetail: { allowed: 1, lines: lines ?? [], notes: notes ?? [] },
    ...rest,
  }
}

describe('diagnóstico das tabelas pelos CT-es', () => {
  it('ICMS por dentro: a diferença é o ICMS do CT-e', () => {
    const list = [1, 2, 3].map(() => cte({ total: 67.11, expectedTotal: 59.06, difference: 8.05, icms: { rate: 12, value: 8.05 } }))
    const f = diagnoseCarrier(list)
    expect(f[0]).toMatchObject({ code: 'ICMS_POR_DENTRO', action: 'AJUSTAR', count: 3 })
  })

  it('ICMS a mais: o esperado passa o cobrado no valor do ICMS', () => {
    const list = [1, 2, 3].map(() => cte({ total: 59.06, expectedTotal: 66.15, difference: -7.09, icms: { rate: 12, value: 7.09 } }))
    expect(diagnoseCarrier(list).map((x) => x.code)).toContain('ICMS_A_MAIS')
  })

  it('peso do CT-e bem abaixo do peso taxado da cotação: aponta a isenção de cubagem', () => {
    const w = (expected: number, charged: number) => ({ allowed: 1, lines: [], notes: [], weights: { expected, charged } })
    const light = [1, 2, 3].map(() => cte({ recSource: 'COTACAO', difference: -50, recDetail: w(78.73, 25.31) }))
    const f = diagnoseCarrier(light).find((x) => x.code === 'PESO_MENOR')
    expect(f).toMatchObject({ action: 'AJUSTAR', count: 3 })
    expect(f!.detail).toContain('Isento de cubagem')
    // Pela tabela (peso do próprio CT-e) ou com peso parecido, não aponta.
    const byTable = [1, 2, 3].map(() => cte({ recSource: 'TABELA', recDetail: w(78.73, 25.31) }))
    const same = [1, 2, 3].map(() => cte({ recSource: 'COTACAO', recDetail: w(26, 25.31) }))
    expect(diagnoseCarrier([...byTable, ...same]).map((x) => x.code)).not.toContain('PESO_MENOR')
  })

  it('taxa com outro nome vira ajuste de "Nomes no CT-e"; taxa sem par vira pedido', () => {
    const renamed = [1, 2, 3].map(() => cte({ lines: [{ name: 'TAXA EMEX', expected: null, charged: 12, difference: 12, status: 'NAO_PREVISTA' }, { name: 'Emergência', expected: 12, charged: null, difference: -12, status: 'NAO_COBRADA' }] }))
    const extra = [1, 2, 3].map(() => cte({ lines: [{ name: 'TDE', expected: null, charged: 30, difference: 30, status: 'NAO_PREVISTA' }] }))
    const f = diagnoseCarrier([...renamed, ...extra])
    expect(f.find((x) => x.code.startsWith('NOME_'))).toMatchObject({ action: 'AJUSTAR' })
    expect(f.find((x) => x.code.startsWith('TAXA_'))).toMatchObject({ action: 'PEDIR', count: 3 })
    // O componente renomeado não aparece também como "não cobrado".
    expect(f.some((x) => x.code.startsWith('NAO_COBRA_'))).toBe(false)
  })

  it('componente cobrado sempre acima: possível reajuste', () => {
    const list = [100, 110, 120].map((v) => cte({ lines: [{ name: 'Frete peso', expected: v, charged: v * 1.08, difference: v * 0.08, status: 'DIFERENTE' }] }))
    const f = diagnoseCarrier(list)
    expect(f[0]).toMatchObject({ action: 'PEDIR' })
    expect(f[0]!.title).toContain('8% acima')
  })

  it('alíquota diferente repetida e destinos sem regra', () => {
    const rate = [1, 2, 3].map(() => cte({ ufFim: 'RS', notes: ['Alíquota de ICMS diferente: esperada 7%, cobrada 12%.'] }))
    const noRef = [1, 2].map(() => cte({ recStatus: 'SEM_REFERENCIA', expectedTotal: null, difference: null, cityFim: 'Erechim', ufFim: 'RS', recDetail: { reason: 'Nenhuma tabela...', tables: [{ table: 'T', reason: 'A tabela não tem regra para este destino. Destino: Erechim/RS, CEP 99700-000.' }] } }))
    const f = diagnoseCarrier([...rate, ...noRef])
    expect(f.find((x) => x.code === 'ALIQUOTA_RS')?.title).toContain('7%')
    expect(f.find((x) => x.code === 'SEM_COBERTURA')).toMatchObject({ action: 'PEDIR', count: 2 })
    expect(f.find((x) => x.code === 'SEM_COBERTURA')!.detail).toContain('Erechim/RS (2)')
  })

  it('poucos casos não viram achado; agrupa por transportadora', () => {
    const ok = cte({ recStatus: 'CONCILIADO', carrierId: 'c2', carrierName: 'Outra' })
    const one = cte({ total: 67.11, expectedTotal: 59.06, difference: 8.05, icms: { rate: 12, value: 8.05 } })
    const r = diagnose([ok, one])
    expect(r).toHaveLength(2)
    expect(r.every((c) => c.findings.length === 0)).toBe(true)
    expect(r.find((c) => c.carrierId === 'c1')?.acima).toBe(8.05)
  })
})

describe('diagnóstico que aprende: correção pronta para aplicar', () => {
  it('cada achado ajustável traz a correção', () => {
    const icms = [1, 2, 3].map(() => cte({ total: 67.11, expectedTotal: 59.06, difference: 8.05, icms: { rate: 12, value: 8.05 } }))
    expect(diagnoseCarrier(icms)[0]!.fix).toMatchObject({ kind: 'ICMS_MODE', mode: 'SOMADO' })
    const up = [1, 2, 3].map(() => cte({ lines: [{ name: 'Frete peso', expected: 100, charged: 108, difference: 8, status: 'DIFERENTE' }] }))
    expect(diagnoseCarrier(up).find((f) => f.code.startsWith('ACIMA_'))!.fix).toMatchObject({ kind: 'SCALE', component: 'Frete peso', factor: 1.08 })
  })

  it('total acima na mesma proporção sem componente que explique: acréscimo sobre o subtotal', () => {
    const list = [1, 2, 3, 4].map((i) => cte({ total: 157 + i * 0.1, expectedTotal: 100, difference: 57, cityFim: 'Campos Verdes', ufFim: 'GO' }))
    const f = diagnoseCarrier(list).find((x) => x.code === 'ACRESCIMO_GERAL')!
    expect(f.fix).toMatchObject({ kind: 'SURCHARGE' })
    expect(f.detail).toContain('Campos Verdes/GO')
  })

  it('aplica nos componentes e parâmetros da versão', () => {
    const base = DEFAULT_COMPONENTS.map((c) => ({ ...c }))
    const scaled = applyFix(base, DEFAULT_SETTINGS, { kind: 'SCALE', component: 'Frete peso', factor: 1.08, label: 'x' })
    expect('error' in scaled).toBe(false)
    if (!('error' in scaled)) expect(scaled.components.find((c) => c.code === 'FRETE_PESO')!.formula).toMatch(/^\(.*\) \* 1\.08$/)
    const renamed = applyFix(base, DEFAULT_SETTINGS, { kind: 'CTE_NAME', component: 'GRIS', cteName: 'TAXA GR', label: 'x' })
    if (!('error' in renamed)) expect(renamed.components.find((c) => c.code === 'GRIS')!.cteName).toBe('TAXA GR')
    const added = applyFix(base, DEFAULT_SETTINGS, { kind: 'SURCHARGE', factor: 1.57, label: 'x' })
    if (!('error' in added)) expect(added.components.find((c) => c.code === 'ACRESCIMO')).toMatchObject({ formula: '$subtotal$ * 0.57', active: true })
    expect(applyFix(base, DEFAULT_SETTINGS, { kind: 'ICMS_MODE', mode: DEFAULT_SETTINGS.icmsMode, label: 'x' })).toEqual({ error: 'A tabela já está com esse modo de ICMS.' })
    expect(applyFix(base, DEFAULT_SETTINGS, { kind: 'DISABLE', component: 'Não existe', label: 'x' })).toHaveProperty('error')
    // A original não muda.
    expect(base.find((c) => c.code === 'FRETE_PESO')!.formula).not.toContain('1.08')
  })
})
