// Vendedor escrito no orçamento ou na nota ("40 - DIEGO HENRIQUE SGANZERLA") × vendedor do CRM (mesma regra da API:
// apps/api/src/fretes/vendedor.ts).

const key = (s: string | null | undefined) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/^\s*\d+\s*[-–.]\s*/, '')
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim()

/** Mesmo nome (sem acento e sem o código do ERP) ou um começando pelo outro inteiro, com 2+ palavras. */
export function sellerMatches(text: string | null | undefined, crmName: string | null | undefined) {
  const a = key(text)
  const b = key(crmName)
  if (!a || !b) return false
  if (a === b) return true
  const [short, long] = a.length <= b.length ? [a, b] : [b, a]
  return short.includes(' ') && long.startsWith(`${short} `)
}
