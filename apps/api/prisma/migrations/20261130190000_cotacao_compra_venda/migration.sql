-- Cotação de frete de compra ou de venda: o perfil diz o que o usuário cota; a cotação guarda qual foi.
ALTER TABLE "roles" ADD COLUMN "freightQuoteMode" TEXT NOT NULL DEFAULT 'AMBOS';
ALTER TABLE "freight_quotes" ADD COLUMN "operation" TEXT NOT NULL DEFAULT 'VENDA';
