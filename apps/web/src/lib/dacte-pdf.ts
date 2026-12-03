import type { jsPDF as JsPdf } from 'jspdf'
import { code128c } from './code128'

// DACTE em PDF (A4, vetorial) gerado no navegador a partir do XML do CT-e: usado para baixar os PDFs em massa
// (botão "Baixar PDFs" dos CT-es), sem abrir uma janela de impressão por CT-e. Mesmo conteúdo da página do DACTE.

const first = (root: Element | Document | null | undefined, name: string): Element | null => (root ? (root.getElementsByTagNameNS('*', name)[0] ?? null) : null)
const all = (root: Element | Document | null | undefined, name: string): Element[] => (root ? Array.from(root.getElementsByTagNameNS('*', name)) : [])
const txt = (root: Element | Document | null | undefined, name: string) => first(root, name)?.textContent?.trim() ?? ''
const money = (v: string) => (v ? `R$ ${Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '—')
const docNum = (v: string) => (v.length === 14 ? v.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5') : v.length === 11 ? v.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4') : v)
const cep = (v: string) => (v.length === 8 ? `${v.slice(0, 5)}-${v.slice(5)}` : v)
const when = (v: string) => (v ? new Date(v).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : '')
const groups = (v: string) => v.replace(/(\d{4})(?=\d)/g, '$1 ')
const MODAL: Record<string, string> = { '01': 'Rodoviário', '02': 'Aéreo', '03': 'Aquaviário', '04': 'Ferroviário', '05': 'Dutoviário', '06': 'Multimodal' }
const TIPO: Record<string, string> = { '0': 'Normal', '1': 'Complementar', '2': 'Anulação', '3': 'Substituto' }
const SERV: Record<string, string> = { '0': 'Normal', '1': 'Subcontratação', '2': 'Redespacho', '3': 'Redespacho intermediário', '4': 'Serviço vinculado a multimodal' }
const TOMA: Record<string, string> = { '0': 'Remetente', '1': 'Expedidor', '2': 'Recebedor', '3': 'Destinatário', '4': 'Outros' }
const UNID: Record<string, string> = { '00': 'M3', '01': 'KG', '02': 'TON', '03': 'UNIDADE', '04': 'LITROS', '05': 'MMBTU' }

/** XML de texto → documento; null quando ilegível. */
export function parseCteXml(xml: string): Document | null {
  const d = new DOMParser().parseFromString(xml, 'application/xml')
  return d.getElementsByTagName('parsererror').length ? null : d
}

const PAGE_W = 210
const PAGE_H = 297
const M = 8
const W = PAGE_W - 2 * M

class Writer {
  y = M
  readonly pdf: JsPdf
  constructor(pdf: JsPdf) {
    this.pdf = pdf
  }

  ensure(h: number) {
    if (this.y + h > PAGE_H - M) {
      this.pdf.addPage()
      this.y = M
    }
  }

  lines(text: string, w: number, size: number) {
    this.pdf.setFontSize(size)
    return this.pdf.splitTextToSize(text || '—', w - 3) as string[]
  }

  /** Caixa com rótulo e linhas de texto; devolve a altura usada. */
  box(x: number, y: number, w: number, label: string, body: string[], opts: { bold?: boolean; size?: number; h?: number } = {}) {
    const size = opts.size ?? 8
    const wrapped = body.flatMap((b) => this.lines(b, w, size))
    const h = opts.h ?? 4.5 + wrapped.length * size * 0.42 + 1.2
    const p = this.pdf
    p.setDrawColor(0)
    p.setLineWidth(0.2)
    p.rect(x, y, w, h)
    p.setFont('helvetica', 'normal')
    p.setFontSize(6)
    p.setTextColor(60)
    p.text(label.toUpperCase(), x + 1.5, y + 2.6)
    p.setTextColor(0)
    p.setFont('helvetica', opts.bold ? 'bold' : 'normal')
    p.setFontSize(size)
    wrapped.forEach((l, i) => p.text(l, x + 1.5, y + 5.6 + i * size * 0.42))
    return h
  }

  /** Linha de caixas lado a lado (larguras em frações), todas com a altura da mais alta. */
  row(cells: { label: string; body: string[]; f?: number; bold?: boolean }[]) {
    const total = cells.reduce((s, c) => s + (c.f ?? 1), 0)
    const widths = cells.map((c) => (W * (c.f ?? 1)) / total)
    const h = Math.max(...cells.map((c, i) => 4.5 + c.body.flatMap((b) => this.lines(b, widths[i]!, 8)).length * 8 * 0.42 + 1.2))
    this.ensure(h)
    let x = M
    cells.forEach((c, i) => {
      this.box(x, this.y, widths[i]!, c.label, c.body, { bold: c.bold, h })
      x += widths[i]!
    })
    this.y += h
  }
}

function party(el: Element | null, addrTag: string): string[] {
  if (!el) return ['—']
  const a = first(el, addrTag)
  const out = [txt(el, 'xNome')]
  if (a) {
    out.push([txt(a, 'xLgr'), txt(a, 'nro'), txt(a, 'xCpl'), txt(a, 'xBairro')].filter(Boolean).join(', '))
    out.push(`${txt(a, 'xMun')} / ${txt(a, 'UF')} · CEP ${cep(txt(a, 'CEP'))}`)
  }
  out.push([`CNPJ/CPF ${docNum(txt(el, 'CNPJ') || txt(el, 'CPF'))}`, txt(el, 'IE') && `IE ${txt(el, 'IE')}`, txt(el, 'fone') && `Fone ${txt(el, 'fone')}`].filter(Boolean).join(' · '))
  return out.filter(Boolean)
}

/** Monta o DACTE do XML e devolve o PDF em bytes. */
export async function dactePdf(xml: Document): Promise<Uint8Array> {
  const { jsPDF } = await import('jspdf')
  const pdf = new jsPDF({ unit: 'mm', format: 'a4', compress: true })
  const wr = new Writer(pdf)
  const inf = first(xml, 'infCte')
  const ide = first(inf, 'ide')
  const emit = first(inf, 'emit')
  const ender = first(emit, 'enderEmit')
  const key = (inf?.getAttribute('Id') ?? '').replace(/^CTe/, '')
  const prot = first(xml, 'infProt')
  const toma3 = first(ide, 'toma3') ?? first(ide, 'toma03')
  const toma4 = first(ide, 'toma4') ?? first(ide, 'toma04')
  const tomaCode = toma3 ? txt(toma3, 'toma') : toma4 ? '4' : ''
  const parties: Record<string, Element | null> = { '0': first(inf, 'rem'), '1': first(inf, 'exped'), '2': first(inf, 'receb'), '3': first(inf, 'dest'), '4': toma4 }
  const tomaAddr: Record<string, string> = { '0': 'enderReme', '1': 'enderExped', '2': 'enderReceb', '3': 'enderDest', '4': 'enderToma' }
  const vPrest = first(inf, 'vPrest')
  const infCarga = first(inf, 'infCarga')
  const icmsGroup = first(first(inf, 'imp'), 'ICMS')?.firstElementChild ?? null
  const ibscbs = first(first(inf, 'imp'), 'IBSCBS')
  const totDFe = txt(first(inf, 'imp'), 'vTotDFe')
  const cancelled = txt(xml, 'tpEvento') === '110111'
  pdf.setProperties({ title: `DACTE ${txt(ide, 'nCT')}`, subject: `CT-e ${key}` })

  // Cabeçalho: emitente e identificação do DACTE.
  const emitBody = [
    txt(emit, 'xFant'),
    [txt(ender, 'xLgr'), txt(ender, 'nro'), txt(ender, 'xBairro')].filter(Boolean).join(', '),
    `${txt(ender, 'xMun')} / ${txt(ender, 'UF')} · CEP ${cep(txt(ender, 'CEP'))}${txt(ender, 'fone') ? ` · Fone ${txt(ender, 'fone')}` : ''}`,
    `CNPJ ${docNum(txt(emit, 'CNPJ'))} · IE ${txt(emit, 'IE')}`,
  ].filter(Boolean)
  const headH = 26
  const leftW = W * 0.56
  wr.box(M, wr.y, leftW, 'Emitente', [], { h: headH })
  pdf.setFont('helvetica', 'bold')
  pdf.setFontSize(10)
  const name = pdf.splitTextToSize(txt(emit, 'xNome'), leftW - 3) as string[]
  name.slice(0, 2).forEach((l, i) => pdf.text(l, M + 1.5, wr.y + 7 + i * 4.2))
  pdf.setFont('helvetica', 'normal')
  pdf.setFontSize(7.5)
  emitBody.forEach((l, i) => pdf.text(pdf.splitTextToSize(l, leftW - 3)[0] as string, M + 1.5, wr.y + 7 + Math.min(2, name.length) * 4.2 + i * 3.3))
  const rx = M + leftW
  const rw = W - leftW
  wr.box(rx, wr.y, rw, '', [], { h: headH })
  pdf.setFont('helvetica', 'bold')
  pdf.setFontSize(13)
  pdf.text('DACTE', rx + rw / 2, wr.y + 7, { align: 'center' })
  pdf.setFont('helvetica', 'normal')
  pdf.setFontSize(6.5)
  pdf.text('Documento Auxiliar do Conhecimento de Transporte Eletrônico', rx + rw / 2, wr.y + 10.5, { align: 'center' })
  pdf.setFontSize(8)
  pdf.text(`Modal ${MODAL[txt(ide, 'modal')] ?? txt(ide, 'modal')} · Modelo ${txt(ide, 'mod')} · Série ${txt(ide, 'serie')}`, rx + rw / 2, wr.y + 15, { align: 'center' })
  pdf.setFont('helvetica', 'bold')
  pdf.setFontSize(11)
  pdf.text(`Nº ${txt(ide, 'nCT')}`, rx + rw / 2, wr.y + 20, { align: 'center' })
  pdf.setFont('helvetica', 'normal')
  pdf.setFontSize(7.5)
  pdf.text(`Emissão: ${when(txt(ide, 'dhEmi'))}`, rx + rw / 2, wr.y + 24, { align: 'center' })
  wr.y += headH

  // Código de barras e chave de acesso.
  const keyH = 27
  wr.box(M, wr.y, W, '', [], { h: keyH })
  const bars = code128c(key)
  if (bars) {
    const total = bars.reduce((s, b) => s + b, 0)
    const bw = W - 30
    const unit = bw / total
    let x = M + 15
    pdf.setFillColor(0, 0, 0)
    bars.forEach((b, i) => {
      if (i % 2 === 0) pdf.rect(x, wr.y + 1.5, b * unit, 11, 'F')
      x += b * unit
    })
  }
  pdf.setFontSize(6)
  pdf.setTextColor(60)
  pdf.text('CHAVE DE ACESSO', M + 1.5, wr.y + 15.5)
  pdf.setTextColor(0)
  pdf.setFont('courier', 'bold')
  pdf.setFontSize(9.5)
  pdf.text(groups(key), M + W / 2, wr.y + 19, { align: 'center' })
  pdf.setFont('helvetica', 'normal')
  pdf.setFontSize(7.5)
  pdf.text(`Protocolo de autorização: ${txt(prot, 'nProt') || '—'}${txt(prot, 'dhRecbto') ? ` · ${when(txt(prot, 'dhRecbto'))}` : ''}`, M + 1.5, wr.y + 22.5)
  pdf.setTextColor(90)
  pdf.text('Consulta de autenticidade no portal nacional do CT-e: www.cte.fazenda.gov.br/portal', M + 1.5, wr.y + 25.5)
  pdf.setTextColor(0)
  wr.y += keyH

  if (cancelled) wr.row([{ label: 'Situação', body: ['CT-e CANCELADO'], bold: true }])
  wr.row([
    { label: 'Tipo do CT-e', body: [TIPO[txt(ide, 'tpCTe')] ?? txt(ide, 'tpCTe')] },
    { label: 'Tipo do serviço', body: [SERV[txt(ide, 'tpServ')] ?? txt(ide, 'tpServ')] },
    { label: 'Tomador do serviço', body: [TOMA[tomaCode] ?? '—'] },
    { label: 'Forma de pagamento', body: [txt(ide, 'forPag') === '0' ? 'Pago' : txt(ide, 'forPag') === '1' ? 'A pagar' : txt(ide, 'forPag') === '2' ? 'Outros' : '—'] },
  ])
  wr.row([{ label: 'CFOP · natureza da operação', body: [`${txt(ide, 'CFOP')} · ${txt(ide, 'natOp')}`] }])
  wr.row([
    { label: 'Início da prestação', body: [`${txt(ide, 'xMunIni')} / ${txt(ide, 'UFIni')}`] },
    { label: 'Término da prestação', body: [`${txt(ide, 'xMunFim')} / ${txt(ide, 'UFFim')}`] },
  ])
  wr.row([
    { label: 'Remetente', body: party(parties['0']!, 'enderReme') },
    { label: 'Destinatário', body: party(parties['3']!, 'enderDest') },
  ])
  wr.row([
    { label: 'Expedidor', body: party(parties['1']!, 'enderExped') },
    { label: 'Recebedor', body: party(parties['2']!, 'enderReceb') },
  ])
  wr.row([{ label: 'Tomador do serviço', body: party(parties[tomaCode] ?? null, tomaAddr[tomaCode] ?? 'enderToma') }])
  wr.row([
    { label: 'Produto predominante', body: [txt(infCarga, 'proPred') || '—'], f: 1.4 },
    { label: 'Outras características', body: [txt(infCarga, 'xOutCat') || '—'], f: 1.4 },
    { label: 'Valor total da carga', body: [money(txt(infCarga, 'vCarga'))] },
  ])
  const quants = all(infCarga, 'infQ').map((q) => `${txt(q, 'tpMed') || 'Quantidade'}: ${Number(txt(q, 'qCarga')).toLocaleString('pt-BR')} ${UNID[txt(q, 'cUnid')] ?? txt(q, 'cUnid')}`)
  wr.row([{ label: 'Quantidades', body: [quants.join('   ·   ') || '—'] }])

  // Componentes do valor: em 3 colunas.
  const comps = all(vPrest, 'Comp').map((c) => [txt(c, 'xNome'), money(txt(c, 'vComp'))] as const)
  const rows = Math.ceil(comps.length / 3)
  const compH = 4.5 + rows * 3.6 + 6.5
  wr.ensure(compH)
  wr.box(M, wr.y, W, 'Componentes do valor da prestação do serviço', [], { h: compH })
  pdf.setFont('helvetica', 'normal')
  pdf.setFontSize(8)
  const colW = (W - 3) / 3
  comps.forEach(([n, v], i) => {
    const cx = M + 1.5 + (i % 3) * colW
    const cy = wr.y + 6.2 + Math.floor(i / 3) * 3.6
    pdf.text((pdf.splitTextToSize(n, colW - 24)[0] as string) ?? '', cx, cy)
    pdf.text(v, cx + colW - 3, cy, { align: 'right' })
  })
  pdf.setFont('helvetica', 'bold')
  const ty = wr.y + compH - 1.8
  pdf.text(`Valor total do serviço: ${money(txt(vPrest, 'vTPrest'))}`, M + 1.5, ty)
  pdf.text(`Valor a receber: ${money(txt(vPrest, 'vRec'))}`, M + W - 1.5, ty, { align: 'right' })
  pdf.setFont('helvetica', 'normal')
  wr.y += compH

  const icmsLine = [
    `Situação tributária: ${txt(icmsGroup, 'CST') || icmsGroup?.localName || '—'}`,
    `Base de cálculo: ${money(txt(icmsGroup, 'vBC'))}`,
    `Alíquota: ${txt(icmsGroup, 'pICMS') ? `${Number(txt(icmsGroup, 'pICMS')).toLocaleString('pt-BR')}%` : '—'}`,
    `Valor do ICMS: ${money(txt(icmsGroup, 'vICMS'))}`,
    txt(icmsGroup, 'pRedBC') ? `Redução da base: ${txt(icmsGroup, 'pRedBC')}%` : '',
  ].filter(Boolean)
  wr.row([{ label: 'Informações relativas ao imposto', body: [icmsLine.join('   ·   ')] }])
  if (ibscbs || totDFe) {
    const ibs = [
      `CST / cClassTrib: ${[txt(ibscbs, 'CST'), txt(ibscbs, 'cClassTrib')].filter(Boolean).join(' / ') || '—'}`,
      `Base de cálculo: ${money(txt(ibscbs, 'vBC'))}`,
      `CBS: ${money(txt(first(ibscbs, 'gCBS'), 'vCBS'))}`,
      `IBS UF: ${money(txt(first(ibscbs, 'gIBSUF'), 'vIBSUF'))}`,
      `IBS município: ${money(txt(first(ibscbs, 'gIBSMun'), 'vIBSMun'))}`,
      `IBS: ${money(txt(ibscbs, 'vIBS'))}`,
      totDFe ? `Total do documento: ${money(totDFe)}` : '',
    ].filter(Boolean)
    wr.row([{ label: 'Total do IBS / CBS / IS', body: [ibs.join('   ·   ')] }])
  }
  const nfes = all(inf, 'infNFe').map((n) => `NF-e ${groups(txt(n, 'chave'))}`)
  const others = all(inf, 'infOutros').map((o) => [txt(o, 'descOutros') || 'Outros', txt(o, 'nDoc'), txt(o, 'vDocFisc') ? money(txt(o, 'vDocFisc')) : ''].filter(Boolean).join(' · '))
  const docs = [...nfes, ...others]
  for (let i = 0; i < Math.max(1, docs.length); i += 20) wr.row([{ label: i ? 'Documentos originários (continuação)' : 'Documentos originários', body: docs.length ? docs.slice(i, i + 20) : ['—'] }])
  const obs = txt(first(inf, 'compl'), 'xObs')
  const fisco = all(first(inf, 'compl'), 'ObsFisco').map((o) => `${txt(o, 'xCampo')}: ${txt(o, 'xTexto')}`)
  if (obs || fisco.length) wr.row([{ label: 'Observações', body: [obs, ...fisco].filter(Boolean) }])
  wr.ensure(5)
  pdf.setFontSize(6.5)
  pdf.setTextColor(90)
  pdf.text('Gerado pelo CRM a partir do XML do CT-e autorizado.', M + W, wr.y + 3.5, { align: 'right' })
  return new Uint8Array(pdf.output('arraybuffer'))
}
