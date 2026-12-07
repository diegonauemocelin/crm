-- Peças da NF-e importada e o vínculo da nota com o atendimento (o valor da venda vem da nota).
ALTER TABLE "freight_nfes" ADD COLUMN "destName" TEXT;
ALTER TABLE "freight_nfes" ADD COLUMN "items" JSONB;
ALTER TABLE "service_records" ADD COLUMN "invoiceKey" CHAR(44);
CREATE INDEX "service_records_tenantId_invoiceKey_idx" ON "service_records"("tenantId", "invoiceKey");
