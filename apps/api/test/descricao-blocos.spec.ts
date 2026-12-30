import { describe, expect, it } from 'vitest'
import { BLOCOS_FAQ, buildBlocos, classifyReread, cleanOriginal, conferenciaDue, extractOriginal, isBlocos, normalizeForHash, originalFor, originalForaDoPadrao, partNumberOf, photoUrl, readableCase, spDayHour, stripBrandSuffix } from '../src/seo/descricao-blocos'

const original = '<p>APLICAÇÃO:</p><p>CUMMINS QSB6.7</p><p>****</p><p></p><p>&nbsp;</p><p><br></p><p>Motor básico novo.</p>'

describe('descrição em blocos', () => {
  it('nome em caixa normal: códigos e modelos em maiúsculas, sem o " - MARCA" do fim', () => {
    expect(readableCase(stripBrandSuffix('FILTRO SEPARADOR AGUA NEW HOLLAND FR780 S-3207 - RACOR PARKER'))).toBe('Filtro Separador Agua New Holland FR780 S-3207')
    expect(readableCase('KIT DE PINOS JCB 3cx')).toBe('Kit de Pinos JCB 3CX')
    expect(stripBrandSuffix('BOMBA 123')).toBe('BOMBA 123')
  })

  it('limpa a descrição original: tira asteriscos e junta parágrafos vazios', () => {
    const c = cleanOriginal(original)
    expect(c).not.toContain('****')
    expect(c).toBe('<p>APLICAÇÃO:</p><p>CUMMINS QSB6.7</p><p></p><p>Motor básico novo.</p>')
    expect(cleanOriginal('<p></p><p>A</p><p>&nbsp;</p>')).toBe('<p>A</p>')
    expect(cleanOriginal('linha 1<br>***<br>linha 2')).toBe('linha 1<br><br>linha 2')
    expect(cleanOriginal(null)).toBe('')
  })

  it('monta os blocos: 01 com marca, nome, cartões e foto; 02 detalhes; cartões fixos e "Confirme a aplicação"', () => {
    const html = buildBlocos({ name: 'MOTOR BASICO CUMMINS QSB6.7 - CUMMINS', sku: '047738', partNumber: '3676654RXE', brand: 'CUMMINS', original, photo: 'https://usaparts.cdn.magazord.com.br/img/1.JPG' })
    expect(html.startsWith('<style>')).toBe(true)
    expect(html).toContain('<h3 class="usr__tit">Motor Basico Cummins QSB6.7</h3>')
    expect(html).toContain('<span class="usr__olho">Cummins</span>')
    expect(html).toContain('<b>047738</b>Código')
    expect(html).toContain('<b>3676654RXE</b>Part Number')
    expect(html).toContain('<img src="https://usaparts.cdn.magazord.com.br/img/1.JPG?ims=800x800"')
    expect(html).toContain('<p class="usr__num">02</p>')
    expect(html).toContain('Detalhes do produto')
    expect(html).toContain('Nota fiscal')
    expect(html).toContain(BLOCOS_FAQ.resposta)
    expect(html).not.toContain('class="usr__chips"')
    expect(isBlocos(html)).toBe(true)
    const x = buildBlocos({ name: 'PEÇA <X>', sku: 'A"1', brand: null, partNumber: null, original: '' })
    expect(x).toContain('<h3 class="usr__tit">Peça &lt;x&gt;</h3>')
    expect(x).toContain('<b>—</b>Part Number')
    expect(x).toContain('<b>A&quot;1</b>Código')
    expect(x).toContain('usr__sec usr__sec--full')
    expect(x).not.toContain('<img')
    expect(x).not.toContain('Detalhes do produto')
  })

  it('foto no tamanho 800x800, só http(s)', () => {
    expect(photoUrl('https://x.com/a.jpg?ims=290x290')).toBe('https://x.com/a.jpg?ims=800x800')
    expect(photoUrl('https://x.com/a.jpg?v=1')).toBe('https://x.com/a.jpg?v=1&ims=800x800')
    expect(photoUrl('javascript:alert(1)')).toBeNull()
    expect(photoUrl(null)).toBeNull()
  })

  it('é idempotente: rodar de novo usa a original guardada ou a de dentro dos blocos, nunca embrulha duas vezes', () => {
    const html = buildBlocos({ name: 'X 1', sku: '1', original: '<p>Texto <div>com div</div> fim</p>' })
    expect(isBlocos('<p>normal</p>')).toBe(false)
    expect(isBlocos('<div class="usr__sec">')).toBe(false)
    expect(isBlocos('<div class="usa-desc">')).toBe(true)
    expect(extractOriginal(html)).toBe('<p>Texto <div>com div</div> fim</p>')
    expect(originalFor(html, '<p>guardada</p>')).toBe('<p>guardada</p>')
    expect(originalFor(html, null)).toBe('<p>Texto <div>com div</div> fim</p>')
    expect(originalFor('<p>atual</p>', '<p>guardada</p>')).toBe('<p>atual</p>')
    const again = buildBlocos({ name: 'X 1', sku: '1', original: originalFor(html, null) })
    expect(again).toBe(html)
    expect(again.match(/data-crm="descricao-blocos"/g)).toHaveLength(1)
  })

  it('part number das características ou da descrição, nunca do Subtítulo', () => {
    expect(partNumberOf([{ name: 'Part Number', value: '<strong>Part Number: </strong>3676654RXE' }], '')).toBe('3676654RXE')
    expect(partNumberOf([{ name: 'Código original', value: 'AT491450' }], '')).toBe('AT491450')
    expect(partNumberOf([{ name: 'Código original', value: 'AT491450' }], '', '<strong>Part Number: </strong>3676654RXE')).toBe('3676654RXE')
    expect(partNumberOf([], '', 'Motor novo')).toBeNull()
    // Subtítulo com o seletor de opção depois do Part Number: lê só o número.
    const seletor = '<strong>Part Number: </strong>3676654RXE\n<div class="usa-motor-pdp"><span>Escolha a opção:</span><a><b>Com base de troca</b><small>3676840RXE</small></a></div>'
    expect(partNumberOf([], '', seletor)).toBe('3676654RXE')
    expect(partNumberOf([], '<p>APLICAÇÃO</p><p><strong>PART NUMBER:</strong> 7T7358, RAC-0023</p>')).toBe('7T7358, RAC-0023')
    expect(partNumberOf([{ name: 'Cor', value: 'Preto' }], '<p>sem</p>')).toBeNull()
  })

  it('comparação ignora espaços', () => {
    expect(normalizeForHash('<p>a</p>\n  <p>b</p>')).toBe(normalizeForHash('<p>a</p><p>b</p>'))
  })

  it('conferência diária: igual (ok), em blocos mas mexida, ou trocada fora do CRM (fora do padrão)', () => {
    const written = buildBlocos({ name: 'FILTRO X', sku: '1', partNumber: null, brand: 'CAT', original, photo: null })
    expect(classifyReread(written, written)).toBe('ok')
    expect(classifyReread(`  ${written.replace(/></g, '>\n<')}  `, written)).toBe('ok')
    expect(classifyReread(written.replace('Filtro X', 'Filtro Y'), written)).toBe('alterada_com_blocos')
    expect(classifyReread('<p>Descrição nova do ERP</p>', written)).toBe('fora_do_padrao')
    expect(classifyReread('', written)).toBe('fora_do_padrao')
    expect(classifyReread(null, written)).toBe('fora_do_padrao')
  })

  it('fora do padrão: a nova descrição da loja vira a original; loja vazia mantém a guardada', () => {
    expect(originalForaDoPadrao('<p>Nova</p>', '<p>Antiga</p>')).toBe('<p>Nova</p>')
    expect(originalForaDoPadrao('<p>&nbsp;</p>', '<p>Antiga</p>')).toBe('<p>Antiga</p>')
    expect(originalForaDoPadrao(null, '<p>Antiga</p>')).toBe('<p>Antiga</p>')
  })

  it('conferência uma vez por dia, a partir das 3h de São Paulo', () => {
    // 05:30 UTC = 02:30 em São Paulo (UTC-3)
    expect(spDayHour(new Date('2026-12-30T05:30:00Z'))).toEqual({ date: '2026-12-30', hour: 2 })
    expect(conferenciaDue(new Date('2026-12-30T05:30:00Z'), null)).toBe(false)
    expect(conferenciaDue(new Date('2026-12-30T06:10:00Z'), null)).toBe(true)
    expect(conferenciaDue(new Date('2026-12-30T06:10:00Z'), '2026-12-29')).toBe(true)
    expect(conferenciaDue(new Date('2026-12-30T20:00:00Z'), '2026-12-30')).toBe(false)
    // 01:00 UTC do dia 31 ainda é dia 30 em São Paulo (22h): já conferido
    expect(conferenciaDue(new Date('2026-12-31T01:00:00Z'), '2026-12-30')).toBe(false)
  })
})
