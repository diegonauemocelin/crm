// Diagnóstico das tabelas pelos CT-es: junta, por transportadora, os padrões que se repetem na conciliação e diz o que
// ajustar no CRM (modo do ICMS, nome da taxa, cubagem) e o que pedir à transportadora (reajuste, cidades sem tabela,
// taxa não combinada). Sem banco e sem rede (test/fretes-diagnostico.spec.ts).

import type { CalcSettings, ComponentDef, IcmsMode } from './catalogo'
import { isIcmsName, normName } from './conciliacao'

export interface DiagCte {
  id: string
  number: string | null
  carrierId: string | null
  carrierName: string
  recStatus: string
  recTypes: string[]
  total: number
  expectedTotal: number | null
  difference: number | null
  icms: { rate: number | null; value: number | null } | null
  cityFim: string | null
  ufFim: string | null
  recDetail: {
    reason?: string
    tables?: { table: string; reason: string }[]
    allowed?: number
    lines?: { name: string; expected: number | null; charged: number | null; difference: number; status: string }[]
    notes?: string[]
    weights?: { expected: number | null; charged: number | null }
  } | null
  /** De onde veio o esperado: COTACAO, TABELA, API, REGRA_NF. */
  recSource?: string | null
}

/** AJUSTAR: corrigir no CRM. PEDIR: falar com a transportadora. CONFERIR: olhar caso a caso. */
export type DiagAction = 'AJUSTAR' | 'PEDIR' | 'CONFERIR'

export interface DiagFinding {
  code: string
  action: DiagAction
  title: string
  detail: string
  /** Quantos CT-es mostram o problema. */
  count: number
  /** Até 5 CT-es de exemplo (id e número). */
  examples: { id: string; number: string | null }[]
  /** Correção pronta para aplicar na tabela com um clique (vira um rascunho para conferir e publicar). */
  fix?: DiagFix
}

/**
 * Correção que o diagnóstico aprendeu dos CT-es: muda o modo do ICMS, põe o nome do CT-e no componente, reajusta a
 * fórmula de um componente pelo que a transportadora cobra de forma constante, desliga o que ela nunca cobra ou cria o
 * componente da taxa que ela cobra e a tabela não tem.
 */
export type DiagFix = { label: string } & (
  | { kind: 'ICMS_MODE'; mode: IcmsMode }
  | { kind: 'CTE_NAME'; component: string; cteName: string }
  | { kind: 'SCALE'; component: string; factor: number }
  | { kind: 'DISABLE'; component: string }
  | { kind: 'ADD'; name: string; value: number }
  | { kind: 'SURCHARGE'; factor: number }
)

export interface DiagCarrier {
  carrierId: string | null
  carrierName: string
  total: number
  conciliados: number
  divergentes: number
  semReferencia: number
  /** Soma das diferenças cobradas acima do esperado. */
  acima: number
  findings: DiagFinding[]
}

const MIN = 3
const brl = (n: number) => `R$ ${n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const pct = (n: number) => `${n.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2
}
const round2 = (n: number) => Math.round(n * 100) / 100
const round4 = (n: number) => Math.round(n * 10_000) / 10_000
const ex = (list: DiagCte[]) => list.slice(0, 5).map((c) => ({ id: c.id, number: c.number }))

