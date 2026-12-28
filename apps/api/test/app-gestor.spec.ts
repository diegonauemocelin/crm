import { describe, expect, it } from 'vitest'
import { avisoMessage, canReceiveAviso, canSeeStoreSales, cleanAviso, dayRanges, groupSellers, isManager, shouldNotify, variation } from '../src/app-movel/gestor'
import type { PermissionSet } from '../src/common/permissions'

const perm = (view: boolean, scope: 'OWN' | 'UNIT' | 'ALL' = 'ALL') => ({ view, create: false, edit: false, delete: false, export: false, scope })

describe('Painel do gestor: quem vê', () => {
  it('Administrador, pré-vendas com escopo Todos ou relatórios', () => {
    expect(isManager({}, true)).toBe(true)
    expect(isManager({ pre_vendas: perm(true, 'ALL') } as PermissionSet, false)).toBe(true)
    expect(isManager({ relatorios: perm(true) } as PermissionSet, false)).toBe(true)
  })
  it('vendedor que só vê as próprias pré-vendas (ou da unidade) não vê', () => {
    expect(isManager({ pre_vendas: perm(true, 'OWN') } as PermissionSet, false)).toBe(false)
    expect(isManager({ pre_vendas: perm(true, 'UNIT'), relatorios: perm(false) } as PermissionSet, false)).toBe(false)
    expect(isManager({ pre_vendas: perm(false, 'ALL') } as PermissionSet, false)).toBe(false)
  })
})

describe('Painel do gestor: pedidos da loja e aviso', () => {
  it('pedidos pagos da loja só para quem já vê as vendas da loja', () => {
    expect(canSeeStoreSales({}, true)).toBe(true)
    expect(canSeeStoreSales({ relatorios: perm(true) } as PermissionSet, false)).toBe(true)
    expect(canSeeStoreSales({ marketplaces: perm(true) } as PermissionSet, false)).toBe(true)
    expect(canSeeStoreSales({ pre_vendas: perm(true, 'ALL') } as PermissionSet, false)).toBe(false)
  })
  it('aviso da fila só para quem vê todas as pré-vendas e todas as conversas', () => {
    expect(canReceiveAviso({}, true)).toBe(true)
    expect(canReceiveAviso({ pre_vendas: perm(true, 'ALL'), chat: perm(true, 'ALL') } as PermissionSet, false)).toBe(true)
    expect(canReceiveAviso({ pre_vendas: perm(true, 'ALL'), chat: perm(true, 'OWN') } as PermissionSet, false)).toBe(false)
    expect(canReceiveAviso({ pre_vendas: perm(true, 'UNIT'), chat: perm(true, 'ALL') } as PermissionSet, false)).toBe(false)
    expect(canReceiveAviso({ relatorios: perm(true) } as PermissionSet, false)).toBe(false)
  })
})

describe('Painel do gestor: dias e comparação', () => {
  it('hoje e ontem no horário de Brasília', () => {
    // 01:30 UTC de 29/12 = 22:30 de 28/12 em Brasília.
    const r = dayRanges(new Date('2026-12-29T01:30:00Z'))
    expect(r.day).toBe('2026-12-28')
    expect(r.today.from.toISOString()).toBe('2026-12-28T03:00:00.000Z')
    expect(r.today.to.toISOString()).toBe('2026-12-29T03:00:00.000Z')
    expect(r.yesterday.from.toISOString()).toBe('2026-12-27T03:00:00.000Z')
    expect(r.yesterday.to.toISOString()).toBe('2026-12-28T03:00:00.000Z')
    expect(r.yesterdayUntilNow.to.toISOString()).toBe('2026-12-28T01:30:00.000Z')
  })
  it('variação em % e sem base', () => {
    expect(variation(150, 100)).toBe(50)
    expect(variation(50, 100)).toBe(-50)
    expect(variation(10, 0)).toBeNull()
  })
})

describe('Painel do gestor: vendedores sem retorno', () => {
  const d = (s: string) => new Date(s)
  it('agrupa por vendedor, o caso mais antigo primeiro, com os clientes mais antigos de cada um', () => {
    const out = groupSellers(
      [
        { sellerId: 'a', count: 2, oldest: d('2026-12-27T10:00:00Z') },
        { sellerId: 'b', count: 5, oldest: d('2026-12-26T10:00:00Z') },
        { sellerId: null, count: 1, oldest: d('2026-12-27T12:00:00Z') },
      ],
      [
        { id: '1', name: 'A2', forwardedAt: d('2026-12-27T11:00:00Z'), sellerId: 'a' },
        { id: '2', name: 'A1', forwardedAt: d('2026-12-27T10:00:00Z'), sellerId: 'a' },
        { id: '3', name: 'B1', forwardedAt: d('2026-12-26T10:00:00Z'), sellerId: 'b' },
        { id: '4', name: 'X', forwardedAt: d('2026-12-27T12:00:00Z'), sellerId: null },
      ],
      [
        { id: 'a', name: 'Ana', phone: '+5549999990001' },
        { id: 'b', name: 'Bruno', phone: null },
      ],
      1,
    )
    expect(out.map((s) => s.name)).toEqual(['Bruno', 'Ana', 'Sem vendedor'])
    expect(out[1].items).toEqual([{ id: '2', name: 'A1', forwardedAt: d('2026-12-27T10:00:00Z') }])
    expect(out[0].count).toBe(5)
  })
  it('empate no mais antigo: quem tem mais casos primeiro', () => {
    const t = d('2026-12-27T10:00:00Z')
    const out = groupSellers([{ sellerId: 'a', count: 1, oldest: t }, { sellerId: 'b', count: 3, oldest: t }], [], [])
    expect(out.map((s) => s.sellerId)).toEqual(['b', 'a'])
    expect(out[0].name).toBe('Vendedor')
  })
})

describe('Painel do gestor: aviso de fila parada', () => {
  const now = Date.parse('2026-12-28T15:00:00Z')
  it('limpa a configuração', () => {
    expect(cleanAviso(null)).toEqual({ userIds: [], threshold: 5, lastSentAt: null })
    expect(cleanAviso({ userIds: ['u1', 'u1', '' as string], threshold: 0, lastSentAt: 'x' })).toEqual({ userIds: ['u1'], threshold: 5, lastSentAt: null })
    expect(cleanAviso({ threshold: 12 }).threshold).toBe(12)
  })
  it('avisa no limite, no horário comercial, no máximo uma vez por hora', () => {
    const a = cleanAviso({ userIds: ['u1'], threshold: 5 })
    expect(shouldNotify(4, a, true, now)).toBe(false)
    expect(shouldNotify(5, a, true, now)).toBe(true)
    expect(shouldNotify(9, a, false, now)).toBe(false)
    expect(shouldNotify(9, { ...a, lastSentAt: new Date(now - 30 * 60_000).toISOString() }, true, now)).toBe(false)
    expect(shouldNotify(9, { ...a, lastSentAt: new Date(now - 61 * 60_000).toISOString() }, true, now)).toBe(true)
    expect(shouldNotify(9, { ...a, userIds: [] }, true, now)).toBe(false)
  })
  it('texto do aviso sem dado de cliente', () => {
    expect(avisoMessage(3, 0).body).toBe('3 pré-venda(s) nova(s) sem atendimento. Toque para ver no painel do gestor.')
    expect(avisoMessage(2, 4).body).toContain('2 pré-venda(s) nova(s) sem atendimento e 4 cliente(s) esperando resposta no WhatsApp')
  })
})
