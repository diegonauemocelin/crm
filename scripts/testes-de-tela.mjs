// Testes automáticos de tela: entra no CRM pelo navegador (Playwright/Chromium) e abre as telas críticas, conferindo
// que cada uma mostra o título, não cai na tela de erro, não tem erro de JavaScript nem erro no console (fora da lista
// permitida) e não recebe resposta 5xx da API. Rode antes de cada versão. Detalhes em docs/TESTES-DE-TELA.md.
//
//   E2E_EMAIL=admin@exemplo.com E2E_PASSWORD=... npm run testes:tela
//
// Variáveis: E2E_WEB (padrão http://localhost:5173), E2E_EMAIL, E2E_PASSWORD, E2E_OUT (capturas das telas que
// falharam; padrão ./testes-de-tela-falhas), E2E_TELAS (opcional: "chat,compras" abre só essas).

import { execSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { consolePermitido, filtrarTelas, nomeDoArquivo, resumo, TELAS, textoDeErro, tituloConfere } from './testes-de-tela-regras.mjs'

const WEB = (process.env.E2E_WEB || 'http://localhost:5173').replace(/\/$/, '')
const EMAIL = process.env.E2E_EMAIL
const SENHA = process.env.E2E_PASSWORD
const OUT = path.resolve(process.env.E2E_OUT || 'testes-de-tela-falhas')
const ESPERA_TITULO = 20_000

if (!EMAIL || !SENHA) {
  console.error('Defina E2E_EMAIL e E2E_PASSWORD (um usuário administrador, para ver todas as telas).')
  process.exit(2)
}

// O Playwright não é dependência do projeto: procura perto do script (node_modules do projeto e NODE_PATH) e, se não
// achar, no node_modules global do npm (npm i -g playwright).
function carregarPlaywright() {
  try {
    return createRequire(import.meta.url)('playwright')
  } catch {
    /* tenta o global */
  }
  try {
    const global = execSync('npm root -g', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
    if (global) return createRequire(path.join(global, 'noop.js'))(path.join(global, 'playwright'))
  } catch {
    /* não achou */
  }
  return null
}
const playwright = carregarPlaywright()
if (!playwright) {
  console.error('Playwright não encontrado (nem no projeto nem no npm global). Instale com "npm i -g playwright" e "npx playwright install chromium".')
  process.exit(2)
}
const { chromium } = playwright

const browser = await chromium.launch()
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo' })
// Sem o desvio de entrada do visual Por sistema (que leva da tela inicial para o último sistema usado).
await context.addInitScript(() => {
  try {
    sessionStorage.setItem('crm-sistema-entrada', '1')
  } catch {
    /* sem armazenamento: segue */
  }
})
const page = await context.newPage()

// Problemas da tela atual: zerados a cada tela.
let problemas = []
let permitidos = []
page.on('pageerror', (e) => problemas.push(`erro de JavaScript: ${e.message.split('\n')[0]}`))
page.on('console', (m) => {
  if (m.type() !== 'error') return
  const texto = m.text()
  const motivo = consolePermitido(texto)
  if (motivo) permitidos.push(motivo)
  else problemas.push(`console: ${texto.split('\n')[0].slice(0, 200)}`)
})
// Respostas 4xx da API não reprovam (integração não configurada, por exemplo), mas aparecem no relatório.
let respostas4xx = []
page.on('response', (r) => {
  const { pathname } = new URL(r.url())
  if (!pathname.startsWith('/api/')) return
  if (r.status() >= 500) problemas.push(`API ${r.status()} em ${pathname}`)
  else if (r.status() >= 400) respostas4xx.push(`${r.status()} ${pathname}`)
})

/** Fecha o aviso de novidades da versão ("Entendi"), se abrir. */
async function fecharNovidades() {
  const botao = page.getByRole('button', { name: 'Entendi', exact: true })
  if (await botao.isVisible({ timeout: 1500 }).catch(() => false)) {
    await botao.click()
    await botao.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {})
  }
}

async function entrar() {
  await page.goto(`${WEB}/login`)
  await page.locator('#email').fill(EMAIL)
  await page.locator('#password').fill(SENHA)
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  try {
    await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 20_000 })
  } catch {
    // Mensagem do formulário (FormError). "Origem da requisição não permitida": o APP_URL da API não é o E2E_WEB.
    const erro = (await page.locator('form [role="alert"]').first().innerText({ timeout: 1000 }).catch(() => '')).trim()
    throw new Error(`não entrou no sistema${erro ? `: ${erro}` : ' (confira e-mail, senha e se o usuário pede código de verificação)'}`)
  }
  await fecharNovidades()
}

