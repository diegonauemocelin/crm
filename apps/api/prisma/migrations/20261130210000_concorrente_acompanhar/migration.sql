-- Anúncio do concorrente acompanhado (colado pelo link): relido todo dia mesmo fora da busca da loja.
ALTER TABLE "ml_competitor_items" ADD COLUMN "followed" BOOLEAN NOT NULL DEFAULT false;
