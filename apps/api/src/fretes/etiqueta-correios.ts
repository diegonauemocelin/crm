// Etiqueta dos Correios pelo XML da NF-e (API Pré-postagem dos Correios, contrato da empresa): lê remetente,
// destinatário, peso, valor e itens da nota, monta o pedido de pré-postagem e acha o PDF do rótulo na resposta.
// Sem banco e sem rede (test/fretes-etiqueta-correios.spec.ts). Campos e tamanhos conforme a documentação OpenAPI
// "Pré-postagem" dos Correios (api.correios.com.br/prepostagem/v3/api-docs).
import { unsafeXml, xmlBlock as block, xmlTag as tag } from './nfe'

const digits = (v: string | null | undefined) => String(v ?? '').replace(/\D/g, '')
const cut = (v: string | null | undefined, max: number) =>
  (v ?? '')
    .replace(/[\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)

export interface LabelAddress {
  cep: string
  logradouro: string
  numero: string
  complemento: string
  bairro: string
  cidade: string
  uf: string
}
export interface LabelPerson {
  nome: string
  doc: string
  /** Telefone só com dígitos (DDD + número). */
  fone: string
  email: string
  /** Inscrição estadual (a J&T pede a do remetente). */
  ie?: string
  endereco: LabelAddress
}
export interface LabelNfe {
  key: string
  number: string
  /** Série e data de emissão (a J&T pede na etiqueta). */
  series?: string | null
  issuedAt?: string | null
  value: number
  /** Peso bruto (kg) da nota; null = não informado. */
  weightKg: number | null
  sender: LabelPerson
  recipient: LabelPerson
  /** Local de entrega da nota (grupo <entrega>), quando diferente do endereço do destinatário. */
  delivery?: LabelPerson | null
  /** A etiqueta vai para o local de entrega (escolha do operador; padrão quando a nota tem <entrega>). */
  useDelivery?: boolean
  items: { conteudo: string; quantidade: number; valor: number }[]
}

function address(e: string): LabelAddress {
  const nro = cut(tag(e, 'nro'), 20)
  return {
    cep: digits(tag(e, 'CEP')).slice(0, 8),
    logradouro: cut(tag(e, 'xLgr'), 50),
    numero: (/^(s\/?n|sn|s\.n\.?|0)$/i.test(nro) || !nro ? 'S/N' : nro).slice(0, 6),
    complemento: cut(tag(e, 'xCpl'), 30),
    bairro: cut(tag(e, 'xBairro'), 30),
    cidade: cut(tag(e, 'xMun'), 30),
    uf: cut(tag(e, 'UF'), 2).toUpperCase(),
  }
}

/** Dados da nota para a etiqueta (NF-e modelo 55). Erro com o motivo quando falta algo que os Correios exigem. */
export function labelFromNfe(raw: string): LabelNfe {
  const xml = raw.replace(/^\ufeff/, '')
  if (unsafeXml(xml)) throw new Error('XML com DOCTYPE/entidades não é aceito.')
  const inf = block(xml, 'infNFe')
  const ide = inf ? block(inf, 'ide') : null
  if (!inf || !ide) throw new Error('O arquivo não é o XML de uma NF-e.')
  const key = /<(?:\w+:)?infNFe[^>]*\bId="NFe(\d{44})"/.exec(xml)?.[1] ?? tag(xml, 'chNFe') ?? ''
  if (!/^\d{44}$/.test(key)) throw new Error('NF-e sem chave de acesso.')
  const emit = block(inf, 'emit') ?? ''
  const dest = block(inf, 'dest') ?? ''
  const enderEmit = block(emit, 'enderEmit') ?? ''
  const enderDest = block(dest, 'enderDest') ?? ''
  const entrega = block(inf, 'entrega') ?? ''
  const vols = [...(block(inf, 'transp') ?? '').matchAll(/<(?:\w+:)?vol(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?vol>/g)].map((m) => Number(tag(m[1]!, 'pesoB')))
  const weight = vols.filter((n) => Number.isFinite(n) && n > 0).reduce((s, n) => s + n, 0)
  const items = [...inf.matchAll(/<(?:\w+:)?det\b[^>]*>([\s\S]*?)<\/(?:\w+:)?det>/g)]
    .map((m) => block(m[1]!, 'prod') ?? '')
    .map((p) => ({ conteudo: cut(tag(p, 'xProd'), 60), quantidade: Math.max(1, Math.round(Number(tag(p, 'qCom')) || 1)), valor: Math.round((Number(tag(p, 'vUnCom')) || 0) * 100) / 100 }))
    .filter((i) => i.conteudo.length >= 2)
  const person = (b: string, e: string): LabelPerson => ({
    nome: cut(tag(b, 'xNome'), 50),
    doc: digits(tag(b, 'CNPJ') ?? tag(b, 'CPF')),
    fone: digits(tag(e, 'fone')),
    email: cut(tag(b, 'email'), 255),
    ie: digits(tag(b, 'IE')).slice(0, 20),
    endereco: address(e),
  })
  const recipient = person(dest, enderDest)
  let delivery: LabelPerson | null = null
  if (entrega) {
    const d = person(entrega, entrega)
    delivery = { nome: d.nome || recipient.nome, doc: d.doc || recipient.doc, fone: d.fone || recipient.fone, email: d.email || recipient.email, endereco: d.endereco }
    const a = delivery.endereco
    const b = recipient.endereco
    if (!a.cep || (a.cep === b.cep && a.logradouro === b.logradouro && a.numero === b.numero)) delivery = null
  }
  return {
    key,
    number: tag(ide, 'nNF') ?? '',
    series: tag(ide, 'serie') ?? null,
    issuedAt: (tag(ide, 'dhEmi') ?? '').replace('T', ' ').slice(0, 19) || null,
    value: Number(tag(block(inf, 'ICMSTot') ?? '', 'vNF')) || 0,
    weightKg: weight > 0 ? Math.round(weight * 1000) / 1000 : null,
    sender: person(emit, enderEmit),
    recipient,
    delivery,
    useDelivery: !!delivery,
    items,
  }
}

/** Para quem vai a etiqueta: o destinatário da nota ou o local de entrega, conforme a escolha. */
export const labelTarget = (n: LabelNfe): LabelPerson => (n.useDelivery && n.delivery ? n.delivery : n.recipient)

/** O que falta para os Correios aceitarem (antes de enviar). */
export function labelProblems(n: LabelNfe, o: { weightKg: number | null; length: number | null; width: number | null; height: number | null; service: string | null }) {
  const out: string[] = []
  const t = labelTarget(n)
  const a = t.endereco
  if (!t.nome) out.push('Nota sem o nome do destinatário.')
  if (a.cep.length !== 8) out.push(n.useDelivery && n.delivery ? 'CEP do local de entrega inválido.' : 'CEP do destinatário inválido.')
  if (!a.logradouro || !a.bairro || !a.cidade || !a.uf) out.push(n.useDelivery && n.delivery ? 'Endereço de entrega incompleto (rua, bairro, cidade e UF).' : 'Endereço do destinatário incompleto (rua, bairro, cidade e UF).')
  if (n.sender.endereco.cep.length !== 8 || !n.sender.endereco.logradouro) out.push('Endereço do remetente incompleto na nota.')
  if (!o.service) out.push('Escolha o serviço dos Correios.')
  if (!(o.weightKg && o.weightKg > 0)) out.push('Informe o peso.')
  if (!(o.length && o.width && o.height)) out.push('Informe as medidas da caixa.')
  return out
}

const phone = (f: string) => {
  const d = f.replace(/^55(?=\d{10,11}$)/, '')
  if (d.length === 11) return { ddd: d.slice(0, 2), celular: d.slice(2) }
  if (d.length === 10) return { ddd: d.slice(0, 2), telefone: d.slice(2) }
  return {}
}

/**
 * Pedido da pré-postagem (POST /v1/prepostagens): caixa/pacote, peso em gramas, medidas em cm, chave e número da nota,
 * itens da nota como declaração de conteúdo e a confirmação de que o objeto não é proibido.
 */
export function prePostagemBody(n: LabelNfe, o: { service: string; weightKg: number; length: number; width: number; height: number; note?: string | null }) {
  const who = (p: LabelPerson, recipient: boolean) => {
    const ph = phone(p.fone)
    return {
      nome: p.nome,
      ...(p.doc.length === 11 || p.doc.length === 14 ? { cpfCnpj: p.doc } : {}),
      ...(ph.ddd && ph.celular ? { dddCelular: ph.ddd, celular: ph.celular } : {}),
      ...(ph.ddd && ph.telefone ? { dddTelefone: ph.ddd, telefone: ph.telefone } : {}),
      ...(p.email && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(p.email) ? { email: p.email } : {}),
      endereco: {
        cep: p.endereco.cep,
        logradouro: p.endereco.logradouro,
        numero: p.endereco.numero,
        ...(p.endereco.complemento ? { complemento: p.endereco.complemento } : {}),
        bairro: p.endereco.bairro,
        cidade: p.endereco.cidade,
        uf: p.endereco.uf,
        ...(recipient ? { regiao: p.endereco.uf } : {}),
      },
    }
  }
  const int = (v: number) => String(Math.max(1, Math.round(v)))
  return {
    remetente: who(n.sender, false),
    destinatario: who(labelTarget(n), true),
    codigoServico: o.service,
    numeroNotaFiscal: n.number,
    chaveNFe: n.key,
    itensDeclaracaoConteudo: (n.items.length ? n.items : [{ conteudo: 'Mercadoria conforme nota fiscal', quantidade: 1, valor: n.value }])
      .slice(0, 50)
      .map((i) => ({ conteudo: i.conteudo, quantidade: String(i.quantidade), valor: i.valor.toFixed(2) })),
    pesoInformado: int(o.weightKg * 1000),
    codigoFormatoObjetoInformado: '2',
    alturaInformada: int(o.height),
    larguraInformada: int(o.width),
    comprimentoInformado: int(o.length),
    cienteObjetoNaoProibido: '1',
    ...(o.note ? { observacao: o.note.slice(0, 50) } : {}),
  }
}

/** Erro dos Correios em uma frase (msgs: [...] ou causa). */
export function correiosMsg(body: unknown, status: number) {
  const b = (body ?? {}) as { msgs?: unknown; causa?: unknown; mensagem?: unknown }
  const msgs = Array.isArray(b.msgs) ? b.msgs.filter((m) => typeof m === 'string') : []
  return (msgs.join(' ') || (typeof b.causa === 'string' ? b.causa : '') || (typeof b.mensagem === 'string' ? b.mensagem : '') || `HTTP ${status}`).slice(0, 500)
}

/**
 * Procura na resposta (formato não descrito na documentação) um campo de texto: o id do recibo do rótulo ou o PDF em
 * base64 (começa com "JVBERi0", o "%PDF" em base64).
 */
export function findInBody(body: unknown, pick: (key: string, value: string) => boolean, depth = 0): string | null {
  if (depth > 4 || body === null || typeof body !== 'object') return null
  for (const [k, v] of Object.entries(body as Record<string, unknown>)) {
    if (typeof v === 'string' && pick(k, v)) return v
    if (v && typeof v === 'object') {
      const hit = findInBody(v, pick, depth + 1)
      if (hit) return hit
    }
  }
  return null
}
export const reciboOf = (body: unknown) => findInBody(body, (k, v) => /recibo/i.test(k) && v.trim().length > 0)
export const pdfOf = (body: unknown) => findInBody(body, (_k, v) => v.startsWith('JVBERi0'))

/** Código de objeto dos Correios: 2 letras, 9 números, 2 letras (ex.: AB123456789BR). */
export const isCorreiosCode = (v: string | null | undefined) =>
  /^[A-Z]{2}\d{9}[A-Z]{2}$/.test(
    String(v ?? '')
      .trim()
      .toUpperCase(),
  )

/**
 * Rastreio dos Correios (API SRO Rastro, GET /srorastro/v1/objetos/{codigo}?resultado=T) no formato do CRM: eventos do
 * mais recente para o mais antigo, com a cidade da unidade; entregue = evento "Objeto entregue ao destinatário"
 * (códigos BDE/BDI/BDR tipo 01).
 */
export function parseCorreiosTracking(body: unknown) {
  const o = ((body as { objetos?: unknown[] } | null)?.objetos ?? [])[0] as { mensagem?: unknown; eventos?: unknown[] } | undefined
  if (!o) return { found: false, message: 'Os Correios não devolveram o objeto.', carrier: null, events: [], deliveredAt: null }
  const evs = (Array.isArray(o.eventos) ? o.eventos : []) as {
    codigo?: unknown
    tipo?: unknown
    dtHrCriado?: unknown
    descricao?: unknown
    detalhe?: unknown
    unidade?: { nome?: unknown; endereco?: { cidade?: unknown; uf?: unknown } }
    recebedor?: { nome?: unknown }
  }[]
  const s = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null)
  const events = evs
    .map((e) => {
      const city = s(e.unidade?.endereco?.cidade)
      const uf = s(e.unidade?.endereco?.uf)
      const delivered = (/^BD[EIR]$/.test(String(e.codigo ?? '')) && String(e.tipo ?? '').padStart(2, '0') === '01') || /entregue ao destinat/i.test(String(e.descricao ?? ''))
      return {
        at: s(e.dtHrCriado),
        city: city ? `${city}${uf ? `/${uf}` : ''}` : null,
        unit: s(e.unidade?.nome),
        occurrence: s(e.descricao) ?? 'Evento dos Correios',
        description: s(e.detalhe),
        kind: delivered ? 'ENTREGUE' : s(e.codigo),
        receiver: delivered ? s(e.recebedor?.nome) : null,
      }
    })
    .sort((a, b) => (b.at ?? '').localeCompare(a.at ?? ''))
  if (!events.length) return { found: false, message: s(o.mensagem) ?? 'Objeto ainda sem eventos nos Correios (etiqueta gerada, aguardando a postagem).', carrier: 'Correios', events: [], deliveredAt: null }
  const delivered = events.find((e) => e.kind === 'ENTREGUE')
  return { found: true, message: '', carrier: 'Correios', events, deliveredAt: delivered?.at ?? null }
}

/** Pré-postagens do contrato (GET /v2/prepostagens): código do objeto com a chave/número da nota e o documento do destinatário. */
export function prePostItems(body: unknown) {
  const b = (body ?? {}) as { itens?: unknown[]; page?: { next?: unknown } }
  const items = (Array.isArray(b.itens) ? b.itens : []) as { codigoObjeto?: unknown; chaveNFe?: unknown; numeroNotaFiscal?: unknown; statusAtual?: unknown; destinatario?: { cpfCnpj?: unknown } }[]
  return {
    next: b.page?.next === true,
    items: items
      .map((i) => ({ code: String(i.codigoObjeto ?? '').trim().toUpperCase(), key: digits(String(i.chaveNFe ?? '')), nf: digits(String(i.numeroNotaFiscal ?? '')).replace(/^0+/, ''), doc: digits(String(i.destinatario?.cpfCnpj ?? '')), status: Number(i.statusAtual) }))
      .filter((i) => isCorreiosCode(i.code) && i.status !== 5 && i.status !== 6),
  }
}

/** Código dos Correios da nota: pela chave; sem chave na pré-postagem, pelo número da nota e o CPF/CNPJ do destinatário. */
export function prePostCodeFor(list: { code: string; key: string; nf: string; doc: string }[], s: { key: string | null; number: string | null; doc: string | null }) {
  const key = digits(s.key)
  const nf = (digits(s.number) || (key.length === 44 ? key.slice(25, 34) : '')).replace(/^0+/, '')
  const doc = digits(s.doc)
  return (key.length === 44 ? list.find((i) => i.key === key) : undefined)?.code ?? (nf && doc ? list.find((i) => !i.key && i.nf === nf && i.doc === doc)?.code : undefined) ?? null
}