async function abrir(tela) {
  problemas = []
  permitidos = []
  respostas4xx = []
  const inicio = Date.now()
  try {
    await page.goto(`${WEB}${tela.caminho}`)
    await fecharNovidades()
    const h1 = page.locator('main h1, h1[data-slot="page-title"]').first()
    await h1.waitFor({ state: 'visible', timeout: ESPERA_TITULO }).catch(() => {})
    const titulo = (await h1.innerText({ timeout: 1000 }).catch(() => '')).trim()
    if (!tituloConfere(tela.titulo, titulo)) problemas.push(`título esperado "${tela.titulo}", veio "${titulo || '(nenhum)'}"`)
    if (tela.url && !tela.url.test(page.url().slice(WEB.length))) problemas.push(`endereço final inesperado: ${page.url().slice(WEB.length)}`)
    if (tela.aba) {
      const aba = page.getByRole('tab', { name: tela.aba, exact: true })
      await aba.click({ timeout: 10_000 })
      if ((await aba.getAttribute('aria-selected')) !== 'true') problemas.push(`aba "${tela.aba}" não abriu`)
    }
    // Dá tempo para as buscas da tela terminarem (o chat mantém conexão aberta: não espera para sempre).
    await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {})
    await page.waitForTimeout(800)
    const erro = textoDeErro(await page.locator('body').innerText().catch(() => ''))
    if (erro) problemas.push(`tela mostra "${erro}"`)
  } catch (e) {
    problemas.push(`falha ao abrir: ${String(e?.message ?? e).split('\n')[0]}`)
  }
  const r = { nome: tela.nome, caminho: tela.caminho, ms: Date.now() - inicio, ok: problemas.length === 0, problemas: [...problemas] }
  if (!r.ok) {
    mkdirSync(OUT, { recursive: true })
    r.captura = path.join(OUT, nomeDoArquivo(tela.nome))
    await page.screenshot({ path: r.captura, fullPage: true }).catch(() => (r.captura = undefined))
  }
  const notas = [...new Set([...respostas4xx.map((x) => `API ${x}`), ...permitidos.filter((m) => !m.startsWith('resposta 4xx'))])]
  const avisos = notas.length ? ` (permitido: ${notas.join('; ')})` : ''
  console.log(`${r.ok ? 'OK    ' : 'FALHOU'} ${tela.nome}${r.ok ? '' : ` -> ${r.problemas.join(' | ')}`}${avisos}`)
  return r
}

let codigo = 0
try {
  console.log(`Testes de tela em ${WEB} (usuário ${EMAIL})\n`)
  await entrar()
  const resultados = []
  for (const tela of filtrarTelas(TELAS, process.env.E2E_TELAS)) resultados.push(await abrir(tela))
  console.log(`\n${resumo(resultados)}`)
  const capturas = resultados.filter((r) => r.captura)
  if (capturas.length) console.log(`\nCapturas das telas com problema em ${OUT}:\n${capturas.map((r) => `  ${r.captura}`).join('\n')}`)
  if (resultados.some((r) => !r.ok)) codigo = 1
} catch (e) {
  console.error(`\nFALHOU: ${String(e?.message ?? e)}`)
  mkdirSync(OUT, { recursive: true })
  await page.screenshot({ path: path.join(OUT, 'login.png'), fullPage: true }).catch(() => {})
  codigo = 1
} finally {
  await browser.close()
}
process.exit(codigo)
