-- Situação no Mercado Livre pelo rastreio dos Fretes (Mercado Envios 1): cada aviso (pedido de frete + situação) e os testes.
CREATE TABLE "ml_me1_situacao_logs" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "shipmentId" UUID,
    "target" TEXT NOT NULL,
    "mlOrderId" TEXT,
    "mlShipmentId" TEXT,
    "mlMode" TEXT,
    "mlStatus" TEXT,
    "carrier" TEXT,
    "trackingNumber" TEXT,
    "result" TEXT NOT NULL,
    "message" TEXT,
    "requestBody" JSONB,
    "responseStatus" INTEGER,
    "response" JSONB,
    "attempts" INTEGER NOT NULL DEFAULT 1,
    "retry" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ml_me1_situacao_logs_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ml_me1_situacao_logs_tenantId_shipmentId_target_key" ON "ml_me1_situacao_logs"("tenantId", "shipmentId", "target");
CREATE INDEX "ml_me1_situacao_logs_tenantId_updatedAt_idx" ON "ml_me1_situacao_logs"("tenantId", "updatedAt");
CREATE INDEX "ml_me1_situacao_logs_retry_updatedAt_idx" ON "ml_me1_situacao_logs"("retry", "updatedAt");