/** Achados de uma transportadora. */
export function diagnoseCarrier(list: DiagCte[]): DiagFinding[] {
  const out: DiagFinding[] = []
  const reconciled = list.filter((c) => c.recDetail?.lines && c.expectedTotal !== null && c.difference !== null)
  const tolOf = (c: DiagCte) => Math.max(1, (c.icms?.value ?? 0) * 0.05)

  // 1) ICMS cobrado por dentro e a tabela sem somar: a diferença é o próprio ICMS do CT-e.
  const icmsMissing = reconciled.filter((c) => (c.icms?.value ?? 0) > 0 && (c.difference ?? 0) > (c.recDetail?.allowed ?? 0) && Math.abs((c.difference ?? 0) - (c.icms!.value ?? 0)) <= tolOf(c))
  const aboveCount = reconciled.filter((c) => (c.difference ?? 0) > (c.recDetail?.allowed ?? 0)).length
  if (icmsMissing.length >= MIN && icmsMissing.length >= aboveCount * 0.5)
    out.push({ code: 'ICMS_POR_DENTRO', action: 'AJUSTAR', title: 'ICMS cobrado por dentro e a tabela está sem somar', detail: `Em ${icmsMissing.length} CT-e(s) a diferença é exatamente o ICMS cobrado: a transportadora soma o imposto no frete (total ÷ (1 − alíquota)). Na tabela, aba Componentes › Parâmetros da versão, use "Cobrança do ICMS: Somado nos componentes (por dentro)" e publique.`, count: icmsMissing.length, examples: ex(icmsMissing), fix: { kind: 'ICMS_MODE', mode: 'SOMADO', label: 'Cobrança do ICMS: somado nos componentes (por dentro)' } })

  // 2) O contrário: a tabela soma ICMS e a transportadora não (já inclui na tabela ou não cobra).
  const icmsExtra = reconciled.filter((c) => (c.icms?.value ?? 0) > 0 && (c.difference ?? 0) < -(c.recDetail?.allowed ?? 0) && Math.abs(-(c.difference ?? 0) - (c.icms!.value ?? 0)) <= tolOf(c))
  if (icmsExtra.length >= MIN)
    out.push({ code: 'ICMS_A_MAIS', action: 'AJUSTAR', title: 'A tabela soma ICMS que a transportadora não soma', detail: `Em ${icmsExtra.length} CT-e(s) o esperado fica acima do cobrado no valor do ICMS: a tabela da transportadora já inclui o imposto. Use "Cobrança do ICMS: Destacado, sem somar no total" (ou "Não incide") e publique.`, count: icmsExtra.length, examples: ex(icmsExtra), fix: { kind: 'ICMS_MODE', mode: 'INFORMATIVO', label: 'Cobrança do ICMS: destacado, sem somar no total' } })

  // 3) Alíquota de ICMS diferente da esperada.
  const rates = new Map<string, DiagCte[]>()
  for (const c of reconciled) for (const n of c.recDetail?.notes ?? []) {
    const m = /esperada ([\d.,]+)%, cobrada ([\d.,]+)%/.exec(n)
    if (m) rates.set(`${c.ufFim ?? '?'}|${m[1]}|${m[2]}`, [...(rates.get(`${c.ufFim ?? '?'}|${m[1]}|${m[2]}`) ?? []), c])
  }
  for (const [k, cs] of rates) {
    if (cs.length < MIN) continue
    const [uf, exp, got] = k.split('|')
    out.push({ code: `ALIQUOTA_${uf}`, action: 'AJUSTAR', title: `Alíquota de ICMS para ${uf}: a tabela usa ${exp}%, o CT-e cobra ${got}%`, detail: `${cs.length} CT-e(s) para ${uf}. Ajuste a alíquota em Logística e Fretes › Filiais › ICMS do frete (ou nos parâmetros da versão da tabela).`, count: cs.length, examples: ex(cs) })
  }

  // 4) Taxa cobrada que a tabela não tem. Se no mesmo CT-e há um componente esperado e não cobrado de valor parecido,
  //    é só o nome: "Nomes no CT-e" do componente.
  const extra = new Map<string, { name: string; ctes: DiagCte[]; values: number[]; renamed: Map<string, number> }>()
  for (const c of reconciled) {
    const lines = c.recDetail?.lines ?? []
    for (const l of lines.filter((x) => x.status === 'NAO_PREVISTA' && (x.charged ?? 0) > 0)) {
      const key = normName(l.name)
      if (isIcmsName(key)) continue
      const e = extra.get(key) ?? { name: l.name, ctes: [] as DiagCte[], values: [] as number[], renamed: new Map<string, number>() }
      e.ctes.push(c)
      e.values.push(l.charged!)
      const twin = lines.find((x) => x.status === 'NAO_COBRADA' && (x.expected ?? 0) > 0 && Math.abs((x.expected ?? 0) - l.charged!) <= Math.max(0.5, l.charged! * 0.05))
      if (twin) e.renamed.set(twin.name, (e.renamed.get(twin.name) ?? 0) + 1)
      extra.set(key, e)
    }
  }
  for (const [key, e] of extra) {
    if (e.ctes.length < MIN) continue
    const avg = e.values.reduce((s, v) => s + v, 0) / e.values.length
    const best = [...e.renamed.entries()].sort((a, b) => b[1] - a[1])[0]
    if (best && best[1] >= e.ctes.length * 0.5)
      out.push({ code: `NOME_${key}`, action: 'AJUSTAR', title: `"${e.name}" no CT-e é o componente "${best[0]}" da tabela`, detail: `Em ${best[1]} CT-e(s) o valor bate com "${best[0]}". Na aba Componentes, escreva "${e.name}" em "Nomes no CT-e" desse componente.`, count: e.ctes.length, examples: ex(e.ctes), fix: { kind: 'CTE_NAME', component: best[0], cteName: e.name, label: `Pôr "${e.name}" em "Nomes no CT-e" do componente "${best[0]}"` } })
    else
      out.push({ code: `TAXA_${key}`, action: 'PEDIR', title: `Taxa "${e.name}" cobrada e fora da tabela`, detail: `${e.ctes.length} CT-e(s), em média ${brl(avg)}, ${brl(round2(e.values.reduce((t, v) => t + v, 0)))} no período. Se foi combinada, inclua o componente na tabela; se não, conteste com a transportadora.`, count: e.ctes.length, examples: ex(e.ctes), fix: { kind: 'ADD', name: e.name, value: round2(median(e.values)), label: `Criar o componente "${e.name}" com ${brl(round2(median(e.values)))} (valor mais comum nos CT-es)` } })
  }

  // 5) Componente cobrado sempre acima (ou abaixo) da tabela: reajuste não informado ou tabela desatualizada.
  const diff = new Map<string, { name: string; ctes: DiagCte[]; ratios: number[] }>()
  for (const c of reconciled) for (const l of c.recDetail?.lines ?? []) {
    if (l.status !== 'DIFERENTE' || !(l.expected && l.expected > 0) || l.charged === null) continue
    const key = normName(l.name)
    if (isIcmsName(key)) continue
    const e = diff.get(key) ?? { name: l.name, ctes: [] as DiagCte[], ratios: [] as number[] }
    e.ctes.push(c)
    e.ratios.push(l.charged / l.expected)
    diff.set(key, e)
  }
  for (const [key, e] of diff) {
    if (e.ctes.length < MIN) continue
    const m = median(e.ratios)
    const up = e.ratios.filter((r) => r > 1).length / e.ratios.length
    if (m > 1.03 && up >= 0.7)
      out.push({ code: `ACIMA_${key}`, action: 'PEDIR', title: `"${e.name}" cobrado ${pct((m - 1) * 100)} acima da tabela`, detail: `Em ${e.ctes.length} CT-e(s), de forma constante: parece reajuste que não chegou ao CRM. Peça a tabela atualizada à transportadora (ou conteste, se não houve reajuste).`, count: e.ctes.length, examples: ex(e.ctes), fix: { kind: 'SCALE', component: e.name, factor: round4(m), label: `Reajustar a fórmula de "${e.name}" em ${pct((m - 1) * 100)} (se o reajuste foi combinado)` } })
    else if (m < 0.97 && up <= 0.3)
      out.push({ code: `ABAIXO_${key}`, action: 'AJUSTAR', title: `"${e.name}" da tabela está ${pct((1 - m) * 100)} acima do cobrado`, detail: `Em ${e.ctes.length} CT-e(s) a transportadora cobra menos que a tabela do CRM: confira os valores ou a fórmula desse componente.`, count: e.ctes.length, examples: ex(e.ctes), fix: { kind: 'SCALE', component: e.name, factor: round4(m), label: `Baixar a fórmula de "${e.name}" em ${pct((1 - m) * 100)}` } })
  }

  // 6) Componente da tabela que a transportadora nunca cobra.
  const never = new Map<string, { name: string; ctes: DiagCte[] }>()
  for (const c of reconciled) for (const l of c.recDetail?.lines ?? []) {
    if (l.status !== 'NAO_COBRADA' || !(l.expected && l.expected > 0.009)) continue
    const key = normName(l.name)
    if (isIcmsName(key) || extra.has(key)) continue
    const e = never.get(key) ?? { name: l.name, ctes: [] as DiagCte[] }
    e.ctes.push(c)
    never.set(key, e)
  }
  for (const [key, e] of never) {
    if (e.ctes.length < MIN || out.some((f) => f.code.startsWith('NOME_') && f.title.includes(`"${e.name}"`))) continue
    out.push({ code: `NAO_COBRA_${key}`, action: 'AJUSTAR', title: `"${e.name}" está na tabela e a transportadora não cobra`, detail: `Em ${e.ctes.length} CT-e(s). Se ela não cobra mesmo, desligue o componente ou zere o valor; se cobra com outro nome, informe em "Nomes no CT-e".`, count: e.ctes.length, examples: ex(e.ctes), fix: { kind: 'DISABLE', component: e.name, label: `Desligar o componente "${e.name}"` } })
  }

  // 6b) Total cobrado acima do esperado na mesma proporção, sem um componente que explique (ex.: redespacho, taxa de
  //     região embutida no frete peso): propõe um acréscimo sobre o subtotal.
  const explained = new Set(out.flatMap((f) => f.examples.map((x) => x.id)))
  const loose = reconciled.filter((c) => c.recStatus === 'DIVERGENTE' && (c.difference ?? 0) > (c.recDetail?.allowed ?? 0) && (c.expectedTotal ?? 0) > 0 && !explained.has(c.id))
  if (loose.length >= MIN && !out.some((f) => f.code === 'ICMS_POR_DENTRO')) {
    const ratios = loose.map((c) => c.total / c.expectedTotal!)
    const m = median(ratios)
    const near = ratios.filter((r) => Math.abs(r - m) <= Math.max(0.02, (m - 1) * 0.15)).length
    if (m > 1.03 && near >= loose.length * 0.6) {
      const cities = new Map<string, number>()
      for (const c of loose) cities.set(`${c.cityFim ?? '?'}/${c.ufFim ?? '?'}`, (cities.get(`${c.cityFim ?? '?'}/${c.ufFim ?? '?'}`) ?? 0) + 1)
      const top = [...cities.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, q]) => `${k} (${q})`)
      out.push({ code: 'ACRESCIMO_GERAL', action: 'AJUSTAR', title: `Total cobrado ${pct((m - 1) * 100)} acima da tabela, sem um componente que explique`, detail: `Em ${loose.length} CT-e(s), quase sempre na mesma proporção. Destinos: ${top.join(', ')}. Se for redespacho ou taxa de região, o acréscimo pode valer só para esses destinos: depois de aplicar, ponha a condição no componente (ex.: $is_redispatch$).`, count: loose.length, examples: ex(loose), fix: { kind: 'SURCHARGE', factor: round4(m), label: `Criar o componente "Acréscimo" de ${pct((m - 1) * 100)} sobre o subtotal` } })
    }
  }

  // 7) Peso do CT-e maior que o informado.
  const weight = reconciled.filter((c) => c.recTypes.includes('DIVERGENCIA_PESO'))
  if (weight.length >= MIN)
    out.push({ code: 'PESO', action: 'CONFERIR', title: 'Peso do CT-e maior que o da cotação', detail: `${weight.length} CT-e(s). Confira o peso e as medidas cadastrados dos produtos e o fator de cubagem da tabela (a transportadora pode cobrar pelo cubado).`, count: weight.length, examples: ex(weight) })

  // 7b) Peso do CT-e bem abaixo do peso taxado da cotação: a transportadora não cubou (isenção de cubagem que falta na
  //     tabela, fator de cubagem maior que o dela ou medidas dos produtos exageradas).
  const light = reconciled.filter((c) => {
    const w = c.recDetail?.weights
    return c.recSource === 'COTACAO' && !!w?.expected && !!w.charged && w.charged < w.expected * 0.85 && w.expected - w.charged >= 1
  })
  if (light.length >= MIN) {
    const avgExp = light.reduce((s, c) => s + (c.recDetail!.weights!.expected ?? 0), 0) / light.length
    const avgCte = light.reduce((s, c) => s + (c.recDetail!.weights!.charged ?? 0), 0) / light.length
    out.push({ code: 'PESO_MENOR', action: 'AJUSTAR', title: 'A transportadora cobra por um peso menor que o da cotação', detail: `Em ${light.length} CT-e(s) o peso do CT-e (média ${avgCte.toFixed(1).replace('.', ',')} kg) ficou bem abaixo do peso taxado da cotação (média ${avgExp.toFixed(1).replace('.', ',')} kg): ela não cubou essas cargas e a cotação sai mais cara. Confira nos parâmetros da versão da tabela o "Isento de cubagem até (m³)" (ex.: 0,30) e o fator de cubagem, e as medidas cadastradas dos produtos.`, count: light.length, examples: ex(light) })
  }

  // 8) Sem referência: por que nenhuma tabela calculou.
  const noRef = list.filter((c) => c.recStatus === 'SEM_REFERENCIA')
  const uncovered = noRef.filter((c) => (c.recDetail?.tables ?? []).some((t) => /Destino: /.test(t.reason)))
  if (uncovered.length) {
    const cities = new Map<string, number>()
    for (const c of uncovered) cities.set(`${c.cityFim ?? '?'}/${c.ufFim ?? '?'}`, (cities.get(`${c.cityFim ?? '?'}/${c.ufFim ?? '?'}`) ?? 0) + 1)
    const top = [...cities.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k, n]) => `${k} (${n})`)
    out.push({ code: 'SEM_COBERTURA', action: 'PEDIR', title: 'Destinos sem regra na tabela', detail: `${uncovered.length} CT-e(s) para cidades que a tabela não tem: ${top.join(', ')}. Peça a tabela (ou a lista de regiões) dessas cidades à transportadora.`, count: uncovered.length, examples: ex(uncovered) })
  }
  const expired = noRef.filter((c) => (c.recDetail?.tables ?? []).some((t) => /vencida|Vigência começa/i.test(t.reason)))
  if (expired.length) out.push({ code: 'VENCIDA', action: 'PEDIR', title: 'Tabela vencida na data do CT-e', detail: `${expired.length} CT-e(s). Peça a tabela nova à transportadora ou, se a mesma continua valendo, atualize a vigência.`, count: expired.length, examples: ex(expired) })
  const noTable = noRef.filter((c) => /não tem tabela de frete cadastrada/i.test(c.recDetail?.reason ?? ''))
  if (noTable.length) out.push({ code: 'SEM_TABELA', action: 'AJUSTAR', title: 'Transportadora sem tabela no CRM', detail: `${noTable.length} CT-e(s) sem tabela para comparar. Cadastre e publique a tabela (ou desmarque "Concilia os CT-es" se ela não deve ser conferida).`, count: noTable.length, examples: ex(noTable) })
  const heavy = noRef.filter((c) => !uncovered.includes(c) && (c.recDetail?.tables ?? []).some((t) => /Peso acima do máximo/i.test(t.reason)))
  if (heavy.length) out.push({ code: 'PESO_MAXIMO', action: 'PEDIR', title: 'Peso acima do máximo da tabela', detail: `${heavy.length} CT-e(s) com peso maior que o limite da tabela. Peça a faixa de peso maior (ou o excedente por kg) à transportadora.`, count: heavy.length, examples: ex(heavy) })
  const other = noRef.filter((c) => !uncovered.includes(c) && !expired.includes(c) && !noTable.includes(c) && !heavy.includes(c))
  if (other.length >= MIN) {
    const reasons = new Map<string, DiagCte[]>()
    for (const c of other) reasons.set(c.recDetail?.reason ?? 'Sem motivo', [...(reasons.get(c.recDetail?.reason ?? 'Sem motivo') ?? []), c])
    const [why, cs] = [...reasons.entries()].sort((a, b) => b[1].length - a[1].length)[0]!
    out.push({ code: 'SEM_REFERENCIA', action: 'CONFERIR', title: 'Outros CT-es sem referência', detail: `${other.length} CT-e(s). O motivo mais comum: ${why}`, count: other.length, examples: ex(cs) })
  }
  const order: Record<DiagAction, number> = { AJUSTAR: 0, PEDIR: 1, CONFERIR: 2 }
  return out.sort((a, b) => order[a.action] - order[b.action] || b.count - a.count)
}

