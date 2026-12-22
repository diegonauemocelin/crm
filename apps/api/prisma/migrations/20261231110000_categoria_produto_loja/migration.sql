-- Categoria principal do produto na Magazord (margem alvo por categoria na precificação do Mercado Livre).
ALTER TABLE "store_products" ADD COLUMN "category" TEXT;
