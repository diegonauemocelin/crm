# Testes automáticos de tela

`scripts/testes-de-tela.mjs` entra no CRM por um navegador de verdade (Chromium, pelo Playwright) e abre as telas
críticas uma a uma. Rode antes de cada versão (11h e 17h), depois dos testes do vitest e dos tipos.

## O que confere em cada tela

1. O título da tela (h1) aparece e é o esperado.
2. A tela não mostra texto de erro:
   - "Não foi possível abrir esta tela" (tela de erro do roteador, `RouteError` em `apps/web/src/App.tsx`);
   - "Não foi possível carregar", "O sistema está fora do ar por alguns instantes", "Sem permissão para ver isto"
     (`ErrorState` em `apps/web/src/components/page.tsx`, falha ao buscar os dados);
   - "Acesso não liberado" (`RequirePermission`: o usuário do teste precisa ser administrador);
   - "Página não encontrada" (o endereço mudou e a lista de telas precisa ser atualizada).
3. Nenhum erro de JavaScript não tratado na página.
4. Nenhum erro no console do navegador, fora da lista permitida abaixo.
5. Nenhuma resposta 5xx da API (`/api/...`).

Quando uma tela falha, o script salva uma captura de tela inteira em `E2E_OUT` (padrão `./testes-de-tela-falhas`,
fora do Git) e o processo termina com código 1. No fim sai uma tabela com o resultado, o tempo e os problemas de cada tela.

## Telas abertas

A lista fica em `scripts/testes-de-tela-regras.mjs` (`TELAS`), com os endereços de `apps/web/src/App.tsx` e
`apps/web/src/lib/navigation.tsx`:

| Tela | Endereço |
| --- | --- |
| Início (Minha fila) | `/` |
| Pré-Vendas | `/pre-vendas` |
| Perdas do mês | `/pre-vendas/perdas` |
| Recompra (loja) | `/pos-vendas/recompra-loja` |
| Chat WhatsApp | `/chat` |
| Captura | `/captura` |
| Email marketing | `/email-marketing` |
| Postagens | `/postagens` |
| Grupos do WhatsApp | `/marketing/grupos-whatsapp` |
| Compras | `/compras` |
| Compras › Avisos | `/compras`, aba "Avisos (ruptura e perdas)" |
| Funil e atribuição | `/marketing/funil` |
| Assistente ML › Configurações | `/marketplaces/assistente/configuracoes` (vira `/configuracoes?secao=assistente-ml`) |
| Configurações | `/configuracoes` |

Tela nova importante: acrescente em `TELAS` (nome, caminho e título) e rode `npx vitest run --root apps/api`
(`apps/api/test/testes-de-tela.spec.ts` confere a lista e as regras).

## Erros do console permitidos

Qualquer erro do console reprova a tela, menos estes (lista `CONSOLE_PERMITIDO`):

| Erro | Por quê |
| --- | --- |
| `Failed to load resource: ... status of 4xx` | O navegador registra toda resposta 4xx como erro. A API responde 4xx de propósito quando uma integração não está configurada (comum no banco local), e a tela de entrar consulta `/api/auth/me` antes do login (401). As respostas 4xx da API aparecem na linha da tela como "permitido: API 4xx ..." para conferência. **5xx continua reprovando.** |
| `React Router Future Flag Warning` | Aviso de opção futura do React Router; não quebra nada. |
| `[vite]` / WebSocket `ws://` | Recarregamento automático do Vite no modo de desenvolvimento. |

## Como rodar

Precisa do Playwright instalado na máquina (não é dependência do projeto):

```bash
npm i -g playwright
npx playwright install chromium
```

Com o banco, a API e o web no ar (ver "Estrutura e comandos" no CLAUDE.md):

```bash
E2E_EMAIL=admin@exemplo.com E2E_PASSWORD='senha' npm run testes:tela
```

No PowerShell (um comando por linha):

```powershell
$env:E2E_EMAIL = "admin@exemplo.com"
$env:E2E_PASSWORD = "senha"
npm run testes:tela
```

Variáveis:

| Variável | Padrão | Para quê |
| --- | --- | --- |
| `E2E_WEB` | `http://localhost:5173` | Endereço do web (o mesmo do `APP_URL` da API, senão o login recusa: "Origem da requisição não permitida"). |
| `E2E_EMAIL`, `E2E_PASSWORD` | — | Usuário administrador sem código de verificação (2FA), para ver todas as telas. |
| `E2E_OUT` | `./testes-de-tela-falhas` | Pasta das capturas das telas que falharam. |
| `E2E_TELAS` | todas | Só algumas telas, por nome ou caminho: `E2E_TELAS="chat,compras"`. |

O script só lê: não cria, altera nem envia nada (só abre telas e uma aba). Pode rodar contra a produção com um
usuário administrador, mas o lugar dele é o ambiente local antes de publicar.

### Em outra porta

Para rodar com a API e o web em outras portas (ex.: 3103 e 5203) sem mexer no `vite.config.ts`, use uma configuração
temporária fora do repositório que importa a do projeto e troca a porta e o destino do `/api`:

```js
// /tmp/vite.e2e.config.mjs
import base from '/caminho/do/crm/apps/web/vite.config.ts'
export default { ...base, root: '/caminho/do/crm/apps/web', server: { ...base.server, port: 5203, strictPort: true, proxy: { '/api': 'http://127.0.0.1:3103' } } }
```

```bash
PORT=3103 APP_URL=http://localhost:5203 node apps/api/dist/main.js   # com DATABASE_URL e as demais variáveis da API
cd apps/web && npx vite --config /tmp/vite.e2e.config.mjs
E2E_WEB=http://localhost:5203 E2E_EMAIL=... E2E_PASSWORD=... npm run testes:tela
```
