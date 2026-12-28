# Proposta visual da loja usaparts.com.br (Magazord)

Pausada a pedido do usuário em 28/12/2026; retomar depois de 20/01/2027.

## O que tem aqui

- `modelo/index.html`: maquete da home inteira (abra no navegador). Produtos ilustrativos.
- `proposta-br-computador.png`: captura da maquete no computador.
- `blocos-magazord/`: blocos só com HTML e CSS (sem script) para colar no campo de HTML da Magazord,
  como o bloco "Unidades Usaparts" que já está na loja:
  - `banner-busca-usaparts.html`: banner principal com busca (usa a busca da loja, `/busca?q=`; busca por nome da
    máquina, modelo ou código de referência; atalhos JCB 3CX, Hyundai R160, Komatsu PC200, CAT 320 conferidos com
    resultados na loja). Trocar `ENDERECO_DA_IMAGEM` pela imagem `maquinas-usaparts.png` depois de subir na loja.
  - `faixa-confianca.html`: envio, devolução em 7 dias, 5% no PIX, 3x sem juros (textos de hoje na loja).
  - `atalhos-linhas.html`: Kits de revisão, Material rodante, FPS (fotos `atalho-*.jpg`).
  - `grade-marcas.html`: marcas de máquinas (logos em `logos-marcas/`).
  - `topo-vitrine-*.html`: topo das vitrines das marcas com revenda autorizada (Parker Racor, Wega, Hyundai, Perkins),
    com selo "Revendedor autorizado" e "Ver todos". Vai logo acima da vitrine da própria Magazord filtrada pela marca,
    para os produtos, o estoque e os links continuarem automáticos.

## Decisões já tomadas

- Vitrines na home: Mais vendidos, Mais buscados, Novidades e uma por marca autorizada (Parker Racor, Wega, Hyundai, Perkins).
- O mapa das unidades fica como está hoje (dinâmico, igual ao do internacional).
- Bandeira da Espanha no topo levando a https://usapartsbrasil.com (na maquete ao lado do Carrinho).
- Amarelo #FFAB0F com texto preto nos botões; Montserrat (títulos) e Inter (texto).

## Pendente para retomar

- Ver no painel da Magazord onde entra cada bloco de HTML e se o plano tem CSS personalizado (cores, fontes, botões).
- Bandeira da Espanha no topo: o topo é da Magazord; ver se há campo de HTML ou link no cabeçalho, ou pedir ao suporte.
- Cartão de produto e checkout: pedido ao suporte da Magazord.
- Lista final das marcas da grade e aprovação do uso dos logotipos das montadoras.
