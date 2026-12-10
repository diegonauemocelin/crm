/**
 * Painel de decisão dos fretes (funções puras, testadas em test/fretes-decisao.spec.ts): o que a empresa gastou com
 * frete nas vendas e nas compras, o ICMS destacado nos CT-es, o que economizou (contestação aceita, pagamento pelo
 * cotado) e o que ainda está em jogo, por estado, transportadora e mês. Tudo sai dos CT-es importados (não cancelados).
 */

export type CteKind = 'venda' | 'compra' | 'outro'

export interface DecisionFact {
  month: string
  /** Papéis da empresa no CT-e (TOMADOR, REMETENTE, EXPEDIDOR, DESTINATARIO, RECEBEDOR). */
  roles: string[]
  ufIni: string | null
  ufFim: string | null
  carrier: string
  total: number
  cargo: number | null
  weight: number | null
  icmsValue: number | null
  icmsCst: string | null
  expected: number | null
  difference: number | null
  decision: string | null
  approved: number | null
  credit: number | null
  contest: string | null
  recStatus: string
}

/** Venda: a empresa envia (remetente/expedidor). Compra: a empresa recebe (destinatário/recebedor). */
export function kindOf(roles: string[]): CteKind {
  if (roles.includes('REMETENTE') || roles.includes('EXPEDIDOR')) return 'venda'
  if (roles.includes('DESTINATARIO') || roles.includes('RECEBEDOR')) return 'compra'
  return 'outro'
}

/** Grupo do ICMS pelo CST do CT-e. */
export function icmsGroup(cst: string | null): 'tributado' | 'reducao' | 'st' | 'isento' | 'simples' | 'outros' {
  switch (cst) {
    case '00':
      return 'tributado'
    case '20':
      return 'reducao'
    case '60':
      return 'st'
    case '40':
    case '41':
    case '51':
      return 'isento'
    case '90':
      return 'outros'
    default:
      return cst && /^SN|^1\d\d$/.test(cst) ? 'simples' : 'outros'
  }
}

const r2 = (v: number) => Math.round(v * 100) / 100
const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 10_000) / 100 : null)

interface Acc {
  ctes: number
  frete: number
  carga: number
  /** Frete só dos CT-es que têm valor da carga (para o % sobre a mercadoria não ficar inflado). */
  freteComCarga: number
  kg: number
  freteComPeso: number
}
const acc = (): Acc => ({ ctes: 0, frete: 0, carga: 0, freteComCarga: 0, kg: 0, freteComPeso: 0 })
function add(a: Acc, f: DecisionFact) {
  a.ctes++
  a.frete += f.total
  if (f.cargo && f.cargo > 0) {
    a.carga += f.cargo
    a.freteComCarga += f.total
  }
  if (f.weight && f.weight > 0) {
    a.kg += f.weight
    a.freteComPeso += f.total
  }
}
const out = (a: Acc) => ({
  ctes: a.ctes,
  frete: r2(a.frete),
  carga: r2(a.carga),
  medio: a.ctes ? r2(a.frete / a.ctes) : null,
  /** Frete sobre o valor da mercadoria (%), só nos CT-es com valor da carga. */
  pctCarga: pct(a.freteComCarga, a.carga),
  porKg: a.kg > 0 ? r2(a.freteComPeso / a.kg) : null,
  kg: Math.round(a.kg),
})

