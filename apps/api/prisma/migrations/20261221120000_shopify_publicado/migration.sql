-- Produto publicado na Loja Online e nos catálogos dos mercados
ALTER TABLE "shopify_products" ADD COLUMN "publishedAt" TIMESTAMP(3);
