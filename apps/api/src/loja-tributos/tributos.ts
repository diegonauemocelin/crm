// Transparência dos tributos na loja (Magazord): CBS e IBS incluídos no preço, mostrados na vitrine (aviso) e na
// página do produto (quadro com os valores). O script colado na Magazord carrega o arquivo do CRM, que só liga na data
// de início (ou com ?tributos=teste no endereço). Sem banco e sem rede (test/loja-tributos.spec.ts).

export const TRIBUTOS_KEY = 'loja.tributos'

export interface TributosConfig {
  /** Liga e desliga (emergência). */
  ativo: boolean
  /** Data de início (AAAA-MM-DD), meia-noite de Brasília. */
  inicio: string
  /** Alíquotas (%) informadas pela empresa. */
  cbs: number
  ibs: number
  /**
   * ICMS (%) tirado da base da CBS e do IBS, como o ERP faz na nota (base = valor do produto − ICMS, incluído o DIFAL
   * do estado de destino; em 2027 o PIS e a Cofins acabam). O quadro não mostra o ICMS; ele só entra na conta.
   */
  icms: number
  /** Texto abaixo do quadro (página do produto). */
  texto: string
  /** Aviso curto da vitrine. */
  aviso: string
}

export const DEFAULT_TRIBUTOS: TributosConfig = {
  ativo: true,
  inicio: '2027-01-01',
  cbs: 10.4,
  ibs: 0.1,
  icms: 0,
  texto: 'Os valores de CBS e IBS já estão inclusos no preço anunciado e poderão ser aproveitados como crédito tributário, conforme o regime tributário do adquirente e a legislação vigente.',
  aviso: 'CBS e IBS inclusos no valor',
}

const pct = (v: unknown, d: number) => {
  if (v === null || v === undefined || String(v).trim() === '') return d
  const n = Number(String(v).replace(',', '.'))
  return Number.isFinite(n) && n >= 0 && n <= 50 ? Math.round(n * 10_000) / 10_000 : d
}

export function cleanTributos(raw: unknown): TributosConfig {
  const r = (raw ?? {}) as Record<string, unknown>
  const inicio = /^\d{4}-\d{2}-\d{2}$/.test(String(r.inicio ?? '')) ? String(r.inicio) : DEFAULT_TRIBUTOS.inicio
  const text = (v: unknown, d: string, max: number) => (typeof v === 'string' && v.trim() ? v.trim().replace(/\s+/g, ' ').slice(0, max) : d)
  return {
    ativo: r.ativo !== false,
    inicio,
    cbs: pct(r.cbs, DEFAULT_TRIBUTOS.cbs),
    ibs: pct(r.ibs, DEFAULT_TRIBUTOS.ibs),
    icms: pct(r.icms, DEFAULT_TRIBUTOS.icms),
    texto: text(r.texto, DEFAULT_TRIBUTOS.texto, 600),
    aviso: text(r.aviso, DEFAULT_TRIBUTOS.aviso, 120),
  }
}

/** Já vale? A data é a do CRM (meia-noite de Brasília), não a do computador de quem visita. */
export function tributosLive(cfg: TributosConfig, now: Date) {
  return cfg.ativo && now.getTime() >= Date.parse(`${cfg.inicio}T00:00:00-03:00`)
}

const r2 = (n: number) => Math.round(n * 100) / 100

/**
 * CBS e IBS do preço, do jeito que o ERP calcula na nota: base = valor do produto − ICMS (o % informado) e cada
 * tributo = base × alíquota (ex.: nota 153.661: 3.084,89 − ICMS 127,41 − DIFAL 493,70 − PIS 20,05 − Cofins 92,55 =
 * 2.351,18; CBS 0,90% = 21,16).
 */
export function splitTaxes(price: number, cbs: number, ibs: number, icms = 0) {
  const base = price * (1 - icms / 100)
  const vCbs = r2((base * cbs) / 100)
  const vIbs = r2((base * ibs) / 100)
  return { base: r2(base), cbs: vCbs, ibs: vIbs, total: r2(vCbs + vIbs), share: price > 0 ? r2(((vCbs + vIbs) / price) * 100) : 0 }
}

