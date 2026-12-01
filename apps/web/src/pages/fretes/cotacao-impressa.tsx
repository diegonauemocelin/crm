import { useQuery } from '@tanstack/react-query'
import { PrinterIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { useParams } from 'react-router'
import { ErrorState, RequirePermission, TableSkeleton } from '@/components/page'
import { Button } from '@/components/ui/button'
import { api } from '@/lib/api'
import { useBranding } from '@/lib/branding'
import { dateTime, dayBr, money } from '@/lib/format'
import { fmtNum, formatCep, formatCnpj, type Quote, type QuoteResult } from '@/lib/fretes'

// Cotação de frete impressa (A4): cabeçalho com o logo e os dados da filial que cotou, os dados da cotação e as opções
// de frete. Abre em outra aba e chama a impressão do navegador (imprimir ou salvar em PDF), como o DACTE.

const CSS = `
.cq-root { position: fixed; inset: 0; z-index: 60; overflow: auto; background: #e5e5e5; color: #111; }
.cq-bar { position: sticky; top: 0; z-index: 1; display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 8px 16px; background: #fff; border-bottom: 1px solid #ddd; font-size: 13px; }
.cq-bar label { display: inline-flex; align-items: center; gap: 6px; margin-left: 8px; }
.cq { width: 210mm; min-height: 297mm; margin: 16px auto; padding: 12mm 12mm 10mm; background: #fff; box-shadow: 0 2px 12px rgba(0,0,0,.15); font: 11px/1.4 Arial, Helvetica, sans-serif; }
.cq-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; padding-bottom: 10px; border-bottom: 2px solid #111; }
.cq-company { display: flex; align-items: center; gap: 14px; min-width: 0; }
.cq-logo { max-height: 56px; max-width: 200px; object-fit: contain; }
.cq-company h1 { margin: 0; font-size: 14px; font-weight: 700; }
.cq-company p { margin: 1px 0 0; color: #444; }
.cq-title { text-align: right; white-space: nowrap; }
.cq-title h2 { margin: 0; font-size: 16px; font-weight: 700; letter-spacing: .3px; }
.cq-title p { margin: 2px 0 0; color: #444; }
.cq-badge { display: inline-block; margin-top: 4px; padding: 1px 8px; border: 1px solid #111; border-radius: 999px; font-size: 10px; font-weight: 700; text-transform: uppercase; }
.cq h3 { margin: 14px 0 6px; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: .5px; color: #333; }
.cq-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 0; border: 1px solid #bbb; border-radius: 4px; overflow: hidden; }
.cq-grid > div { padding: 5px 8px; border-right: 1px solid #ddd; border-bottom: 1px solid #ddd; }
.cq-grid .wide { grid-column: span 2; }
.cq-grid .full { grid-column: 1 / -1; }
.cq-k { display: block; font-size: 9px; text-transform: uppercase; color: #666; letter-spacing: .3px; }
.cq-v { font-weight: 600; }
.cq table { width: 100%; border-collapse: collapse; }
.cq th { padding: 5px 6px; background: #f0f0f0; border-bottom: 1px solid #999; font-size: 9px; text-transform: uppercase; letter-spacing: .3px; text-align: left; }
.cq td { padding: 6px; border-bottom: 1px solid #e2e2e2; vertical-align: top; }
.cq .r { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
.cq tr.sel td { background: #f3f8ec; font-weight: 600; }
.cq-tag { display: inline-block; margin-left: 4px; padding: 0 5px; border: 1px solid #666; border-radius: 3px; font-size: 8.5px; font-weight: 700; text-transform: uppercase; }
.cq-small { color: #555; font-size: 9.5px; }
.cq-notes { padding: 6px 8px; border: 1px solid #bbb; border-radius: 4px; white-space: pre-wrap; }
.cq-foot { margin-top: 18px; padding-top: 6px; border-top: 1px solid #bbb; display: flex; justify-content: space-between; gap: 12px; color: #555; font-size: 9px; }
@media print {
  @page { size: A4; margin: 10mm; }
  body > *:not(.cq-root) { display: none !important; }
  .cq-root { position: static; background: #fff; overflow: visible; }
  .cq-bar { display: none; }
  .cq { width: auto; min-height: 0; margin: 0; padding: 0; box-shadow: none; }
  .cq tr { break-inside: avoid; }
}
`

interface Wallet {
  name: string
  pct: number
}

const r2 = (n: number) => Math.round(n * 100) / 100
const isSurcharge = (c: QuoteResult['campaign']) => !!c && (c.mode === 'ACRESCIMO' || /^acr[eé]scimo/i.test(c.label))

/** Valor a cobrar do cliente: campanha (frete grátis/desconto ou reajuste) e o % da poupança de frete, como na cotação. */
export function customerCharge(r: QuoteResult, wallet: Wallet | null): number | null {
  if (r.total === null) return null
  const c = r.campaign
  if (c && !isSurcharge(c)) return c.customerPrice
  const base = c ? c.customerPrice : r.total
  return wallet ? r2(base * (1 + wallet.pct / 100)) : base
}

const docBr = (d: string | null) => {
  const x = (d ?? '').replace(/\D/g, '')
  if (x.length === 11) return x.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4')
  if (x.length === 14) return formatCnpj(x)
  return d ?? ''
}

export function FretesCotacaoImpressaPage() {
  const { id } = useParams()
  const q = useQuery({ queryKey: ['fretes', 'cotacao', id], queryFn: () => api.get<Quote>(`/fretes/cotacoes/${id}`), enabled: !!id })
  const wallet = useQuery({ queryKey: ['fretes', 'poupanca', 'vigente'], queryFn: () => api.get<Wallet | null>('/fretes/poupanca/vigente'), staleTime: 300_000, retry: false })
  // Para o cliente: esconde o custo do frete e os avisos internos, fica só o valor a cobrar.
  const [forCustomer, setForCustomer] = useState(() => new URLSearchParams(window.location.search).get('para') === 'cliente')
  const ready = !!q.data && !wallet.isLoading
  useEffect(() => {
    if (!ready || !q.data) return
    const before = document.title
    document.title = `Cotação de frete ${q.data.code}`
    const t = setTimeout(() => window.print(), 600)
    return () => {
      clearTimeout(t)
      document.title = before
    }
  }, [ready, q.data])
  return (
    <RequirePermission module="fretes_cotacao">
      {q.isLoading ? (
        <TableSkeleton />
      ) : q.error || !q.data ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : (
        createPortal(
          <div className="cq-root">
            <style>{CSS}</style>
            <div className="cq-bar">
              <Button onClick={() => window.print()}>
                <PrinterIcon aria-hidden /> Imprimir ou salvar em PDF
              </Button>
              <Button variant="outline" onClick={() => window.close()}>
                Fechar
              </Button>
              <label>
                <input type="checkbox" checked={forCustomer} onChange={(e) => setForCustomer(e.target.checked)} />
                Para o cliente (só o valor a cobrar, sem o custo do frete)
              </label>
            </div>
            <QuotePaper quote={q.data} wallet={wallet.data ?? null} forCustomer={forCustomer} />
          </div>,
          document.body,
        )
      )}
    </RequirePermission>
  )
}

function QuotePaper({ quote: d, wallet, forCustomer }: { quote: Quote; wallet: Wallet | null; forCustomer: boolean }) {
  const b = useBranding()
  const u = d.unit
  const company = u?.legalName || u?.name || d.unitName || b.appName
  const addr = [u?.address, [u?.city, u?.state].filter(Boolean).join('/'), u?.zip ? `CEP ${formatCep(u.zip)}` : null].filter(Boolean).join(' · ')
  const options = d.results.filter((r) => r.status === 'OK' && r.total !== null).sort((a, z) => (a.total ?? 0) - (z.total ?? 0))
  const cheapest = options[0]?.total ?? null
  const isSelected = (r: QuoteResult) => d.status === 'SELECIONADA' && !!r.tableId && r.tableId === d.selectedTableId
  const charges = options.map((r) => customerCharge(r, wallet))
  const showCharge = forCustomer || options.some((r, i) => charges[i] !== null && Math.abs((charges[i] ?? 0) - (r.total ?? 0)) > 0.009)
  const volumes = d.volumes.reduce((s, v) => s + v.quantity, 0)
  const venda = d.operation !== 'COMPRA'
  const status = d.status === 'CANCELADA' ? 'Cancelada' : d.status === 'SELECIONADA' ? 'Transportadora escolhida' : 'Calculada'
  return (
    <div className="cq">
      <header className="cq-head">
        <div className="cq-company">
          {b.logoUrl && <img className="cq-logo" src={b.logoUrl} alt="" />}
          <div>
            <h1>{company}</h1>
            {u?.legalName && u.name !== u.legalName && <p>{u.name}</p>}
            {u?.cnpj && <p>CNPJ {formatCnpj(u.cnpj)}</p>}
            {addr && <p>{addr}</p>}
          </div>
        </div>
        <div className="cq-title">
          <h2>COTAÇÃO DE FRETE</h2>
          <p>
            Nº <strong>{d.code}</strong> · {dateTime(d.createdAt)}
          </p>
          <span className="cq-badge">{status}</span>
        </div>
      </header>

      <h3>Dados da cotação</h3>
      <div className="cq-grid">
        <div className="wide">
          <span className="cq-k">{venda ? 'Cliente' : 'Fornecedor'}</span>
          <span className="cq-v">{d.customerName || '—'}</span>
        </div>
        <div>
          <span className="cq-k">{d.personType === 'PF' ? 'CPF' : 'CPF/CNPJ'}</span>
          <span className="cq-v">{d.customerDoc ? docBr(d.customerDoc) : '—'}</span>
        </div>
        <div>
          <span className="cq-k">Operação</span>
          <span className="cq-v">
            {venda ? 'Venda' : 'Compra'} · {d.personType === 'PF' ? 'pessoa física' : 'pessoa jurídica'}
          </span>
        </div>
        <div className="wide">
          <span className="cq-k">Origem → destino</span>
          <span className="cq-v">
            {formatCep(d.originZip)}
            {u?.city ? ` (${u.city}/${u.state ?? ''})` : ''} → {formatCep(d.destZip)}
            {d.destCity ? ` (${d.destCity}/${d.destUf ?? ''})` : ''}
          </span>
        </div>
        <div>
          <span className="cq-k">{d.erpDocType === 'PRE_NOTA' ? 'Pré-nota' : 'Orçamento'}</span>
          <span className="cq-v">{d.erpDocNumber || '—'}</span>
        </div>
        <div>
          <span className="cq-k">Referência</span>
          <span className="cq-v">{d.reference || '—'}</span>
        </div>
        <div>
          <span className="cq-k">Valor da mercadoria</span>
          <span className="cq-v">{money(d.cargoValue)}</span>
        </div>
        <div>
          <span className="cq-k">Peso real</span>
          <span className="cq-v">{fmtNum(d.realWeight)} kg</span>
        </div>
        <div>
          <span className="cq-k">Cubagem</span>
          <span className="cq-v">{fmtNum(d.cubicMeters, 3)} m³</span>
        </div>
        <div>
          <span className="cq-k">Volumes</span>
          <span className="cq-v">{volumes || '—'}</span>
        </div>
        {d.volumes.length > 0 && (
          <div className="full">
            <span className="cq-k">Medidas dos volumes</span>
            {d.volumes.map((v, i) => (
              <span key={i} className="cq-v" style={{ marginRight: 14, display: 'inline-block' }}>
                {v.quantity} × {fmtNum(v.length, 1)} × {fmtNum(v.width, 1)} × {fmtNum(v.height, 1)} cm · {fmtNum(v.weight)} kg{v.label ? ` (${v.label})` : ''}
              </span>
            ))}
          </div>
        )}
      </div>

      <h3>Opções de frete</h3>
      {options.length === 0 ? (
        <p className="cq-small">Nenhuma transportadora atendeu esta cotação.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Transportadora</th>
              <th>Serviço</th>
              <th>Coleta</th>
              <th className="r">Prazo</th>
              <th className="r">Entrega estimada</th>
              {!forCustomer && <th className="r">Frete</th>}
              {showCharge && <th className="r">{forCustomer ? 'Valor do frete' : 'A cobrar do cliente'}</th>}
            </tr>
          </thead>
          <tbody>
            {options.map((r, i) => (
              <tr key={`${r.carrierId}-${r.tableId ?? r.quoteName}-${i}`} className={isSelected(r) ? 'sel' : undefined}>
                <td>
                  {r.carrierName}
                  {isSelected(r) && <span className="cq-tag">Escolhida</span>}
                  {r.total === cheapest && <span className="cq-tag">Mais barato</span>}
                  {r.campaign && !isSurcharge(r.campaign) && <div className="cq-small">{r.campaign.customerPrice === 0 ? 'Frete grátis' : r.campaign.name}</div>}
                </td>
                <td>{r.quoteName.replace(`${r.carrierName} · `, '')}</td>
                <td>{r.pickupMode === 'DESPACHO' ? 'Despacho' : 'Coleta'}</td>
                <td className="r">{r.deadlineDays !== null ? `${r.deadlineDays} dia${r.deadlineDays === 1 ? '' : 's'} úte${r.deadlineDays === 1 ? 'il' : 'is'}` : '—'}</td>
                <td className="r">{r.deliveryDate ? dayBr(r.deliveryDate) : '—'}</td>
                {!forCustomer && <td className="r">{money(r.total)}</td>}
                {showCharge && <td className="r">{charges[i] === 0 ? 'Grátis' : money(charges[i])}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {!forCustomer && wallet && showCharge && <p className="cq-small">A cobrar do cliente: frete + {fmtNum(wallet.pct)}% da poupança de frete ({wallet.name}).</p>}

      {d.erpData?.items && d.erpData.items.length > 0 && (
        <>
          <h3>Itens {d.erpDocType === 'PRE_NOTA' ? 'da pré-nota' : 'do orçamento'}</h3>
          <table>
            <thead>
              <tr>
                <th>Código</th>
                <th>Descrição</th>
                <th className="r">Qtd.</th>
                <th className="r">Peso</th>
                <th className="r">Valor</th>
              </tr>
            </thead>
            <tbody>
              {d.erpData.items.map((it, k) => (
                <tr key={k}>
                  <td>{it.code}</td>
                  <td>{it.description}</td>
                  <td className="r">{fmtNum(it.quantity)}</td>
                  <td className="r">{it.unitWeight === null ? '—' : `${fmtNum(it.unitWeight * it.quantity)} kg`}</td>
                  <td className="r">{money(it.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      {(d.notes || (d.selectionNote && !forCustomer)) && (
        <>
          <h3>Observações</h3>
          <div className="cq-notes">{[d.notes, !forCustomer ? d.selectionNote : null].filter(Boolean).join('\n')}</div>
        </>
      )}

      <footer className="cq-foot">
        <span>
          Valores calculados em {dayBr(d.quoteDate.slice(0, 10))} pelas tabelas e cotações das transportadoras. Prazo em dias úteis (sem sábados, domingos e feriados nacionais). Peso, medidas ou valor da mercadoria diferentes na coleta podem mudar o frete.
        </span>
        <span style={{ whiteSpace: 'nowrap' }}>
          Cotado por {d.createdByName}
          {d.selectedByName && d.status === 'SELECIONADA' ? ` · escolhida por ${d.selectedByName}` : ''}
        </span>
      </footer>
    </div>
  )
}
