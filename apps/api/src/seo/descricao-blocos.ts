/**
 * Descrição em blocos (SEO do e-commerce): monta a Descrição Geral do produto da Magazord no layout aprovado
 * (bloco 01 com marca, nome, Código / Part Number / Marca e a foto principal; bloco 02 com a descrição original;
 * cartões fixos e "Confirme a aplicação"). Só usa o que já está no cadastro; não inventa dado. Funções puras
 * (testadas em test/descricao-blocos.spec.ts).
 *
 * Part Number: o Subtítulo (tituloComplemento) da Magazord é LIDO só para isso (liberado pelo usuário em 30/12/2026;
 * nunca é enviado nem alterado). Sem ele, vale a característica do produto ou uma linha "Part Number: ..." da
 * descrição; sem nada, fica "—".
 */

/** Classe do bloco principal e marca do CRM: identificam uma descrição já convertida (para não embrulhar duas vezes). */
export const BLOCOS_CLASS = 'usr'
export const BLOCOS_MARK = 'data-crm="descricao-blocos"'

/** Estilo do layout aprovado (descrição rica com uma foto). */
export const BLOCOS_CSS = '<style>.usr{font-family:Montserrat,Inter,Arial,sans-serif;color:#222;max-width:1100px;margin:0 auto}.usr *{box-sizing:border-box}.usr__sec{display:grid;grid-template-columns:1fr 1fr;gap:40px;align-items:center;background:linear-gradient(135deg,#FBFAF7,#F3F1EC);border:1px solid #ECEAE4;border-radius:22px;padding:36px 40px;margin:0 0 22px}.usr__sec--inv .usr__txt{order:2}.usr__foto{background:#fff;border-radius:18px;padding:14px;box-shadow:0 18px 40px -24px rgba(0,0,0,.35)}.usr__foto img{display:block;width:100%;height:auto;border-radius:12px;aspect-ratio:1;object-fit:cover}.usr__num{font:800 44px/1 Montserrat,Arial,sans-serif;color:#E6E2D8;margin:0 0 6px}.usr__olho{display:inline-block;font:800 11px/1 Montserrat,Arial,sans-serif;letter-spacing:.08em;text-transform:uppercase;color:#8a5a00;background:#FFF0CC;padding:6px 10px;border-radius:999px}.usr h3.usr__tit{margin:12px 0 10px!important;font:800 30px/1.12 Montserrat,Arial,sans-serif!important;color:#111!important;letter-spacing:-.01em}.usr__p{margin:0 0 16px!important;font-size:14.5px!important;line-height:1.65!important;color:#4A4F57!important}.usr__specs{display:grid;grid-template-columns:repeat(3,1fr);gap:10px}.usr__spec{background:#fff;border:1px solid #ECEAE4;border-radius:12px;padding:10px 12px;font-size:12px;color:#6B6B6B}.usr__spec b{display:block;font-size:14px;color:#111;margin-bottom:2px}.usr__chips{display:flex;flex-wrap:wrap;gap:8px;margin:0;padding:0;list-style:none!important}.usr__chips li{list-style:none!important;background:#1E1E1E;color:#fff!important;border-radius:999px;padding:7px 14px;font-size:12.5px;font-weight:700}.usr__chips li span{color:#FFAB0F;margin-right:4px}.usr__lista{margin:0;padding:0;list-style:none!important}.usr__lista li{list-style:none!important;position:relative;padding:8px 0 8px 30px;font-size:14px;color:#333;border-bottom:1px dashed #E3E0D8}.usr__lista li:last-child{border-bottom:0}.usr__lista li:before{content:"✓";position:absolute;left:0;top:7px;width:20px;height:20px;border-radius:50%;background:#FFAB0F;color:#111;font:800 12px/20px Arial;text-align:center}.usr__lista--nao li:before{content:"✕";background:#1E1E1E;color:#fff}.usr__cards{display:grid;grid-template-columns:repeat(3,1fr);gap:14px;margin:0 0 22px}.usr__card{background:#fff;border:1px solid #ECEAE4;border-radius:16px;padding:18px 20px}.usr__card b{display:block;font:800 15px Montserrat,Arial,sans-serif;color:#111;margin-bottom:4px}.usr__card span{font-size:13px;color:#6B6B6B}.usr__faq{background:#fff;border:1px solid #ECEAE4;border-radius:22px;padding:30px 36px}.usr__faq h3{margin:0 0 14px!important;font:800 24px Montserrat,Arial,sans-serif!important;color:#111!important}.usr__faq dt{font-weight:800;font-size:14.5px;color:#111;margin-top:14px}.usr__faq dd{margin:4px 0 0;font-size:14px;color:#4A4F57;line-height:1.6}@media (max-width:820px){.usr__sec{grid-template-columns:1fr;padding:22px;gap:20px}.usr__sec--inv .usr__txt{order:0}.usr h3.usr__tit{font-size:24px!important}.usr__specs,.usr__cards{grid-template-columns:1fr}.usr__faq{padding:22px}}</style><style>.usr__sec--full{grid-template-columns:1fr}.usr__det{background:#fff;border:1px solid #ECEAE4;border-radius:14px;padding:18px 22px;font-size:14px;color:#333;line-height:1.6}.usr__det p{margin:2px 0}.usr__ic{width:40px;height:40px;border-radius:12px;background:#FFF0CC;display:grid;place-items:center;margin-bottom:10px}.usr__ic svg{width:22px;height:22px;fill:none;stroke:#8a5a00;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}</style>'

