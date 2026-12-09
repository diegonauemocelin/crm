// Filtro de várias transportadoras nas telas de fretes: a tela manda os ids separados por vírgula
// (?transportadora=id1,id2); vazio = todas.

/**
 * Até 200 ids de transportadora separados por vírgula. Na lista de CT-e vale também o emitente sem cadastro, pelo CNPJ
 * ("cnpj-12345678000199"): Ebazar, Magalu, Shopee e outros que emitem CT-e e não estão em Transportadoras.
 */
export const CARRIER_LIST = /^(!,)?([0-9a-f-]{36}|cnpj-\d{14})(,([0-9a-f-]{36}|cnpj-\d{14})){0,199}$/i

/** "!,id1,id2": todas as transportadoras menos estas (a tela manda assim quando a maioria está marcada). */
export const isCarrierExclusion = (v?: string | string[] | null) => (Array.isArray(v) ? v[0] : (v ?? '').split(',')[0])?.trim() === '!'

/**
 * Converte o filtro "todas menos estas" na lista das escolhidas (as transportadoras da empresa e os emitentes de CT-e
 * sem cadastro, tirando as desmarcadas). Filtro normal volta como veio.
 */
export async function expandCarrierFilter(
  prisma: { freightCarrier: { findMany(a: object): Promise<{ id: string }[]> }; freightCte: { findMany(a: object): Promise<{ emitCnpj: string | null }[]> } },
  tenantId: string,
  v?: string | null,
): Promise<string | undefined> {
  if (!v || !isCarrierExclusion(v)) return v ?? undefined
  const out = new Set([...carrierIdsOf(v), ...emitterCnpjsOf(v).map((c) => `cnpj-${c}`)])
  const [carriers, emitters] = await Promise.all([
    prisma.freightCarrier.findMany({ where: { tenantId }, select: { id: true } }),
    prisma.freightCte.findMany({ where: { tenantId, carrierId: null, emitCnpj: { not: null } }, select: { emitCnpj: true }, distinct: ['emitCnpj'] }),
  ])
  const keep = [...carriers.map((c) => c.id), ...emitters.map((e) => `cnpj-${e.emitCnpj}`)].filter((x) => !out.has(x))
  // Nada marcado: um id que não existe (a lista sai vazia, em vez de mostrar tudo).
  return keep.length ? keep.join(',') : '00000000-0000-0000-0000-000000000000'
}

/** CNPJs de emitentes sem cadastro no filtro ("cnpj-..."). */
export function emitterCnpjsOf(v?: string | string[] | null): string[] {
  const list = Array.isArray(v) ? v : (v ?? '').split(',')
  return [...new Set(list.map((x) => /^cnpj-(\d{14})$/i.exec(x.trim())?.[1]).filter((x): x is string => !!x))]
}

/** Ids válidos do filtro (aceita um id, a lista com vírgulas ou um array). */
export function carrierIdsOf(v?: string | string[] | null): string[] {
  const list = Array.isArray(v) ? v : (v ?? '').split(',')
  return [...new Set(list.map((x) => x.trim()).filter((x) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x)))]
}
