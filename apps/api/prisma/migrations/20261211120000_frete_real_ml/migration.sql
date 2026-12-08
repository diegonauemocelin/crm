-- Frete real de cada envio do Mercado Livre (resultado das vendas).
CREATE TABLE "marketplace_shipment_costs" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "shipmentId" TEXT NOT NULL,
    "cost" DECIMAL(14,2),
    "error" TEXT,
    "fetchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "marketplace_shipment_costs_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "marketplace_shipment_costs_tenantId_shipmentId_key" ON "marketplace_shipment_costs"("tenantId", "shipmentId");
