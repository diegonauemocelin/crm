// Filtro de várias transportadoras nas telas de fretes: a tela manda os ids separados por vírgula
// (?transportadora=id1,id2); vazio = todas.

/** Até 200 ids de transportadora separados por vírgula. */
export const CARRIER_LIST = /^[0-9a-f-]{36}(,[0-9a-f-]{36}){0,199}$/i

/** Ids válidos do filtro (aceita um id, a lista com vírgulas ou um array). */
export function carrierIdsOf(v?: string | string[] | null): string[] {
  const list = Array.isArray(v) ? v : (v ?? '').split(',')
  return [...new Set(list.map((x) => x.trim()).filter((x) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x)))]
}
