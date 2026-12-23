import type { Block } from './email'

/**
 * Modelos prontos de e-mail marketing (aprovados em 23/12/2026), só com os blocos do editor e nas cores da marca: a
 * pessoa escolhe o modelo ao criar a campanha e depois troca os textos entre colchetes, as imagens e os produtos.
 * O logo e o rodapé (empresa, redes e descadastro) entram sozinhos, como em toda campanha. Preço, prazo e condição
 * ficam em branco para o Comercial preencher.
 */

const Y = '#EBA736'
const DK = '#363434'
const BK = '#1E1E1E'

export interface EmailTemplate {
  id: string
  name: string
  purpose: string
  subject: string
  preheader: string
  /** Desenho resumido para a miniatura da galeria (de cima para baixo). */
  sketch: ('banner' | 'faixa' | 'titulo' | 'texto' | 'cards' | 'produtos' | 'botao' | 'whats' | 'imagem' | 'video' | 'carrinho')[]
  blocks: (phone: string) => Block[]
}

const titulo = (html: string, extra: Partial<Extract<Block, { type: 'titulo' }>> = {}): Block => ({ type: 'titulo', html, align: 'left', color: DK, ...extra })
const texto = (html: string, extra: Partial<Extract<Block, { type: 'texto' }>> = {}): Block => ({ type: 'texto', html, align: 'left', ...extra })
const faixa = (html: string, bg = Y, color = BK, size = 22): Block => ({ type: 'titulo', html, align: 'center', bg, color, size })
const imagem = (alt: string): Block => ({ type: 'imagem', url: '', alt, width: 100 })
const banner = (alt: string): Block => ({ type: 'imagem', url: '', alt, width: 100, edge: true })
const botao = (text: string, full = false): Block => ({ type: 'botao', text, url: 'https://www.usaparts.com.br', align: 'center', color: Y, textColor: BK, size: 'G', radius: 8, ...(full ? { full: true } : {}) })
const whats = (phone: string, text = 'Falar no WhatsApp'): Block => ({ type: 'whatsapp', text, phone, message: 'Olá! Vim pelo e-mail da Usaparts e quero saber mais.', align: 'center', size: 'M', radius: 8 })
const produtos = (): Block => ({ type: 'produtos', columns: 3, items: [] })
const cards = (items: [string, string][]): Block => ({ type: 'linha', valign: 'top', cols: items.map(([t, d]) => [texto(`<strong>${t}</strong>`, { size: 16, color: DK }), texto(d, { size: 14 })]) })
const divisor: Block = { type: 'divisor' }
const espaco = (height = 16): Block => ({ type: 'espaco', height })

