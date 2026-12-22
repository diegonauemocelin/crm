/**
 * Trilha de conhecimento: para cada tela, para que serve e o passo a passo ("o que fazer e como fazer").
 * Cada módulo segue a permissão do perfil (só aparece o que a pessoa usa). O progresso fica no servidor por usuário.
 * Ao mudar uma tela, atualize aqui a lição correspondente (o id da lição não deve mudar: guarda o progresso).
 */

/** Imagem (print da tela) ou vídeo curto que mostra a tela funcionando (arquivos em public/trilha). */
export interface Media {
  src: string
  alt: string
  kind?: 'imagem' | 'video'
}

export interface Lesson {
  id: string
  title: string
  steps: string[]
  tip?: string
  /** Mostra este passo a passo acontecendo (vídeo curto ou print). */
  media?: Media
}

export interface TrailModule {
  key: string
  title: string
  /** Permissão necessária (módulo do perfil). Sem módulo: todos veem. */
  module?: string
  /** Aparece se a pessoa pode ver qualquer um destes módulos (tela que junta várias áreas). */
  anyOf?: string[]
  /** Telas em que a ajuda "?" mostra este módulo (começo do endereço). */
  routes: string[]
  /** Para que serve, em uma frase. */
  purpose: string
  /** Como a tela funciona, em poucas linhas (o "porquê" antes do passo a passo). */
  howItWorks?: string
  /** Print da tela principal do módulo. */
  media?: Media
  lessons: Lesson[]
}

