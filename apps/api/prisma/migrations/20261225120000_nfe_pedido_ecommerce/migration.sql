-- Pedido da loja virtual (Magazord) lido nos dados adicionais da NF-e.
ALTER TABLE "freight_nfes" ADD COLUMN "ecommerceOrder" TEXT;
CREATE INDEX "freight_nfes_tenantId_ecommerceOrder_idx" ON "freight_nfes"("tenantId", "ecommerceOrder");
