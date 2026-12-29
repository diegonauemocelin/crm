-- Situação do pedido na Magazord pelo rastreio dos Fretes: cada envio (pedido de frete + situação) e os testes.
CREATE TABLE "magazord_situacao_logs" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "shipmentId" UUID,
    "target" TEXT NOT NULL,
    "orderCode" TEXT,
    "entregaId" TEXT,
    "carrier" TEXT,
    "result" TEXT NOT NULL,
    "message" TEXT,
    "requestBody" JSONB,
    "responseStatus" INTEGER,
    "response" JSONB,
    "attempts" INTEGER NOT NULL DEFAULT 1,
    "retry" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "magazord_situacao_logs_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "magazord_situacao_logs_tenantId_shipmentId_target_key" ON "magazord_situacao_logs"("tenantId", "shipmentId", "target");
CREATE INDEX "magazord_situacao_logs_tenantId_updatedAt_idx" ON "magazord_situacao_logs"("tenantId", "updatedAt");
