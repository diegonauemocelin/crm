// Regras dos testes automáticos de tela (scripts/testes-de-tela.mjs): quais telas abrir, o que conta como erro e o
// resumo no fim. Ficam separadas do navegador para serem testadas no vitest (apps/api/test/testes-de-tela.spec.ts).

/**
 * Telas críticas, na ordem do menu. `titulo` é o texto do título da tela (h1); `url`, quando existe, é o endereço em
 * que a tela precisa terminar (ex.: telas antigas que viraram seção de Configurações); `aba` é uma aba a abrir depois.
 */
export const TELAS = [
  { nome: 'Início (Minha fila)', caminho: '/', titulo: 'Minha fila' },
  { nome: 'Pré-Vendas', caminho: '/pre-vendas', titulo: 'Pré-Vendas' },
  { nome: 'Perdas do mês', caminho: '/pre-vendas/perdas', titulo: 'Perdas do mês' },
  { nome: 'Recompra (loja)', caminho: '/pos-vendas/recompra-loja', titulo: 'Recompra (loja)' },
  { nome: 'Chat WhatsApp', caminho: '/chat', titulo: 'Chat WhatsApp' },
  { nome: 'Captura', caminho: '/captura', titulo: 'Captura' },
  { nome: 'Email marketing', caminho: '/email-marketing', titulo: 'Email marketing' },
  { nome: 'Postagens', caminho: '/postagens', titulo: 'Postagens' },
  { nome: 'Grupos do WhatsApp', caminho: '/marketing/grupos-whatsapp', titulo: 'Grupos do WhatsApp' },
  { nome: 'Compras', caminho: '/compras', titulo: 'Compras' },
  { nome: 'Compras › Avisos', caminho: '/compras', titulo: 'Compras', aba: 'Avisos (ruptura e perdas)' },
  { nome: 'Funil e atribuição', caminho: '/marketing/funil', titulo: 'Funil e atribuição' },
  {
    nome: 'Assistente ML › Configurações',
    caminho: '/marketplaces/assistente/configuracoes',
    titulo: 'Configurações',
    url: /\/configuracoes\?secao=assistente-ml/,
  },
  { nome: 'Configurações', caminho: '/configuracoes', titulo: 'Configurações' },
]

/**
 * Textos que só aparecem quando a tela quebrou ou não carregou:
 * - RouteError (apps/web/src/App.tsx): erro de renderização pego pelo roteador;
 * - ErrorState (apps/web/src/components/page.tsx): falha ao buscar os dados da tela;
 * - RequirePermission: o usuário do teste precisa ver tudo (use um administrador);
 * - NotFoundPage: o endereço da tela mudou e o teste precisa ser atualizado.
 */
export const TEXTOS_DE_ERRO = [
  'Não foi possível abrir esta tela',
  'Não foi possível carregar',
  'O sistema está fora do ar por alguns instantes',
  'Sem permissão para ver isto',
  // ErrorState em 404 (título "Não encontrado" é genérico demais; a dica só aparece nessa tela de erro).
  'O registro pode ter sido excluído por outra pessoa',
  'Acesso não liberado',
  'Página não encontrada',
]

/**
 * Erros do console que não indicam defeito da tela (documentados em docs/TESTES-DE-TELA.md). Cada item explica por que
 * pode aparecer; qualquer outro erro do console reprova a tela.
 */
export const CONSOLE_PERMITIDO = [
  {
    // O navegador registra toda resposta 4xx como erro. A API responde 4xx de propósito em integrações não
    // configuradas no banco local (Magazord, Mercado Livre, Meta...). Respostas 5xx continuam reprovando.
    padrao: /^Failed to load resource: the server responded with a status of 4\d\d\b/,
    motivo: 'resposta 4xx esperada (integração não configurada no ambiente de teste)',
  },
  {
    // Avisos do React Router sobre opções futuras: não quebram nada.
    padrao: /React Router Future Flag Warning/,
    motivo: 'aviso de versão futura do React Router',
  },
  {
    // WebSocket do recarregamento automático do Vite (só no modo de desenvolvimento).
    padrao: /\[vite\]|WebSocket connection to 'ws:\/\/[^']*' failed/,
    motivo: 'recarregamento automático do Vite',
  },
]

/** Diz se um erro do console está na lista permitida (e por quê). */
export function consolePermitido(texto) {
  const t = String(texto ?? '')
  return CONSOLE_PERMITIDO.find((p) => p.padrao.test(t))?.motivo ?? null
}

/** Primeiro texto de erro encontrado no conteúdo visível da tela, ou null. */
export function textoDeErro(conteudo) {
  const t = String(conteudo ?? '')
  return TEXTOS_DE_ERRO.find((e) => t.includes(e)) ?? null
}

/** O título encontrado bate com o esperado (texto exato, sem espaços nas pontas, ou expressão regular)? */
export function tituloConfere(esperado, encontrado) {
  const t = String(encontrado ?? '').trim()
  return esperado instanceof RegExp ? esperado.test(t) : t === esperado
}

/** Nome de arquivo seguro para a captura de tela de uma tela que falhou. */
export function nomeDoArquivo(nome) {
  const base = String(nome)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return `${base || 'tela'}.png`
}

/** Filtro opcional (E2E_TELAS="chat,compras"): só as telas cujo nome ou caminho contém um dos termos. */
export function filtrarTelas(telas, filtro) {
  const termos = String(filtro ?? '')
    .split(',')
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean)
  if (!termos.length) return telas
  return telas.filter((t) => termos.some((x) => t.nome.toLowerCase().includes(x) || t.caminho.toLowerCase().includes(x)))
}

/** Tabela de resumo em texto puro (uma linha por tela) e o total. */
export function resumo(resultados) {
  const linhas = resultados.map((r) => [r.ok ? 'OK' : 'FALHOU', r.nome, r.caminho, `${(r.ms / 1000).toFixed(1)} s`, r.ok ? '' : r.problemas.join(' | ')])
  const cab = ['Resultado', 'Tela', 'Endereço', 'Tempo', 'Problemas']
  const larguras = cab.map((c, i) => Math.max(c.length, ...linhas.map((l) => l[i].length)))
  const fmt = (l) =>
    l
      .map((c, i) => (i === l.length - 1 ? c : c.padEnd(larguras[i])))
      .join('  ')
      .trimEnd()
  const falhas = resultados.filter((r) => !r.ok).length
  return [fmt(cab), larguras.map((w, i) => '-'.repeat(i === larguras.length - 1 ? Math.max(w, 9) : w)).join('  '), ...linhas.map(fmt), '', falhas ? `${falhas} de ${resultados.length} tela(s) com problema.` : `Todas as ${resultados.length} telas abriram sem erro.`].join('\n')
}
