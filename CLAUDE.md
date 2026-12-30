# CRM Usaparts

CRM da Usaparts (vendido como SG Multiconecta): atendimento WhatsApp, pré e pós-venda, leads, marketing, e-mail,
marketplaces (Mercado Livre e Assistente ML), integrações Magazord, Google Ads e Meta. Usuário e textos em português do Brasil.

O trabalho é feito em mais de um PC e em sessões diferentes: antes de começar, `git fetch` + `git status -sb` e
`git pull --ff-only` quando estiver limpo. Tudo que vale está no GitHub (diegonauemocelin/crm); nada depende deste ou
daquele computador.

## Estrutura e comandos

- Monorepo npm: `apps/api` (NestJS, Prisma 7 + Postgres, testes vitest em `apps/api/test`) e `apps/web` (React, React Query, shadcn).
- Instalar: `npm install`; depois `cd apps/api && npx prisma generate`.
- Testes: `npx vitest run --root apps/api`. Tipos: `cd apps/api && npx tsc --noEmit -p tsconfig.json` e `cd apps/web && npx tsc --noEmit -p tsconfig.app.json`.
- Banco local: `node scripts/dev-db.mjs` (Postgres embutido, porta 54329, banco `crm_f4`). `.claude/launch.json` tem "api" (porta 3000; roda `node dist/main.js`, então faça `npm run build -w @crm/api` antes) e "web" (porta 5173).
- Login local: `apps/api/storage/dev-admin.json` (não vai para o Git; em outro PC crie um admin novo no banco local).
- Testes de tela (antes de cada versão): `E2E_EMAIL=... E2E_PASSWORD=... npm run testes:tela` (Playwright global; abre as telas críticas e reprova erro de tela, de JavaScript, do console ou 5xx). Ver `docs/TESTES-DE-TELA.md`.
- Migrações: pasta nova em `apps/api/prisma/migrations/<AAAAMMDDhhmmss>_<nome>/migration.sql` + campo no `schema.prisma`.
- Em edições de código com `\n`, `\b`, `\d` ou crases, use o editor, não heredoc/`node -e` no shell (já quebrou arquivos).

## Entrega (toda mudança que vai para o usuário)

Duas versões por dia, às **11h** e às **17h** (decisão de 05/11/2026; antes era uma só, às 17h). Entre uma e outra,
cada pedido pronto (testado) vai em commits `dia: <resumo>` num branch `dia/AAAA-MM-DD`, com push (para não depender
do PC), sem publicar. Às 11h junta o que ficou pronto desde a versão anterior numa versão só, e às 17h o que ficou
pronto depois das 11h (passos abaixo, no main, uma entrada no releases.json com todas as mudanças); depois de cada uma,
leva ao SaaS. Se o usuário pedir antes ("publica agora"), publica na hora.

Os fretes (branch `claude/tender-brown-6n5q8f`) entraram na v2.0.0 junto com o visual Por sistema (03/11/2026).

1. Entrada nova no topo de `releases.json` (tipos: `novo`, `melhoria`, `correcao`, `seguranca`, `infra`; texto simples, para quem usa o sistema).
2. Versão nos 3 `package.json` (raiz, `apps/api`, `apps/web`) e no `package-lock.json` (as entradas dos 3 pacotes). Numeração (decisão de 28/10/2026, para o número não crescer): depois da v0.104.1 a próxima entrega é a **v1.0.0**, e cada entrega seguinte soma 1 no último número (v1.0.1, v1.0.2...), novidade ou correção.
   A versão que trouxer o módulo de fretes é a **v2.0.0** (decisão de 30/10/2026), e as seguintes somam 1 no último
   número (v2.0.1, v2.0.2...).
   Em 10/11/2026 o usuário pediu a **v3.0.0** (depois da v2.0.56); as seguintes somam 1 no último número
   (v3.0.1, v3.0.2...).
   Em 01/12/2026 o usuário pediu a **v3.1.0** como a próxima (depois da v3.0.100); as seguintes somam 1 no último
   número (v3.1.1, v3.1.2...).
   O SaaS tem numeração própria: depois da 1.0.191, a próxima é a **2.0.0** (decisão de 01/12/2026) e as seguintes
   somam 1 no último número (2.0.1, 2.0.2...).
3. `node scripts/check-release.mjs`.
4. Commit `vX.Y.Z: <resumo em português>`, tag `vX.Y.Z` no próprio commit, `git push origin main --tags`.
   Commits que não são versão: `docs:`, `deps:`, `deploy:`. Detalhes em `docs/RELEASES.md`.
5. Na VPS o usuário roda `cd /opt/usaparts-crm && sudo bash deploy/deploy.sh` (ver `docs/DEPLOY.md`).

## Replicar no SG Multiconecta (SaaS)

Toda versão entregue aqui (novidades, correções, tudo) também vai para o CRM da SG Multiconecta: repositório
`diegonauemocelin/saascrm` (pasta `APP IA/Saas SG`), que nasceu de uma cópia deste na 0.97.0 e é **multiempresa**.
Depois de publicar a vX.Y.Z aqui, leve a mudança para lá como a próxima versão de lá (2.0.N), adaptada: empresa pelo endereço
(`requireFromHost`, nunca `defaultId()` em rota pública), permissões filtradas pelo plano, textos genéricos (sem o ramo
da Usaparts). Siga o CLAUDE.md e o docs/HISTORICO.md de lá. O pedido do usuário já vale como permissão para enviar.
Coisas só da Usaparts (dados, scripts da VPS dela, importação do painel antigo) não vão.

