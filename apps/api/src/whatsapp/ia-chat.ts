/**
 * IA no chat do WhatsApp (funções puras): pedido de transcrição de áudio e de resposta sugerida ao Gemini, e a leitura
 * das respostas. O Gemini é o do plano gratuito do Google, com a chave já cadastrada no CRM.
 */

export const TRANSCRIBE_KEY = 'whatsapp_transcricao'
/** Áudio maior que isto não é transcrito (o Gemini aceita até 20 MB por pedido com o arquivo junto). */
export const TRANSCRIBE_MAX_BYTES = 15 * 1024 * 1024

/** Tipo do áudio para o Gemini (o WhatsApp manda "audio/ogg; codecs=opus"). */
export function audioMime(mime: string | null | undefined) {
  const m = (mime ?? '').split(';')[0]!.trim().toLowerCase()
  if (m === 'audio/mpeg' || m === 'audio/mp3') return 'audio/mp3'
  if (['audio/ogg', 'audio/wav', 'audio/aac', 'audio/flac', 'audio/aiff', 'audio/mp4'].includes(m)) return m === 'audio/mp4' ? 'audio/aac' : m
  return 'audio/ogg'
}

export const TRANSCRIBE_PROMPT =
  'Transcreva este áudio de WhatsApp em português do Brasil, exatamente como foi falado (sem resumir, sem comentar). Códigos de peças, números e nomes como foram ditos. Se não houver fala, responda apenas: [sem fala]'

/** Texto da transcrição (limpo); null quando não há fala. */
export function cleanTranscript(text: string) {
  const t = text.trim().replace(/^["“]|["”]$/g, '').trim()
  if (!t || /^\[?sem fala\]?\.?$/i.test(t)) return null
  return t.slice(0, 4000)
}

export interface ChatLine {
  fromMe: boolean
  text: string
  /** Imagem ou documento anexado ao pedido do resumo (número da ordem em que vai para o Gemini). */
  anexo?: number
}

/** Tipos de arquivo que o Gemini lê junto com o texto (prints, fotos e PDF de orçamento). */
export const SUMMARY_MEDIA_MIMES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf']
/** No máximo estes anexos por resumo (os mais recentes) e este tamanho por arquivo. */
export const SUMMARY_MEDIA_MAX = 6
export const SUMMARY_MEDIA_MAX_BYTES = 6 * 1024 * 1024
/** Áudios sem transcrição que o resumo transcreve antes (os mais recentes). */
export const SUMMARY_AUDIO_MAX = 6

/** Rótulo de uma mensagem para o resumo: texto, transcrição do áudio ou o tipo do arquivo (com o anexo, quando vai junto). */
export function summaryLine(m: { fromMe: boolean; type: string; text: string | null; transcript: string | null; fileName?: string | null }, anexo?: number): ChatLine | null {
  const kind: Record<string, string> = { imagem: 'imagem', documento: 'documento', audio: 'áudio', video: 'vídeo', figurinha: 'figurinha', localizacao: 'localização', contato: 'contato' }
  const parts: string[] = []
  if (m.type === 'audio') parts.push(m.transcript ? `(áudio transcrito) ${m.transcript}` : '[áudio sem transcrição]')
  else if (m.type !== 'texto') {
    const nome = m.fileName && m.type === 'documento' ? ` "${m.fileName.slice(0, 80)}"` : ''
    parts.push(anexo ? `[${kind[m.type] ?? 'arquivo'}${nome}: anexo ${anexo}]` : `[${kind[m.type] ?? 'arquivo'}${nome}]`)
    if (m.text) parts.push(m.text)
  } else if (m.text) parts.push(m.text)
  const text = parts.join(' ').trim().slice(0, 800)
  return text ? { fromMe: m.fromMe, text, anexo } : null
}

/** Pedido de resposta sugerida: a conversa recente e o que a empresa sabe (base de conhecimento e aplicações). */
export function suggestPrompt(d: { company: string; agent: string; client: string | null; lines: ChatLine[]; knowledge: string[]; products: string[]; catalog?: string[] }) {
  const convo = d.lines.map((l) => `${l.fromMe ? 'Atendente' : 'Cliente'}: ${l.text}`).join('\n')
  return `Você ajuda um atendente de ${d.company} a responder um cliente no WhatsApp. Escreva a PRÓXIMA mensagem do atendente (${d.agent}).

Regras:
- Português do Brasil, cordial e direto, curta (até 4 frases), como no WhatsApp.
- Use só o que está na conversa e nas informações da empresa abaixo. NÃO invente preço, prazo, estoque, frete, garantia nem compatibilidade de peça. Se o cliente pediu algo que não está aqui, diga que vai verificar ou faça a pergunta que falta (marca, modelo, série ou código da peça).
- Não use o nome do cliente se ele não aparece na conversa.

Informações da empresa (base de conhecimento):
${d.knowledge.length ? d.knowledge.map((k) => `- ${k}`).join('\n') : '- (nenhuma cadastrada)'}

Produtos e aplicações relacionados à conversa:
${d.products.length ? d.products.map((p) => `- ${p}`).join('\n') : '- (nenhum encontrado)'}

Produtos do catálogo da loja que combinam com a conversa (cite o código e o nome se for a peça certa; o link vai à parte):
${d.catalog?.length ? d.catalog.map((p) => `- ${p}`).join('\n') : '- (nenhum encontrado)'}

Conversa (mais antiga primeiro):
${convo}

Responda SOMENTE com o texto da mensagem, sem aspas e sem explicação.`
}