/** Diagnóstico de todas as transportadoras (as com mais problemas primeiro). */
export function diagnose(list: DiagCte[]): DiagCarrier[] {
  const by = new Map<string, DiagCte[]>()
  for (const c of list) by.set(c.carrierId ?? `?${c.carrierName}`, [...(by.get(c.carrierId ?? `?${c.carrierName}`) ?? []), c])
  return [...by.values()]
    .map((cs) => ({
      carrierId: cs[0]!.carrierId,
      carrierName: cs[0]!.carrierName,
      total: cs.length,
      conciliados: cs.filter((c) => c.recStatus === 'CONCILIADO').length,
      divergentes: cs.filter((c) => c.recStatus === 'DIVERGENTE').length,
      semReferencia: cs.filter((c) => c.recStatus === 'SEM_REFERENCIA').length,
      acima: Math.round(cs.reduce((s, c) => s + Math.max(0, c.difference ?? 0), 0) * 100) / 100,
      findings: diagnoseCarrier(cs),
    }))
    .sort((a, b) => b.findings.length - a.findings.length || b.acima - a.acima || a.carrierName.localeCompare(b.carrierName))
}

/** Componente da tabela pelo nome mostrado na conciliação (o nome dele ou o "Nomes no CT-e"). */
export function findComponent(components: ComponentDef[], name: string): ComponentDef | null {
  const k = normName(name)
  return components.find((c) => normName(c.name) === k) ?? components.find((c) => [...(c.cteName ?? '').split(';'), c.code].some((x) => x.trim() && normName(x) === k)) ?? null
}

