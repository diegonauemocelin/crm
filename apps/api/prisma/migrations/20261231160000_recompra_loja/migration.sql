-- Recompra pela loja: avisos de troca pelo histórico de compras da Magazord (sem marketplaces).
CREATE TABLE "repurchase_notices" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "leadId" UUID NOT NULL,
    "line" TEXT NOT NULL,
    "orderId" UUID NOT NULL,
    "lastAt" TIMESTAMP(3) NOT NULL,
    "item" TEXT NOT NULL,
    "dueAt" TIMESTAMP(3) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDENTE',
    "sentAt" TIMESTAMP(3),
    "numberId" UUID,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "repurchase_notices_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "repurchase_notices_tenantId_leadId_line_orderId_key" ON "repurchase_notices"("tenantId", "leadId", "line", "orderId");
CREATE INDEX "repurchase_notices_tenantId_status_dueAt_idx" ON "repurchase_notices"("tenantId", "status", "dueAt");
