-- Etiquetas dos Correios (pré-postagem do contrato) geradas pelo XML da NF-e.
CREATE TABLE "correios_labels" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "code" SERIAL NOT NULL,
    "unitId" UUID,
    "nfeKey" CHAR(44) NOT NULL,
    "nfNumber" TEXT,
    "recipientName" TEXT,
    "destCity" TEXT,
    "destUf" CHAR(2),
    "data" JSONB NOT NULL,
    "service" TEXT,
    "serviceName" TEXT,
    "weightKg" DECIMAL(10,3),
    "lengthCm" INTEGER,
    "widthCm" INTEGER,
    "heightCm" INTEGER,
    "status" TEXT NOT NULL DEFAULT 'RASCUNHO',
    "error" TEXT,
    "prePostId" TEXT,
    "objectCode" TEXT,
    "price" DECIMAL(12,2),
    "pdfFileId" UUID,
    "createdByName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "correios_labels_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "correios_labels_tenantId_code_key" ON "correios_labels"("tenantId", "code");
CREATE INDEX "correios_labels_tenantId_nfeKey_idx" ON "correios_labels"("tenantId", "nfeKey");
CREATE INDEX "correios_labels_tenantId_createdAt_idx" ON "correios_labels"("tenantId", "createdAt");
