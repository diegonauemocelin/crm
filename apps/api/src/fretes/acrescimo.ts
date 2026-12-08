// Acréscimo provisório por transportadora: compara o que cada uma cobra nos CT-es com o valor que a tabela do CRM
// previa e sugere o % de uma campanha de Reajuste (ACRESCIMO) para o preço ao cliente ficar perto do cobrado, até a
// transportadora mandar a tabela correta. Sem banco e sem rede (test/fretes-acrescimo.spec.ts).

import type { FreightCampaign } from './campanhas'
import type { DiagCte } from './diagnostico'

/** Mínimo de CT-es para sugerir (por transportadora e por UF). */
export const SURCHARGE_MIN = 5
/** Abaixo disto (%) a cobrança está perto da tabela: não precisa de acréscimo. */
export const SURCHARGE_FLOOR = 1
/** UF com diferença que se afasta do geral da transportadora em pelo menos estes pontos ganha sugestão própria. */
export const SURCHARGE_UF_GAP = 3

export type SurchargeConfidence = 'ALTA' | 'MEDIA' | 'BAIXA'

export interface SurchargeStats {
  /** CT-es usados (com valor esperado pela tabela). */
  ctes: number
  charged: number
  expected: number
  /** Diferença no dinheiro: (cobrado ÷ esperado − 1) em %. */
  weightedPct: number
  /** Diferença do CT-e típico (mediana), em %. */
  medianPct: number
  /** % dos CT-es cobrados acima do esperado. */
  abovePct: number
  /** % sugerido para a campanha (arredondado para cima de 0,5 em 0,5); 0 = não precisa; null = poucos CT-es. */
  suggestedPct: number | null
}

export interface SurchargeUf extends SurchargeStats {
  uf: string
}

export interface SurchargeRow extends SurchargeStats {
  carrierId: string
  carrierName: string
  confidence: SurchargeConfidence
  /** Maior acréscimo já ativo numa campanha que vale para a transportadora inteira (sem UF), em %. */
  currentPct: number | null
  /** UFs que fogem do geral (cobradas bem mais ou bem menos), com sugestão própria. */
  ufs: SurchargeUf[]
  /** CT-es fora da conta por valor esperado estranho (menos da metade ou mais do triplo do cobrado). */
  outliers: number
}

const round1 = (n: number) => Math.round(n * 10) / 10
const round2 = (n: number) => Math.round(n * 100) / 100
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2
}
/** Para cima, de 0,5 em 0,5 (12,1% → 12,5%). */
export const ceilHalf = (pct: number) => Math.ceil(pct * 2 - 1e-9) / 2

/** Razão cobrado ÷ esperado que entra na conta (fora: sem esperado, acordo pela nota e valores absurdos). */
function ratioOf(c: DiagCte): number | null {
  if (!c.expectedTotal || c.expectedTotal <= 0 || !(c.total > 0)) return null
  if (c.recSource === 'REGRA_NF') return null
  return c.total / c.expectedTotal
}
const isOutlier = (r: number) => r < 0.5 || r > 3

export function surchargeStats(list: { total: number; expectedTotal: number; ratio: number }[]): SurchargeStats {
  const charged = list.reduce((s, c) => s + c.total, 0)
  const expected = list.reduce((s, c) => s + c.expectedTotal, 0)
  const weightedPct = expected > 0 ? (charged / expected - 1) * 100 : 0
  const medianPct = list.length ? (median(list.map((c) => c.ratio)) - 1) * 100 : 0
  const above = list.filter((c) => c.ratio > 1.005).length
  return {
    ctes: list.length,
    charged: round2(charged),
    expected: round2(expected),
    weightedPct: round1(weightedPct),
    medianPct: round1(medianPct),
    abovePct: list.length ? Math.round((above / list.length) * 100) : 0,
    suggestedPct: list.length < SURCHARGE_MIN ? null : weightedPct <= SURCHARGE_FLOOR ? 0 : ceilHalf(weightedPct),
  }
}

