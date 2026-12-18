-- Vendedor da cotação de venda (filtro do histórico; o vendedor com alcance "próprios" vê só as dele).
ALTER TABLE "freight_quotes" ADD COLUMN "sellerId" UUID;
ALTER TABLE "freight_quotes" ADD COLUMN "sellerName" TEXT;
CREATE INDEX "freight_quotes_tenantId_sellerId_idx" ON "freight_quotes"("tenantId", "sellerId");
