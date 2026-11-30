-- Concorrentes do e-commerce: sites de outras lojas e o preço dos produtos deles (lido do que o site publica).
CREATE TABLE "ecom_competitors" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "site" TEXT NOT NULL,
    "platform" TEXT NOT NULL DEFAULT 'SITEMAP',
    "platformName" TEXT,
    "productUrls" INTEGER NOT NULL DEFAULT 0,
    "itemsRead" INTEGER NOT NULL DEFAULT 0,
    "lastSyncAt" TIMESTAMP(3),
    "lastFullAt" TIMESTAMP(3),
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ecom_competitors_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ecom_competitors_tenantId_site_key" ON "ecom_competitors"("tenantId", "site");

CREATE TABLE "ecom_competitor_items" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "competitorId" UUID NOT NULL,
    "url" TEXT NOT NULL,
    "name" TEXT,
    "sku" TEXT,
    "codes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "price" DECIMAL(14,2),
    "previousPrice" DECIMAL(14,2),
    "priceChangedAt" TIMESTAMP(3),
    "inStock" BOOLEAN,
    "followed" BOOLEAN NOT NULL DEFAULT false,
    "linkedSku" TEXT,
    "syncedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ecom_competitor_items_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ecom_competitor_items_competitorId_url_key" ON "ecom_competitor_items"("competitorId", "url");
CREATE INDEX "ecom_competitor_items_tenantId_idx" ON "ecom_competitor_items"("tenantId");
CREATE INDEX "ecom_competitor_items_codes_idx" ON "ecom_competitor_items" USING GIN ("codes");
ALTER TABLE "ecom_competitor_items" ADD CONSTRAINT "ecom_competitor_items_competitorId_fkey" FOREIGN KEY ("competitorId") REFERENCES "ecom_competitors"("id") ON DELETE CASCADE ON UPDATE CASCADE;