const ICONS = {doc:'<svg viewBox="0 0 24 24"><path d="M7 3h7l4 4v14H7z"/><path d="M14 3v4h4M9.5 11h6M9.5 14h6M9.5 17h4"/></svg>',truck:'<svg viewBox="0 0 24 24"><path d="M3 7h11v9H3zM14 10h4l3 3v3h-7"/><circle cx="7" cy="18" r="1.8"/><circle cx="17" cy="18" r="1.8"/></svg>',globe:'<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.6 2.6 2.6 14.4 0 17M12 3.5c-2.6 2.6-2.6 14.4 0 17"/></svg>'}

/** Textos fixos aprovados pelo usuário (nada inventado por produto). */
export const BLOCOS_CARDS: [keyof typeof ICONS, string, string][] = [
  ['doc', 'Nota fiscal', 'Em todas as vendas.'],
  ['truck', 'Envio para todo o Brasil', '4 lojas e estoque próprio.'],
  ['globe', 'Importação direta', 'Distribuidora de peças desde 1997.'],
]
export const BLOCOS_FAQ = { pergunta: 'Como sei se serve na minha máquina?', resposta: 'Confira o código original ou a série da máquina. Em caso de dúvida, nossa equipe ajuda pelo WhatsApp.' }

export interface BlocosData {
  /** Nome do produto como está no cadastro. */
  name: string
  /** Código (SKU da derivação). */
  sku: string
  partNumber?: string | null
  brand?: string | null
  /** Descrição original (HTML), já limpa ou não: passa por cleanOriginal. */
  original?: string | null
  /** Foto principal do produto (endereço completo); sem foto, o primeiro bloco ocupa a largura toda. */
  photo?: string | null
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** Siglas que ficam em maiúsculas mesmo sem número. */
const SIGLAS = new Set(['JCB', 'CAT', 'MWM', 'XCMG', 'FPT', 'SKF', 'NSK', 'NTN', 'ZF', 'GM', 'VW', 'NH', 'EUA', 'USA', 'OEM', 'LED', 'ABS', 'PVC', 'EPDM', 'NBR', 'FKM', 'ISO', 'SAE', 'UNC', 'UNF', 'NPT', 'BSP', 'ORFS', 'JIC'])
/** Palavras curtas que ficam em minúsculas no meio do nome. */
const MINUSCULAS = new Set(['de', 'da', 'do', 'das', 'dos', 'e', 'com', 'sem', 'para', 'p/', 'c/', 's/', 'em', 'a', 'o', 'na', 'no'])

/** Nome em caixa normal: palavras com número ficam em maiúsculas (códigos e modelos), as outras com a inicial maiúscula. */
export function readableCase(s: string): string {
  return s
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((w, i) => {
      if (/\d/.test(w)) return w.toUpperCase()
      const up = w.toUpperCase()
      if (SIGLAS.has(up.replace(/[^A-Z]/g, ''))) return up
      const low = w.toLowerCase()
      if (i > 0 && MINUSCULAS.has(low)) return low
      return low.charAt(0).toUpperCase() + low.slice(1)
    })
    .join(' ')
}

/** Tira o " - MARCA" do fim do nome (ex.: "FILTRO ... - RACOR PARKER"). */
export function stripBrandSuffix(name: string): string {
  return name.replace(/\s+-\s+[A-Za-zÀ-ÿ .\-]+$/, '').trim() || name.trim()
}

/** Texto sem tags e entidades comuns (para comparar e procurar o part number). */
export function plainText(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
}

/** Parágrafo "vazio": sem texto (só espaços, &nbsp; ou <br>). */
const EMPTY_P = /<p(?:\s[^>]*)?>(?:\s|&nbsp;|<br\s*\/?>)*<\/p>/gi
/** Parágrafo só de asteriscos (separador visual que fica feio na página). */
const STARS_P = /<p(?:\s[^>]*)?>(?:\s|&nbsp;|<\/?(?:strong|b|em|i|span)(?:\s[^>]*)?>)*\*+(?:\s|&nbsp;|<\/?(?:strong|b|em|i|span)(?:\s[^>]*)?>)*<\/p>/gi

/**
 * Descrição original limpa: tira as linhas só de asteriscos, junta parágrafos vazios repetidos em um e tira os
 * vazios do começo e do fim. O resto do HTML fica como veio da Magazord.
 */
export function cleanOriginal(html: string | null | undefined): string {
  let s = (html ?? '').replace(/\r\n?/g, '\n').trim()
  if (!s) return ''
  s = s.replace(STARS_P, '')
  // Linhas só de asteriscos separadas por <br> ou quebra de linha.
  s = s.replace(/(^|<br\s*\/?>|\n)[ \t]*(?:&nbsp;|\s)*\*+(?:&nbsp;|\s)*(?=<br\s*\/?>|\n|<\/p>|$)/gi, '$1')
  s = s.replace(/(?:<br\s*\/?>\s*){3,}/gi, '<br><br>')
  // Parágrafos vazios seguidos viram um só.
  s = s.replace(new RegExp(`(?:${EMPTY_P.source}\\s*){2,}`, 'gi'), '<p></p>')
  // Vazios no começo e no fim.
  for (let i = 0; i < 5; i++) {
    const before = s
    s = s.replace(new RegExp(`^\\s*(?:${EMPTY_P.source}|<br\\s*/?>)`, 'i'), '').replace(new RegExp(`(?:${EMPTY_P.source}|<br\\s*/?>)\\s*$`, 'i'), '').trim()
    if (s === before) break
  }
  return s
}

/** A descrição já está no layout em blocos (marca do CRM ou o bloco principal). */
export function isBlocos(html: string | null | undefined): boolean {
  const h = html ?? ''
  return h.includes(BLOCOS_MARK) || /class\s*=\s*["'](?:usr|usa-desc)["']/i.test(h)
}

/**
 * Descrição original de dentro de uma descrição em blocos (o conteúdo de "Detalhes do produto"), para quando não há
 * cópia guardada. Conta as <div> abertas para achar o fim certo. null se não achar.
 */
export function extractOriginal(html: string): string | null {
  const re0 = /<div\s+class\s*=\s*["'](?:usr__det|usa-desc__orig)["'][^>]*>/i
  const start = html.search(re0)
  if (start < 0) return null
  const open = re0.exec(html.slice(start))!
  const from = start + open[0].length
  let depth = 1
  const re = /<\/?div\b[^>]*>/gi
  re.lastIndex = from
  for (let m = re.exec(html); m; m = re.exec(html)) {
    depth += m[0].startsWith('</') ? -1 : 1
    if (depth === 0) return html.slice(from, m.index).trim()
  }
  return null
}

const PN_ATTR = /^(part\s*-?\s*number|p\/?n|n[úu]mero\s+da\s+pe[çc]a|c[óo]digo\s+original|refer[êe]ncia\s+original|c[óo]digo\s+oem)$/i

/** Limpa o valor do part number (sem rótulo, sem tags, espaços normais). */
export function cleanPartNumber(v: string | null | undefined): string | null {
  const s = plainText(v ?? '')
    .replace(/^\s*(part\s*-?\s*number|p\/?n)\s*:?\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim()
  return s ? s.slice(0, 200) : null
}

/**
 * Part Number do produto: primeiro o Subtítulo da Magazord (só leitura; ex.: "<strong>Part Number: </strong>3676654RXE"),
 * depois as características (Part Number, Código original...) e por fim uma linha "Part Number: ..." da descrição
 * original. null quando não há.
 */
export function partNumberOf(attributes: { name: string; value: string }[] | null | undefined, original: string | null | undefined, subtitle?: string | null): string | null {
  // Só a linha do Part Number: o Subtítulo pode ter mais HTML depois (ex.: o seletor "Escolha a opção" dos motores).
  const subLine = plainText((subtitle ?? '').split(/<(?:div|ul|ol|table|section|nav)\b/i)[0] ?? '')
    .split('\n')
    .find((l) => /part\s*-?\s*number|p\/n/i.test(l))
  if (subLine) {
    const v = cleanPartNumber(subLine.replace(/^[\s\S]*?(part\s*-?\s*number|p\/n)/i, '$1'))
    if (v) return v
  }
  for (const a of attributes ?? []) {
    if (PN_ATTR.test((a.name ?? '').trim().replace(/:$/, ''))) {
      const v = cleanPartNumber(a.value)
      if (v) return v
    }
  }
  const text = plainText(original ?? '')
  const m = /(?:^|\n)\s*part\s*-?\s*number\s*:?[ \t]*([^\n]{2,200})/i.exec(text)
  return m ? cleanPartNumber(m[1]) : null
}

/** Foto no tamanho do bloco (800x800 no CDN da Magazord). Só http(s). */
export function photoUrl(url: string | null | undefined): string | null {
  const u = (url ?? '').trim()
  if (!/^https?:\/\//i.test(u)) return null
  if (/[?&]ims=/i.test(u)) return u.replace(/([?&]ims=)[^&]*/i, '$1800x800')
  return `${u}${u.includes('?') ? '&' : '?'}ims=800x800`
}

/**
 * Descrição em blocos (HTML completo, com o estilo): 01 marca, nome, cartões Código / Part Number / Marca e a foto
 * principal; 02 os detalhes (descrição original limpa); cartões fixos (nota fiscal, envio, importação); "Confirme a
 * aplicação". Os textos do cadastro são escapados; a descrição original vai como HTML.
 */
export function buildBlocos(d: BlocosData): string {
  const title = esc(readableCase(stripBrandSuffix(d.name || d.sku)))
  const sku = esc(d.sku.trim())
  const pn = d.partNumber?.trim() ? esc(d.partNumber.trim()) : '—'
  const brand = d.brand?.trim() ? esc(readableCase(d.brand)) : ''
  const original = cleanOriginal(d.original)
  const photo = photoUrl(d.photo)
  const out = [`<div class="${BLOCOS_CLASS}" ${BLOCOS_MARK}>`]
  out.push(
    `<section class="usr__sec${photo ? '' : ' usr__sec--full'}">`,
    `<div class="usr__txt"><p class="usr__num">01</p><span class="usr__olho">${brand || 'Usaparts'}</span>`,
    `<h3 class="usr__tit">${title}</h3>`,
    `<div class="usr__specs"><div class="usr__spec"><b>${sku}</b>Código</div><div class="usr__spec"><b>${pn}</b>Part Number</div><div class="usr__spec"><b>${brand || '—'}</b>Marca</div></div>`,
    '</div>',
    photo ? `<div class="usr__foto"><img src="${esc(photo)}" alt="${title}" loading="lazy"></div>` : '',
    '</section>',
  )
  if (original) {
    out.push(
      '<section class="usr__sec usr__sec--full">',
      '<div class="usr__txt"><p class="usr__num">02</p><span class="usr__olho">Detalhes do produto</span>',
      `<div class="usr__det" style="margin-top:14px">${original}</div></div>`,
      '</section>',
    )
  }
  out.push(`<div class="usr__cards">${BLOCOS_CARDS.map(([ic, b, t]) => `<div class="usr__card"><div class="usr__ic">${ICONS[ic]}</div><b>${b}</b><span>${t}</span></div>`).join('')}</div>`)
  out.push(`<div class="usr__faq"><span class="usr__olho">Antes de comprar</span><h3>Confirme a aplicação</h3><dl><dt>${BLOCOS_FAQ.pergunta}</dt><dd>${BLOCOS_FAQ.resposta}</dd></dl></div>`)
  out.push('</div>')
  return BLOCOS_CSS + out.filter(Boolean).join('\n')
}

/**
 * Original a usar na prévia: a descrição atual da loja ou, se ela já está em blocos, a cópia guardada (ou o que está
 * em "Detalhes do produto"). Assim rodar de novo nunca embrulha duas vezes.
 */
export function originalFor(current: string | null | undefined, stored: string | null | undefined): string {
  const cur = current ?? ''
  if (!isBlocos(cur)) return cur
  if (stored !== null && stored !== undefined && !isBlocos(stored)) return stored
  return extractOriginal(cur) ?? ''
}

/** Texto para comparar se a descrição mudou na loja (ignora espaços e quebras). */
export function normalizeForHash(html: string | null | undefined): string {
  return (html ?? '').replace(/\s+/g, ' ').replace(/>\s+</g, '><').trim()
}

/** Resultado da conferência diária de um produto gravado em blocos. */
export type Conferencia = 'ok' | 'alterada_com_blocos' | 'fora_do_padrao'

/**
 * Confere a descrição que está na loja contra a que o CRM gravou: igual (ok), ainda em blocos mas diferente (alguém
 * mexeu dentro do layout) ou sem os blocos (alguém, como o ERP, trocou a descrição inteira: fora do padrão).
 */
export function classifyReread(current: string | null | undefined, written: string | null | undefined): Conferencia {
  if (!isBlocos(current)) return 'fora_do_padrao'
  return normalizeForHash(current) === normalizeForHash(written) ? 'ok' : 'alterada_com_blocos'
}

/** Hora da conferência diária (horário de São Paulo, de madrugada). */
export const CONFERENCIA_HORA = 3

/** Data (AAAA-MM-DD) e hora em São Paulo. */
export function spDayHour(d: Date): { date: string; hour: number } {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(d).map((x) => [x.type, x.value]))
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) }
}

/** Hora de conferir: a partir da hora marcada (São Paulo) e ainda não conferido hoje. */
export function conferenciaDue(now: Date, lastDate: string | null | undefined, hour = CONFERENCIA_HORA): boolean {
  const sp = spDayHour(now)
  return sp.hour >= hour && lastDate !== sp.date
}

/**
 * Original da nova prévia de um produto que saiu do padrão: a descrição nova da loja (o conteúdo mais recente) ou,
 * se a loja ficou sem descrição, a original guardada (para não montar blocos vazios).
 */
export function originalForaDoPadrao(current: string | null | undefined, stored: string | null | undefined): string {
  return cleanOriginal(current) ? (current ?? '') : (stored ?? '')
}
