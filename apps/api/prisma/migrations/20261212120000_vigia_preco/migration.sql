-- Vigia de preço do Mercado Livre (lucro mínimo, preço sugerido e aviso).
CREATE TABLE "marketplace_price_watches" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "itemId" TEXT NOT NULL,
    "title" TEXT,
    "minPct" DECIMAL(6,2),
    "active" BOOLEAN NOT NULL DEFAULT true,
    "status" TEXT,
    "lastPrice" DECIMAL(14,2),
    "lastPct" DECIMAL(8,2),
    "suggestedPrice" DECIMAL(14,2),
    "suggestedPct" DECIMAL(8,2),
    "note" TEXT,
    "checkedAt" TIMESTAMP(3),
    "alertedAt" TIMESTAMP(3),
    "alertedPrice" DECIMAL(14,2),
    "createdByName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "marketplace_price_watches_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "marketplace_price_watches_tenantId_itemId_key" ON "marketplace_price_watches"("tenantId", "itemId");
CREATE INDEX "marketplace_price_watches_tenantId_active_idx" ON "marketplace_price_watches"("tenantId", "active");
