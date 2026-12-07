// Filtro de várias transportadoras nas telas de fretes: a tela manda os ids separados por vírgula
// (?transportadora=id1,id2); vazio = todas.

/**
 * Até 200 ids de transportadora separados por vírgula. Na lista de CT-e vale também o emitente sem cadastro, pelo CNPJ
 * ("cnpj-12345678000199"): Ebazar, Magalu, Shopee e outros que emitem CT-e e não estão em Transportadoras.
 */
export const CARRIER_LIST = /^([0-9a-f-]{36}|cnpj-\d{14})(,([0-9a-f-]{36}|cnpj-\d{14})){0,199}$/i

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