const codeOf = (name: string) =>
  normName(name)
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 30) || 'TAXA'

/** Aplica a correção nos componentes e parâmetros de uma versão; devolve o que mudou (ou o motivo de não dar). */
export function applyFix(components: ComponentDef[], settings: CalcSettings, fix: DiagFix): { components: ComponentDef[]; settings: CalcSettings; summary: string } | { error: string } {
  const list = components.map((c) => ({ ...c }))
  const nextOrder = () => Math.max(0, ...list.filter((c) => c.order < 900).map((c) => c.order)) + 10
  const uniqueCode = (base: string) => {
    let code = base
    for (let i = 2; list.some((c) => c.code === code); i++) code = `${base}_${i}`
    return code
  }
  switch (fix.kind) {
    case 'ICMS_MODE':
      if (settings.icmsMode === fix.mode) return { error: 'A tabela já está com esse modo de ICMS.' }
      return { components: list, settings: { ...settings, icmsMode: fix.mode }, summary: fix.label }
    case 'CTE_NAME': {
      const c = findComponent(list, fix.component)
      if (!c) return { error: `Componente "${fix.component}" não encontrado nesta tabela.` }
      const names = (c.cteName ?? '').split(';').map((x) => x.trim()).filter(Boolean)
      if (names.some((x) => normName(x) === normName(fix.cteName))) return { error: `"${fix.cteName}" já está nos nomes do CT-e de "${c.name}".` }
      c.cteName = [...names, fix.cteName].join(';').slice(0, 200)
      return { components: list, settings, summary: fix.label }
    }
    case 'SCALE': {
      const c = findComponent(list, fix.component)
      if (!c) return { error: `Componente "${fix.component}" não encontrado nesta tabela.` }
      if (!(fix.factor > 0.5 && fix.factor < 2)) return { error: 'Reajuste fora do razoável (mais de 50%): confira à mão.' }
      c.formula = `(${c.formula}) * ${fix.factor}`
      return { components: list, settings, summary: fix.label }
    }
    case 'DISABLE': {
      const c = findComponent(list, fix.component)
      if (!c) return { error: `Componente "${fix.component}" não encontrado nesta tabela.` }
      if (!c.active) return { error: `"${c.name}" já está desligado.` }
      c.active = false
      return { components: list, settings, summary: fix.label }
    }
    case 'ADD': {
      if (findComponent(list, fix.name)) return { error: `A tabela já tem o componente "${fix.name}".` }
      list.push({ code: uniqueCode(codeOf(fix.name)), name: fix.name.slice(0, 60), formula: String(fix.value), condition: null, inTax: true, cteName: fix.name.slice(0, 200), order: nextOrder(), active: true, description: 'Criado pelo Diagnóstico das tabelas (valor mais comum nos CT-es).' })
      return { components: list, settings, summary: fix.label }
    }
    case 'SURCHARGE': {
      if (!(fix.factor > 1 && fix.factor < 2)) return { error: 'Acréscimo fora do razoável: confira à mão.' }
      list.push({ code: uniqueCode('ACRESCIMO'), name: 'Acréscimo', formula: `$subtotal$ * ${round4(fix.factor - 1)}`, condition: null, inTax: true, cteName: null, order: Math.max(0, ...list.filter((c) => c.order < 900).map((c) => c.order)) + 10, active: true, description: 'Criado pelo Diagnóstico das tabelas: diferença constante entre o cobrado e a tabela. Ponha a condição se valer só para alguns destinos.' })
      return { components: list, settings, summary: fix.label }
    }
  }
}