## Decisões do usuário (não desfazer sem ele pedir)

- Chat sem botão de ligar pelo WhatsApp (foi retirado a pedido).
- Números de WhatsApp não se misturam: transferir e adicionar participantes só para quem está ligado ao mesmo número
  (usuário do número, vendedor do número ou setor que escolheu o número).
- "Veio do Google Ads" só quando o lead clicou num anúncio antes do contato. Origem da pré-venda ou contato direto
  (inclusive WhatsApp) não marca. As origens de Configurações › Google Ads servem só para o envio de conversões.
- Cupom do e-mail de carrinho abandonado é um código só, criado à mão na Magazord e digitado no e-mail. O CRM não cria cupons.
- SEO do e-commerce nunca envia nem altera o Subtítulo (tituloComplemento) da Magazord. Única leitura (30/12/2026):
  a Descrição em blocos lê o Subtítulo só para preencher o cartão de Part Number.
- SEO automático (30/12/2026): envia só Meta-Description e Descrição resumida (palavras de busca só se marcar);
  nunca títulos, URL nem a descrição completa (essa é da Descrição em blocos). Conferências diárias reenviam o que o
  Tcar sobrescrever (SEO: ligado por padrão; Descrição em blocos: regravar sozinho desligado por padrão).
- Tempo de espera do WhatsApp: resposta de verdade para; frase de espera ("vou verificar e lhe retorno") e figurinha não param.
- Envios automáticos pelo WhatsApp em lote (ex.: resumo semanal do vendedor) com intervalo aleatório entre mensagens (padrão 2–10 min), para não parecer spam.
- Resumo semanal do vendedor fica em Marketing › Relatórios e alertas (ciclo sexta a quinta, envio na sexta).
- Excluir usuário é exclusão lógica (`users.deletedAt`): some das listas e de números, setores e conversas, mas o nome fica no histórico.
- App no celular (PWA, /app, apps/web/src/pages/app): chat com layout do WhatsApp, painéis por permissão e conta; notificações Web Push (apps/api/src/app-movel). Horário de acesso por perfil (roles.loginHours), Administrador sem limite.
- Integrações de anúncios (Google, Meta, TikTok) são só leitura: o CRM não altera as contas de anúncio. Única exceção
  (22/12/2026): o CRM troca, uma vez por dia, as pessoas de UM público personalizado da Meta (lista de clientes) pela
  Base de leads (`apps/api/src/marketing/publico-meta.ts`); campanhas, conjuntos, anúncios e orçamentos nunca. Vale também no SaaS.
- IA paga (Claude) na leitura do orçamento da cotação: sempre o modelo mais barato (Haiku), decisão de 30/11/2026.
- Visual único na Usaparts (22/12/2026): só o **Por sistema com as telas novas** (Minha fila, Pré-Vendas em quadro, chat com
  painel do cliente). Moderno, Clássico, as telas de sempre e a escolha de modelo (Configurações › Aparência e Meu perfil)
  saíram; a API devolve sempre layout SISTEMAS e telas NOVO. **Não levar essa retirada ao SaaS**: lá ficam todos os modelos.
- DHL (22/12/2026): o CRM não cota pela DHL Express Commerce/Starshipit do Shopify. A DHL no CRM terá uma cotação
  própria, a definir com o usuário; o checkout internacional do Shopify segue com o app da DHL lá.
- O BI antigo foi descartado (só o painel de Mercado Livre Ads ficou, em Marketplaces). O painel.usaparts virou o
  Assistente ML (`apps/api/src/assistente`); a VPS só deve ter o CRM (`deploy/enxugar-servidor.sh`).

## Pendências conhecidas

- Edição de mensagem criptografada no chat às vezes não abre ("a chave da mensagem original não abriu"); falta o log da VPS para achar a causa.
- VPS: `deploy/enxugar-servidor.sh apagar` ainda não foi rodado (o `desligar` já foi).
- VPS atual (vps70600): vai receber o sistema **importacao** (repositório `Usaparts/imp`, `importacao.usaparts.com.br`,
  pasta `/opt/importacao`, preparado com `deploy/novo-sistema.sh`), separado do CRM. Instalado em 03/11/2026: branch
  `sistema-v1`, projeto Docker `usaparts_imp`, porta `127.0.0.1:8280` (`APP_PORTA` no `.env` de lá), chave de leitura
  `/root/.ssh/importacao_deploy` (deploy key do repositório). Depois o CRM migra para outra VPS
  (decisão de 03/11/2026); o importacao fica nesta.
- **O CRM está na vps73010.publiccloud.com.br (201.76.41.87)** desde 03/11/2026 (migrado com `deploy/migrar.sh`; v1.0.5
  instalada lá). Deploy, WhatsApp e backups do CRM são nela. A vps70600 (201.76.43.98) ficou com o CRM parado (`.env`
  renomeado para `.env.migrado`, backups antigos em `/opt/usaparts-crm/backups`) e com o sistema importacao.

## Projeto separado

O Motion Studio (vídeos e posts da SG Multiconecta) não fica aqui: é outro repositório/pasta (`APP IA/Motion Studio`),
publicado em https://claude.ai/artifact/SNnetMQZYDygeAYmPbJa97.
