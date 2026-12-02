-- Aviso de CT-e cancelado depois de recebido (ajustar no ERP): quando chegou o cancelamento e quem conferiu.
ALTER TABLE "freight_ctes" ADD COLUMN "cancelledAt" TIMESTAMP(3);
ALTER TABLE "freight_ctes" ADD COLUMN "cancelAckAt" TIMESTAMP(3);
ALTER TABLE "freight_ctes" ADD COLUMN "cancelAckBy" TEXT;
