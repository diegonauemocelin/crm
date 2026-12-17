import { describe, expect, it } from 'vitest'
import { brDateTime, fiscalLabel, CTE_SHEET_HEADER, cteSheetRow, nfNumberOf } from '../src/fretes/cte-planilha'

const KEY_NF = '42261101704079000101550010001515151000000000'

describe('planilha dos CT-es', () => {
  it('linha com chave de acesso, NF, venda CIF e valores', () => {
    const row = cteSheetRow({
      key: '42261112345678000199570010164624391000000001',
      number: '16462439',
      issuedAt: new Date('2026-11-27T01:31:00Z'),
      carrierName: 'J&T EXPRESS',
      emitName: null,
      nfeKeys: [KEY_NF],
      companyRoles: ['REMETENTE', 'TOMADOR'],
      fiscalStatus: 'NAO_VERIFICADO',
      protocol: '342260000000001',
      protocolStatus: '100',
      recipientName: 'CLIENTE X',
      recipientDoc: '12345678901',
      senderName: 'EMPRESA',
      senderDoc: null,
      cityIni: 'MARAVILHA',
      ufIni: 'SC',
      cityFim: 'PAULO LOPES',
      ufFim: 'SC',
      volumes: 1,
      weight: 2.1,
      cargoValue: 815.5,
      total: 20.28,
      expectedTotal: 18.97,
      recSource: 'TABELA',
      difference: 1.31,
      recStatus: 'DIVERGENTE',
      decision: null,
      contestStatus: null,
      approvedValue: null,
      decisionNote: null,
      nfeValue: 814.5,
      nfeFreight: 12,
    })
    expect(row).toHaveLength(CTE_SHEET_HEADER.length)
    expect(row.slice(0, 13)).toEqual(['J&T EXPRESS', '16462439', '42261112345678000199570010164624391000000001', '26/11/2026 22:31', '151515', 814.5, 12, 'CLIENTE X', '12345678901', 'PAULO LOPES/SC', 'Autorizado', 'VENDA', 'CIF'])
    expect(row[16]).toBe(2.49)
    expect(row[18]).toBe(18.97)
    expect(row[19]).toBeNull()
    expect(row[21]).toBe('Divergente')
  })

  it('auxiliares', () => {
    expect(nfNumberOf(KEY_NF)).toBe('151515')
    expect(nfNumberOf('x')).toBe('')
    expect(brDateTime(null)).toBe('')
    expect(fiscalLabel({ fiscalStatus: 'CANCELADO', protocol: '1', protocolStatus: '100' })).toBe('Cancelado')
    expect(fiscalLabel({ fiscalStatus: 'NAO_VERIFICADO', protocol: null, protocolStatus: null })).toBe('Sem protocolo de autorização')
  })
})
