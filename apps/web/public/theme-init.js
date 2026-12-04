// Aplica o tema antes do React carregar, evitando o "piscar" de tela clara no modo escuro.
// Fica em arquivo separado (e não inline) para a CSP poder bloquear qualquer script inline.
;(function () {
  try {
    var t = localStorage.getItem('crm-theme')
    var dark = t === 'DARK' || ((t === null || t === 'SYSTEM') && window.matchMedia('(prefers-color-scheme: dark)').matches)
    if (dark) document.documentElement.classList.add('dark')
  } catch {
    /* sem armazenamento: segue o padrão claro */
  }
})()
;(function () {
  // Apps do computador (Chat e Cotação): o manifesto certo já na leitura da página, antes do React. Trocado só depois,
  // o navegador já tinha lido o do app principal (escopo "/") e mostrava "Abrir no app" em vez de instalar o novo.
  try {
    var p = location.pathname
    var href = p.indexOf('/cotacao-app') === 0 ? '/api/app/manifest-cotacao.webmanifest' : p.indexOf('/chat-app') === 0 ? '/api/app/manifest-chat.webmanifest' : null
    var link = href && document.querySelector('link[rel="manifest"]')
    if (link) link.setAttribute('href', href)
  } catch {
    /* segue com o manifesto padrão */
  }
})()
