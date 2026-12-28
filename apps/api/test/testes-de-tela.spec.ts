import { describe, expect, it } from 'vitest'
// @ts-ignore módulo .mjs do script de testes de tela (sem tipos)
import * as regras from '../../../scripts/testes-de-tela-regras.mjs'

const { TELAS, consolePermitido, textoDeErro, tituloConfere, nomeDoArquivo, filtrarTelas, resumo } = regras as {
  TELAS: { nome: string; caminho: string; titulo: string | RegExp; aba?: string; url?: RegExp }[]
  consolePermitido: (t: unknown) => string | null
  textoDeErro: (t: unknown) => string | null
  tituloConfere: (e: string | RegExp, t: unknown) => boolean
  nomeDoArquivo: (n: string) => string
  filtrarTelas: <T extends { nome: string; caminho: string }>(telas: T[], filtro?: string) => T[]
  resumo: (r: { nome: string; caminho: string; ms: number; ok: boolean; problemas: string[] }[]) => string
}

describe('testes de tela: regras', () => {
  it('lista as telas críticas com caminho e título, sem nome repetido', () => {
    expect(TELAS.length).toBeGreaterThanOrEqual(14)
    expect(new Set(TELAS.map((t) => t.nome)).size).toBe(TELAS.length)
    for (const t of TELAS) {
      expect(t.caminho.startsWith('/')).toBe(true)
      expect(t.titulo).toBeTruthy()
    }
    expect(TELAS.find((t) => t.aba)?.aba).toBe('Avisos (ruptura e perdas)')
  })

  it('permite 4xx do navegador, mas não 5xx nem erro de JavaScript', () => {
    expect(consolePermitido('Failed to load resource: the server responded with a status of 404 (Not Found)')).toMatch(/4xx/)
    expect(consolePermitido('Failed to load resource: the server responded with a status of 401 (Unauthorized)')).toMatch(/4xx/)
    expect(consolePermitido('Failed to load resource: the server responded with a status of 500 (Internal Server Error)')).toBeNull()
    expect(consolePermitido("TypeError: Cannot read properties of undefined (reading 'map')")).toBeNull()
    expect(consolePermitido('Warning: Each child in a list should have a unique "key" prop.')).toBeNull()
    expect(consolePermitido(undefined)).toBeNull()
  })

  it('acha os textos da tela de erro, de falha ao carregar e de permissão', () => {
    expect(textoDeErro('Menu\nNão foi possível abrir esta tela\nRecarregar')).toBe('Não foi possível abrir esta tela')
    expect(textoDeErro('Não foi possível carregar\nFalha de rede')).toBe('Não foi possível carregar')
    expect(textoDeErro('Acesso não liberado')).toBe('Acesso não liberado')
    expect(textoDeErro('Página não encontrada')).toBe('Página não encontrada')
    expect(textoDeErro('Não encontrado\nO registro pode ter sido excluído por outra pessoa ou o endereço mudou.')).toBe(
      'O registro pode ter sido excluído por outra pessoa',
    )
    expect(textoDeErro('Minha fila\nConversas esperando você')).toBeNull()
  })

  it('confere o título por texto exato ou expressão', () => {
    expect(tituloConfere('Compras', ' Compras ')).toBe(true)
    expect(tituloConfere('Compras', 'Compras e estoque')).toBe(false)
    expect(tituloConfere(/^Boa (tarde|noite)/, 'Boa tarde, Ana!')).toBe(true)
    expect(tituloConfere('Compras', undefined)).toBe(false)
  })

  it('gera nome de arquivo sem acento nem símbolo', () => {
    expect(nomeDoArquivo('Compras › Avisos')).toBe('compras-avisos.png')
    expect(nomeDoArquivo('Início (Minha fila)')).toBe('inicio-minha-fila.png')
    expect(nomeDoArquivo('***')).toBe('tela.png')
  })

  it('filtra as telas por nome ou caminho', () => {
    expect(filtrarTelas(TELAS, '').length).toBe(TELAS.length)
    expect(filtrarTelas(TELAS, ' chat , /marketing/funil').map((t) => t.nome)).toEqual(['Chat WhatsApp', 'Funil e atribuição'])
    expect(filtrarTelas(TELAS, 'nada-disso')).toEqual([])
  })

  it('monta o resumo com o total de falhas', () => {
    const ok = resumo([{ nome: 'Compras', caminho: '/compras', ms: 1500, ok: true, problemas: [] }])
    expect(ok).toContain('OK')
    expect(ok).toContain('1.5 s')
    expect(ok).toContain('Todas as 1 telas abriram sem erro.')
    const falha = resumo([
      { nome: 'Compras', caminho: '/compras', ms: 1000, ok: true, problemas: [] },
      { nome: 'Chat', caminho: '/chat', ms: 2000, ok: false, problemas: ['API 500 em /api/x', 'console: erro'] },
    ])
    expect(falha).toContain('FALHOU')
    expect(falha).toContain('API 500 em /api/x | console: erro')
    expect(falha).toContain('1 de 2 tela(s) com problema.')
  })
})
