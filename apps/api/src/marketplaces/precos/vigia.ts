// Vigia de preço: decide a situação de cada anúncio vigiado e quando avisar. Sem banco e sem rede
// (test/marketplace-vigia.spec.ts).

export type WatchStatus = 'OK' | 'ABAIXO' | 'SEM_DADO' | 'ERRO'

/** Conferência a cada 6 horas. */
export const WATCH_EVERY_MS = 6 * 3_600_000
/** No máximo de anúncios conferidos por rodada (cada um lê o anúncio, a tarifa e o frete no Mercado Livre). */
export const WATCH_MAX = 300

/**
 * Situação do anúncio: sem margem calculável (falta custo, imposto ou tarifa) = SEM_DADO; abaixo do lucro mínimo =
 * ABAIXO; senão OK.
 */
export function watchStatus(pct: number | null, min: number): WatchStatus {
  if (pct === null) return 'SEM_DADO'
  return pct < min ? 'ABAIXO' : 'OK'
}

/**
 * Avisa quando o anúncio passa a ficar abaixo do mínimo ou quando o preço sugerido muda pelo menos R$ 1 desde o último
 * aviso (não repete o mesmo aviso a cada rodada).
 */
export function shouldAlert(prev: { status: string | null; alertedPrice: number | null }, next: { status: WatchStatus; suggested: number | null }): boolean {
  if (next.status !== 'ABAIXO' || next.suggested === null) return false
  if (prev.status !== 'ABAIXO' || prev.alertedPrice === null) return true
  return Math.abs(prev.alertedPrice - next.suggested) >= 1
}

/** Texto do aviso (até 3 anúncios citados). */
export function alertText(list: { title: string; pct: number | null; min: number; suggested: number }[]) {
  const brl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
  const first = list
    .slice(0, 3)
    .map((x) => `${x.title.slice(0, 40)}: ${x.pct === null ? '—' : `${x.pct.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`} (mín. ${x.min}%), sugerido ${brl(x.suggested)}`)
    .join(' · ')
  return {
    title: list.length === 1 ? 'Preço abaixo do lucro mínimo no Mercado Livre' : `${list.length} anúncios abaixo do lucro mínimo no Mercado Livre`,
    body: `${first}${list.length > 3 ? ` e mais ${list.length - 3}` : ''}. Revise e envie o preço novo.`,
  }
}
