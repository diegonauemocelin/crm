import { describe, expect, it } from 'vitest'
import { changeSummary, lastChanges, materialDue, noticeText, pushHistory, reminderFor } from '../src/postagens/avisos'
import { briefingText, parsePlan, recentPostsText } from '../src/postagens/postagens'

const base = { title: 'A', caption: 'x', briefing: null, format: 'FEED', scheduledAt: '2026-12-10T12:00:00Z', mediaIds: [], accountIds: ['ig'], assigneeId: null }

describe('postagens: responsável e avisos', () => {
  it('o que mudou e histórico com as últimas 5', () => {
    expect(changeSummary(base, { ...base, caption: 'y', scheduledAt: '2026-12-11T12:00:00Z', assigneeId: 'u1' })).toEqual(['legenda', 'data', 'responsável'])
    expect(changeSummary(base, { ...base })).toEqual([])
    let h: unknown = []
    for (let i = 0; i < 40; i++) h = pushHistory(h, { at: `2026-12-01T10:${String(i).padStart(2, '0')}:00Z`, by: 'Ana', what: `alterou ${i}` })
    expect((h as unknown[]).length).toBe(30)
    expect(lastChanges(h).map((x) => x.what)).toEqual(['alterou 39', 'alterou 38', 'alterou 37', 'alterou 36', 'alterou 35'])
  })

  it('prazo do material: 2 dias antes; lembrete uma vez por dia depois das 8h', () => {
    const at = new Date('2026-12-10T15:00:00Z')
    expect(materialDue(at)).toBe('2026-12-08')
    const p = { status: 'RASCUNHO', scheduledAt: at, assigneeId: 'u1', remindedAt: null }
    expect(reminderFor(p, new Date('2026-12-06T12:00:00Z'))).toBeNull()
    expect(reminderFor(p, new Date('2026-12-07T10:30:00Z'))).toBeNull()
    expect(reminderFor(p, new Date('2026-12-07T12:00:00Z'))).toMatchObject({ daysToPost: 3, overdue: false })
    expect(reminderFor(p, new Date('2026-12-09T12:00:00Z'))).toMatchObject({ daysToPost: 1, overdue: true })
    expect(reminderFor({ ...p, remindedAt: new Date('2026-12-09T11:30:00Z') }, new Date('2026-12-09T18:00:00Z'))).toBeNull()
    expect(reminderFor({ ...p, status: 'EM_APROVACAO' }, new Date('2026-12-09T12:00:00Z'))).toBeNull()
    expect(reminderFor({ ...p, assigneeId: null }, new Date('2026-12-09T12:00:00Z'))).toBeNull()
  })

  it('texto do aviso com briefing e últimas alterações', () => {
    const t = noticeText('ALTERADA', { title: 'Filtro', format: 'REELS', scheduledAt: new Date('2026-12-10T12:00:00Z'), briefing: 'Roteiro: ...', history: [{ at: '2026-12-01T13:00:00Z', by: 'Ana', what: 'alterou legenda' }] }, { by: 'Ana', what: ['legenda'] })
    expect(t.subject).toBe('Postagem alterada: Filtro')
    expect(t.lines.join(' ')).toMatch(/Ana alterou a postagem "Filtro" \(legenda\)/)
    expect(t.lines.join(' ')).toMatch(/Últimas alterações/)
  })
})

describe('plano com IA: roteiro, lâminas e posts recentes', () => {
  it('lê Reels com roteiro e carrossel com lâminas', () => {
    const raw = JSON.stringify({
      posts: [
        { date: '2026-12-05', time: '10:00', format: 'REELS', title: 'R', caption: 'Legenda do reels #a', imageIdea: 'oficina', script: { hook: 'Seu filtro', lines: [{ say: 'Fala 1', screen: 'Tela 1' }, { say: 'Chame no WhatsApp', screen: '' }] } },
        { date: '2026-12-06', time: '12:00', format: 'CARROSSEL', title: 'C', caption: 'Legenda do carrossel #b', imageIdea: 'peças', slides: ['Capa', 'Dica', 'Pedido'] },
      ],
    })
    const items = parsePlan(raw, { from: '2026-12-01', to: '2026-12-31', perWeek: 3, themes: '', networks: ['instagram'], formats: ['REELS', 'CARROSSEL'], times: ['09:00'] })
    expect(items[0]).toMatchObject({ format: 'REELS', material: 'REELS', script: { hook: 'Seu filtro' } })
    expect(items[1]).toMatchObject({ format: 'FEED', material: 'CARROSSEL', slides: ['Capa', 'Dica', 'Pedido'] })
    expect(items[1]!.briefing).toMatch(/Lâminas:\n1\. Capa/)
    expect(briefingText({ material: 'REELS', imageIdea: '', script: { hook: 'G', lines: [{ say: 'a', screen: 'b' }] }, slides: [] })).toMatch(/Gancho: G\n1\. a \[tela: b\]/)
  })

  it('lista os posts recentes marcando os de mais interação', () => {
    const t = recentPostsText(
      [
        { date: '2026-11-01', format: 'REELS', caption: 'Filtro de ar', interactions: 90 },
        { date: '2026-11-02', format: 'FEED', caption: 'Lâmina', interactions: 5 },
        { date: '2026-11-03', format: 'FEED', caption: 'Dente', interactions: 8 },
        { date: '2026-11-04', format: 'FEED', caption: 'Bomba', interactions: 3 },
      ],
      [{ date: '2026-12-02', title: 'Promo' }],
    )
    expect(t).toMatch(/2026-11-01 REELS ★: Filtro de ar/)
    expect(t).not.toMatch(/Lâmina ★|Bomba ★/)
    expect(t).toMatch(/Já estão no calendário[\s\S]*Promo/)
  })
})

describe('refazer uma postagem do plano', () => {
  it('leva o texto atual, a instrução e os posts recentes', async () => {
    const { redoPrompt } = await import('../src/postagens/postagens')
    const p = redoPrompt({ title: 'Filtro', caption: 'Legenda antiga', briefing: 'Imagem: oficina', material: 'CARROSSEL' }, 'tom mais direto', { from: '2026-12-05', to: '2026-12-05', perWeek: 1, themes: '', networks: ['instagram'], formats: ['CARROSSEL'], times: ['10:00'], recent: 'Últimos posts publicados:\n- 2026-11-01 FEED: Lâmina' })
    expect(p).toMatch(/Refaça UMA postagem do plano \(Carrossel, em 2026-12-05 às 10:00\)/)
    expect(p).toMatch(/Legenda antiga/)
    expect(p).toMatch(/O que mudar \(siga à risca\): tom mais direto/)
    expect(p).toMatch(/Últimos posts publicados/)
    expect(p).toMatch(/"slides"/)
    expect(p).not.toMatch(/Monte um calendário/)
  })
})
