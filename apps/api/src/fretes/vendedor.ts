// Vendedor das notas × vendedor do CRM: a nota traz o nome como o ERP escreve ("40 - DIEGO HENRIQUE SGANZERLA" ou
// "DIEGO HENRIQUE"); o vendedor do CRM tem o nome do cadastro. Sem banco (test/fretes-vendedor.spec.ts).

const key = (s: string | null | undefined) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/^\s*\d+\s*[-–.]\s*/, '')
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim()

/**
 * O vendedor da nota é este vendedor do CRM? Mesmo nome (sem acento, sem o código do ERP na frente) ou um nome
 * começando pelo outro inteiro ("DIEGO HENRIQUE" × "Diego Henrique Sganzerla"). Nome com uma palavra só precisa ser
 * igual (evita "DIEGO" casar com todos os Diegos).
 */
export function sellerMatches(nfSeller: string | null | undefined, crmName: string | null | undefined) {
  const a = key(nfSeller)
  const b = key(crmName)
  if (!a || !b) return false
  if (a === b) return true
  const [short, long] = a.length <= b.length ? [a, b] : [b, a]
  return short.includes(' ') && long.startsWith(`${short} `)
}