export function decisionPanel(facts: DecisionFact[]) {
  const all = acc()
  const byKind: Record<CteKind, Acc> = { venda: acc(), compra: acc(), outro: acc() }
  const ufVenda = new Map<string, Acc>()
  const ufCompra = new Map<string, Acc>()
  const months = new Map<string, Record<CteKind, number>>()
  const carriers = new Map<string, Acc & { divergentes: number; acima: number }>()
  const icms = { total: 0, base: 0, pagoPelaEmpresa: 0, ctesComIcms: 0, ctesCredito: 0, freteTomador: 0, ctesTomador: 0, outros: 0, ctesOutros: 0, grupos: {} as Record<string, { ctes: number; icms: number; frete: number }> }
  const econ = { recuperado: 0, recuperadoCtes: 0, pagoPeloCotado: 0, pagoPeloCotadoCtes: 0, emContestacao: 0, emContestacaoCtes: 0, acimaPendente: 0, acimaPendenteCtes: 0, acimaPago: 0 }

  for (const f of facts) {
    const kind = kindOf(f.roles)
    add(all, f)
    add(byKind[kind], f)
    const uf = kind === 'venda' ? f.ufFim : kind === 'compra' ? f.ufIni : null
    if (uf) {
      const m = kind === 'venda' ? ufVenda : ufCompra
      const a = m.get(uf) ?? acc()
      add(a, f)
      m.set(uf, a)
    }
    const mo = months.get(f.month) ?? { venda: 0, compra: 0, outro: 0 }
    mo[kind] += f.total
    months.set(f.month, mo)
    const c = carriers.get(f.carrier) ?? { ...acc(), divergentes: 0, acima: 0 }
    add(c, f)
    if (f.recStatus === 'DIVERGENTE') c.divergentes++
    if (f.difference !== null && f.difference > 0) c.acima += f.difference
    carriers.set(f.carrier, c)

    // ICMS destacado no CT-e: a empresa só se credita do ICMS dos CT-es em que ela é a tomadora (paga o frete). A
    // tabela por tributação mostra só esses; o destacado nos CT-es pagos por outros fica à parte, sem crédito.
    const tomador = f.roles.includes('TOMADOR')
    if (f.icmsValue && f.icmsValue > 0) {
      icms.total += f.icmsValue
      icms.ctesComIcms++
      if (tomador) {
        icms.pagoPelaEmpresa += f.icmsValue
        icms.ctesCredito++
      } else {
        icms.outros += f.icmsValue
        icms.ctesOutros++
      }
    }
    if (tomador) {
      icms.freteTomador += f.total
      icms.ctesTomador++
      const g = icmsGroup(f.icmsCst)
      const gi = icms.grupos[g] ?? { ctes: 0, icms: 0, frete: 0 }
      gi.ctes++
      gi.frete += f.total
      if (f.icmsValue && f.icmsValue > 0) gi.icms += f.icmsValue
      icms.grupos[g] = gi
    }

    // Economia realizada e dinheiro em jogo.
    if (f.contest === 'ACEITA' && f.credit && f.credit > 0) {
      econ.recuperado += f.credit
      econ.recuperadoCtes++
    }
    if (f.decision === 'APROVADO_COTADO' && f.approved !== null && f.approved < f.total) {
      econ.pagoPeloCotado += f.total - f.approved
      econ.pagoPeloCotadoCtes++
    }
    if (f.contest === 'ABERTA' && f.difference && f.difference > 0) {
      econ.emContestacao += f.difference
      econ.emContestacaoCtes++
    }
    if (!f.decision && f.difference && f.difference > 0) {
      econ.acimaPendente += f.difference
      econ.acimaPendenteCtes++
    }
    if (f.decision === 'APROVADO' && f.difference && f.difference > 0) econ.acimaPago += f.difference
  }

  const ufList = (m: Map<string, Acc>) =>
    [...m.entries()]
      .map(([uf, a]) => ({ uf, ...out(a), share: pct(a.frete, [...m.values()].reduce((s, x) => s + x.frete, 0)) }))
      .sort((a, b) => b.ctes - a.ctes || b.frete - a.frete)
  const totalFrete = all.frete
  return {
    total: out(all),
    venda: out(byKind.venda),
    compra: out(byKind.compra),
    outro: out(byKind.outro),
    icms: {
      total: r2(icms.total),
      pagoPelaEmpresa: r2(icms.pagoPelaEmpresa),
      ctesComIcms: icms.ctesComIcms,
      /** ICMS sobre o frete total (%). */
      pctFrete: pct(icms.total, totalFrete),
      /** Crédito: ICMS dos CT-es em que a empresa é a tomadora, quantos e o frete deles. */
      credito: r2(icms.pagoPelaEmpresa),
      ctesCredito: icms.ctesCredito,
      ctesTomador: icms.ctesTomador,
      freteTomador: r2(icms.freteTomador),
      pctCredito: pct(icms.pagoPelaEmpresa, icms.freteTomador),
      /** ICMS destacado em CT-es pagos por outros (cliente, fornecedor): sem crédito para a empresa. */
      semCredito: r2(icms.outros),
      ctesSemCredito: icms.ctesOutros,
      grupos: Object.entries(icms.grupos)
        .map(([grupo, x]) => ({ grupo, ctes: x.ctes, icms: r2(x.icms), frete: r2(x.frete) }))
        .sort((a, b) => b.frete - a.frete),
    },
    economia: {
      recuperado: r2(econ.recuperado),
      recuperadoCtes: econ.recuperadoCtes,
      pagoPeloCotado: r2(econ.pagoPeloCotado),
      pagoPeloCotadoCtes: econ.pagoPeloCotadoCtes,
      realizada: r2(econ.recuperado + econ.pagoPeloCotado),
      emContestacao: r2(econ.emContestacao),
      emContestacaoCtes: econ.emContestacaoCtes,
      acimaPendente: r2(econ.acimaPendente),
      acimaPendenteCtes: econ.acimaPendenteCtes,
      /** Cobrado acima do esperado e aprovado assim mesmo. */
      acimaPago: r2(econ.acimaPago),
    },
    ufVenda: ufList(ufVenda),
    ufCompra: ufList(ufCompra),
    transportadoras: [...carriers.entries()]
      .map(([name, a]) => ({ name, ...out(a), share: pct(a.frete, totalFrete), divergentes: a.divergentes, pctDivergentes: pct(a.divergentes, a.ctes), acima: r2(a.acima) }))
      .sort((a, b) => b.frete - a.frete),
    meses: [...months.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([month, m]) => ({ month, venda: r2(m.venda), compra: r2(m.compra), outro: r2(m.outro) })),
  }
}
