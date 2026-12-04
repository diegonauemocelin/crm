// Acordos com transportadoras (campanha de frete do tipo ACORDO_CTE): o CT-e deve ser um % do valor total das notas que
// ele leva (ex.: Zanotelli e Urbam, 5% da NF) ou um valor fixo. Não mexe na cotação: valida o CT-e na conciliação e/ou
// na conferência de frete, conforme a campanha. Sem banco e sem rede (test/fretes-regras-nota.spec.ts).

import { type AgreementPlace, campaignApplies, type CampaignTarget, type FreightCampaign } from './campanhas'
import type { RecResult, Tolerance } from './conciliacao'
import { money } from './formula'

const brl = (v: number) => `R$ ${v.toFixed(2).replace('.', ',')}`
export const pctLabel = (p: number) => `${String(p).replace('.', ',')}%`

/** Acordo que vale para o CT-e neste lugar (o primeiro que servir; o da cidade antes do da UF, antes do geral). */
export function agreementFor(list: FreightCampaign[], t: CampaignTarget, place: AgreementPlace): FreightCampaign | null {
  const found = list.filter((c) => c.mode === 'ACORDO_CTE' && (c.validateIn ?? ['CONCILIACAO', 'CONFERENCIA']).includes(place) && campaignApplies(c, t))
  const rank = (c: FreightCampaign) => (c.cities.length ? 0 : c.ufs.length ? 1 : 2)
  return found.sort((a, b) => rank(a) - rank(b))[0] ?? null
}

/** Texto curto do acordo: "5% da NF" ou "R$ 80,00 por CT-e". */
export const agreementLabel = (c: Pick<FreightCampaign, 'value' | 'agreementBase'>) => (c.agreementBase === 'VALOR' ? `${brl(c.value)} por CT-e` : `${pctLabel(c.value)} da NF`)

/** Esperado pelo acordo: % do valor total das notas, ou o valor fixo. */
export function agreementExpected(c: Pick<FreightCampaign, 'value' | 'agreementBase'>, notesTotal: number) {
  return c.agreementBase === 'VALOR' ? money(c.value) : money((notesTotal * c.value) / 100)
}

/**
 * Concilia o CT-e pelo acordo: só o total (o acordo não tem componentes). Acima da folga é divergência de valor; abaixo,
 * cobrado a menor (não bloqueia), como na conciliação pela tabela.
 */
export function reconcileByAgreement(c: Pick<FreightCampaign, 'name' | 'value' | 'agreementBase'>, notesTotal: number, baseLabel: string, charged: number, tol: Tolerance): RecResult {
  const expectedTotal = agreementExpected(c, notesTotal)
  const difference = money(charged - expectedTotal)
  const allowed = money(Math.max(tol.value, (expectedTotal * tol.percent) / 100))
  const types: RecResult['types'] = difference > allowed ? ['DIVERGENCIA_VALOR'] : difference < -allowed ? ['COBRADO_A_MENOR'] : []
  return {
    status: types.includes('DIVERGENCIA_VALOR') ? 'DIVERGENTE' : 'CONCILIADO',
    types,
    expectedTotal,
    chargedTotal: money(charged),
    difference,
    allowed,
    lines: [{ name: `Acordo: ${agreementLabel(c)}`, expected: expectedTotal, charged: money(charged), difference, status: Math.abs(difference) <= allowed ? 'OK' : 'DIFERENTE' }],
    notes: [
      c.agreementBase === 'VALOR'
        ? `Acordo "${c.name}": o CT-e deve ser de ${brl(expectedTotal)}.`
        : `Acordo "${c.name}": o CT-e deve ser ${pctLabel(c.value)} do valor total das notas (${baseLabel}) = ${brl(expectedTotal)}.`,
    ],
  }
}
