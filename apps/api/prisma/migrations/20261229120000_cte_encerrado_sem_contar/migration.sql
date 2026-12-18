-- CT-e encerrado sem contar nos painéis (opção na contestação).
ALTER TABLE "freight_ctes" ADD COLUMN "ignoredAt" TIMESTAMP(3);
ALTER TABLE "freight_ctes" ADD COLUMN "ignoredBy" TEXT;