/** Palavras da conversa para achar artigos e produtos relacionados (códigos e termos de 4+ letras). */
export function searchTerms(lines: ChatLine[], max = 12) {
  const stop = new Set(['para', 'voce', 'você', 'esse', 'essa', 'isso', 'aqui', 'como', 'qual', 'quanto', 'tenho', 'quero', 'preciso', 'obrigado', 'bom', 'dia', 'tarde', 'noite', 'olá', 'tudo', 'bem', 'pode', 'favor', 'sim', 'não', 'nao', 'ainda', 'mais', 'muito', 'então', 'entao', 'também', 'tambem', 'pois', 'onde', 'quando', 'sobre'])
  const out = new Map<string, number>()
  for (const l of lines.filter((x) => !x.fromMe).slice(-6)) {
    // Códigos de peça ficam inteiros (207-60-71182, 600.311.8270).
    for (const w of l.text.toLowerCase().match(/[a-z0-9à-ú]+(?:[-./][a-z0-9]+)*/gi) ?? []) {
      if (w.length < 4 || stop.has(w)) continue
      out.set(w, (out.get(w) ?? 0) + (/\d/.test(w) ? 3 : 1))
    }
  }
  return [...out.entries()].sort((a, b) => b[1] - a[1]).slice(0, max).map(([w]) => w)
}

/** Sugestão limpa (sem aspas e sem "Atendente:" na frente). */
export function cleanSuggestion(text: string) {
  return text.trim().replace(/^(atendente|resposta)\s*:\s*/i, '').replace(/^["“]|["”]$/g, '').trim().slice(0, 1500)
}

export interface ChatSummary {
  /** O que o cliente quer, em uma frase. */
  quer: string
  /** Peças, códigos, marcas e modelos citados. */
  pecas: string[]
  /** O que falta para fechar (dado da máquina, aprovação, pagamento...). */
  falta: string[]
  /** Próximo passo sugerido para o atendente. */
  proximo: string
  /** O que o atendente já fez (orçamento enviado, cadastro feito, foto pedida...). */
  feito?: string[]
}

/** Pedido de resumo da conversa (para quem abre o chat ou recebe o repasse). Resposta em JSON. */
export function summaryPrompt(d: { company: string; lines: ChatLine[] }) {
  const convo = d.lines.map((l) => `${l.fromMe ? 'Atendente' : 'Cliente'}: ${l.text}`).join('\n')
  const anexos = d.lines.some((l) => l.anexo)
  return `Resuma esta conversa de WhatsApp entre um cliente e ${d.company} (peças) para outro atendente assumir sem ler tudo.

Responda SOMENTE com um JSON neste formato, em português do Brasil:
{"quer":"o que o cliente quer, em uma frase","pecas":["peça, código, marca ou modelo citado"],"feito":["o que o atendente já fez"],"falta":["o que ainda falta para fechar"],"proximo":"o próximo passo do atendente, em uma frase"}

Regras:
- Só o que está na conversa; não invente preço, prazo, estoque nem compatibilidade; listas vazias quando não houver; no máximo 6 itens por lista.
- Leia também os áudios transcritos${anexos ? ' e os anexos (imagens, prints e PDFs, na ordem "anexo 1", "anexo 2"...): leia o que está escrito neles' : ''}.
- Veja o que o atendente JÁ FEZ antes de sugerir: se ele já enviou orçamento, pedido, foto, link de pagamento, rastreio ou nota (inclusive como imagem, print ou PDF), coloque em "feito" (com o número do orçamento ou pedido, se aparecer) e não peça para fazer de novo.
- "falta" e "proximo" são só o que ainda não foi feito (ex.: depois do orçamento enviado, o próximo passo é acompanhar a resposta do cliente).

Conversa (mais antiga primeiro):
${convo}`
}

/** Lê o JSON do resumo (aceita o texto com cerca de código ou texto em volta). */
export function parseSummary(text: string): ChatSummary | null {
  const m = /\{[\s\S]*\}/.exec(text)
  if (!m) return null
  try {
    const j = JSON.parse(m[0]) as Record<string, unknown>
    const str = (v: unknown, n: number) => (typeof v === 'string' ? v.trim().slice(0, n) : '')
    const list = (v: unknown) => (Array.isArray(v) ? v.map((x) => str(x, 160)).filter(Boolean).slice(0, 6) : [])
    const s: ChatSummary = { quer: str(j.quer, 300), pecas: list(j.pecas), falta: list(j.falta), proximo: str(j.proximo, 300) }
    const feito = list(j.feito)
    if (feito.length) s.feito = feito
    return s.quer || s.pecas.length || s.falta.length || s.proximo || feito.length ? s : null
  } catch {
    return null
  }
}

/** Resumo em texto (nota interna do repasse). */
export function summaryNote(s: ChatSummary) {
  return [
    'Resumo da conversa (IA):',
    s.quer && `Quer: ${s.quer}`,
    s.pecas.length && `Peças citadas: ${s.pecas.join('; ')}`,
    s.feito?.length && `Já feito: ${s.feito.join('; ')}`,
    s.falta.length && `Falta: ${s.falta.join('; ')}`,
    s.proximo && `Próximo passo: ${s.proximo}`,
  ]
    .filter(Boolean)
    .join('\n')
}
