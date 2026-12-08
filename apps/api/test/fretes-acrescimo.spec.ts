import { describe, expect, it } from 'vitest'
import { autoAdjustCampaign, ceilHalf, SURCHARGE_AUTO_MAX, suggestSurcharges, surchargeCampaignName } from '../src/fretes/acrescimo'
import { cleanCampaigns, type FreightCampaign } from '../src/fretes/campanhas'
import type { DiagCte } from '../src/fretes/diagnostico'

let seq = 0
const cte = (carrierId: string | null, total: number, expectedTotal: number | null, uf = 'SC', extra: Partial<DiagCte> = {}): DiagCte => ({
  id: `c${++seq}`,
  number: String(seq),
  carrierId,
  carrierName: carrierId === 'azul' ? 'Azul' : carrierId === 'rod' ? 'Rodonaves' : 'Outra',
  recStatus: 'DIVERGENTE',
  recTypes: [],
  total,
  expectedTotal,
  difference: expectedTotal === null ? null : total - expectedTotal,
  icms: null,
  cityFim: null,
  ufFim: uf,
  recDetail: null,
  recSource: 'TABELA',
  ...extra,
})

const campaign = (o: Partial<FreightCampaign>): FreightCampaign => ({ id: 'x', name: 'c', active: true, mode: 'ACRESCIMO', value: 5, carrierIds: [], ufs: [], cities: [], minCargoValue: null, tableAbove: null, startsOn: null, endsOn: null, ...o })

describe('acréscimo provisório por transportadora', () => {
  it('sugere o % pelo dinheiro (cobrado ÷ tabela), arredondado para cima de 0,5 em 0,5', () => {
    const list = [...Array.from({ length: 10 }, () => cte('azul', 112, 100)), cte('azul', 120, 100)]
    const [r] = suggestSurcharges(list)
    expect(r).toMatchObject({ carrierId: 'azul', ctes: 11, abovePct: 100, confidence: 'MEDIA' })
    expect(r!.weightedPct).toBeCloseTo(12.7, 1)
    expect(r!.suggestedPct).toBe(13)
    expect(ceilHalf(12.1)).toBe(12.5)
    expect(ceilHalf(12)).toBe(12)
  })

  it('perto da tabela não precisa; poucos CT-es não sugere; sem tabela e acordo pela nota ficam fora', () => {
    const list = [
      ...Array.from({ length: 6 }, () => cte('rod', 100.5, 100)),
      ...Array.from({ length: 3 }, () => cte('outra', 150, 100)),
      cte('azul', 150, null),
      cte('azul', 150, 100, 'SC', { recSource: 'REGRA_NF' }),
      cte(null, 150, 100),
    ]
    const rows = suggestSurcharges(list)
    expect(rows.find((r) => r.carrierId === 'rod')?.suggestedPct).toBe(0)
    expect(rows.find((r) => r.carrierId === 'outra')?.suggestedPct).toBeNull()
    expect(rows.some((r) => r.carrierId === 'azul')).toBe(false)
  })

  it('valores absurdos não entram; UF que foge do geral ganha sugestão própria', () => {
    const list = [...Array.from({ length: 10 }, () => cte('azul', 105, 100, 'SC')), ...Array.from({ length: 6 }, () => cte('azul', 130, 100, 'RS')), cte('azul', 900, 100, 'SC')]
    const [r] = suggestSurcharges(list)
    expect(r!.outliers).toBe(1)
    expect(r!.ufs.map((u) => u.uf)).toContain('RS')
    expect(r!.ufs.find((u) => u.uf === 'RS')?.suggestedPct).toBe(30)
  })

  it('mostra o acréscimo já ativo para a transportadora', () => {
    const list = Array.from({ length: 6 }, () => cte('azul', 110, 100))
    const camps = [campaign({ carrierIds: ['azul'], value: 8 }), campaign({ carrierIds: ['azul'], value: 20, ufs: ['RS'] }), campaign({ carrierIds: ['azul'], value: 30, active: false }), campaign({ carrierIds: ['azul'], value: 40, endsOn: '2020-01-01' })]
    expect(suggestSurcharges(list, camps, '2026-12-08')[0]!.currentPct).toBe(8)
    expect(surchargeCampaignName('Azul', 'RS')).toBe('Acréscimo provisório Azul (RS)')
  })

  it('ajuste automático: segue o sugerido, respeita o teto, não mexe com poucos CT-es e desliga perto da tabela', () => {
    const c = campaign({ carrierIds: ['azul'], value: 10, autoAdjust: true })
    const st = (suggestedPct: number | null, weightedPct = 0) => ({ ctes: 12, charged: 0, expected: 0, weightedPct, medianPct: 0, abovePct: 0, suggestedPct })
    expect(autoAdjustCampaign(c, st(13.5), '2026-12-08').campaign).toMatchObject({ value: 13.5, active: true, autoAt: '2026-12-08' })
    expect(autoAdjustCampaign(c, st(80), '2026-12-08').campaign.value).toBe(SURCHARGE_AUTO_MAX)
    expect(autoAdjustCampaign(c, st(null), '2026-12-08').changed).toBe(false)
    expect(autoAdjustCampaign(c, st(10), '2026-12-08').changed).toBe(false)
    expect(autoAdjustCampaign(c, st(0, 0.4), '2026-12-08').campaign).toMatchObject({ active: false, endsOn: '2026-12-08' })
    // sem a marca "atualizar sozinho": nunca mexe
    expect(autoAdjustCampaign({ ...c, autoAdjust: false }, st(20), '2026-12-08').changed).toBe(false)
    // a marca sobrevive à limpeza da tela de campanhas (só no acréscimo)
    expect(cleanCampaigns([{ ...c, id: 'x' }], () => 'n')[0]).toMatchObject({ autoAdjust: true })
    expect(cleanCampaigns([{ ...c, mode: 'DESCONTO' }], () => 'n')[0]!.autoAdjust).toBeUndefined()
  })
})
