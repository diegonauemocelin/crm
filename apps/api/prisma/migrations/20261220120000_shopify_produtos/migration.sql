-- CreateTable
CREATE TABLE "shopify_products" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "storeProductId" UUID NOT NULL,
    "shopifyProductId" TEXT,
    "variantId" TEXT,
    "inventoryItemId" TEXT,
    "contentHash" TEXT,
    "stockSent" INTEGER,
    "priceSent" DECIMAL(12,2),
    "detailAt" TIMESTAMP(3),
    "description" TEXT,
    "images" JSONB,
    "categories" JSONB,
    "attributes" JSONB,
    "ai" JSONB,
    "aiHash" TEXT,
    "aiAt" TIMESTAMP(3),
    "aiError" TEXT,
    "syncedAt" TIMESTAMP(3),
    "error" TEXT,
    "errorAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "shopify_products_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "shopify_products_storeProductId_key" ON "shopify_products"("storeProductId");

-- CreateIndex
CREATE INDEX "shopify_products_tenantId_error_idx" ON "shopify_products"("tenantId", "error");

-- AddForeignKey
ALTER TABLE "shopify_products" ADD CONSTRAINT "shopify_products_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shopify_products" ADD CONSTRAINT "shopify_products_storeProductId_fkey" FOREIGN KEY ("storeProductId") REFERENCES "store_products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