/**
 * Código que a loja carrega. Antes da data (e sem ?tributos=teste) não faz nada. Depois: aviso na vitrine (cards com
 * preço) e o quadro abaixo do preço à vista na página do produto. Os preços só aparecem para quem está logado.
 */
export function tributosScript(cfg: TributosConfig, live: boolean) {
  const data = JSON.stringify({ live, cbs: cfg.cbs, ibs: cfg.ibs, icms: cfg.icms, texto: cfg.texto, aviso: cfg.aviso })
  return `/* Transparência dos tributos (CRM Usaparts) */
(function () {
  if (window.__usaTributos) return; window.__usaTributos = 1;
  var C = ${data};
  var test = /[?&]tributos=teste\\b/.test(location.search);
  // ?tributos=sair desliga o modo teste nesta aba.
  if (/[?&]tributos=sair\\b/.test(location.search)) { try { sessionStorage.removeItem('usaTrib'); } catch (e) {} test = false; }
  else try { if (test) sessionStorage.setItem('usaTrib', '1'); test = test || sessionStorage.getItem('usaTrib') === '1'; } catch (e) {}
  if (!C.live && !test) return;
  // Antes de valer: só quem abriu o modo teste vê, com a faixa "Modo teste" (e o link para sair).
  if (!C.live) {
    var bar = document.createElement('div');
    bar.style.cssText = 'position:fixed;left:12px;bottom:84px;z-index:99999;padding:6px 10px;border-radius:6px;background:#b91c1c;color:#fff;font:600 12px/1.3 Arial,sans-serif;box-shadow:0 2px 8px rgba(0,0,0,.3)';
    bar.innerHTML = 'Tributos: modo teste (só você vê) · <a style="color:#fff;text-decoration:underline" href="?tributos=sair">sair</a>';
    (document.body || document.documentElement).appendChild(bar);
  }
  var PRICE = /R\\$\\s*([\\d.]+,\\d{2})/;
  var num = function (s) { return Number(String(s).replace(/\\./g, '').replace(',', '.')); };
  var brl = function (v) { return v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }); };
  var pct = function (v) { return v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + '%'; };
  var r2 = function (n) { return Math.round(n * 100) / 100; };
  function split(p) { var b = p * (1 - C.icms / 100); var c = r2(b * C.cbs / 100), i = r2(b * C.ibs / 100); return { base: r2(b), cbs: c, ibs: i, total: r2(c + i) }; }
  var css = document.createElement('style');
  css.textContent = '.usa-trib-aviso{display:flex;align-items:center;gap:6px;margin:6px 8px 8px;padding:4px 7px;font-size:11px;line-height:1.3;color:#374151;background:#fffbeb;border:1px solid #fde68a;border-radius:5px}' +
    '.usa-trib-aviso i{flex:none;width:14px;height:14px;border-radius:50%;background:#f5b301;color:#111;font:700 10px/14px Arial,sans-serif;text-align:center;font-style:normal}' +
    '.usa-trib-box{margin:14px 0;border:1px solid #e5e7eb;border-radius:8px;overflow:hidden;font-size:13px;background:#fff}' +
    '.usa-trib-box .h{background:#111;color:#fff;padding:9px 12px;display:flex;justify-content:space-between;font-weight:700}.usa-trib-box .h span{color:#f5b301}' +
    '.usa-trib-box table{width:100%;border-collapse:collapse}.usa-trib-box td{padding:7px 12px;border-top:1px solid #f1f1f1}.usa-trib-box td.v{text-align:right;white-space:nowrap}' +
    '.usa-trib-box tr.t td{font-weight:700;background:#fafafa}.usa-trib-box .n{color:#6b7280;font-size:11.5px;line-height:1.45;padding:8px 12px;border-top:1px solid #f1f1f1}' +
    '.usa-trib-cart{margin:0 0 14px;font-size:12px}.usa-trib-cart td{padding:6px 10px}';
  document.head.appendChild(css);
  function leaf(root) {
    var all = root.querySelectorAll('*');
    for (var k = 0; k < all.length; k++) { var e = all[k]; if (PRICE.test(e.textContent || '') && !Array.prototype.some.call(e.children, function (c) { return PRICE.test(c.textContent || ''); })) return e; }
    return null;
  }
  function cards() {
    var lis = document.querySelectorAll('ul.product-list > li');
    for (var k = 0; k < lis.length; k++) {
      var li = lis[k];
      if (li.querySelector('.usa-trib-aviso') || !PRICE.test(li.textContent || '')) continue;
      var d = document.createElement('div'); d.className = 'usa-trib-aviso'; d.title = C.texto;
      d.innerHTML = '<i>i</i><span></span>'; d.querySelector('span').textContent = C.aviso;
      li.appendChild(d);
    }
  }
  function product() {
    var box = document.querySelector('.informacoes-compra-produto');
    if (!box || box.querySelector('.usa-trib-box')) return;
    var p = leaf(box); if (!p) return;
    var price = num(PRICE.exec(p.textContent)[1]); if (!(price > 0)) return;
    var s = split(price);
    var el = p; while (el.parentElement && el.parentElement !== box && el.offsetWidth < box.offsetWidth * 0.8) el = el.parentElement;
    var t = document.createElement('div'); t.className = 'usa-trib-box';
    t.innerHTML = '<div class="h">Tributos incluídos no preço <span>Transparência fiscal</span></div><table>' +
      '<tr><td>CBS – Contribuição sobre Bens e Serviços (federal)</td><td class="v">' + brl(s.cbs) + '</td><td class="v">' + pct(C.cbs) + '</td></tr>' +
      '<tr><td>IBS – Imposto sobre Bens e Serviços (estados e municípios)</td><td class="v">' + brl(s.ibs) + '</td><td class="v">' + pct(C.ibs) + '</td></tr>' +
      '<tr class="t"><td>Total de CBS e IBS no preço à vista de ' + brl(price) + '</td><td class="v">' + brl(s.total) + '</td><td class="v"></td></tr></table><div class="n"></div>';
    t.querySelector('.n').textContent = C.texto;
    el.parentNode.insertBefore(t, el.nextSibling);
  }
  function cart() {
    var pay = document.querySelector('.resumo-compra .valor-total-pagar');
    if (!pay) return;
    var row = pay.querySelector('.bg-success-50') || pay;
    var p = leaf(row); if (!p) return;
    var total = num(PRICE.exec(p.textContent)[1]); if (!(total > 0)) return;
    var t = pay.parentNode.querySelector('.usa-trib-box');
    if (t && t.getAttribute('data-v') === String(total)) return;
    if (!t) { t = document.createElement('div'); t.className = 'usa-trib-box usa-trib-cart'; pay.parentNode.insertBefore(t, pay.nextSibling); }
    t.setAttribute('data-v', String(total));
    var s = split(total);
    t.innerHTML = '<div class="h">Tributos incluídos <span>Transparência fiscal</span></div><table>' +
      '<tr><td>CBS (federal)</td><td class="v">' + brl(s.cbs) + '</td><td class="v">' + pct(C.cbs) + '</td></tr>' +
      '<tr><td>IBS (estados e municípios)</td><td class="v">' + brl(s.ibs) + '</td><td class="v">' + pct(C.ibs) + '</td></tr>' +
      '<tr class="t"><td>Total de CBS e IBS no valor à vista de ' + brl(total) + '</td><td class="v">' + brl(s.total) + '</td><td class="v"></td></tr></table><div class="n"></div>';
    t.querySelector('.n').textContent = C.texto;
  }
  function run() { try { cards(); product(); cart(); } catch (e) {} }
  run(); setInterval(run, 1500);
})();
`
}
