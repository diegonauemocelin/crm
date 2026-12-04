import { describe, expect, it } from 'vitest'
import { checkStage, cleanClaim, cleanConfig, DEFAULT_NOTICES, groupClaims, renderNotice } from '../src/garantia/garantia'

describe('garantia e devoluções', () => {
  it('valida o chamado', () => {
    const c = cleanClaim({ partName: ' Bomba  hidráulica ', defect: 'Vazando óleo', sku: 'abc-1', zip: '89874-000', quantity: '2' })
    expect(c).toMatchObject({ kind: 'GARANTIA', reason: 'DEFEITO', partName: 'Bomba hidráulica', sku: 'ABC-1', zip: '89874000', quantity: 2, notify: true })
    expect(cleanClaim({ kind: 'DEVOLUCAO', partName: 'Filtro', defect: 'Peça errada no pedido' }).reason).toBe('OUTRO')
    expect(() => cleanClaim({ partName: '', defect: 'xxxxxx' })).toThrow(/peça/)
    expect(() => cleanClaim({ partName: 'Filtro', defect: 'x' })).toThrow(/defeito/)
    expect(() => cleanClaim({ partName: 'Filtro', defect: 'quebrou', zip: '123' })).toThrow(/CEP/)
  })

  it('pede a solução na troca/reembolso e no encerramento', () => {
    expect(checkStage('FORNECEDOR', null)).toEqual({ stage: 'FORNECEDOR', outcome: null })
    expect(() => checkStage('SOLUCAO', null)).toThrow(/solução/)
    expect(checkStage('ENCERRADO', 'TROCA')).toEqual({ stage: 'ENCERRADO', outcome: 'TROCA' })
    expect(() => checkStage('XX', null)).toThrow(/Etapa/)
  })

  it('monta o aviso ao cliente', () => {
    const t = renderNotice(DEFAULT_NOTICES.SOLUCAO, { nome: 'Ana Souza', numero: 12, peca: 'Bomba', outcome: 'REEMBOLSO', kind: 'GARANTIA', empresa: 'Loja' })
    expect(t).toBe('Olá, Ana! Chamado #12 (Bomba): a análise terminou e a solução é: reembolso. Nossa equipe vai combinar os próximos passos com você por aqui.')
    expect(renderNotice(DEFAULT_NOTICES.ANALISE, { nome: null, numero: 1, peca: 'Filtro', outcome: null, kind: 'DEVOLUCAO', empresa: '' })).toMatch(/^Olá, tudo bem\? Recebemos seu pedido de devolução/)
  })

  it('configuração dos avisos', () => {
    const c = cleanConfig({ notify: false, notices: { ANALISE: 'curto', FORNECEDOR: 'Seu chamado {numero} foi ao fornecedor.' } as never })
    expect(c.notify).toBe(false)
    expect(c.notices.ANALISE).toBe(DEFAULT_NOTICES.ANALISE)
    expect(c.notices.FORNECEDOR).toBe('Seu chamado {numero} foi ao fornecedor.')
  })

  it('relatório por marca', () => {
    const rows = [
      { stage: 'ENCERRADO', outcome: 'TROCA', quantity: 1, partBrand: 'Volvo' },
      { stage: 'ENCERRADO', outcome: 'NEGADO', quantity: 1, partBrand: 'volvo' },
      { stage: 'ANALISE', outcome: null, quantity: 1, partBrand: 'JCB' },
      { stage: 'ANALISE', outcome: null, quantity: 1, partBrand: null },
    ]
    const g = groupClaims(rows, (r) => r.partBrand as string | null)
    expect(g[0]).toEqual({ key: 'Volvo', total: 2, procedentes: 1, negados: 1, abertos: 0 })
    expect(g.map((x) => x.key)).toEqual(['Volvo', '(não informado)', 'JCB'])
  })
})