/** Sugestão por transportadora (as de maior acréscimo primeiro). */
export function suggestSurcharges(list: DiagCte[], campaigns: FreightCampaign[] = [], today = new Date().toISOString().slice(0, 10)): SurchargeRow[] {
  const by = new Map<string, { name: string; rows: { total: number; expectedTotal: number; ratio: number; uf: string | null }[]; outliers: number }>()
  for (const c of list) {
    if (!c.carrierId) continue
    const r = ratioOf(c)
    if (r === null) continue
    const e = by.get(c.carrierId) ?? { name: c.carrierName, rows: [], outliers: 0 }
    if (isOutlier(r)) e.outliers++
    else e.rows.push({ total: c.total, expectedTotal: c.expectedTotal!, ratio: r, uf: c.ufFim })
    by.set(c.carrierId, e)
  }
  const out: SurchargeRow[] = []
  for (const [carrierId, e] of by) {
    if (!e.rows.length) continue
    const all = surchargeStats(e.rows)
    const ufs: SurchargeUf[] = []
    for (const uf of [...new Set(e.rows.map((r) => r.uf).filter((u): u is string => !!u))]) {
      const st = surchargeStats(e.rows.filter((r) => r.uf === uf))
      if (st.ctes >= SURCHARGE_MIN && Math.abs(st.weightedPct - all.weightedPct) >= SURCHARGE_UF_GAP) ufs.push({ uf, ...st })
    }
    ufs.sort((a, b) => b.weightedPct - a.weightedPct)
    const current = campaigns
      .filter((c) => c.active && c.mode === 'ACRESCIMO' && !c.ufs.length && !c.cities.length && (!c.carrierIds.length || c.carrierIds.includes(carrierId)) && (!c.endsOn || c.endsOn >= today) && (!c.startsOn || c.startsOn <= today))
      .map((c) => c.value)
    out.push({
      carrierId,
      carrierName: e.name,
      ...all,
      confidence: all.ctes >= 30 ? 'ALTA' : all.ctes >= 10 ? 'MEDIA' : 'BAIXA',
      currentPct: current.length ? Math.max(...current) : null,
      ufs,
      outliers: e.outliers,
    })
  }
  return out.sort((a, b) => (b.suggestedPct ?? -1) - (a.suggestedPct ?? -1) || b.weightedPct - a.weightedPct || a.carrierName.localeCompare(b.carrierName))
}

/** Nome da campanha provisória (o mesmo nome é atualizado, não duplica). */
export const surchargeCampaignName = (carrierName: string, uf?: string | null) => `Acréscimo provisório ${carrierName}${uf ? ` (${uf})` : ''}`.slice(0, 80)

/** Teto do ajuste automático (%). */
export const SURCHARGE_AUTO_MAX = 50
/** Período dos CT-es do ajuste automático: curto, para acompanhar logo a tabela corrigida. */
export const SURCHARGE_AUTO_DAYS = 30

/**
 * Ajuste automático de uma campanha de acréscimo (uma vez por dia): segue o % sugerido pelos CT-es recentes; com poucos
 * CT-es não mexe; quando a transportadora passa a cobrar perto da tabela, desliga a campanha.
 */
export function autoAdjustCampaign(c: FreightCampaign, st: SurchargeStats | null, today: string): { campaign: FreightCampaign; changed: boolean; note: string | null } {
  if (!c.autoAdjust || c.mode !== 'ACRESCIMO' || !c.active) return { campaign: c, changed: false, note: null }
  if (!st || st.suggestedPct === null) return { campaign: c, changed: false, note: null }
  if (st.suggestedPct === 0) {
    const note = `Cobrança perto da tabela (${st.weightedPct.toLocaleString('pt-BR')}% em ${st.ctes} CT-es): campanha desligada.`
    return { campaign: { ...c, active: false, endsOn: today, autoAt: today, autoNote: note }, changed: true, note }
  }
  const next = Math.min(SURCHARGE_AUTO_MAX, st.suggestedPct)
  if (next === c.value) return { campaign: c, changed: false, note: null }
  const note = `Ajustado de ${c.value.toLocaleString('pt-BR')}% para ${next.toLocaleString('pt-BR')}% (${st.ctes} CT-es dos últimos ${SURCHARGE_AUTO_DAYS} dias).`
  return { campaign: { ...c, value: next, autoAt: today, autoNote: note }, changed: true, note }
}