export const TRAIL: TrailModule[] = [
  {
    key: 'primeiros-passos',
    title: 'Primeiros passos',
    routes: ['/meu-perfil', '/atualizacoes', '/trilha', '/sistemas'],
    purpose: 'Deixar sua conta segura e o sistema do seu jeito.',
    howItWorks: 'Cada pessoa entra com o próprio e-mail e senha (e, se o perfil exigir, um código do celular). O menu mostra só as telas que o seu perfil de acesso libera. Em qualquer tela, o botão “?” no topo abre a ajuda daquela tela, e esta Trilha guarda o que você já aprendeu.',
    media: { src: '/trilha/primeiros-passos.jpg', alt: 'Tela Meu perfil' },
    lessons: [
      {
        id: 'perfil.seguranca',
        title: 'Proteger a sua conta',
        steps: [
          'Clique no seu nome (canto de baixo do menu) e abra Meu perfil.',
          'Ative a verificação em 2 fatores e leia o QR Code com o aplicativo autenticador do celular.',
          'Guarde os códigos de recuperação num lugar seguro (fora do computador do trabalho).',
          'Em Aparelhos conectados, desconecte os que você não reconhece.',
        ],
        tip: 'Nunca passe senha ou código por WhatsApp ou e-mail: o sistema nunca pede isso.',
      },
      {
        id: 'perfil.preferencias',
        title: 'Seu nome, foto e tema',
        steps: [
          'Em Meu perfil, ajuste seu nome e a foto.',
          'Escolha o tema: claro, escuro ou o mesmo do sistema do aparelho.',
          'Depois do login você escolhe onde vai trabalhar (Atendimento e Vendas, Marketing, Logística e Fretes...) e o menu mostra só as telas dele. Para trocar, use o botão do sistema no topo do menu; marque Entrar direto no último sistema usado para pular a escolha.',
          'Se você usa o chat, defina como seu nome aparece nas mensagens do WhatsApp (ex.: Diego - Vendas).',
        ],
      },
      {
        id: 'sistema.busca',
        title: 'Achar qualquer tela rápido',
        steps: [
          'Aperte Ctrl + K (ou clique em Buscar no topo).',
          'Digite parte do nome da tela (ex.: “carrinhos”) e aperte Enter.',
          'Em Sistema → Atualizações você vê o que mudou em cada versão.',
        ],
      },
      {
        id: 'sistema.ajuda',
        title: 'Ajuda da tela e avisos',
        steps: [
          'Clique no “?” do topo: abre o passo a passo da tela em que você está.',
          'O sino mostra os avisos: pré-vendas paradas, prazos vencidos e respostas às suas sugestões.',
          'Os avisos vermelhos no canto (ex.: “clientes sem resposta no WhatsApp”) têm o botão para ir direto ao que precisa.',
        ],
      },
    ],
  },
  {
    key: 'inicio',
    title: 'Início e Minha fila',
    module: 'dashboard',
    routes: ['/'],
    purpose: 'A sua fila de trabalho: o que está esperando você agora.',
    howItWorks: 'O Início é a Minha fila: as conversas esperando você, as pré-vendas para chamar e os leads novos, na ordem de prioridade. Os números do dia ficam em Painéis.',
    lessons: [
      {
        id: 'inicio.fila',
        title: 'Trabalhar pela Minha fila',
        steps: [
          'Comece pelo topo: conversas esperando resposta há mais tempo e pré-vendas com prazo vencido.',
          'Clique no item para abrir a conversa ou a ficha, resolva e volte: a fila se atualiza sozinha.',
        ],
      },
    ],
  },
  {
    key: 'pre-vendas',
    title: 'Pré-Vendas',
    module: 'pre_vendas',
    routes: ['/pre-vendas'],
    purpose: 'Registrar e acompanhar cada contato de cliente até a venda (ou o motivo da perda).',
    howItWorks: 'Cada contato de cliente vira um atendimento de pré-venda: quem chamou, de onde veio (origem, Google Ads), o que procura e para qual vendedor foi repassado. O sistema cobra os prazos (retorno do vendedor e “chamar o cliente até”), e quando a venda fecha (Sim ou Não) o cliente vai sozinho para o Pós-Vendas.',
    media: { src: '/trilha/pre-vendas.jpg', alt: 'Lista de Pré-Vendas' },
    lessons: [
      {
        id: 'prevenda.registrar',
        title: 'Registrar um atendimento',
        steps: [
          'Abra Atendimento e Vendas → Pré-Vendas e clique em Novo atendimento.',
          'Preencha nome, telefone, origem do lead, marca da máquina e tipo de peça.',
          'Escolha a unidade e o vendedor e salve.',
          'Contatos que chegam por formulário, botão de WhatsApp ou chat já entram sozinhos: confira e complete.',
        ],
        tip: 'Telefone com DDD: o sistema usa para achar o lead e abrir a conversa no WhatsApp.',
        media: { src: '/trilha/pre-vendas-registrar.webm', alt: 'Registrando um atendimento de pré-venda', kind: 'video' },
      },
      {
        id: 'prevenda.acompanhar',
        title: 'Acompanhar até fechar',
        steps: [
          'Marque “Repassou ao vendedor” quando passar o contato e, em “Vendedor retornou?”, escolha Sim, Não ou Pendente (a opção escolhida fica destacada com ✓).',
          'Em “Venda realizada?”, marque Sim (com o valor da venda e a nota fiscal) ou Não (com o motivo da venda perdida).',
          'Use as observações para registrar o que foi conversado.',
          'Filtre a lista por período, situação, vendedor ou Google Ads para ver o que está parado.',
        ],
        tip: 'Se os botões não mudam ao clicar e aparece “Só leitura”, o seu perfil não pode editar pré-vendas: peça ao administrador.',
      },
      {
        id: 'prevenda.prazo',
        title: 'Prazo para chamar o cliente',
        steps: [
          'Em negociação, a ficha mostra “Chamar o cliente até”: o prazo é calculado sozinho ao repassar (pode mudar a data).',
          'Ligou ou falou com o cliente? Clique em Chamei o cliente: o prazo recomeça. Responder pelo chat do CRM também conta.',
          'Passou do prazo, vira aviso no sino para quem atende.',
        ],
      },
      {
        id: 'prevenda.quadro',
        title: 'Quadro e resumo do dia',
        steps: [
          'Na aba Quadro, os atendimentos ficam em colunas por fase: arraste o cartão para mudar de fase.',
          'Em Resumo do dia, veja os clientes repassados hoje a cada vendedor, com os telefones prontos para copiar.',
          'Se estiver ligado em Configurações, cada vendedor recebe esse resumo no WhatsApp no fim do dia.',
        ],
      },
      {
        id: 'prevenda.dashboard',
        title: 'Ver o resultado',
        steps: [
          'Na aba Dashboard: atendimentos, taxa de conversão, valor vendido e motivos de perda.',
          'O quadro “Google Ads × fora do Ads” compara leads, retorno do vendedor e vendas de quem veio do anúncio com o resto.',
          'Compare vendedores e origens para saber de onde vêm as melhores vendas.',
          'Exportar baixa a planilha com os filtros aplicados (se o seu perfil permitir).',
        ],
      },
    ],
  },
  {
    key: 'monitoramento',
    title: 'Monitoramento',
    routes: ['/administracao/monitoramento'],
    purpose: 'Ver se o servidor e os sistemas estão funcionando: CPU, memória, disco, banco de dados, serviço de WhatsApp, backup diário e cada número de WhatsApp. Só o Administrador vê.',
    howItWorks: 'Uma leitura por minuto do servidor e do uso do sistema, guardada por 7 dias, em gráficos. Os pontos com problema aparecem em vermelho e os de atenção em amarelo. Número de WhatsApp que desconecta ou para de receber manda aviso no celular dos administradores.',
    lessons: [
      {
        id: 'monitoramento.ler',
        title: 'Ler o painel',
        steps: [
          'Abra Administração → Monitoramento.',
          'O aviso do topo diz se está tudo normal; o quadro Sistemas mostra o que pede atenção e o motivo.',
          'Escolha o período dos gráficos (de 1 hora a 7 dias) para ver o uso do servidor, os pedidos e a velocidade.',
          'Na tabela de números, veja quando cada um recebeu a última mensagem; número sem receber pede um QR Code novo.',
        ],
      },
    ],
  },
  {
    key: 'marketplaces-canais',
    title: 'Shopee, Amazon e TikTok Shop',
    module: 'mkt_shopee',
    routes: ['/marketplaces/shopee', '/marketplaces/amazon', '/marketplaces/tiktok-shop'],
    purpose: 'Ver os anúncios de cada marketplace com custo, comissão, frete, imposto e margem, saber o preço que deixa o mesmo lucro da venda por fora e alterar o preço direto na loja.',
    howItWorks: 'Cada marketplace fica no seu submenu em Marketplaces. A empresa cria o aplicativo de desenvolvedor na plataforma (Shopee Open Platform, Amazon Seller Central, TikTok Shop Partner Center), cola as chaves no CRM e conecta a loja. Custo, imposto e lucro do produto vêm de Mercado Livre › Preços e promoções; a comissão, a taxa fixa e o frete são os do contrato de cada marketplace.',
    lessons: [
      {
        id: 'canais.conectar',
        title: 'Conectar a loja',
        steps: [
          'Abra Marketplaces → Shopee (ou Amazon, ou TikTok Shop) → Anúncios e preços.',
          'Crie o aplicativo da empresa no portal de desenvolvedor da plataforma e cadastre lá o endereço de retorno que aparece na tela.',
          'Cole as chaves do aplicativo e clique em Salvar chaves; depois em Conectar e autorize na plataforma.',
          'Informe a comissão, a taxa fixa e o frete do seu contrato e clique em Ler anúncios.',
        ],
      },
      {
        id: 'canais.precos',
        title: 'Ajustar os preços',
        steps: [
          'Na lista de anúncios, confira a margem de cada um e o preço sugerido (o que deixa o mesmo lucro da venda por fora).',
          'Clique no preço sugerido para usá-lo, ou digite o novo preço.',
          'Clique em Enviar preços e confirme: o preço muda na loja e fica no histórico.',
        ],
      },
    ],
  },
  {
    key: 'busca-de-leads',
    title: 'Busca de leads',
    module: 'prospeccao',
    routes: ['/atendimento/busca-de-leads'],
    purpose: 'Encontrar empresas do seu segmento na região (cidade ou raio em km), com telefone, WhatsApp e e-mail comerciais conferidos, para a pré-venda abordar.',
    howItWorks: 'A busca junta o mapa aberto (OpenStreetMap), a pesquisa na web da IA escolhida na configuração (Claude ou Gemini no plano gratuito) e o cadastro público do CNPJ. Cada contato é conferido: e-mail com domínio que recebe e-mail, telefone com DDD válido e, quando você pedir, se o celular tem WhatsApp. Quem já é lead ou foi marcado como "não contatar" não aparece. Só dados públicos de empresas (LGPD).',
    lessons: [
      {
        id: 'prospeccao.buscar',
        title: 'Fazer uma busca',
        steps: [
          'Abra Atendimento e Vendas → Busca de leads.',
          'Informe a cidade/UF ou o CEP, o raio em km, o segmento e as palavras-chave (e o perfil ideal, se quiser). Clique em Buscar empresas.',
          'Em 1 a 4 minutos aparece a lista com a nota de cada empresa e o motivo. Use Conferir WhatsApp para saber quais celulares têm WhatsApp.',
          'Clique em Virar lead para mandar a empresa para a base (origem Prospecção), Descartar ou Não contatar.',
        ],
        tip: 'Na Configuração (gestor) escolha a IA: Claude (mais completo, usa o crédito da Anthropic) ou Gemini (plano gratuito do Google, com limite diário), e o limite de buscas por dia.',
      },
    ],
  },
  {
    key: 'perdas-ia',
    title: 'Análise das perdas (IA)',
    module: 'mi_relatorios',
    routes: ['/atendimento/perdas-ia'],
    purpose: 'Entender por que as vendas da pré-venda foram perdidas e decidir o que mudar (estoque, preço, prazo, atendimento).',
    howItWorks: 'O Claude lê o motivo e as observações das pré-vendas perdidas no período e aponta as causas, os códigos e as peças pedidos, o que foi respondido ao cliente e as decisões sugeridas, com o cliente e o vendedor de cada perda. Usa a chave da Anthropic cadastrada na própria tela (só para isto; o resto do CRM continua no Gemini gratuito). Para a IA vão só códigos no lugar dos nomes.',
    lessons: [
      {
        id: 'perdasia.gerar',
        title: 'Gerar a análise',
        steps: [
          'Abra Atendimento e Vendas → Análise das perdas (IA). Na primeira vez, cole a chave da Anthropic (Claude Console › Chaves › Criar chave) e salve.',
          'Escolha o período (de/até) e clique em Gerar análise. Leva alguns minutos; a tela atualiza sozinha.',
          'Leia o resumo e as decisões sugeridas e confira a lista perda por perda (busque por cliente, código ou peça). Use Imprimir para salvar em PDF.',
          'Para receber toda semana no WhatsApp dos gestores, marque “Análise das perdas com IA” no Resumo do vendedor (Marketing › Relatórios e alertas).',
        ],
      },
    ],
  },
  {
    key: 'qualidade-atendimento',
    title: 'Qualidade do atendimento',
    module: 'monitoramento',
    routes: ['/atendimento/qualidade'],
    purpose: 'Achar vendas perdidas por atendimento: vendedor que diz que não tem a peça sem oferecer alternativa, responde seco ou não tenta vender.',
    howItWorks: 'A cada 2 minutos o CRM lê o que os vendedores escreveram no WhatsApp. As regras (grátis) marcam "não tenho / sem estoque / não trabalhamos" sem alternativa (similar, encomenda, previsão de chegada) e respostas secas. Conforme o modo escolhido, a IA (Claude Haiku, o mais barato) confirma ou descarta o que as regras marcaram, ou lê uma vez por dia as conversas do dia. A conversa fica com uma faixa vermelha ou amarela na lista e um aviso no chat, só para quem monitora. Antes de ir para a IA, o CRM tira telefone, e-mail, CPF e CNPJ do texto.',
    lessons: [
      {
        id: 'qualidade.usar',
        title: 'Escolher o formato e acompanhar',
        steps: [
          'Abra Atendimento e Vendas → Qualidade do atendimento.',
          'Escolha o formato: Só regras (grátis), Regras + IA nas marcadas, ou Regras + IA em todas do dia. Escolha os números monitorados (vazio = todos) e salve.',
          'Acompanhe a tabela por vendedor (número) e a lista de apontamentos. Abrir conversa leva ao chat em modo monitoramento.',
          'No chat, o aviso mostra o motivo e o trecho. Use Analisar com IA para a IA ler a conversa na hora, e Visto depois de conversar com o vendedor (a cor sai da lista).',
        ],
        tip: 'A cor de tempo de espera do cliente continua a mesma de antes; esta é a cor do conteúdo do atendimento. A IA usa a mesma chave da Anthropic do Assistente ML e o gasto do mês aparece na tela.',
      },
    ],
  },
  {
    key: 'pos-vendas',
    title: 'Pós-Vendas',
    module: 'pos_vendas',
    routes: ['/pos-vendas'],
    purpose: 'Acompanhar o cliente depois da compra: entrega, satisfação e nova venda.',
    howItWorks: 'Quando uma pré-venda fecha (vendeu ou não), o sistema cria o acompanhamento de pós-venda com prazo para o contato. Assim nenhum cliente fica sem retorno depois da compra, e o motivo de quem não comprou também é ouvido.',
    media: { src: '/trilha/pos-vendas.jpg', alt: 'Lista de Pós-Vendas' },
    lessons: [
      {
        id: 'posvenda.acompanhar',
        title: 'Fazer o acompanhamento',
        steps: [
          'Abra Atendimento e Vendas → Pós-Vendas: as vendas da Pré-Venda viram acompanhamentos.',
          'Abra cada um no prazo, faça o contato e registre a situação do pós-venda e a observação do contato.',
          'Os atrasados aparecem destacados: comece por eles.',
        ],
      },
    ],
  },
  {
    key: 'chat',
    title: 'Chat WhatsApp',
    module: 'chat',
    routes: ['/chat'],
    purpose: 'Atender os clientes pelo WhatsApp da empresa direto no CRM, com tudo no histórico do lead.',
    howItWorks: 'Os números de WhatsApp da empresa ficam conectados ao CRM: tudo o que chega e sai aparece aqui e no celular, igual ao WhatsApp Web. Cliente novo vira lead e pré-venda sozinho (conforme as regras), o robô de atendimento pode receber e direcionar, e cada conversa tem dono: as dos outros atendentes não se misturam com as suas.',
    media: { src: '/trilha/chat.jpg', alt: 'Chat WhatsApp com conversa aberta' },
    lessons: [
      {
        id: 'chat.responder',
        title: 'Responder uma conversa',
        steps: [
          'Abra Atendimento e Vendas → Chat WhatsApp e escolha a conversa (as não lidas ficam em negrito, com o número verde).',
          'Escreva e aperte Enter para enviar (Shift + Enter quebra a linha).',
          'Use o clipe para enviar foto ou arquivo e o microfone para gravar áudio.',
          'Passe o mouse na mensagem: Responder (cita a mensagem), reagir com emoji, encaminhar e, nas suas, Corrigir ou apagar.',
          'No botão de carinha, ao lado da caixa de texto: emojis e as suas figurinhas. Figurinha recebida: menu ⋮ → Salvar figurinha.',
          'O tempo de espera conta da última mensagem do cliente e para quando você responde. Se a resposta for uma promessa de retorno (“vou verificar e lhe retorno”, “só um momento”), o tempo continua até você retornar ou clicar em Já retornei. Figurinha não conta como resposta. Se o cliente escrever de novo, volta a contar.',
        ],
        tip: 'Você também pode responder pelo celular: a conversa aparece igual no CRM.',
        media: { src: '/trilha/chat-responder.webm', alt: 'Respondendo uma conversa no chat', kind: 'video' },
      },
      {
        id: 'chat.arquivos',
        title: 'Arquivos, imagens e respostas rápidas',
        steps: [
          'Arraste o arquivo do computador para a conversa (aparece “Solte para anexar”) ou cole uma imagem com Ctrl + V.',
          'Vão arquivos de até 64 MB; foto ou vídeo grande vai como documento, com o arquivo original.',
          'No raio (ou digitando / na caixa), escolha uma resposta rápida: o nome do cliente já vem preenchido e, se ela tiver arquivo (catálogo em PDF), ele vai junto.',
          'Áudio recebido: clique em Transcrever para ler o que foi dito.',
        ],
      },
      {
        id: 'chat.telefone',
        title: 'Telefone na mensagem, contato e menu de robô',
        steps: [
          'Telefone escrito na mensagem fica azul: clique e o CRM confere se tem WhatsApp e abre a conversa, sem salvar o contato no celular.',
          'Cartão de contato recebido tem o botão Conversar, que faz o mesmo.',
          'Mensagem de robô com opções (“1 Marketing, 2 CRM...”) mostra botões: clique na opção para responder como se tocasse no celular.',
          'Mensagem que é resposta a outra mostra a citação em cima; clique nela para ir até a mensagem original.',
        ],
      },
      {
        id: 'chat.organizar',
        title: 'Organizar: tipo de contato, etiquetas e arquivo',
        steps: [
          'Marque o tipo do contato (cliente, colega, fornecedor ou outro): só cliente vira lead e pré-venda.',
          'Use Etiquetas para separar as conversas (ex.: Orçamento, Urgente) e filtre a lista por elas.',
          'Arquive a conversa resolvida: se o cliente escrever de novo, ela volta para a lista.',
        ],
      },
      {
        id: 'chat.fila',
        title: 'Fila, robô e atendimento dividido',
        steps: [
          'Nos números com atendimento dividido, cliente novo aparece “Na fila” (ou passa antes pelo robô de atendimento, se houver um fluxo ligado).',
          'Clique em Assumir para a conversa ser sua (ou responda: ela vira sua sozinha). As respostas do cliente ao robô aparecem numa nota.',
          'Para passar para outra pessoa ou setor, escolha no campo do atendente, no topo da conversa. Ajudantes também podem responder.',
        ],
      },
      {
        id: 'chat.finalizar',
        title: 'Finalizar o atendimento',
        steps: [
          'Terminou de atender? Clique em Finalizar no topo da conversa.',
          'O sistema pode mandar a mensagem de encerramento (configurada em Regras e horário), tira a conversa de você e arquiva.',
          'Se o cliente chamar de novo, começa um atendimento novo (fila ou robô).',
          'Vários de uma vez: na lista de conversas, clique em Selecionar, marque as conversas (ou Todas da lista) e clique em Finalizar sem mensagem. Nenhuma mensagem é enviada aos contatos.',
        ],
      },
      {
        id: 'chat.iniciar',
        title: 'Iniciar conversa com um cliente',
        steps: [
          'Clique em Nova conversa, escolha o número da empresa e informe o telefone ou o nome (busca na agenda, nos vendedores e nos leads).',
          'O CRM confere se o número tem WhatsApp antes de abrir.',
          'Na ficha do lead ou em Leads para chamar, o botão WhatsApp abre a conversa no CRM.',
        ],
        tip: 'Evite mandar a mesma mensagem para muitos contatos seguidos: o WhatsApp bloqueia números que parecem disparo em massa.',
      },
      {
        id: 'chat.chamar',
        title: 'Leads para chamar',
        steps: [
          'Na aba Leads para chamar ficam os leads que converteram (formulário, loja, botão) e ainda não conversaram no WhatsApp.',
          'Filtre por Hoje, Ontem, últimos dias ou um período no calendário.',
          'A linha de cima mostra quando chegou o último lead por canal: data antiga num canal com movimento é sinal de que ele parou de mandar leads.',
          'Clique em Chamar no WhatsApp para abrir a conversa.',
        ],
      },
    ],
  },
  {
    key: 'agenda',
    title: 'Agenda de contatos',
    module: 'whatsapp',
    routes: ['/agenda'],
    purpose: 'Quem é cliente, colega, fornecedor ou outro em cada número de WhatsApp.',
    howItWorks: 'Cada número de WhatsApp tem a sua agenda: o tipo de cada contato define o que acontece quando ele chama (só cliente vira lead e pré-venda; colega e fornecedor ficam fora das vendas). A agenda “Todos os números” vale para os números sem agenda própria.',
    media: { src: '/trilha/agenda.jpg', alt: 'Agenda de contatos' },
    lessons: [
      {
        id: 'agenda.usar',
        title: 'Manter a agenda em dia',
        steps: [
          'Abra Atendimento e Vendas → Agenda de contatos e escolha o número (ou Todos os números).',
          'Busque o contato e mude o tipo: Cliente, Colega de trabalho, Fornecedor ou Outro.',
          'Importe a agenda do celular (arquivo .vcf ou planilha do Google Contatos) para não classificar um por um.',
          'Abrir conversa no chat leva direto ao WhatsApp do contato.',
        ],
      },
    ],
  },
  {
    key: 'monitoramento',
    title: 'Conversas da equipe',
    module: 'monitoramento',
    routes: ['/chat?monitorar=1'],
    purpose: 'Acompanhar a equipe lendo as conversas, sem marcar como lidas para o vendedor.',
    howItWorks: 'Quem tem a permissão de monitorar vê todas as conversas; o gestor de um setor (ou de vendedores) vê as da sua equipe. É só leitura: nada muda para quem atende, e cada leitura fica registrada na auditoria.',
    media: { src: '/trilha/monitoramento.jpg', alt: 'Conversas da equipe' },
    lessons: [
      {
        id: 'monitor.ler',
        title: 'Acompanhar a equipe',
        steps: [
          'No chat, clique em Equipe (ou no menu Conversas da equipe).',
          'Filtre por vendedor e ligue “Aguardando resposta” para ver quem está esperando.',
          'Abra a conversa: é só leitura e não muda nada para o vendedor (fica registrado na auditoria).',
        ],
      },
      {
        id: 'monitor.nota',
        title: 'Escrever nota interna',
        steps: [
          'Na conversa, clique em Nota interna.',
          'Escreva a orientação (ex.: desconto de 5% liberado) e salve.',
          'A nota aparece em amarelo só no CRM; o vendedor vê o aviso “Nota” na lista. O cliente nunca recebe.',
        ],
      },
    ],
  },
  {
    key: 'consulta-produtos',
    title: 'Consulta de produtos',
    module: 'consulta_produtos',
    routes: ['/consulta-produtos'],
    purpose: 'Achar a peça na Tcar por código, referência ou título, com estoque e preço.',
    howItWorks: 'A busca consulta o cadastro de peças da Tcar (o sistema da empresa) e atualiza o estoque na hora das primeiras peças encontradas, por filial.',
    lessons: [
      {
        id: 'produtos.buscar',
        title: 'Buscar uma peça',
        steps: [
          'Abra Atendimento e Vendas → Consulta de produtos.',
          'Digite o código, a referência, o código de fábrica ou parte do título.',
          'Para buscar só num campo, escolha em “Buscar em” (ex.: Código de fábrica).',
          'As 10 primeiras peças têm o estoque atualizado na Tcar na hora; nas outras, use o botão de atualizar.',
        ],
        tip: 'Clique no número do estoque para ver por filial.',
      },
    ],
  },
  {
    key: 'compras',
    title: 'Compras',
    module: 'compras',
    routes: ['/compras'],
    purpose: 'Achar a peça nas tabelas de todos os fornecedores, ver se já está na Magazord e mandar a cotação pelo WhatsApp Web.',
    howItWorks: 'Cada fornecedor tem a tabela importada (código, referências, descrição, marca, preço e foto). A busca acha a peça pelo título, pelo código do fornecedor, pela referência ou pelo código da Usaparts (usando as referências da Tcar) e junta numa linha a mesma peça de fornecedores diferentes. A mensagem da cotação abre no WhatsApp Web de quem compra, pronta para enviar.',
    lessons: [
      {
        id: 'compras.fornecedor',
        title: 'Cadastrar o fornecedor e importar a tabela',
        steps: [
          'Abra Compras → Fornecedores → Novo fornecedor, com o WhatsApp do vendedor dele.',
          'Na aba Importar tabela, escolha o fornecedor e o arquivo (Excel ou CSV).',
          'Confira qual coluna é o código, a descrição, as referências, a marca, o preço e a foto.',
          'Clique em Importar. "Substituir a tabela" apaga as peças que não vieram no arquivo novo.',
        ],
      },
      {
        id: 'compras.cotar',
        title: 'Cotar pelo WhatsApp',
        steps: [
          'Na aba Cotar peças, busque pelo título, código ou referência.',
          'Marque as peças de cada fornecedor (o quadro "Para cotar" junta por fornecedor).',
          'Ajuste as quantidades e, se quiser, escreva uma observação.',
          'Clique em Cotar pelo WhatsApp: o WhatsApp Web abre com a mensagem pronta; confira e envie.',
        ],
        tip: 'As peças marcadas ficam guardadas enquanto você faz outras buscas.',
      },
    ],
  },
  {
    key: 'kits',
    title: 'Kits e Combos',
    module: 'kits',
    routes: ['/kits'],
    purpose: 'Vender mais em kit: o CRM sugere kits pelas vendas e pela máquina, você aprova ou monta à mão, e o kit vai sozinho para a loja Brasil (Magazord) e a internacional (Shopify).',
    howItWorks: 'A análise lê 2 anos de pedidos da loja e de notas de venda: peças que saem juntas viram sugestão de kit, e o cadastro das peças (nome, aplicação e "usado em") monta kits por máquina (filtros, manutenção, revisão de motor, componentes de bomba). O preço é a soma do cadastro com o desconto progressivo que a empresa define. Aprovado, o kit é cadastrado na Magazord como produto do tipo Kit (com os itens, o preço automático e a capa) e, se escolhido, na Shopify em espanhol.',
    lessons: [
      {
        id: 'kits.sugestoes',
        title: 'Aprovar sugestões',
        steps: [
          'Na aba Sugestões, clique em Analisar vendas (leva alguns minutos).',
          'Filtre pelo tipo de kit ou pela marca da máquina.',
          'Abra o kit para conferir as peças, o desconto e as lojas, ou marque vários e aprove de uma vez.',
        ],
      },
      {
        id: 'kits.montar',
        title: 'Montar um kit à mão',
        steps: [
          'Na aba Montar kit, digite o SKU, a referência ou o nome do produto e clique nos produtos para juntar ao kit.',
          'Ajuste as quantidades, dê o nome e escolha as lojas; clique em Criar kit.',
          'Na aba Aprovados, abra o kit: monte a capa com as fotos das peças e peça os textos à IA (português e espanhol).',
        ],
        tip: 'As fotos vêm da Magazord: a capa é a primeira foto do kit; as outras são as das peças.',
      },
      {
        id: 'kits.lojas',
        title: 'Cadastro nas lojas',
        steps: [
          'Na aba Cadastro nas lojas, carregue as opções da Magazord e escolha a marca, a categoria, a derivação e a tabela de preço do kit.',
          'Os kits aprovados vão sozinhos a cada 10 minutos (ou clique em Cadastrar agora).',
          'O painel mostra o que foi cadastrado em cada loja, quando e, se der erro, o motivo.',
        ],
        tip: 'Por segurança o kit nasce desativado na Magazord: confira na loja e ative.',
      },
    ],
  },
  {
    key: 'fretes-etiquetas',
    title: 'Etiquetas (Correios e J&T)',
    module: 'fretes_pedidos',
    routes: ['/fretes/etiquetas'],
    purpose: 'Gerar a etiqueta dos Correios (10×15) ou da J&T Express pelo XML da nota, no contrato da empresa, e acompanhar o envio no rastreamento.',
    howItWorks: 'O XML da NF-e traz remetente, destinatário, peso e valor. O CRM faz a pré-postagem no contrato dos Correios (API Pré-postagem, com a chave da nota), com o peso e as medidas informados, e baixa o rótulo 10×15 em PDF. O código de rastreio vai para o pedido da nota, e o rastreamento consulta os Correios sozinho. Na J&T, o serviço "J&T Express" cria o pedido com a NF-e e baixa a etiqueta da J&T; o rastreio vem pela chave da nota.',
    lessons: [
      {
        id: 'fretes-etiquetas.gerar',
        title: 'Gerar as etiquetas do dia',
        steps: [
          'Clique em Importar XML da nota e escolha os XMLs (ou o .zip do dia).',
          'Marque as notas, escolha o serviço do contrato, a caixa (ou as medidas) e confira o peso; clique em Aplicar.',
          'Clique em Gerar etiquetas: abra o PDF e imprima na impressora térmica 10×15.',
          'Antes da postagem dá para cancelar a etiqueta no ícone da lixeira.',
        ],
        tip: 'Se os Correios recusarem, o motivo aparece na linha: corrija e gere de novo.',
      },
    ],
  },
  {
    key: 'fretes-painel',
    title: 'Painel de fretes',
    module: 'fretes_painel',
    routes: ['/fretes', '/fretes/painel-tv', '/fretes/alertas'],
    purpose: 'Ver quanto se cotou e escolheu de frete, por transportadora, filial e UF, e quais tabelas estão vencendo.',
    howItWorks: 'Os números saem das cotações salvas e das tabelas cadastradas. "Economia estimada" é a média das opções menos a escolhida: é estimativa, não dinheiro recuperado. O seletor de filial no cabeçalho filtra a tela; quem tem acesso a todas vê a visão global.',
    lessons: [
      {
        id: 'fretes.painel',
        title: 'Acompanhar os fretes',
        steps: ['Abra Logística e Fretes → Painel de fretes.', 'Escolha o período e a filial (ou "Todas as filiais").', 'Clique num número para abrir a lista que o forma.', 'Tabelas vencidas ou vencendo em 30 dias aparecem no aviso amarelo.'],
      },
    ],
  },
  {
    key: 'fretes-cotacao',
    title: 'Cotação de frete',
    module: 'fretes_cotacao',
    routes: ['/fretes/cotacao', '/fretes/cotacoes'],
    purpose: 'Calcular o frete de todas as transportadoras com tabela vigente e escolher a melhor opção.',
    howItWorks: 'O sistema acha as tabelas ativas e vigentes da filial de origem, a regra do CEP de destino e a faixa de peso (o maior entre o peso real e o cubado), calcula cada componente e o ICMS e mostra quem não atende e por quê. A cotação fica salva com a versão de cada tabela: dá para reproduzir depois com os mesmos valores.',
    lessons: [
      {
        id: 'fretes.cotar',
        title: 'Fazer uma cotação',
        steps: [
          'Abra Logística e Fretes → Cotação de frete. A filial de origem e o CEP de expedição vêm preenchidos.',
          'Digite o CEP de destino (a cidade aparece sozinha), o tipo de destinatário e o valor da NF.',
          'Informe o peso total ou os volumes com peso e medidas em centímetros.',
          'Clique em Calcular fretes. Abra a seta de cada opção para ver a composição do preço.',
          'Clique em Escolher na transportadora. Se não for a mais barata, escreva o motivo.',
        ],
        tip: 'Tabela vencida não entra. Quem pode editar tabelas consegue liberar numa cotação, com justificativa.',
      },
      {
        id: 'fretes.lote',
        title: 'Cotar vários destinos de uma vez',
        steps: ['Na Cotação de frete, clique em Cotação em lote.', 'Escolha a filial de origem e envie a planilha com CEP, Peso e Valor (uma linha por destino).', 'Confira a melhor e a segunda opção de cada linha e baixe o CSV.'],
        tip: 'O lote não vai para o histórico: para escolher a transportadora de um envio, faça a cotação normal.',
      },
      {
        id: 'fretes.historico',
        title: 'Conferir uma cotação antiga',
        steps: ['Abra Logística e Fretes → Histórico de cotações e busque pelo número, pedido, cliente, cidade ou CEP.', 'Na cotação, clique em Reproduzir com as versões originais: o sistema recalcula e compara.', 'Use Imprimir para gerar o comprovante.'],
      },
    ],
  },
  {
    key: 'fretes-tabelas',
    title: 'Tabelas de frete',
    module: 'fretes_tabelas',
    routes: ['/fretes/tabelas'],
    purpose: 'Cadastrar e importar as tabelas negociadas com cada transportadora, com versões e fórmulas.',
    howItWorks: 'Os valores ficam em versões. A publicada é a que calcula e não muda; para alterar, crie um rascunho (ou importe uma planilha nova), confira no simulador e publique. As versões anteriores ficam guardadas para auditoria e para reproduzir cotações antigas.',
    lessons: [
      {
        id: 'fretes.importar',
        title: 'Importar a planilha da transportadora',
        steps: [
          'Abra Logística e Fretes → Tabelas de frete → Nova tabela, escolha a transportadora, a vigência e as filiais, e salve.',
          'Na aba Histórico de Importação, clique em Importar tabela da transportadora e envie o Excel ou CSV (ao criar uma tabela nova, a importação já abre depois de salvar).',
          'Confira o que é cada coluna. Colunas como "Até 10 kg" viram faixas de peso.',
          'Clique em Validar, leia os erros e alertas por linha e confirme.',
          'Na aba Versões, publique o rascunho para valer nas cotações.',
        ],
        tip: 'Linhas com erro ficam de fora. Corrija a planilha e importe de novo, ou cadastre a regra à mão no rascunho.',
      },
      {
        id: 'fretes.componentes',
        title: 'Ajustar componentes e fórmulas',
        steps: [
          'Na aba Componentes de um rascunho, ajuste a fórmula de cada taxa ao contrato (clique nas variáveis para inserir).',
          'Use a condição de incidência para cobrar só em alguns casos (ex.: $is_pf$ para T-CPF).',
          'Defina a cobrança do ICMS e o fator de cubagem da versão.',
          'Salve e teste destinos conhecidos no simulador antes de publicar.',
        ],
      },
    ],
  },
  {
    key: 'fretes-pedidos',
    title: 'Pedidos e expedição',
    module: 'fretes_pedidos',
    routes: ['/fretes/pedidos'],
    purpose: 'Acompanhar cada envio do pedido/NF à coleta, entrega e CT-e.',
    howItWorks: 'O pedido gerado pela cotação guarda o valor escolhido: é com ele que o CT-e é comparado. A chave da NF-e no pedido liga o CT-e sozinho quando o XML é importado. Cada mudança de situação fica no histórico com data e usuário.',
    lessons: [
      {
        id: 'fretes.pedido',
        title: 'Registrar e acompanhar um envio',
        steps: [
          'Na cotação com transportadora escolhida, clique em Gerar pedido e informe pedido, NF e a chave da NF-e.',
          'Ou abra Logística e Fretes → Pedidos e expedição → Novo pedido (ou Importar planilha do ERP).',
          'Clique no pedido e atualize a situação: coleta, despachado, em trânsito, ocorrência, entregue.',
          'Use o filtro Atrasados para ver as entregas com previsão vencida.',
        ],
      },
    ],
  },
  {
    key: 'fretes-cte',
    title: 'CT-e e conciliação',
    module: 'fretes_cte',
    routes: ['/fretes/ctes', '/fretes/conciliacao', '/fretes/diagnostico'],
    purpose: 'Importar os CT-es e conferir se o cobrado bate com o cotado ou com a tabela.',
    howItWorks: 'Ao importar o XML, o sistema acha a transportadora pelo CNPJ, a filial pelo CNPJ de quem enviou ou pagou e o pedido pela chave da NF-e. A referência é a cotação do pedido; sem ela, a tabela publicada na data do CT-e. Dentro da tolerância o CT-e é aprovado sozinho; fora dela vai para a Conciliação com a diferença por componente.',
    lessons: [
      {
        id: 'fretes.cte-importar',
        title: 'Importar CT-es',
        steps: ['Abra Logística e Fretes → CT-e → Importar XML.', 'Envie os XMLs ou um .zip com eles. Repetidos são pulados pela chave.', 'Leia o resumo: novos, ligados a pedidos, ignorados e o motivo.'],
        tip: 'O CT-e de frete dentro do estado também atualiza a alíquota interna de ICMS da UF.',
      },
      {
        id: 'fretes.cte-sefaz',
        title: 'Captura automática na SEFAZ',
        steps: [
          'Abra Logística e Fretes → Filiais e integrações → SEFAZ: captura de CT-e.',
          'Envie o certificado A1 (e-CNPJ) da matriz e a senha: o CRM confere a senha, o CNPJ e a validade.',
          'Escolha a busca automática (a cada 4, 8, 12 ou 24 horas) e quantos dias para trás (até 7).',
          'Clique em Buscar agora para a primeira busca e confira as Últimas buscas.',
        ],
        tip: 'O CNPJ da matriz vale para todas as filiais. Sem CT-e novo, a SEFAZ pede 1 hora antes da próxima consulta.',
      },
      {
        id: 'fretes.conciliar',
        title: 'Decidir um CT-e divergente',
        steps: [
          'Abra Logística e Fretes → Conciliação e clique no número do CT-e.',
          'Confira a tabela de componentes: esperado, cobrado e diferença.',
          'Se faltar o pedido, busque e clique em Ligar: a conciliação é refeita.',
          'Escolha aprovar o cobrado, aprovar o esperado contestando a diferença, ou contestar tudo, com o motivo.',
          'Quando a transportadora responder, registre se a contestação foi aceita (com o crédito) ou recusada.',
        ],
      },
    ],
  },
  {
    key: 'fretes-financeiro',
    title: 'Faturas de frete',
    module: 'fretes_financeiro',
    routes: ['/fretes/faturas'],
    purpose: 'Conferir a fatura da transportadora com os CT-es e controlar o pagamento.',
    howItWorks: 'A fatura reúne os CT-es que ela cobra. O valor a pagar é o aprovado na conciliação; o contestado em aberto fica de fora. A fatura só é aprovada quando todos os CT-es têm decisão.',
    lessons: [
      {
        id: 'fretes.fatura',
        title: 'Lançar e pagar uma fatura',
        steps: [
          'Abra Logística e Fretes → Faturas de frete → Lançar fatura.',
          'Escolha a transportadora, informe número, vencimento e valor.',
          'Cole os números dos CT-es da fatura e clique em Filtrar; marque os CT-es.',
          'Na fatura, clique em Aprovar para pagamento e, depois de pagar, em Registrar pagamento.',
        ],
        tip: 'Diferença entre a fatura e a soma dos CT-es aparece como "Sem CT-e correspondente".',
      },
    ],
  },
  {
    key: 'fretes-relatorios',
    title: 'Relatórios de frete',
    module: 'fretes_cte',
    routes: ['/fretes/relatorios'],
    purpose: 'Ver gastos por transportadora, filial, UF e mês, divergências, contestações, faturas e tabelas.',
    howItWorks: 'Os relatórios são calculados dos CT-es (data de emissão), das faturas e das tabelas. O filtro de filial segue as filiais liberadas para você.',
    lessons: [
      {
        id: 'fretes.relatorios',
        title: 'Tirar um relatório',
        steps: ['Abra Logística e Fretes → Relatórios de frete.', 'Escolha o relatório, o período e a filial.', 'Clique em CSV para abrir no Excel.'],
      },
    ],
  },
  {
    key: 'fretes-cadastros',
    title: 'Transportadoras e filiais',
    module: 'fretes_transportadoras',
    routes: ['/fretes/transportadoras', '/fretes/cidades-atendidas', '/fretes/filiais'],
    purpose: 'Manter o cadastro das transportadoras e os dados de expedição de cada filial.',
    howItWorks: 'A transportadora atende todas as filiais ou só as escolhidas. O CEP de expedição da filial é a origem padrão das cotações. As integrações (Correios, Mercado Livre, Google Shopping, CT-e) aparecem com a situação real.',
    lessons: [
      {
        id: 'fretes.transportadora',
        title: 'Cadastrar uma transportadora',
        steps: ['Abra Logística e Fretes → Transportadoras → Nova transportadora.', 'Informe o CNPJ, a razão social, os contatos e as filiais atendidas.', 'Depois cadastre a tabela de frete dela em Tabelas de frete.'],
      },
      {
        id: 'fretes.filiais',
        title: 'Dados das filiais',
        steps: [
          'Abra Logística e Fretes → Filiais e integrações.',
          'Confira o CNPJ e o CEP de expedição de cada filial e salve.',
          'Para dar acesso a mais de uma filial, use "Outras unidades que acessa" no cadastro do usuário.',
          'O Administrador pode criar os perfis prontos (Gestor de logística, Operador de expedição, Financeiro de fretes) e ajustá-los em Configurações.',
          'Ajuste as tolerâncias da conciliação e os prazos dos alertas no quadro Conciliação de CT-e e alertas.',
        ],
      },
    ],
  },
  {
    key: 'cadastros',
    title: 'Ajustes do atendimento',
    module: 'cadastros',
    routes: ['/configuracoes?secao=listas', '/configuracoes?secao=vendedores', '/configuracoes?secao=unidades', '/configuracoes?secao=prazos', '/configuracoes?secao=mensagens-automaticas', '/configuracoes?secao=importar'],
    purpose: 'Em Configurações: unidades, vendedores, listas (origens, marcas, tipos de peça, motivos de perda), prazos e mensagens automáticas.',
    howItWorks: 'As listas e os prazos daqui alimentam as fichas de Pré e Pós-Vendas. As mensagens automáticas mandam WhatsApp sozinhas no horário escolhido (pós-venda do dia seguinte e resumo do dia para os vendedores), sempre com intervalo entre os envios para não bloquear o número.',
    media: { src: '/trilha/cadastros.jpg', alt: 'Configurações de mensagens automáticas' },
    lessons: [
      {
        id: 'cadastros.listas',
        title: 'Manter as listas em dia',
        steps: [
          'Abra Configurações → Listas do atendimento.',
          'Em Configurações → Vendedores, cadastre cada vendedor com o telefone e ligue ao login dele (para o escopo “Próprios”).',
          'Desative o que não usa mais em vez de excluir: o histórico continua certo.',
          'Em Configurações → Prazos e alertas, ajuste o aviso de retorno do vendedor e o prazo para chamar o cliente.',
        ],
      },
      {
        id: 'cadastros.mensagens',
        title: 'Mensagens automáticas de WhatsApp',
        steps: [
          'Abra Configurações → Mensagens automáticas.',
          'Mensagem do dia seguinte (pós-venda): escolha o horário, o texto ({nome} e {vendedor}), os números de WhatsApp cujos atendimentos recebem, só repassadas ao vendedor e as situações da venda. Conversa finalizada ou arquivada nunca recebe.',
          'Ajuste o intervalo entre as mensagens (padrão 3 a 20 minutos): o WhatsApp bloqueia número que manda muitas seguidas.',
          'Resumo do dia para os vendedores: horário, texto e para quais vendedores vai.',
        ],
        tip: 'Comece com poucos envios por dia e acompanhe: mensagem automática para quem não pediu contato aumenta o risco de bloqueio.',
      },
      {
        id: 'cadastros.importar',
        title: 'Importar planilha de atendimentos',
        steps: [
          'Em Configurações → Importar planilha, envie a planilha antiga de pré-vendas (Excel ou CSV).',
          'Confira como cada coluna foi entendida na prévia e importe.',
          'Pré-vendas importadas não recebem mensagens automáticas.',
        ],
      },
    ],
  },
  {
    key: 'leads',
    title: 'Base de leads',
    module: 'leads',
    routes: ['/leads', '/configuracoes?secao=leads-campos', '/configuracoes?secao=leads-pontuacao', '/configuracoes?secao=leads-tags'],
    purpose: 'Todos os contatos da empresa, com origem, interesse, compras e histórico.',
    howItWorks: 'Todo contato que chega (formulário, loja virtual, WhatsApp, Meta, planilha) vira um lead único, achado pelo e-mail ou telefone. A ficha junta tudo o que ele fez: conversões, atendimentos, e-mails, compras e páginas vistas, e a nota (A, B, C) mostra o perfil e o interesse.',
    media: { src: '/trilha/leads.jpg', alt: 'Base de leads' },
    lessons: [
      {
        id: 'leads.filtrar',
        title: 'Achar e filtrar leads',
        steps: [
          'Abra CRM → Base de leads e busque por nome, e-mail ou telefone.',
          'Use os filtros (estágio, nota, tags, estado, responsável, origem, datas) para montar listas.',
          'Selecione vários (ou todos do filtro) para ações em lote: responsável, tags, etapa.',
          'Exportar baixa a lista filtrada (se o seu perfil permitir).',
        ],
      },
      {
        id: 'leads.ficha',
        title: 'Entender a ficha do lead',
        steps: [
          'Abra um lead: Dados, Linha do tempo, WhatsApp, Site, Loja virtual e Privacidade (LGPD).',
          'Na Linha do tempo: conversões, atendimentos, e-mails e compras, em ordem.',
          'Na aba Site: as páginas e os produtos que ele viu na loja (bom para saber o que oferecer).',
          'Em Privacidade: consentimentos, exportar os dados do lead e anonimizar a pedido dele.',
        ],
        tip: 'A nota (A, B, C...) mostra o perfil e o interesse do lead: comece pelos de nota alta.',
      },
      {
        id: 'leads.importar',
        title: 'Importar uma planilha',
        steps: [
          'Em Base de leads, clique em Importar leads e escolha o arquivo CSV.',
          'Relacione as colunas aos campos e confira a prévia.',
          'Importe só contatos com autorização para receber comunicação (LGPD).',
        ],
      },
      {
        id: 'leads.configurar',
        title: 'Campos, pontuação e tags',
        steps: [
          'Em Configurações → Campos personalizados, crie os campos que a empresa usa (ex.: tipo de frota).',
          'Em Pontuação dos leads, defina quanto vale cada perfil e cada interesse para a nota A, B, C.',
          'Em Tags dos leads, organize as tags usadas nos filtros e nas automações.',
        ],
      },
    ],
  },
  {
    key: 'carrinhos',
    title: 'Carrinhos e checkout',
    module: 'carrinhos',
    routes: ['/carrinhos'],
    purpose: 'Recuperar vendas de quem colocou produtos no carrinho da loja e não comprou.',
    howItWorks: 'A loja virtual (Magazord) avisa o CRM de cada carrinho e checkout. Os que ficam parados sem compra aparecem aqui com o cliente e os produtos, prontos para um contato.',
    media: { src: '/trilha/carrinhos.jpg', alt: 'Carrinhos e checkout' },
    lessons: [
      {
        id: 'carrinhos.recuperar',
        title: 'Recuperar um carrinho',
        steps: [
          'Abra Loja Virtual → Carrinhos abandonados: os abandonados aparecem primeiro.',
          'Clique em WhatsApp: a mensagem já vem com o nome, os produtos, o link e o cupom.',
          'Marque o contato feito para a equipe não repetir.',
        ],
      },
    ],
  },
  {
    key: 'catalogo',
    title: 'Catálogo e produtos vistos',
    module: 'catalogo',
    routes: ['/catalogo'],
    purpose: 'Os produtos da loja virtual, o que os clientes mais veem e quem viu e não comprou.',
    howItWorks: 'O catálogo da loja é copiado todo dia de madrugada. O rastreamento do site registra quais produtos cada visitante viu, e o CRM cruza com carrinhos e compras.',
    media: { src: '/trilha/catalogo.jpg', alt: 'Catálogo da loja' },
    lessons: [
      {
        id: 'catalogo.usar',
        title: 'Usar o catálogo',
        steps: [
          'Abra Loja Virtual → Catálogo: produtos da Magazord, copiados todo dia de madrugada.',
          'Ordene por “Mais vistos no site” ou “Mais colocados no carrinho” para ver o que está em alta.',
          'Copie o link do produto para mandar ao cliente.',
        ],
      },
      {
        id: 'catalogo.vistos',
        title: 'Viram e não compraram',
        steps: [
          'Abra Análise → Produtos vistos.',
          'Em “Procurados e sem estoque”, veja o que repor.',
          'Em “Viram e não compraram”, chame no WhatsApp quem está com o produto no carrinho primeiro.',
        ],
      },
    ],
  },
  {
    key: 'captura',
    title: 'Captura (formulários, pop-ups e WhatsApp)',
    module: 'captura',
    routes: ['/captura', '/configuracoes?secao=captura'],
    purpose: 'Transformar visitas do site e das landing pages em leads.',
    howItWorks: 'Formulários, pop-ups e botões de WhatsApp criados aqui vão para o site e as landing pages com um código. Cada envio vira lead (e pré-venda, no botão de WhatsApp), com a origem e a campanha do Google Ads quando houver.',
    media: { src: '/trilha/captura.jpg', alt: 'Captura: formulários' },
    lessons: [
      {
        id: 'captura.formulario',
        title: 'Criar um formulário ou pop-up',
        steps: [
          'Abra Marketing → Captura → Formulários (ou Pop-ups) e clique em Novo.',
          'Monte os campos no editor (inclusive Tipo de cliente) e o texto de consentimento (LGPD).',
          'Copie o código e cole no site ou na landing page.',
          'Em Envios, veja cada conversão e de onde veio.',
        ],
      },
      {
        id: 'captura.whatsapp',
        title: 'Botão de WhatsApp',
        steps: [
          'Em Botões de WhatsApp, crie o botão, escolha o número e as páginas onde aparece.',
          '“Mostrar só nas páginas” restringe; “Nunca mostrar em” bloqueia (e vale primeiro).',
          'Quem clica vira lead e pré-venda, com a origem (inclusive Google Ads).',
        ],
        tip: 'Cuidado ao bloquear o domínio inteiro em “Nunca mostrar em”: o botão some de todas as páginas dele.',
      },
    ],
  },
  {
    key: 'email',
    title: 'Email marketing',
    module: 'email_marketing',
    routes: ['/email-marketing', '/configuracoes?secao=email-marketing'],
    purpose: 'Campanhas para os leads que autorizaram receber e-mail, com resultado de cada envio.',
    howItWorks: 'Você escolhe quem recebe (segmento), monta o e-mail com blocos e envia ou agenda. Só recebe quem autorizou e tem e-mail válido; aberturas, cliques e vendas de quem clicou voltam para o lead.',
    media: { src: '/trilha/email.jpg', alt: 'Email marketing' },
    lessons: [
      {
        id: 'email.campanha',
        title: 'Criar e enviar uma campanha',
        steps: [
          'Abra Marketing → Email marketing → Nova campanha.',
          'Escolha o segmento (quem recebe) e escreva o assunto.',
          'Monte o e-mail com blocos: título, texto, 2 colunas, imagem, botão, produtos, redes sociais.',
          'Use Ver como fica e o botão Teste para receber o e-mail antes de enviar.',
          'Envie agora ou agende.',
        ],
        tip: 'O assistente de IA escreve, melhora e sugere assuntos; confira sempre antes de usar.',
      },
      {
        id: 'email.segmento',
        title: 'Montar um segmento',
        steps: [
          'Na aba Segmentos, crie com os mesmos filtros da base de leads.',
          'Veja quantos podem receber (só quem autorizou e tem e-mail válido).',
        ],
      },
      {
        id: 'email.resultado',
        title: 'Ver o resultado',
        steps: [
          'Abra Painéis → Resultados do e-mail.',
          'Veja entregues, abertura, cliques, descadastros e as vendas de quem clicou.',
          'Use o mapa de horários para agendar os próximos envios.',
        ],
      },
    ],
  },
  {
    key: 'landing',
    title: 'Landing pages',
    module: 'email_marketing',
    routes: ['/landing-pages', '/landing-pages/:id'],
    purpose: 'Páginas para anúncios e campanhas, no subdomínio da empresa, com medição até a venda.',
    howItWorks: 'Você monta a página com blocos (a partir de um modelo pronto, com a IA ou em branco), ajusta as cores e publica. Quem preenche o formulário vira lead e pré-venda com a página e o anúncio como origem; visitas e cliques entram só nas métricas. GA4, Meta Pixel e Google Ads recebem as conversões de quem aceitou os cookies.',
    media: { src: '/trilha/landing-pages.jpg', alt: 'Editor de landing page' },
    lessons: [
      {
        id: 'landing.criar',
        title: 'Criar e publicar uma landing page',
        steps: [
          'Abra Marketing → Landing pages → Nova landing page.',
          'Escolha um modelo pronto, peça para a IA montar a partir do objetivo ou comece em branco.',
          'Clique em cada bloco para trocar textos e imagens; complete o que estiver [entre colchetes].',
          'Em Tema, ajuste cores, fonte, cantos, botões e o WhatsApp da página.',
          'Confira a prévia no computador e no celular e clique em Publicar.',
        ],
        tip: 'A IA não inventa preço, prazo, estoque nem garantia: confira os textos com o Comercial antes de publicar.',
      },
      {
        id: 'landing.anuncios',
        title: 'Usar nos anúncios e medir',
        steps: [
          'Na aba Links, copie o endereço com UTM do canal (Google, Meta, TikTok, e-mail, WhatsApp).',
          'Na aba Métricas, veja visitantes, cliques, leads, conversão e as vendas do Pré-Vendas.',
          'Para comparar duas versões, ligue o Teste A/B na aba Página.',
        ],
      },
      {
        id: 'landing.config',
        title: 'Subdomínio e medição',
        steps: [
          'Em Subdomínio e medição, informe o subdomínio (ex.: lp.usaparts.com.br), o GA4 e o Meta Pixel.',
          'O TI aponta o DNS e roda o script do servidor (deploy/LANDING-PAGES.md).',
        ],
      },
    ],
  },
  {
    key: 'seo',
    title: 'SEO do e-commerce',
    module: 'seo_ecommerce',
    routes: ['/seo-ecommerce'],
    purpose: 'Melhorar títulos, meta-descrições e descrições dos produtos da loja virtual para aparecer melhor no Google.',
    howItWorks: 'O CRM lê os produtos do Magazord, dá uma nota de SEO para cada um e aponta o que falta. A IA sugere textos novos, um a um ou em lote; nada vai para a loja sem você revisar e clicar em Enviar. Cada envio guarda o texto anterior, e dá para desfazer.',
    media: { src: '/trilha/seo-ecommerce.jpg', alt: 'SEO do e-commerce' },
    lessons: [
      {
        id: 'seo.produto',
        title: 'Melhorar um produto',
        steps: [
          'Abra Loja Virtual → SEO dos produtos e clique em Analisar catálogo (a primeira leitura demora).',
          'Filtre pelas notas mais baixas ou por um problema e abra o produto.',
          'Clique em Sugerir com IA (se quiser, escreva uma instrução) e confira cada campo.',
          'Marque os campos que vão para a loja e clique em Enviar para a loja.',
        ],
        tip: 'A IA não inventa medidas, aplicações nem códigos: onde faltar dado ela escreve [conferir: …]. Complete antes de enviar.',
      },
      {
        id: 'seo.lote',
        title: 'Melhorar em lote',
        steps: [
          'Na aba Produtos, selecione até 50 itens e clique em Gerar sugestões com IA.',
          'Na aba Para revisar, abra cada sugestão, ajuste e envie (ou selecione várias e envie juntas).',
          'Na aba Enviadas, veja o histórico e use Desfazer se precisar voltar o texto anterior.',
        ],
        tip: 'Mudar a URL da página faz o produto perder posição no Google por um tempo: só altere quando valer a pena.',
      },
    ],
  },
  {
    key: 'concorrentes-ecommerce',
    title: 'Concorrentes do e-commerce',
    module: 'concorrentes_ecommerce',
    routes: ['/concorrentes-ecommerce'],
    purpose: 'Comparar o preço da loja virtual com o de outras lojas, produto a produto, pelo código de referência.',
    howItWorks: 'Você inclui o site do concorrente e o CRM lê o que o site publica: a vitrine aberta (WooCommerce) ou o mapa do site e o preço marcado nas páginas de produto, respeitando o robots.txt. Site que bloqueia a leitura automática não é forçado. Os produtos com o mesmo código dos seus aparecem lado a lado, com a diferença de preço, e os acompanhados são relidos todo dia.',
    lessons: [
      {
        id: 'concorrentes-ecommerce.site',
        title: 'Incluir um concorrente',
        steps: [
          'Abra Loja Virtual → Concorrentes, cole o endereço do site e clique em Incluir site.',
          'Espere a leitura (alguns minutos): o card mostra quantos produtos têm preço.',
          'Em Produtos dos concorrentes, deixe "Só os que batem com os meus" ligado para ver a comparação.',
        ],
        tip: 'Quando o código não bate (mesma peça com outro código), use Ligar ao meu e informe o SKU da sua loja.',
      },
    ],
  },
  {
    key: 'tributos-loja',
    title: 'Tributos na loja',
    module: 'catalogo',
    routes: ['/tributos-loja'],
    purpose: 'Mostrar na loja virtual a CBS e o IBS que já estão no preço (transparência dos tributos da Reforma Tributária), a partir da data escolhida.',
    howItWorks: 'O script colado uma vez na Magazord carrega um arquivo do CRM. O CRM decide pela data dele se já é para mostrar: antes da data não aparece nada. A conta segue a nota fiscal: base = valor do produto menos o ICMS informado, e cada tributo = base × alíquota.',
    lessons: [
      {
        id: 'tributos-loja.configurar',
        title: 'Configurar e conferir antes da data',
        steps: [
          'Confira a data de início, as alíquotas de CBS e IBS e o % de ICMS que sai da base (com a contabilidade).',
          'Copie o script e cole no bloco de scripts "Body" da Magazord, em todas as páginas (uma vez só).',
          'Para ver antes da data, abra a loja logado com ?tributos=teste no fim do endereço.',
        ],
        tip: 'Desligar esconde na hora (em até 5 minutos), mesmo depois da data.',
      },
    ],
  },
  {
    key: 'postagens',
    title: 'Postagens',
    module: 'postagens',
    routes: ['/postagens'],
    purpose: 'Planejar e publicar as postagens do Instagram e do Facebook (feed, Stories e Reels) no dia e na hora certos.',
    howItWorks: 'Você monta a postagem com imagens próprias, fotos do catálogo, artes com a marca ou imagens da IA, e a legenda (a IA gratuita ajuda), e escolhe em quais contas sai: uma, um grupo (ex.: Vendedores) ou todas. Ela vai para aprovação; depois de aprovada, o CRM publica sozinho na hora marcada. A aba Métricas mostra seguidores, alcance, engajamento e o perfil dos seguidores de cada conta e de cada grupo.',
    media: { src: '/trilha/postagens.jpg', alt: 'Calendário de postagens' },
    lessons: [
      {
        id: 'postagens.criar',
        title: 'Criar e agendar uma postagem',
        steps: [
          'Abra Marketing → Postagens e clique em Nova postagem (ou no + do dia no calendário).',
          'Em Onde publicar, marque as contas (uma, um grupo inteiro ou todas), o formato (Feed, Stories ou Reels) e a data e hora.',
          'Em Imagens ou vídeo: traga da biblioteca, prepare uma imagem nova (do computador, do catálogo ou com IA) ou monte um vídeo a partir de fotos.',
          'Escreva a legenda ou use Escrever com IA e confira o texto.',
          'Clique em Enviar para aprovação. Quem aprova vê a postagem em Aguardando aprovação e clica em Aprovar.',
        ],
        tip: 'A IA não inventa preço, prazo nem estoque: onde faltar dado ela escreve [conferir: …]. Complete antes de mandar para aprovação.',
      },
      {
        id: 'postagens.calendario',
        title: 'Calendário com IA',
        steps: [
          'Clique em Calendário com IA, escolha o período, quantas postagens por semana, os temas, as redes e os formatos.',
          'Confira as sugestões e desmarque o que não quiser; clique em Criar rascunhos.',
          'Abra cada rascunho, escolha a imagem e mande para aprovação.',
        ],
      },
      {
        id: 'postagens.conexao',
        title: 'Contas, grupos e métricas',
        steps: [
          'Na aba Contas, clique em Buscar na Meta e adicione a conta oficial e as dos vendedores; dê um grupo a cada uma (ex.: Oficial, Vendedores).',
          'O CRM usa o token de Configurações › Marketing Inteligente: as páginas (e o Instagram ligado a cada uma) precisam estar atribuídas ao usuário do sistema.',
          'Na aba Métricas: seguidores, alcance, interações e engajamento dos últimos 28 dias, por conta e por grupo; clique numa conta do Instagram para ver idade, gênero e cidades dos seguidores.',
          'Para publicar, o token precisa das permissões instagram_content_publish e pages_manage_posts. Use Testar publicação para conferir.',
          'Se uma postagem der erro, o motivo aparece nela; corrija e clique em Tentar de novo (só as redes que falharam).',
        ],
        tip: 'O Instagram aceita até 50 publicações por dia e imagens do feed entre 4:5 e 1,91:1 (o editor de imagem já enquadra).',
      },
    ],
  },
  {
    key: 'web-push',
    title: 'Web Push',
    module: 'web_push',
    routes: ['/web-push'],
    purpose: 'Mandar notificações no navegador (computador e Android) para quem visitou a loja virtual e aceitou receber.',
    howItWorks: 'O script do CRM que já está na loja mostra uma caixa pedindo para ativar as notificações. Quem aceita vira inscrito. Você monta o web push (título, mensagem, link, ícone e imagem) e envia na hora ou agenda; a tela mostra disparos, entregas e cliques de cada um. Os inscritos do RD Station não passam para cá: a lista começa do zero.',
    lessons: [
      {
        id: 'web-push.coleta',
        title: 'Ativar a coleta de inscritos na loja',
        steps: [
          'Abra Marketing → Web Push e clique em Gerenciar coleta.',
          'Passo 1: confira se o script do CRM está ligado no domínio da loja (Configurações › Rastreamento do site).',
          'Passo 2: baixe o arquivo crm-push-sw.js e peça à Magazord para publicá-lo na raiz da loja (https://www.sualoja.com.br/crm-push-sw.js), sem alterar nada nele.',
          'Clique em Verificar: fica verde quando o arquivo responde no endereço certo.',
          'Ajuste os textos da caixa de permissão, ligue "Coleta ativa" e salve.',
        ],
        tip: 'No iPhone, o Safari só recebe notificações de sites instalados na tela de início: a maioria dos inscritos vem do computador e do Android.',
      },
      {
        id: 'web-push.criar',
        title: 'Criar, enviar e agendar um web push',
        steps: [
          'Clique em Criar Web Push. O nome é só para você achar depois.',
          'Escreva o título (até 70 caracteres) e a mensagem (até 140), a URL https que abre no clique e, se quiser, um botão, o ícone e uma imagem grande. A prévia ao lado mostra como fica.',
          'Clique em Enviar agora (confirma para quantos inscritos vai) ou em Agendar, com a data e a hora de Brasília. Salvar rascunho guarda para depois.',
          'Na aba Enviados, veja disparos, entregas e cliques. Use Duplicar para repetir um envio com outro texto.',
        ],
        tip: 'Agendado pode ser editado ou cancelado até a hora do envio (volta para os rascunhos).',
      },
    ],
  },
  {
    key: 'app-loja',
    title: 'App da loja',
    module: 'app_loja',
    routes: ['/marketing/app-da-loja'],
    purpose: 'Ver os números do app da loja (Android e iPhone) e mandar notificações para quem tem o app instalado.',
    howItWorks: 'Os números vêm do Google Analytics ligado ao Firebase do app. As notificações saem pela API oficial do Firebase para um tópico em que o app inscreve os celulares: a API não tem a opção "todos que têm o app" do console. Você monta a notificação (título, texto, imagem, som e expiração) e envia na hora ou agenda; o resultado de cada envio aparece na lista.',
    lessons: [
      {
        id: 'app-loja.configurar',
        title: 'Ligar o envio pelo Firebase',
        steps: [
          'Abra Marketing → App da loja e clique em Configurar.',
          'Informe o ID do projeto do Firebase (Configurações do projeto › Geral) e o tópico do app (confirme com quem fez o app).',
          'Escolha a conta de serviço: a mesma do Google Analytics ou uma chave própria do Firebase.',
          'No Google Cloud do projeto do Firebase, dê à conta de serviço o papel Firebase Cloud Messaging API Admin.',
          'Ligue o envio, salve e clique em Testar conexão: o teste não entrega nada a ninguém.',
        ],
        tip: 'Sem o tópico, o envio fica bloqueado. Para descobrir se o app usa tópico, veja no console do Firebase em Messaging › Nova campanha › Segmentação › Tópico.',
      },
      {
        id: 'app-loja.enviar',
        title: 'Enviar ou agendar uma notificação',
        steps: [
          'Clique em Nova notificação. O nome é só para você achar depois.',
          'Escreva o título e o texto e, se quiser, envie uma imagem (PNG ou JPG até 1 MB). A prévia ao lado mostra como fica.',
          'Ajuste o som e a expiração; em Outras opções, o canal do Android, o rótulo de análise e os dados personalizados.',
          'Clique em Enviar agora (confirma o tópico) ou escolha data e hora e clique em Agendar. Salvar rascunho guarda para depois.',
        ],
        tip: 'Depois de enviada, o Firebase não deixa cancelar. O agendamento dá para cancelar até a hora do envio.',
      },
      {
        id: 'app-loja.numeros',
        title: 'Acompanhar os números do app',
        steps: [
          'Na aba Números do app, escolha 7, 30 ou 90 dias.',
          'Veja usuários ativos, novos, sessões e notificações abertas, separados entre Android e iPhone, e o gráfico por dia.',
        ],
        tip: 'Se a propriedade do GA4 do app não for a do site, informe a dela em Configurar e dê à conta de serviço o papel de Leitor nela.',
      },
    ],
  },
  {
    key: 'garantia',
    title: 'Garantia e devoluções',
    module: 'garantia',
    routes: ['/pos-vendas/garantia'],
    purpose: 'Organiza os pedidos de garantia e devolução: cada caso vira um chamado com número, etapa, fotos, histórico e aviso ao cliente.',
    howItWorks: 'O chamado nasce na conversa do cliente (botão Garantia no chat), com pedido, nota fiscal, peça, fotos da conversa e o defeito. Ele passa pelas etapas Em análise, Com o fornecedor, Troca ou reembolso e Encerrado. A cada mudança, o cliente recebe um aviso pelo WhatsApp, pelo mesmo número da conversa. O frete de volta é cotado na Cotação de frete (já vem preenchido como compra, do CEP do cliente para a filial). O relatório mostra os defeitos por marca, peça, fornecedor e motivo.',
    lessons: [
      {
        id: 'garantia.abrir',
        title: 'Abrir um chamado pela conversa',
        steps: [
          'Na conversa do cliente, clique em Garantia.',
          'Escolha garantia ou devolução e o motivo; preencha pedido, nota fiscal, peça, marca, fornecedor e o defeito.',
          'Toque nas fotos da peça que o cliente mandou para anexar ao chamado.',
          'Clique em Abrir chamado: o cliente recebe o número do chamado pelo WhatsApp (se o aviso estiver ligado).',
        ],
      },
      {
        id: 'garantia.etapas',
        title: 'Andar com o chamado',
        steps: [
          'Abra Atendimento e Vendas → Garantia e devoluções e clique no chamado.',
          'Em Mudar a etapa, escolha a próxima. Em Troca ou reembolso e em Encerrado, escolha a solução.',
          'Use Cotar frete de volta para trazer a peça e anote o frete e o reembolso pagos.',
          'Notas internas ficam só no histórico; o cliente não vê.',
        ],
        tip: 'Os textos dos avisos ficam na aba Avisos ao cliente.',
      },
    ],
  },
  {
    key: 'recompra',
    title: 'Frota do cliente e recompra',
    module: 'pos_vendas',
    routes: ['/pos-vendas/recompra'],
    purpose: 'As máquinas de cada cliente (marca, modelo, série e ano) e o aviso de quando trocar as peças de manutenção, para o cliente voltar a comprar.',
    howItWorks: 'Na conversa do chat (botão Máquinas) ou na ficha do lead (Frota do cliente), cadastre a máquina e um lembrete de troca: o que trocar, o intervalo em horas de uso (250, 500, 1000 h) ou em dias, e a data da última troca. Com as horas de uso por dia da máquina (se vazio, 8 h), o CRM calcula a próxima data. A tela Recompra lista o que está vencendo; o aviso vai pelo WhatsApp à mão ou sozinho, um de cada vez e com intervalo aleatório entre as mensagens.',
    lessons: [
      {
        id: 'recompra.cadastrar',
        title: 'Cadastrar a máquina do cliente',
        steps: [
          'Abra a conversa do cliente no Chat WhatsApp e clique em Máquinas.',
          'Clique em Cadastrar máquina e preencha marca, modelo, série e ano (as horas de uso por dia ajudam a calcular a troca).',
          'Na máquina, clique em Lembrete de troca: diga o que trocar, o intervalo e a data da última troca.',
          'Da próxima vez que o cliente chamar, a máquina aparece no alto da conversa, sem precisar perguntar de novo.',
        ],
      },
      {
        id: 'recompra.avisar',
        title: 'Avisar o cliente da troca',
        steps: [
          'Abra Atendimento e Vendas → Recompra (frota).',
          'Filtre pelo prazo e pela situação (atrasadas, vencem logo, aviso não enviado).',
          'Clique em Avisar, escolha o número, revise o texto e envie. A conversa continua no chat.',
          'Quando o cliente comprar ou avisar que trocou, clique em Trocou: a próxima data é recalculada.',
        ],
        tip: 'Em Envio automático, o CRM manda os avisos sozinho alguns dias antes, com 2 a 10 minutos entre as mensagens (para não parecer spam).',
      },
      {
        id: 'recompra.campanha',
        title: 'Campanha para quem tem uma máquina',
        steps: [
          'Na Base de leads, filtre por Marca da máquina para ver os clientes com aquela marca.',
          'Em Email marketing → Segmentos, use Marca e Modelo da máquina para montar a lista de uma campanha (ex.: donos de Caterpillar 320).',
        ],
      },
    ],
  },
  {
    key: 'meus-brindes',
    title: 'Meus brindes',
    routes: ['/meus-brindes'],
    purpose: 'O vendedor consulta os brindes que tem livres no mês, quantos já usou e para quais clientes.',
    lessons: [
      {
        id: 'meus-brindes.consultar',
        title: 'Consultar meus brindes',
        steps: [
          'Abra Atendimento e Vendas → Meus brindes.',
          'Cada cartão mostra quantos brindes de cada tipo ainda estão livres no mês e quantos você já usou.',
          'Em "Para quem foi", veja a data, o código do cliente e o brinde de cada entrega. Troque o mês no alto da tela para ver meses anteriores.',
        ],
        tip: 'A retirada é registrada pelo marketing em Controle de brindes. Se algo estiver diferente, fale com eles.',
      },
    ],
  },
  {
    key: 'brindes',
    title: 'Controle de brindes',
    module: 'brindes',
    routes: ['/brindes'],
    purpose: 'Brindes do marketing (copo, chaveiro, chapéu...) com estoque, cota mensal de cada vendedor ou filial, o registro de quem recebeu e um resumo do que foi entregue.',
    howItWorks: 'Cada vendedor, e cada filial (sem vendedor), tem uma cota por mês de cada brinde (ex.: 5 copos, 3 chaveiros). A cada retirada, anote o código do cliente, a data e o brinde: o sistema baixa do estoque e do saldo do mês de quem entregou, até chegar a zero. No mês seguinte o saldo volta à cota. As filiais são as Unidades de Configurações → Listas.',
    lessons: [
      {
        id: 'brindes.cadastro',
        title: 'Cadastrar brindes e cotas',
        steps: [
          'Abra Marketing → Controle de brindes → aba Brindes → Novo brinde: nome, estoque e valor unitário.',
          'Quando chegar mais brinde, edite e atualize o estoque.',
          'Na aba Cotas mensais, digite quantos de cada brinde cada vendedor ou filial tem por mês e clique em Salvar. A cota vale todo mês até ser alterada.',
          'As filiais aparecem com a marca Filial. Para incluir uma filial, cadastre-a em Configurações → Listas → Unidades.',
        ],
        tip: 'Brinde que já teve retiradas não é excluído: desative para sumir das opções e manter o histórico.',
      },
      {
        id: 'brindes.retirada',
        title: 'Registrar uma retirada',
        steps: [
          'Clique em Registrar retirada (ou em Retirada no cartão do vendedor, na aba Saldo do mês).',
          'Escolha o vendedor ou a filial e o brinde (aparece o saldo do mês e o estoque), informe o código do cliente, a data e a quantidade.',
          'A aba Saldo do mês mostra quanto falta de cada brinde; a aba Retiradas lista tudo o que foi entregue e exporta para planilha.',
          'Lançou errado? Na aba Retiradas, a lixeira desfaz: o brinde volta ao estoque e ao saldo.',
        ],
        tip: 'Sem saldo no mês ou sem estoque, o sistema não deixa registrar.',
      },
      {
        id: 'brindes.dashboard',
        title: 'Ver o resumo do que foi entregue',
        steps: [
          'Abra a aba Dashboard e escolha o período (De / Até) ou um atalho: mês, 3, 6 ou 12 meses.',
          'Os cartões mostram quantos brindes saíram, o valor, quantos clientes receberam e quantos vendedores e filiais entregaram.',
          'O gráfico mostra o valor mês a mês; as tabelas somam por brinde e por vendedor e filial.',
        ],
      },
    ],
  },
  {
    key: 'fidelidade',
    title: 'Fidelidade',
    module: 'fidelidade',
    routes: ['/fidelidade'],
    purpose: 'Programa de pontos da loja virtual: cada compra paga vale pontos, que o cliente troca por brindes, descontos e cashback, com níveis e a avaliação depois da compra.',
    howItWorks: 'O cliente entra no programa com o primeiro pedido pago da loja virtual (Magazord) depois da data de início, e ganha pontos por R$ comprado. Cancelou ou devolveu, os pontos voltam. Os pontos vencem depois dos meses configurados. O nível (Bronze, Prata, Ouro, Diamante...) sai dos últimos 12 meses. O cliente vê saldo, extrato e prêmios na página Meus pontos, sem senha: pelo link que a empresa envia ou pedindo um código por e-mail/WhatsApp. Desconto e cashback geram um código FID-... que o vendedor aplica à mão na venda (o CRM não cria cupons na loja).',
    lessons: [
      {
        id: 'fidelidade.configurar',
        title: 'Ligar o programa e definir as regras',
        steps: [
          'Abra Marketing → Fidelidade → Configurações.',
          'Ligue o programa e confira a data de início: só os pedidos pagos a partir dela ganham pontos (os antigos não entram).',
          'Defina pontos por R$, arredondamento, pedido mínimo, validade dos pontos e se pedidos de marketplace contam.',
          'Ajuste os níveis (nome, a partir de quanto e os benefícios) e os bônus: avaliação, primeira compra e aniversário (precisa de um campo personalizado do tipo data no lead).',
          'Escolha quem entrega os brindes resgatados (o vendedor do cliente ou uma filial) e os canais de acesso do cliente.',
          'Clique em Salvar configurações. Use Atualizar agora para lançar os pontos sem esperar a rotina (que roda a cada minuto).',
        ],
        tip: 'O link da página do cliente aparece no topo das Configurações; divulgue-o no site e nas mensagens.',
      },
      {
        id: 'fidelidade.premios',
        title: 'Cadastrar os prêmios',
        steps: [
          'Na aba Prêmios, clique em Novo prêmio.',
          'Brinde: escolha um brinde do Controle de brindes. O resgate lança a retirada lá e baixa o estoque.',
          'Desconto (R$ ou %) e cashback (R$): o resgate gera um código FID-... com validade, para usar na próxima compra.',
          'Benefício do nível: só informativo (ex.: frete grátis), não é resgatado.',
          'Defina os pontos, a quantidade disponível, o limite por cliente e o nível mínimo.',
        ],
      },
      {
        id: 'fidelidade.resgates',
        title: 'Usar um código de resgate',
        steps: [
          'O cliente informa o código FID-... ao vendedor.',
          'Abra Fidelidade → Resgates e busque pelo código (ou pelo nome do cliente).',
          'Aplique o desconto ou o cashback à mão no pedido e clique em Marcar usado, informando o número do pedido.',
          'Brinde: quando entregar, clique em Entregue. Cancelar devolve os pontos (e o brinde ao estoque).',
        ],
        tip: 'Código vencido não pode ser usado; se for o caso, cancele e os pontos voltam ao cliente.',
      },
      {
        id: 'fidelidade.clientes',
        title: 'Consultar e ajustar os pontos de um cliente',
        steps: [
          'Na aba Clientes, busque por nome, e-mail, telefone ou código do cliente e clique na linha.',
          'Veja saldo, nível, extrato, resgates e avaliações. A ficha do lead também mostra isso (aba Fidelidade).',
          'Ajustar pontos: informe os pontos (negativo para tirar) e o motivo. Fica no extrato e na auditoria.',
          'Envie o link da página ao cliente por e-mail ou WhatsApp, ou faça o resgate por ele.',
        ],
      },
      {
        id: 'fidelidade.avaliacoes',
        title: 'Avaliações e detratores',
        steps: [
          'Em Configurações, ligue o convite para avaliar e escolha e-mail e/ou WhatsApp. O convite sai depois da entrega (ou X dias depois do pagamento), uma vez por pedido; no WhatsApp, no horário comercial e com intervalo sorteado.',
          'O cliente dá estrelas, uma nota de 0 a 10 e, se quiser, notas de produto, entrega e atendimento e um comentário. Ganha os pontos do bônus.',
          'Nota baixa vira detrator: a equipe escolhida recebe aviso no celular e por e-mail. Em Avaliações → Detratores a tratar, registre o contato feito.',
          'Quem dá nota 9 ou 10 é convidado a avaliar no Google (se o link estiver nas Configurações).',
        ],
      },
    ],
  },
  {
    key: 'automacoes',
    title: 'Automações',
    module: 'automacoes',
    routes: ['/automacoes'],
    purpose: 'Fluxos que trabalham sozinhos: e-mails, tarefas e mudanças no lead a partir de um acontecimento.',
    howItWorks: 'Um fluxo começa com um gatilho (algo que o lead fez) e segue os passos em ordem: esperar, conferir uma condição e agir (e-mail, tag, vendedor, pré-venda). Cada lead anda no fluxo no seu tempo, e você acompanha quem está em cada passo no relatório.',
    media: { src: '/trilha/automacoes.jpg', alt: 'Editor de automação' },
    lessons: [
      {
        id: 'automacoes.fluxo',
        title: 'Criar um fluxo',
        steps: [
          'Abra Marketing → Automações → Novo fluxo.',
          'Escolha o gatilho (ex.: abandonou o carrinho, viu produtos da loja, entrou no Pré-Vendas).',
          'Adicione os passos: esperar, condição (sim/não, ex.: “Não comprou”) e ações (enviar e-mail, passar para vendedor, tag, abrir atendimento).',
          'Ligue o fluxo: só acontecimentos a partir daí fazem o lead entrar.',
        ],
        tip: 'Deixe “sair do fluxo quando comprar” ligado para ninguém receber oferta do que já comprou.',
      },
      {
        id: 'automacoes.whatsapp',
        title: 'Passo de WhatsApp (só com autorização)',
        steps: [
          'O passo Enviar WhatsApp manda a mensagem pelo número escolhido, com {nome} e {produto}, e pode abrir a pré-venda junto.',
          'Use só com a API oficial do WhatsApp e com clientes que autorizaram receber mensagens nos formulários.',
          'Sem isso, deixe o fluxo desligado: mensagem automática para quem não pediu contato pode bloquear o número.',
        ],
      },
      {
        id: 'automacoes.carrinho',
        title: 'E-mail de carrinho abandonado com os produtos e cupom',
        steps: [
          'Crie o cupom na Magazord (o mesmo código para todos os clientes).',
          'Em Email marketing → Modelos, monte o e-mail: arraste o bloco Produtos do carrinho (cada cliente recebe os produtos do carrinho dele, com foto, preço e o botão para finalizar a compra) e escreva a sua mensagem.',
          'Nas configurações do e-mail, preencha Cupom com o código da Magazord. No texto, use o botão de cupom da barra (ou escreva {cupom}): no envio, vira o código.',
          'No fluxo com o gatilho Abandonou o carrinho, coloque um passo Enviar e-mail com esse modelo. Se o cliente já comprou ou o carrinho está vazio, o e-mail não vai.',
        ],
        tip: 'Mande um e-mail de teste para você antes de ligar o fluxo: ele mostra um carrinho de exemplo e o cupom informado.',
      },
    ],
  },
  {
    key: 'reativacao',
    title: 'Reativação de clientes',
    module: 'reativacao',
    routes: ['/reativacao'],
    purpose: 'Trazer de volta os clientes que pararam de comprar, pelo WhatsApp do vendedor de cada um.',
    howItWorks: 'Você importa a lista de clientes sem comprar do ERP (consumidor final e revenda em listas separadas). Cada cliente é ligado ao cadastro pelo código, com o vendedor dele. As mensagens saem pelo WhatsApp do vendedor, uma por vez em cada número, com intervalo e só em horário comercial. Quem responde entra na Pré-Vendas com a origem "Reativação de clientes", e o painel mostra quem recebeu, respondeu, está em atendimento e voltou a comprar.',
    lessons: [
      {
        id: 'reativacao.importar',
        title: 'Importar a lista do ERP',
        steps: [
          'Abra Marketing → Reativação de clientes → Importar planilha.',
          'Escolha "Nova lista", dê um nome (ex.: Consumidor final +90 dias) e o público (consumidor final ou revenda).',
          'Envie a planilha do ERP (.xls, .xlsx ou .csv) com o código e o nome do cliente; o vendedor, a última venda, o faturamento e o celular, quando vierem.',
          'Sem celular na planilha? Importe de novo a mesma lista ("Atualizar pela planilha") quando tiver, ou digite o WhatsApp na lista de clientes.',
        ],
        tip: 'O resumo da importação mostra quem ficou sem WhatsApp e os vendedores que não foram achados no CRM (esses clientes não recebem até o vendedor ter número).',
      },
      {
        id: 'reativacao.enviar',
        title: 'Enviar mensagem para a lista',
        steps: [
          'No cartão da lista, clique em Enviar mensagem.',
          'Escolha para quem (ex.: Não enviado), escreva a mensagem com {nome} e {vendedor} e, se quiser, uma imagem da biblioteca do marketing.',
          'Coloque na fila: as mensagens saem pelo WhatsApp de cada vendedor, com intervalo entre elas, de segunda a sexta, das 8h às 18h.',
          'Acompanhe na aba Envios (pausar, retomar ou cancelar) e veja quem não recebeu e por quê.',
        ],
        tip: 'Mensagem curta e pessoal tem mais resposta. Mande para consumidor final e revenda em envios separados, cada um com o seu texto.',
      },
      {
        id: 'reativacao.protecao',
        title: 'Proteger o número contra restrição',
        steps: [
          'Em Limites de envio, defina quantas mensagens de reativação cada número manda por dia (padrão 15) e o intervalo entre elas (padrão 8 a 20 minutos). O que passar do limite fica para o próximo dia útil.',
          'Deixe marcada a opção "responda SAIR": quem responde SAIR sai da lista e não recebe mais nada.',
          'O anexo vai só para quem já respondeu; para os outros, vai só o texto.',
          'Se der erro 3 vezes seguidas (número desconectado ou restrito), a fila pausa sozinha. Confira o número no celular antes de retomar.',
        ],
        tip: 'Número comum (não oficial) restringe quando recebe denúncias. Para muito volume, use a API oficial do WhatsApp.',
      },
      {
        id: 'reativacao.fluxo',
        title: 'Sequência automática com os fluxos',
        steps: [
          'Em Marketing → Automações, crie um fluxo com o gatilho Manual.',
          'Use o passo Enviar WhatsApp com "O número do vendedor do cliente", espere alguns dias e, com a condição "Respondeu no WhatsApp", mande a segunda mensagem só para quem não respondeu (ex.: a oferta do mês, com imagem).',
          'Ligue o fluxo e, na Reativação, clique em Colocar em fluxo no cartão da lista.',
        ],
      },
    ],
  },
  {
    key: 'analise',
    title: 'Dashboards e relatórios',
    module: 'relatorios',
    routes: ['/relatorios', '/vendas-ao-vivo'],
    purpose: 'Visão geral do negócio, vendas em tempo real e relatórios montados por você.',
    howItWorks: 'Os relatórios leem os mesmos dados das telas (leads, atendimentos, vendas, e-mails) e você escolhe como agrupar e medir. Os marcados para o painel aparecem no Início para todos que podem vê-los.',
    media: { src: '/trilha/analise.jpg', alt: 'Relatórios' },
    lessons: [
      {
        id: 'relatorios.criar',
        title: 'Montar um relatório',
        steps: [
          'Abra Análise → Relatórios → Relatórios salvos → Novo.',
          'Escolha a fonte, os agrupamentos, as métricas, os filtros e o gráfico.',
          'Salve como privado ou para a equipe e marque Mostrar no Painel para ele aparecer no Início.',
        ],
      },
      {
        id: 'relatorios.ao-vivo',
        title: 'Acompanhar as vendas em tempo real',
        steps: [
          'Abra Painéis → Vendas em tempo real. A tela se atualiza sozinha a cada 30 segundos.',
          'Escolha Tudo junto ou só Atendimento, E-commerce ou Marketplace.',
          'Compare o vendido hoje com ontem até a mesma hora e veja as vendas por hora.',
          'Em Últimas vendas, a venda que acabou de entrar pisca na lista.',
        ],
        tip: 'Deixe a tela aberta numa TV da equipe comercial durante o dia.',
      },
    ],
  },
  {
    key: 'analises',
    title: 'Análises',
    anyOf: ['pre_vendas', 'leads', 'chat'],
    routes: ['/analises'],
    purpose: 'Analisar leads, atendimentos, vendas e WhatsApp no próprio CRM, como num Power BI, com os dados de agora.',
    howItWorks:
      'Cada página junta indicadores, gráficos e tabelas que respondem aos mesmos filtros. Você vê só o que o seu perfil libera: os atendimentos seguem a permissão de Pré-Vendas, os leads a da Base de leads e o WhatsApp a do Chat, com o mesmo escopo (só os seus, da sua unidade ou todos). Os filtros ficam no endereço da página: copie o link para mostrar a mesma análise a um colega (ele vê com as permissões dele).',
    media: { src: '/trilha/analise.jpg', alt: 'Análises' },
    lessons: [
      {
        id: 'analises.filtrar',
        title: 'Escolher o período e filtrar',
        steps: [
          'Abra Análise → Análises e escolha a página (Visão geral ou Comercial).',
          'Escolha um período pronto (7 dias, este mês, mês passado...) ou as datas, e com o que comparar (período anterior, mês anterior ou ano anterior).',
          'Use Filial, Vendedor, Origem e UF para filtrar a página toda.',
          'Os filtros aplicados aparecem como etiquetas: clique no X para tirar um, ou em Limpar filtros.',
        ],
        tip: 'Os cartões mostram a variação contra a comparação escolhida; nas taxas (conversão, perda) a diferença é em pontos percentuais.',
      },
      {
        id: 'analises.detalhar',
        title: 'Descer nos gráficos e filtrar com um clique',
        steps: [
          'Clique numa barra do gráfico de evolução: escolha Ver por trimestre/mês/dia para descer um nível (o caminho aparece em cima; clique nele para voltar).',
          'Nas barras de canal, filial e UF, clique num item para descer (origem, vendedor, cidade) ou em Filtrar a página para aplicar o valor em todos os quadros.',
          'Na matriz de filial e vendedor, clique no + para abrir a filial; o funil e o ícone de filtro também filtram a página.',
        ],
      },
      {
        id: 'analises.registros',
        title: 'Ver os registros e baixar a planilha',
        steps: [
          'Clique num cartão, numa barra (Ver registros) ou num número da matriz para abrir a lista de atendimentos ou leads por trás dele.',
          'Clique no ícone de abrir para ir direto ao atendimento ou ao lead.',
          'Com permissão de exportar, baixe a lista em Excel ou CSV. A planilha vai sem nome, telefone e e-mail do cliente.',
        ],
      },
      {
        id: 'analises.visoes',
        title: 'Guardar uma análise',
        steps: [
          'Monte os filtros e clique em Salvar esta visão (no alto da página).',
          'Dê um nome: a visão aparece como aba, só para você, em qualquer computador.',
          'Período pronto (ex.: Este mês) é guardado como período pronto: a visão acompanha o mês atual.',
        ],
      },
    ],
  },
  {
    key: 'google-ads',
    title: 'Google Ads',
    module: 'google_ads',
    routes: ['/google-ads', '/configuracoes?secao=google-ads'],
    purpose: 'Quanto foi investido, quantos leads e vendas vieram e o custo de cada um, por campanha e palavra-chave.',
    howItWorks: 'O CRM lê o investimento da conta do Google Ads e liga cada lead ao clique no anúncio. Assim dá para ver o custo real de cada lead e de cada venda, e o CRM devolve ao Google quem virou venda, para as campanhas aprenderem.',
    media: { src: '/trilha/google-ads.jpg', alt: 'Painel do Google Ads' },
    lessons: [
      {
        id: 'ads.ler',
        title: 'Ler o painel',
        steps: [
          'Abra Painéis → Google Ads e escolha o período.',
          'Compare campanhas e palavras-chave por custo por lead e por venda.',
          'Acompanhe o saldo estimado para saber quando recarregar.',
        ],
      },
    ],
  },
  {
    key: 'marketing',
    title: 'Resultados de Marketing',
    module: 'mi_executivo',
    routes: ['/marketing', '/tv/executivo'],
    purpose: 'Investimento, leads, atendimento, vendas e retorno de todos os canais num lugar só, para decidir com números.',
    howItWorks:
      'O módulo lê o Pré-Vendas (fonte da verdade: leads, atendimento, vendas e o valor da venda) e o investimento das plataformas (hoje o Google Ads, pelo script). Um lead conta uma vez, mesmo com vários atendimentos; conversões das plataformas não são somadas às vendas do CRM. Cada tela tem os mesmos filtros (período, plataforma, campanha, marca, tipo de peça, estado, região, filial, vendedor, origem, tipo de cliente e cliente novo/recorrente) e compara com o período anterior do mesmo tamanho. Cada parte do menu só aparece para quem tem a permissão no perfil.',
    lessons: [
      {
        id: 'mkt.ler',
        title: 'Ler o dashboard executivo',
        steps: [
          'Abra Resultados de Marketing → Dashboard executivo e escolha o período (ou as datas).',
          'Cada card mostra o valor, a variação contra o período anterior (verde quando melhora) e a tendência.',
          'Clique numa linha das tabelas (campanha, vendedor, região, marca) para filtrar a tela inteira por ela; use “Limpar filtros” para voltar.',
          'ROAS = faturamento atribuído ÷ investimento em mídia. ROI estimado usa a margem configurada (padrão 30%) e os custos fixos.',
          'No Mapa de vendas, a cor de cada estado fica mais forte conforme o valor vendido (sem venda, sem cor). Use “Onde já cheguei” para ver vendas e atendimentos, escolha a origem (atendimento, e-commerce, marketplace ou tudo) e clique num estado para ver as cidades.',
        ],
        tip: 'Com filtro de marca, estado ou vendedor, o custo aparece como “—”: as plataformas não informam investimento por esses recortes.',
      },
      {
        id: 'mkt.funil',
        title: 'Funil, campanhas e recomendações',
        steps: [
          'Em Funil e atribuição, veja onde mais se perde (impressões → cliques → leads → atendidos → oportunidades → qualificados → vendas) e compare por plataforma, região, vendedor ou marca.',
          'Em Análise de campanhas, clique no nome para investigar uma campanha, ou marque duas ou mais para comparar lado a lado.',
          'Em Recomendações, cada diagnóstico traz os números que o sustentam, a ação sugerida e como medir. Nada é alterado nas plataformas.',
          'Gerar resumo (IA) escreve um resumo do período a partir dos números agregados, sem dados de clientes. Precisa da chave do Gemini (Configurações › E-mail marketing).',
        ],
      },
      {
        id: 'mkt.relatorios',
        title: 'Relatórios por e-mail, PDF/Excel e alertas',
        steps: [
          'Abra Resultados de Marketing → Relatórios e alertas → Novo relatório.',
          'Cadastre os e-mails, a frequência (todo dia, semana ou mês), o dia e o horário, o período, o que vai no relatório e se vai anexo em PDF ou Excel.',
          'Use Prévia para ver o e-mail com os dados de hoje e Enviar agora para mandar na hora. Na aba Baixar agora, gere o PDF ou o Excel com os filtros da tela.',
          'Na aba Alertas, crie avisos (gasto perto do limite, CPL subindo, campanha sem lead, leads sem atendimento, meta atrasada, dados desatualizados) e clique em Testar agora para ver se dispararia hoje.',
        ],
      },
      {
        id: 'mkt.resumo-vendedor',
        title: 'Resumo semanal de cada vendedor no WhatsApp',
        steps: [
          'Em Relatórios e alertas → Relatórios agendados, veja o cartão Resumo do vendedor (semanal, WhatsApp).',
          'Ligue o envio, escolha o horário da sexta, o número que envia, para quem vai e o que vai no resumo (leads repassados, vendas, conversão, valor, perdas e motivos, retorno ao cliente, clientes sem contato, comparação com o ciclo anterior e com a equipe, marcas, peças, origem e sugestões).',
          'O ciclo é de sexta a quinta (ex.: 16/10 a 22/10) e sai na sexta seguinte (23/10), só para quem teve cliente repassado. Confira a mensagem de cada vendedor na Prévia antes de ligar.',
        ],
        tip: 'O resumo vai para o telefone do cadastro do vendedor (Configurações › Vendedores): sem telefone, ele não recebe. Para o gestor receber o resumo da equipe, informe o WhatsApp dele no campo Também para o gestor. As mensagens saem uma por vez, com 2 a 10 minutos entre elas.',
      },
      {
        id: 'mkt.google',
        title: 'Google Ads: termos de pesquisa e negativas',
        steps: [
          'Em Resultados de Marketing → Google Ads, aba Termos de pesquisa: o que as pessoas digitaram antes de clicar.',
          'As sugestões de negativas mostram termos com palavra de alerta (emprego, curso, grátis…) ou com gasto e nenhuma conversão. Marque Negativar ou Manter.',
          'Baixe a lista de negativas aprovadas e aplique no Google Ads: o CRM nunca altera a conta.',
          'As outras abas mostram tipo de campanha, dispositivo, rede, região, anúncios e as páginas de destino com os leads do CRM.',
        ],
        tip: 'Os detalhes chegam com o script novo de Configurações › Google Ads (troque o script no Google Ads).',
      },
      {
        id: 'mkt.plano',
        title: 'Planejamento, metas e cenários',
        steps: [
          'Em Planejamento, escolha o mês e cadastre o orçamento (total e por plataforma) e as metas de leads, CPL, vendas e faturamento.',
          'A tela mostra o gasto, o saldo, a projeção até o fim do mês (com faixa) e se cada meta está no ritmo.',
          'Os cenários mostram o que pode acontecer com 15% ou 30% a mais ou a menos de investimento, como faixa: não é promessa.',
        ],
      },
      {
        id: 'mkt.redes',
        title: 'Meta, TikTok, redes sociais e SEO',
        steps: [
          'Meta Ads e TikTok Ads mostram campanhas, conjuntos, anúncios e criativos, com os leads e as vendas do CRM, e avisam anúncios cansados.',
          'Redes sociais mostra seguidores, alcance, as melhores publicações, formatos e temas, e o Calendário editorial para planejar as publicações.',
          'SEO e site mostra o Search Console (consultas, páginas, oportunidades), páginas de marcas e categorias e por onde os leads entram no site.',
          'Redes sociais também indica os melhores horários para postar no Instagram e no Facebook, pelo alcance das publicações dos últimos 90 dias.',
          'Tudo depende da conta conectada em Configurações › Marketing Inteligente; sem conta, a tela mostra “Não disponível”.',
        ],
      },
      {
        id: 'mkt.instagram',
        title: 'Instagram: perfis, horários e concorrentes',
        steps: [
          'Abra Resultados de Marketing › Instagram. No topo, escolha “Visão geral” (todos os perfis conectados) ou um perfil só.',
          'Visão geral, Conteúdo e Stories mostram seguidores, alcance, interações, publicações e cada story (guardado a cada 6 horas, antes de sumir).',
          'Melhores horários cruza as horas em que os seguidores estão online com o alcance das publicações e sugere os 3 melhores horários.',
          'Tráfego e leads separa anúncio de orgânico e mostra as visitas ao site. Lead é só quem preencheu formulário: seguidores, curtidas e mensagens não entram na base de leads.',
          'Em Perfis, cadastre os perfis dos vendedores: pelo Gerenciador de Negócios (dados completos) ou pelo @ (só dados públicos).',
          'Em Concorrentes, cadastre os @ e compare engajamento, feed, reels e frequência. Stories e anúncio ativo: confira no perfil e na Biblioteca de Anúncios e clique em Registrar.',
        ],
      },
    ],
  },
  {
    key: 'google-shopping-frete',
    title: 'Frete no Google Shopping',
    module: 'mi_config',
    routes: ['/marketing/google-shopping'],
    purpose: 'Mostrar o frete nos anúncios do Google Shopping, calculado nas mesmas tabelas do carrinho da loja (Magazord).',
    howItWorks:
      'A Magazord envia os produtos ao Google Merchant Center. Toda noite o CRM simula o frete de alguns produtos na Magazord para um CEP de cada estado (ou os CEPs que você escolher) e envia ao Merchant Center, numa fonte separada, um frete por estado. Com mais de um CEP no estado, vale o mais alto, para o anúncio nunca mostrar menos que o carrinho.',
    lessons: [
      {
        id: 'google-shopping-frete.ligar',
        title: 'Ligar o frete no Google Shopping',
        steps: [
          'No Merchant Center, em Configurações › Pessoas e acesso, adicione como Administrador o e-mail da conta de serviço mostrado na tela (o mesmo do Google Analytics).',
          'Em Resultados de Marketing › Frete no Google Shopping, informe o número da conta do Merchant Center, o prazo para postar e salve.',
          'Clique em Preparar a conta: o CRM cria os estados (faixas de CEP) e a fonte "CRM - Frete por estado", ligada à fonte de produtos da Magazord.',
          'Ligue "Atualizar o frete toda noite" e, se quiser começar já, clique em Atualizar agora.',
        ],
        tip: 'Cada produto leva uma simulação por CEP de cada estado: com muitos produtos, a primeira volta completa leva alguns dias.',
      },
    ],
  },
  {
    key: 'marketing-config',
    title: 'Marketing Inteligente: regras e integrações',
    module: 'mi_config',
    routes: ['/marketing/integracoes', '/configuracoes?secao=marketing-inteligente'],
    purpose: 'Definir como o módulo conta (lead qualificado, margem, custos, atribuição) e conectar Meta, TikTok e Search Console.',
    howItWorks:
      'Em Configurações › Marketing Inteligente ficam as regras das análises e as contas das plataformas, sempre só leitura: o CRM nunca altera campanha, orçamento ou anúncio. Os tokens ficam criptografados no servidor. A tela Integrações mostra a saúde de cada fonte e a qualidade dos dados dos leads (campanha identificada, origem, estado).',
    lessons: [
      {
        id: 'mkt.regras',
        title: 'Ajustar as regras',
        steps: [
          'Lead qualificado: repassado ao vendedor e com retorno do vendedor (padrão) ou só repassado.',
          'Margem de contribuição média (padrão 30%) e custos fixos de marketing por mês, para o ROI e o CAC.',
          'Origens do Pré-Vendas que também contam como marketing e o modelo/janela de atribuição.',
        ],
      },
      {
        id: 'mkt.contas',
        title: 'Conectar as plataformas',
        steps: [
          'Meta Ads: token do usuário do sistema do Business Manager (ads_read, read_insights) e as contas act_…',
          'TikTok Ads: token da Marketing API e o ID do anunciante. Search Console: adicione a conta de serviço do GA4 na propriedade.',
          'Salve e clique em Testar conexão; depois Sincronizar agora. A sincronização roda sozinha de tempos em tempos (Meta e TikTok a cada 3 h, redes e Search Console a cada 6 h).',
        ],
      },
    ],
  },
  {
    key: 'marketplaces',
    title: 'Marketplaces: Mercado Livre Ads',
    module: 'marketplaces',
    routes: ['/marketplaces', '/marketplaces/concorrentes', '/configuracoes?secao=marketplaces-conexoes'],
    purpose: 'Acompanhar a publicidade e as vendas nos marketplaces: hoje o Mercado Livre (Product Ads e Display Ads); depois, a Shopee.',
    howItWorks:
      'O CRM lê as campanhas do Mercado Livre a cada 6 horas, só leitura: nunca altera anúncio, preço ou orçamento. A receita é a que o Mercado Livre atribui aos anúncios (até 14 dias depois do clique), por isso os últimos 15 dias são refeitos a cada sincronização. A Visão geral junta a publicidade com as vendas por canal da loja virtual (Magazord).',
    lessons: [
      {
        id: 'mktp.painel',
        title: 'Ler o painel do Mercado Livre Ads',
        steps: [
          'Abra Marketplaces → Mercado Livre Ads (ou Painéis → Mercado Livre Ads) e escolha o período.',
          'Investimento e receita atribuída vêm comparados com o período anterior. ROAS = receita ÷ investimento (não é lucro); ACOS = investimento ÷ receita (quanto menor, melhor).',
          'Escolha uma campanha no seletor para ver só ela. As abas mostram as campanhas, os anúncios com mais investimento e o Display Ads.',
          'Baixe qualquer tabela em CSV pelo botão no canto (precisa da permissão Exportar).',
        ],
      },
      {
        id: 'mktp.conectar',
        title: 'Conectar o Mercado Livre',
        steps: [
          'Abra Configurações → Marketplaces → Conexões dos marketplaces. Copie a URI de redirecionamento e acrescente no aplicativo do Mercado Livre (developers.mercadolivre.com.br).',
          'Digite o Client ID e o Client Secret do aplicativo e clique em Salvar credenciais.',
          'Clique em Conectar o Mercado Livre, entre com a conta da empresa e autorize. Escolha o anunciante do Product Ads, se houver mais de um.',
          'Clique em Sincronizar agora. Na primeira vez vêm os últimos 90 dias (limite do Mercado Livre).',
        ],
        tip: 'Quando o CRM conecta, a sincronização do sistema anterior para: o Mercado Livre aceita uma conexão por aplicativo.',
      },
    ],
  },
  {
    key: 'seo-marketplace',
    title: 'SEO Marketplace (Mercado Livre)',
    module: 'seo_marketplace',
    routes: ['/marketplaces/seo'],
    purpose: 'Melhorar a descrição (e o título, quando dá) dos anúncios do Mercado Livre para vender mais e aparecer melhor na busca.',
    howItWorks:
      'O CRM usa os anúncios da conta conectada (os mesmos que o Assistente ML sincroniza), dá uma nota para cada um e aponta o que falta: descrição curta ou sem seções, sem aplicação ou sem o código, título acima de 60 caracteres, atributos vazios e contato proibido (telefone, e-mail, link). A IA sugere uma descrição nova só com os dados do anúncio; nada vai para o Mercado Livre sem você revisar e clicar em Enviar. Cada envio guarda o texto anterior para desfazer. Preço e estoque nunca mudam.',
    lessons: [
      {
        id: 'seoml.anuncio',
        title: 'Melhorar a descrição de um anúncio',
        steps: [
          'Abra Marketplaces → SEO Marketplace e filtre pelas notas mais baixas ou por um problema.',
          'Abra o anúncio: o CRM lê o título e a descrição atuais direto no Mercado Livre.',
          'Clique em Sugerir com IA (se quiser, escreva um pedido) e confira o texto. Onde faltar dado, a IA pede para o cliente consultar pelo campo de perguntas.',
          'Marque o que vai (descrição e, se o anúncio ainda não tem vendas, o título) e clique em Enviar para o Mercado Livre.',
        ],
        tip: 'O Mercado Livre não aceita telefone, e-mail nem link na descrição, e só deixa mudar o título de anúncio sem vendas (até 60 caracteres).',
      },
      {
        id: 'seoml.lote',
        title: 'Melhorar em lote e desfazer',
        steps: [
          'Na aba Anúncios, selecione até 50 e clique em Gerar sugestões com IA.',
          'Na aba Para revisar, abra cada sugestão, ajuste e envie (ou marque várias e envie juntas).',
          'Na aba Enviadas, veja o histórico e use Desfazer para voltar o texto anterior.',
        ],
      },
    ],
  },
  {
    key: 'precos-marketplace',
    title: 'Preços e promoções (Mercado Livre)',
    module: 'marketplace_precos',
    routes: ['/marketplaces/precos'],
    purpose: 'Ver a margem de cada anúncio do Mercado Livre e mudar preço, criar desconto e cupom sem sair do CRM, sempre com revisão antes.',
    howItWorks:
      'O CRM lê do Mercado Livre o preço de venda, a promoção ativa, a tarifa (API de custos por vender), o custo do frete grátis e as vendas dos últimos 60 dias. O imposto vem das notas de venda entregues pelo Mercado Envios (importadas em Logística e Fretes › Pedidos): primeiro a carga do SKU, depois a do NCM, a média geral e, por último, a alíquota manual. O custo é o que você informa (à mão, em massa ou por planilha): o custo contábil da Tcar nunca é copiado. Margem = preço − tarifa − frete − imposto − outras taxas − custo − custo fixo. Toda alteração passa por uma revisão (antes → depois e a margem), vai em segundo plano, um anúncio por segundo, e fica no histórico com Desfazer.',
    lessons: [
      {
        id: 'precos.custos',
        title: 'Informar os custos e as regras da margem',
        steps: [
          'Abra Marketplaces → Preços e promoções e clique em Ler do Mercado Livre (a primeira leitura demora alguns minutos).',
          'Em Configurações da tela, informe a margem mínima, a margem alvo, o custo fixo por venda, outras taxas e, se não houver notas, a alíquota manual.',
          'Digite o custo na coluna Custo, use Custo em massa (valor ou % do preço) ou importe a planilha com as colunas SKU e custo.',
        ],
        tip: 'Para o imposto real, importe os XML das vendas em Logística e Fretes › Pedidos: o CRM usa só as notas do Mercado Envios e recalcula a cada importação.',
      },
      {
        id: 'precos.alterar',
        title: 'Mudar preço, criar promoção ou cupom',
        steps: [
          'Selecione os anúncios e clique em Alterar preço (valor, +/− % ou preço para uma margem) ou Criar promoção (preço ou % de desconto, início e fim, até 14 dias).',
          'Confira a revisão: cada anúncio com o antes → depois e a margem. Margem abaixo do mínimo fica em vermelho e pede "estou ciente".',
          'Confirme. Se quiser, agende o envio para outra data e hora.',
          'Na aba Cupons, crie o cupom do vendedor (valor ou %, até 31 dias, um uso por comprador) e escolha os anúncios.',
          'No Histórico, acompanhe cada envio e use Desfazer para voltar o preço ou encerrar a promoção.',
        ],
      },
    ],
  },
  {
    key: 'planejamento-marketplace',
    title: 'Planejamento (Mercado Livre)',
    module: 'marketplace_planejamento',
    routes: ['/marketplaces/planejamento'],
    purpose: 'Planejar o canal Mercado Livre: o que vende e dá margem, o que está parado, metas do mês, envio ao Full, meses fortes, concorrência e o resultado (DRE).',
    howItWorks:
      'O CRM lê os pedidos da conta do Mercado Livre (os 12 meses que a API guarda e, depois, a cada 6 horas) e cruza com os custos, os impostos aprendidos e o frete de Preços e promoções. A curva ABC separa os anúncios por faturamento e por margem; a auditoria junta reputação, qualidade, perguntas sem resposta, Ads e margem; a IA gratuita monta a análise SWOT só com esses números. Metas e tarefas ficam por mês e canal. O Full é sugerido pelo giro (vendas por dia) e pela margem. O histórico de preço dos concorrentes vem da leitura diária de Concorrentes. Nada é alterado no Mercado Livre por esta tela.',
    lessons: [
      {
        id: 'plan.abc',
        title: 'Ver a curva ABC e os alertas',
        steps: [
          'Abra Marketplaces → Planejamento e clique em Ler pedidos agora (a primeira leitura traz 12 meses).',
          'Escolha o período (60, 90 ou 180 dias) e se a curva é por faturamento ou por margem; filtre por classe ou alerta.',
          'Clique no anúncio para ver a nota de qualidade (botão Ler qualidade) e abrir em Preços e promoções.',
        ],
      },
      {
        id: 'plan.metas',
        title: 'Metas, auditoria e DRE',
        steps: [
          'Na aba Metas, escolha o mês, informe faturamento, margem e ACOS e salve; acrescente tarefas com responsável e prazo.',
          'Acompanhe o real × meta e a projeção do mês pelo ritmo atual.',
          'Na aba Auditoria, veja o diagnóstico e clique em Gerar análise SWOT (fica guardada com a data).',
          'Na aba DRE, escolha os meses, veja por mês ou por produto e exporte o CSV. Os itens com * são estimados.',
        ],
        tip: 'Sem custo cadastrado, a margem não é calculada: informe os custos em Preços e promoções.',
      },
    ],
  },
  {
    key: 'assistente-ml',
    title: 'Assistente das perguntas do Mercado Livre',
    module: 'assist_atendimento',
    routes: ['/marketplaces/assistente', '/configuracoes?secao=assistente-ml', '/configuracoes?secao=assistente-respostas', '/configuracoes?secao=assistente-ia', '/configuracoes?secao=assistente-testar'],
    purpose: 'Responder as perguntas dos clientes no Mercado Livre com a base de conhecimento, a IA e o frete calculado na Magazord, e acompanhar quais perguntas viraram venda.',
    howItWorks:
      'Cada pergunta nova é analisada: o assistente procura respostas aprovadas, aplicações peça × máquina confirmadas e os anúncios da loja (por título, código e OEM). Pergunta de frete com CEP é respondida com as opções da Magazord; sem CEP, o assistente pede o CEP. Com confiança alta e a resposta automática ligada, a resposta vai sozinha; senão, fica como sugestão ou entra na fila de pendentes com o motivo (A a G). Compatibilidade só é afirmada quando a aplicação está confirmada.',
    lessons: [
      {
        id: 'assist.pendentes',
        title: 'Atender as perguntas pendentes',
        steps: [
          'Abra Marketplaces → Perguntas pendentes. A fila vem da mais urgente para a menos: idade, intenção de compra, dúvida técnica e relevância.',
          'Abra a pergunta. Leia a análise do assistente (o que achou e o que faltou).',
          'Se houver sugestão, edite se precisar e clique em Aprovar e enviar. Ou escreva a resposta em Responder. "Rascunho pedindo informações" monta a pergunta ao cliente sobre modelo, ano ou código.',
          'Se precisar de outra pessoa, use Encaminhar para; mude a situação e o motivo quando fizer sentido.',
        ],
        tip: 'O Mercado Livre não aceita telefone, e-mail ou link de fora do Mercado Livre na resposta.',
      },
      {
        id: 'assist.conhecimento',
        title: 'Ensinar o assistente (base de conhecimento)',
        steps: [
          'Na pergunta, clique em Cadastrar conhecimento: a pergunta e a resposta já vêm preenchidas.',
          'Preencha marca, modelo, código e a aplicação confirmada. Marque "Cadastrar também a aplicação" para a IA poder afirmar a compatibilidade.',
          'Quem pode aprovar salva como Ativo; os demais salvam Em revisão e alguém aprova em Base de conhecimento.',
          'Para muitos de uma vez: Base de conhecimento → Importar planilha. Baixe o modelo, preencha e envie. Confira a prévia (novo, atualização, duplicado, erro), decida as atualizações e confirme.',
        ],
      },
      {
        id: 'assist.config',
        title: 'Configurar e passar o atendimento para o CRM',
        steps: [
          'Abra Configurações → Marketplaces → Assistente ML: motor de IA. Escolha Sem IA, Gemini ou Claude e salve a chave do provedor escolhido.',
          'Na aba Respostas, ajuste a resposta automática e a confiança mínima, os textos de frete e quando pedir informação ou encaminhar.',
          'Use a aba Testar o assistente com perguntas reais: nada é enviado ao cliente.',
          'Na aba Integração, informe a loja oficial, sincronize os anúncios e clique em Assumir o atendimento. Depois, peça para parar o painel antigo no servidor.',
        ],
        tip: 'Enquanto o CRM não assume, o painel antigo continua respondendo e o CRM só mostra os dados e testa.',
      },
    ],
  },

  {
    key: 'whatsapp-dash',
    title: 'Atendimento WhatsApp (painel)',
    module: 'chat',
    routes: ['/whatsapp/dashboard'],
    purpose: 'Tempo de resposta, volume, situação agora e o resultado comercial das conversas.',
    howItWorks: 'O painel mede cada conversa: quanto tempo o cliente esperou pela primeira resposta (contando só o horário comercial), quantas ficaram sem resposta e quantas viraram pré-venda e venda.',
    media: { src: '/trilha/whatsapp-dash.jpg', alt: 'Painel de atendimento WhatsApp' },
    lessons: [
      {
        id: 'wadash.ler',
        title: 'Ler o painel de atendimento',
        steps: [
          'Abra Painéis → Atendimento WhatsApp.',
          'Veja a 1ª resposta típica em horário comercial e quantos ficaram sem resposta.',
          'Em “Esperando resposta agora”, abra as conversas mais antigas.',
          'O mapa de calor mostra quando os clientes mais escrevem: use para escalar a equipe.',
        ],
      },
    ],
  },
  {
    key: 'app-celular',
    title: 'App no celular',
    routes: ['/app'],
    purpose: 'Atender pelo celular com cara de WhatsApp, ver os painéis liberados e receber aviso de mensagem nova.',
    howItWorks: 'O sistema instala na tela inicial do celular (Android e iPhone), sem loja de aplicativos. Aberto pelo ícone, mostra só as conversas, os painéis que o seu perfil libera e a sua conta. As permissões e o horário de acesso são os mesmos do computador.',
    lessons: [
      {
        id: 'app.instalar',
        title: 'Instalar na tela inicial',
        steps: [
          'No celular, abra o endereço do sistema e acrescente /app no fim (ex.: crm.empresa.com.br/app). Entre com o seu e-mail e senha.',
          'Android: no Chrome, toque no menu ⋮ e em Instalar app (ou Adicionar à tela inicial).',
          'iPhone: no Safari, toque em Compartilhar e em Adicionar à Tela de Início.',
          'Abra sempre pelo ícone: ele vai direto para as conversas.',
        ],
      },
      {
        id: 'app.notificacoes',
        title: 'Ligar as notificações',
        steps: [
          'Abra o app pelo ícone e toque em Conta.',
          'Ligue Notificações e aceite o pedido do celular. Chega uma notificação de teste.',
          'Mensagem nova aparece no celular mesmo com o app fechado; tocar nela abre a conversa.',
        ],
        tip: 'No iPhone as notificações só funcionam com o app instalado na tela inicial (iOS 16.4 ou mais novo). Celular compartilhado: ao sair da conta, as notificações param naquele aparelho.',
      },
      {
        id: 'app.conversa',
        title: 'Atender pelo celular',
        steps: [
          'A lista mostra as conversas como no WhatsApp: em verde, quantas mensagens não lidas.',
          'Toque na conversa para abrir; a seta volta para a lista.',
          'No ⋮ (ou tocando no nome) ficam transferir, participantes, etiquetas, cliente (código e vendedor), pré-venda e finalizar.',
          'O botão verde no canto começa uma conversa nova.',
        ],
      },
    ],
  },
  {
    key: 'chat-app',
    title: 'App de Chat no computador',
    routes: ['/chat-app'],
    purpose: 'Atender o WhatsApp numa janela própria do computador, com a cara do WhatsApp Web, em paralelo ao CRM.',
    howItWorks: 'Instalado pelo Chrome ou pelo Edge, vira um ícone na área de trabalho e na barra de tarefas. Abre só as conversas (grupos junto), sem o menu do CRM; ao lado da conversa fica o pré e o pós-venda do contato. Permissões e números são os mesmos do CRM.',
    lessons: [
      {
        id: 'chat-app.instalar',
        title: 'Instalar o app de Chat',
        steps: [
          'No computador, abra o endereço do sistema com /chat-app no fim (ex.: crm.empresa.com.br/chat-app) no Chrome ou no Edge.',
          'Clique no ícone de instalar, na barra de endereço (ou no menu ⋮ › Transmitir, salvar e compartilhar › Instalar página como app; no Edge: ⋯ › Aplicativos › Instalar este site como aplicativo).',
          'O ícone fica na área de trabalho e no menu Iniciar; dá para fixar na barra de tarefas.',
          'No menu ⋮ do app, ligue as notificações para receber as mensagens novas do Windows.',
        ],
      },
      {
        id: 'chat-app.usar',
        title: 'Atender pelo app',
        steps: [
          'À esquerda, as conversas e os grupos, do mais recente para o mais antigo. Os botões Tudo, Não lidas, Grupos e Fila filtram.',
          'Com mais de um número, escolha o número logo acima da lista (ou Todos os números).',
          'Clique na conversa para abrir; os botões da conversa são os mesmos do CRM.',
          'O botão no canto direito de cima mostra ou esconde o pré e o pós-venda do contato.',
        ],
        tip: 'O menu ⋮ do app tem Abrir o CRM completo, para as outras telas.',
      },
    ],
  },
  {
    key: 'cotacao-app',
    title: 'App de Cotação de frete no computador',
    routes: ['/cotacao-app'],
    purpose: 'Para quem só cota frete: uma janela própria no computador com a cotação e o histórico, sem o resto do CRM.',
    howItWorks: 'Instalado pelo Chrome ou pelo Edge, vira um ícone na área de trabalho e na barra de tarefas. A cotação é a mesma da Logística e Fretes (mesmas tabelas, regras, impressão e envio pelo WhatsApp) e segue as permissões do perfil. No celular, a cotação fica na aba Cotar do app.',
    lessons: [
      {
        id: 'cotacao-app.instalar',
        title: 'Instalar o app de Cotação',
        steps: [
          'No computador de quem cota, abra o endereço do sistema com /cotacao-app no fim (ex.: crm.empresa.com.br/cotacao-app) no Chrome ou no Edge e entre com o login da pessoa.',
          'Clique no ícone de instalar, na barra de endereço (ou no menu ⋮ › Transmitir, salvar e compartilhar › Instalar página como app; no Edge: ⋯ › Aplicativos › Instalar este site como aplicativo).',
          'O ícone Cotação fica na área de trabalho e no menu Iniciar; dá para fixar na barra de tarefas.',
        ],
        tip: 'O perfil da pessoa precisa da permissão de criar cotações de frete. O menu ⋮ do app tem Abrir o CRM completo, para quem usa outras telas.',
      },
    ],
  },
  {
    key: 'whatsapp-config',
    title: 'WhatsApp: números, setores e robô',
    module: 'whatsapp',
    routes: ['/configuracoes?secao=whatsapp-numeros', '/configuracoes?secao=setores', '/configuracoes?secao=chatbot', '/configuracoes?secao=whatsapp-regras', '/configuracoes?secao=respostas-rapidas', '/configuracoes?secao=etiquetas'],
    purpose: 'Configurar os números, quem atende cada um, o robô de atendimento, as regras e as respostas prontas.',
    howItWorks: 'Cada número é conectado lendo o QR Code no celular. Setores dizem quem atende em quais números e quem gerencia; o robô (sem IA) recebe o cliente, mostra um menu e passa para o setor ou a pessoa certa. As regras dizem o que vira lead e pré-venda, o horário comercial e as mensagens de ausência e de encerramento.',
    media: { src: '/trilha/whatsapp-config.jpg', alt: 'Configuração dos números de WhatsApp' },
    lessons: [
      {
        id: 'admin.whatsapp',
        title: 'Números de WhatsApp',
        steps: [
          'Em Configurações → Números de WhatsApp, cadastre o número e clique em Conectar para ler o QR Code no celular.',
          'Ligue os usuários e vendedores que usam o número; ligue o atendimento dividido e os setores, se for o caso.',
          'Em Configurações → Regras e horário, defina o que vira lead e pré-venda, o horário comercial, a mensagem de ausência e a de encerramento.',
        ],
      },
      {
        id: 'waconfig.setores',
        title: 'Setores, equipes e gestores',
        steps: [
          'Em Configurações → Setores e equipes, crie os setores (Vendas, Pós-venda, Financeiro...).',
          'Em cada setor, escolha os números em que atende, quem atende e quem gerencia (o gestor monitora a equipe).',
          'Ligue cada vendedor a um ou mais gestores para eles acompanharem as conversas da equipe.',
        ],
      },
      {
        id: 'waconfig.chatbot',
        title: 'Robô de atendimento (chatbot)',
        steps: [
          'Em Configurações → Chatbot de atendimento, crie um fluxo com mensagens, menu de opções, perguntas e transferência para setor ou pessoa.',
          'Escolha quando começa: conversa nova ou parada, ou por palavra-chave (ex.: garantia), em todos ou alguns números, e se é só fora do horário.',
          'Teste no simulador ao lado (nada é enviado de verdade) e só então ligue o fluxo.',
        ],
        media: { src: '/trilha/chatbot.webm', alt: 'Testando o robô de atendimento no simulador', kind: 'video' },
      },
      {
        id: 'waconfig.respostas',
        title: 'Respostas rápidas e etiquetas da empresa',
        steps: [
          'Em Configurações → Respostas rápidas, crie os textos padrão para todos, com {nome} e {vendedor}; anexe um arquivo (catálogo em PDF, tabela) se quiser que ele vá junto.',
          'Em Configurações → Etiquetas do chat, crie as etiquetas padrão da empresa (cada pessoa também pode ter as suas).',
        ],
      },
    ],
  },
  {
    key: 'sugestoes',
    title: 'Sugestões de melhoria',
    routes: ['/sugestoes'],
    purpose: 'Mandar ideias para melhorar o sistema e acompanhar a resposta.',
    howItWorks: 'Cada sugestão vai para quem cuida do sistema, que responde e muda a situação (em análise, planejada, feita). Você é avisado a cada resposta.',
    media: { src: '/trilha/sugestoes.jpg', alt: 'Sugestões de melhoria' },
    lessons: [
      {
        id: 'sugestoes.enviar',
        title: 'Enviar uma sugestão',
        steps: [
          'Abra Sugestões → Minhas sugestões → Nova sugestão.',
          'Diga o que acontece hoje, o que gostaria e como ajuda; anexe um print se ajudar.',
          'Você é avisado no menu e por e-mail quando houver resposta.',
        ],
      },
    ],
  },
  {
    key: 'admin',
    title: 'Administração e configurações',
    module: 'usuarios',
    routes: ['/configuracoes', '/auditoria', '/sugestoes/analisar'],
    purpose: 'Configurações (empresa, equipe e acesso, marketing e integrações) e auditoria.',
    howItWorks: 'Tudo que é ajuste do sistema fica em Configurações, separado por grupo (Empresa, Equipe e acesso, Pré e Pós-Vendas, WhatsApp, Leads e marketing, Integrações). Cada pessoa vê só as seções que o perfil dela permite, e cada mudança fica na auditoria.',
    media: { src: '/trilha/admin.jpg', alt: 'Configurações do sistema' },
    lessons: [
      {
        id: 'admin.empresa',
        title: 'Identidade da empresa',
        steps: [
          'Em Configurações → Identidade da empresa, ajuste nome, logo e dados que aparecem nos e-mails e mensagens.',
          'Mudou o nome da empresa? Use “Trocar o nome nos textos” para atualizar as mensagens e textos já salvos de uma vez.',
          'Em Aparência, escolha as cores do sistema.',
        ],
      },
      {
        id: 'admin.usuarios',
        title: 'Cadastrar um usuário',
        steps: [
          'Abra Configurações → Usuários → Novo usuário, com nome, e-mail e perfil.',
          'A pessoa recebe o convite por e-mail e cria a senha (com 2 fatores, se o perfil exigir).',
          'Para quem saiu da empresa: Desativar (o histórico continua; dá para reativar depois).',
        ],
      },
      {
        id: 'admin.perfis',
        title: 'Ajustar um perfil de acesso',
        steps: [
          'Em Configurações → Perfis de acesso, abra o perfil e marque o que ele pode ver, criar, editar, excluir e exportar.',
          'Em Leads, Pré/Pós-Vendas e Chat, escolha o escopo: próprios, da unidade ou todos.',
          'Quem precisa marcar retorno e venda na pré-venda precisa de “Editar” em Pré-Vendas.',
          'Use o Gestor comercial para quem acompanha a equipe (inclui monitorar conversas).',
          'Em “Limitar o horário de acesso”, marque os dias e as horas em que o perfil pode entrar (computador e app). Fora do horário, não entra e quem estava dentro é desconectado.',
        ],
        tip: 'O Administrador não tem limite de horário, para ninguém ficar trancado para fora.',
      },
      {
        id: 'admin.integracoes',
        title: 'Integrações',
        steps: [
          'Servidor de e-mail (SMTP): de onde saem os e-mails do sistema e das campanhas.',
          'Rastreamento do site e Google Analytics: o código que registra visitas e produtos vistos.',
          'Loja virtual (Magazord), Meta Lead Ads, Google Ads e Tcar: cada uma tem o seu passo a passo na própria seção, com o botão de testar a conexão.',
        ],
        tip: 'Chaves e senhas das integrações ficam criptografadas: nem quem administra consegue ver depois de salvas.',
      },
      {
        id: 'admin.powerbi',
        title: 'Power BI',
        steps: [
          'Em Configurações → Power BI, dê um nome e clique em Criar chave. Copie na hora: a chave não aparece de novo.',
          'No Power BI, use o endereço da API de BI (copiado da mesma tela) e a chave nos parâmetros CRM_BaseUrl e CRM_Chave.',
          'No Power BI Service, escolha a credencial Anônima e privacidade Organizacional: atualiza sem gateway.',
          'Baixe o contrato de dados para ver as tabelas, colunas, relações e medidas sugeridas.',
        ],
        tip: 'A chave lê todas as tabelas de BI da empresa (sem dados pessoais de clientes). Revogue a que não for mais usada: o Power BI dela para na hora.',
      },
      {
        id: 'admin.auditoria',
        title: 'Conferir na auditoria',
        steps: [
          'Em Auditoria, filtre por pessoa, ação e período para ver quem fez o quê.',
          'Exportações de dados, mudanças de permissão e leituras no monitoramento ficam registradas.',
        ],
      },
    ],
  },
]

export const ALL_LESSONS = TRAIL.flatMap((m) => m.lessons)

/** Módulos que a pessoa usa (pela permissão do perfil). */
export function trailFor(can: (module: string) => boolean) {
  return TRAIL.filter((m) => (m.anyOf ? m.anyOf.some((x) => can(x)) : !m.module || can(m.module)))
}

/** Módulo da trilha para a tela aberta (o endereço mais específico ganha). */
export function trailForRoute(pathname: string, search: string, can: (module: string) => boolean) {
  const here = `${pathname}${search}`
  let best: { m: TrailModule; len: number } | null = null
  for (const m of trailFor(can)) {
    for (const r of m.routes) {
      const [path = '', query] = r.split('?')
      const hit = (path === '/' ? pathname === '/' : pathname === path || pathname.startsWith(`${path}/`)) && (!query || here.includes(query))
      if (hit && (!best || r.length > best.len)) best = { m, len: r.length }
    }
  }
  return best?.m ?? null
}
