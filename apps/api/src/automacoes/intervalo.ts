// Intervalo das mensagens automáticas de WhatsApp por número (sem banco; test/automacoes-intervalo.spec.ts).

/** Regra própria de um número (segundos entre as mensagens automáticas dele), ex.: o número das pré-notas. */
export function cleanNumberGaps(raw: unknown): { numberId: string; min: number; max: number }[] {
  const list = (Array.isArray(raw) ? raw : []) as { numberId?: unknown; min?: unknown; max?: unknown }[]
  const out: { numberId: string; min: number; max: number }[] = []
  for (const r of list.slice(0, 50)) {
    const id = String(r?.numberId ?? '')
    if (!/^[0-9a-f-]{36}$/i.test(id) || out.some((x) => x.numberId === id)) continue
    const min = Math.min(3600, Math.max(5, Math.round(Number(r.min) || 0)))
    const max = Math.min(7200, Math.max(min, Math.round(Number(r.max) || 0)))
    out.push({ numberId: id, min, max })
  }
  return out
}
