import { describe, expect, it } from 'vitest'
import { parseAzulTracking, parseBraspressTracking, parseJadlogTracking, parseRodonavesTracking } from '../src/fretes/rastreio'

describe('rastreio pelas APIs das transportadoras', () => {
  it('Jadlog: eventos e entrega pelo status ENTREGUE', () => {
    const r = parseJadlogTracking({ consulta: [{ tracking: { status: 'ENTREGUE ', eventos: [{ data: '2026-12-01 10:00:00', status: 'EMISSAO', unidade: 'CHAPECO' }, { data: '2026-12-03 15:12:06', status: 'ENTREGUE ', unidade: 'PA RIO' }] } }] })
    expect(r.found).toBe(true)
    expect(r.events[0]).toMatchObject({ occurrence: 'ENTREGUE', kind: 'Entrega', unit: 'PA RIO' })
    expect(r.deliveredAt).toBe(new Date('2026-12-03T15:12:00-03:00').toISOString())
    expect(parseJadlogTracking({ consulta: [{ erro: { descricao: 'TOKEN INVALIDO' } }] })).toMatchObject({ found: false, message: 'TOKEN INVALIDO' })
  })

  it('Braspress: ocorrências e dataEntrega', () => {
    const r = parseBraspressTracking({ conhecimentos: [{ dataEntrega: '05/12/2026 14:30', cidade: 'MARABA', ocorrencias: [{ descricao: 'EM TRANSITO', data: '03/12/2026 08:00' }] }] })
    expect(r.deliveredAt).toBe(new Date('2026-12-05T14:30:00-03:00').toISOString())
    expect(r.events.map((e) => e.occurrence)).toEqual(['MERCADORIA ENTREGUE', 'EM TRANSITO'])
    expect(parseBraspressTracking({ conhecimentos: [] }).found).toBe(false)
  })

  it('Rodonaves: entrega pelo ProcedaCode', () => {
    const r = parseRodonavesTracking({ Events: [{ Date: '2026-12-02T09:00:00', Description: 'Em trânsito', ProcedaCode: 0 }, { Date: '2026-12-04T11:20:00', Description: 'Entrega realizada', ProcedaCode: 1 }] })
    expect(r.deliveredAt).toBe(new Date('2026-12-04T11:20:00-03:00').toISOString())
    expect(r.events[0]?.kind).toBe('Entrega')
    expect(parseRodonavesTracking({ Events: [] }).found).toBe(false)
  })
})

describe('rastreio da Azul', () => {
  it('lê as ocorrências e a entrega', () => {
    const r = parseAzulTracking({ ErrorText: null, HasErrors: false, Value: [{ Awb: '577-63270589', DataHoraEntrega: '2021-04-10T19:36:28', Ocorrencias: [
      { Codigo: '102', Descricao: 'CT-e emitido', Comentario: 'AWB Executed', DataHora: '2021-03-29T22:31:26', Unidade: 'MELP1', UnidadeMunicipio: 'BARUERI', UnidadeUf: 'SP' },
      { Codigo: '1', Descricao: 'Door Delivered', DataHora: '2021-04-10T19:36:28', Unidade: 'SJM01', UnidadeMunicipio: '', UnidadeUf: 'RJ' },
    ] }] })
    expect(r.found).toBe(true)
    expect(r.carrier).toBe('Azul Cargo')
    expect(r.events[0]).toMatchObject({ occurrence: 'Door Delivered', kind: 'Entrega', city: 'RJ' })
    expect(r.events[1]).toMatchObject({ city: 'BARUERI/SP', description: 'AWB Executed' })
    expect(r.deliveredAt).toBe('2021-04-10T22:36:00.000Z')
  })
  it('erro da API vira mensagem', () => {
    const r = parseAzulTracking({ ErrorText: 'Not found', HasErrors: true, Value: null })
    expect(r).toMatchObject({ found: false, message: 'Not found', deliveredAt: null })
  })
})
