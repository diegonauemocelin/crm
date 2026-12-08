-- Minutas (AWB) emitidas na Azul Cargo pela API e os dados das etiquetas.
CREATE TABLE "freight_azul_awbs" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "unitId" UUID,
    "quoteId" UUID,
    "awb" TEXT NOT NULL,
    "env" TEXT NOT NULL,
    "service" TEXT NOT NULL,
    "originBase" TEXT NOT NULL,
    "destBase" TEXT NOT NULL,
    "nfeKey" CHAR(44) NOT NULL,
    "nfeNumber" TEXT,
    "destName" TEXT,
    "volumes" INTEGER NOT NULL,
    "labels" JSONB NOT NULL,
    "request" JSONB NOT NULL,
    "response" JSONB,
    "createdByName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "freight_azul_awbs_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "freight_azul_awbs_tenantId_createdAt_idx" ON "freight_azul_awbs"("tenantId", "createdAt");
CREATE INDEX "freight_azul_awbs_tenantId_nfeKey_idx" ON "freight_azul_awbs"("tenantId", "nfeKey");