export const EMAIL_TEMPLATES: EmailTemplate[] = [
  {
    id: 'destaque',
    name: 'Destaque de produto',
    purpose: 'Lançamento ou peça em evidência',
    subject: '{primeiro_nome}, chegou: [nome da peça] para [marca/modelo]',
    preheader: 'Importação direta, pronta para envio. Veja as aplicações.',
    sketch: ['banner', 'titulo', 'texto', 'cards', 'botao', 'whats'],
    blocks: (phone) => [
      banner('Imagem principal do produto'),
      titulo('[Nome da peça] para [marca / modelo]', { size: 26 }),
      texto('Texto curto sobre o produto: para que serve, diferenciais e por que vale a troca agora. Até 3 linhas.'),
      cards([
        ['⚙️ Aplicações', '[Modelos de máquina compatíveis, ex.: 320D, 320DL]'],
        ['🏷️ Código original', '[OEM / referência]. Confira antes de comprar.'],
      ]),
      botao('Ver na loja'),
      whats(phone, 'Tirar dúvida no WhatsApp'),
    ],
  },
  {
    id: 'marca',
    name: 'Vitrine por marca',
    purpose: 'Peças de uma marca (Caterpillar, Komatsu, JCB…)',
    subject: 'Peças para [marca]: estoque para a sua frota',
    preheader: 'Material rodante, filtros, hidráulico e mais para [marca].',
    sketch: ['faixa', 'texto', 'produtos', 'produtos', 'botao'],
    blocks: () => [
      faixa('PEÇAS PARA [MARCA]', BK, '#FFFFFF', 24),
      texto('Importação direta · amplo estoque', { align: 'center', bg: BK, color: '#D9D9D9', size: 14 }),
      texto('{primeiro_nome}, separamos as peças de [marca] mais procuradas pelos nossos clientes. Escolha abaixo ou fale com o time técnico.'),
      produtos(),
      produtos(),
      botao('Ver todas as peças [marca]'),
    ],
  },
  {
    id: 'linha',
    name: 'Vitrine por linha',
    purpose: 'Uma linha de produto (material rodante, filtros, FPS…)',
    subject: 'Material rodante completo para sua escavadeira',
    preheader: 'Correntes, roletes, rodas-guia e sapatas com suporte técnico.',
    sketch: ['banner', 'titulo', 'texto', 'cards', 'produtos', 'botao'],
    blocks: () => [
      banner('Banner da linha (ex.: material rodante)'),
      titulo('Linha [material rodante]', { align: 'center', size: 24 }),
      texto('Tudo o que a sua máquina precisa nessa linha, com suporte técnico para achar a peça certa.', { align: 'center' }),
      cards([
        ['Correntes', 'Elos e conjuntos completos.'],
        ['Roletes', 'Inferiores e superiores.'],
        ['Rodas-guia', 'Dianteiras e tensores.'],
      ]),
      divisor,
      produtos(),
      botao('Ver a linha completa'),
    ],
  },
  {
    id: 'oferta',
    name: 'Oferta / campanha',
    purpose: 'Ação comercial aprovada pelo Comercial',
    subject: '[Condição aprovada] em [linha/marca] até [data]',
    preheader: 'Condição especial por tempo limitado. Confira as regras.',
    sketch: ['faixa', 'imagem', 'titulo', 'texto', 'botao', 'texto', 'whats'],
    blocks: (phone) => [
      faixa('[CHAMADA DA OFERTA]', Y, BK, 26),
      texto('[Condição aprovada pelo Comercial]', { align: 'center', bg: Y, color: BK, size: 15 }),
      imagem('Imagem da campanha'),
      titulo('{primeiro_nome}, [título da oferta]', { align: 'center', size: 22 }),
      texto('Explique a condição em 2 linhas. [preencher: condição, produtos e regras (Comercial)]', { align: 'center' }),
      botao('Aproveitar agora', true),
      texto('Válido até <strong>[data]</strong> ou enquanto durar o estoque. Condições sujeitas a confirmação no fechamento.', { align: 'center', size: 12, color: '#777777' }),
      whats(phone),
    ],
  },
  {
    id: 'newsletter',
    name: 'Newsletter mensal',
    purpose: 'Relacionamento e novidades do mês',
    subject: 'Usaparts em [mês]: novidades, dicas e lançamentos',
    preheader: 'O que aconteceu na Usaparts este mês.',
    sketch: ['titulo', 'imagem', 'texto', 'imagem', 'texto', 'video'],
    blocks: () => [
      titulo('Novidades de [mês]', { align: 'center', size: 26 }),
      texto('Um resumo do mês para você que trabalha com máquinas pesadas.', { align: 'center' }),
      ...[1, 2, 3].flatMap((i): Block[] => [imagem(`Imagem da notícia ${i}`), titulo(`[Título da notícia ${i}]`, { size: 18 }), texto('Resumo em 2 linhas. <a href="https://www.usaparts.com.br">Ler mais</a>'), divisor]),
      { type: 'video', url: '', label: '▶️ Assistir ao vídeo' },
    ],
  },
  {
    id: 'dica',
    name: 'Dica técnica',
    purpose: 'Conteúdo técnico que gera confiança',
    subject: 'Quando trocar o [filtro hidráulico]? 4 sinais',
    preheader: 'Uma dica rápida do nosso suporte técnico.',
    sketch: ['faixa', 'titulo', 'texto', 'imagem', 'cards', 'produtos', 'whats'],
    blocks: (phone) => [
      faixa('DICA TÉCNICA USAPARTS', DK, '#FFFFFF', 18),
      titulo('Quando trocar o [filtro hidráulico]?', { size: 24 }),
      texto('<ul><li>Sinal 1: explicação curta</li><li>Sinal 2: explicação curta</li><li>Sinal 3: explicação curta</li></ul>'),
      imagem('Imagem ou esquema técnico'),
      cards([
        ['❗ Sinais de desgaste', '[O que observar na máquina]'],
        ['✅ O que fazer', '[Ação recomendada e quando procurar a peça]'],
      ]),
      titulo('Peças relacionadas', { size: 18 }),
      produtos(),
      whats(phone, 'Falar com o técnico'),
    ],
  },
  {
    id: 'reativacao',
    name: 'Reativação de cliente',
    purpose: 'Quem não compra há alguns meses',
    subject: '{primeiro_nome}, sentimos sua falta',
    preheader: 'Continuamos com estoque e suporte para a sua frota.',
    sketch: ['titulo', 'texto', 'cards', 'texto', 'whats'],
    blocks: (phone) => [
      titulo('{primeiro_nome}, sentimos sua falta', { align: 'center', size: 26 }),
      texto('Faz tempo que não conversamos. Continuamos aqui para ajudar a sua máquina a não parar.', { align: 'center' }),
      cards([
        ['📦 Amplo estoque', 'Peças para as principais marcas da linha amarela.'],
        ['🚚 Importação direta', 'Peças originais, paralelas e equivalentes.'],
        ['🔧 Suporte técnico', 'Ajuda para achar a peça certa.'],
      ]),
      texto('Seu vendedor: <strong>[nome do vendedor]</strong>', { align: 'center' }),
      whats(phone, 'Falar com meu vendedor'),
    ],
  },
  {
    id: 'posvenda',
    name: 'Pós-venda',
    purpose: 'Depois da compra',
    subject: 'Obrigado pela compra, {primeiro_nome}',
    preheader: 'Estamos à disposição para o que precisar.',
    sketch: ['faixa', 'texto', 'cards', 'titulo', 'produtos', 'whats'],
    blocks: (phone) => [
      faixa('OBRIGADO PELA COMPRA!', Y, BK, 22),
      texto('{primeiro_nome}, obrigado por escolher a Usaparts. Qualquer dúvida sobre a peça, a instalação ou a garantia, fale com a gente.'),
      cards([
        ['💬 Precisa de ajuda?', 'Nosso suporte técnico responde pelo WhatsApp.'],
        ['⚙️ Manutenção em dia', 'Filtros e peças de manutenção para a mesma máquina.'],
      ]),
      titulo('Peças que combinam com a sua compra', { size: 18 }),
      produtos(),
      whats(phone, 'Falar com o suporte'),
    ],
  },
  {
    id: 'aviso',
    name: 'Aviso operacional',
    purpose: 'Horários, feriados, mudanças',
    subject: 'Horário de atendimento de fim de ano',
    preheader: 'Confira os dias de atendimento nas lojas.',
    sketch: ['faixa', 'titulo', 'imagem', 'texto', 'cards', 'whats'],
    blocks: (phone) => [
      faixa('AVISO IMPORTANTE', BK, Y, 22),
      titulo('[Título do aviso]', { align: 'center', size: 22 }),
      imagem('Arte do aviso (ex.: calendário de fim de ano)'),
      texto('Texto do aviso em poucas linhas.', { align: 'center' }),
      cards([
        ['📍 Maravilha/SC', 'Matriz · [horário]'],
        ['📍 Itajaí/SC', '[horário]'],
        ['📍 Cascavel/PR', '[horário]'],
        ['📍 Cachoeirinha/RS', '[horário]'],
      ]),
      whats(phone),
    ],
  },
  {
    id: 'carrinho',
    name: 'Carrinho abandonado',
    purpose: 'Automação: lembra quem deixou peças no carrinho',
    subject: '{primeiro_nome}, suas peças ainda estão no carrinho',
    preheader: 'Finalize quando quiser. Tem dúvida? Fale com a gente.',
    sketch: ['titulo', 'texto', 'carrinho', 'botao', 'texto', 'whats'],
    blocks: (phone) => [
      titulo('Suas peças ainda estão no carrinho', { align: 'center', size: 24 }),
      texto('{primeiro_nome}, guardamos os itens para você.', { align: 'center' }),
      { type: 'carrinho', columns: 2, buttonText: 'Finalizar minha compra', buttonColor: Y },
      espaco(8),
      texto('Cupom: <strong>[código criado na Magazord]</strong>', { align: 'center', size: 14 }),
      whats(phone, 'Tirar dúvida no WhatsApp'),
    ],
  },
]
