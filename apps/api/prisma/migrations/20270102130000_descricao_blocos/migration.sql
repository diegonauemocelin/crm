-- Descrição em blocos dos produtos da loja (Magazord): prévia, cópia da descrição original, gravação e desfazer.
CREATE TABLE "descricao_blocos" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "productCode" TEXT NOT NULL,
    "derivationCode" TEXT NOT NULL,
    "derivations" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "name" TEXT NOT NULL,
    "brand" TEXT,
    "original" TEXT NOT NULL,
    "html" TEXT NOT NULL,
    "baseHash" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PREVIA',
    "message" TEXT,
    "generatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "approvedById" UUID,
    "approvedByName" TEXT,
    "approvedAt" TIMESTAMP(3),
    "writtenAt" TIMESTAMP(3),
    "undoneAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "descricao_blocos_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "descricao_blocos_tenantId_productCode_key" ON "descricao_blocos"("tenantId", "productCode");
CREATE INDEX "descricao_blocos_tenantId_status_idx" ON "descricao_blocos"("tenantId", "status");
