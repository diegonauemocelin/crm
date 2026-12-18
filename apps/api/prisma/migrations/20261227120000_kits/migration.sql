-- Kits e Combos: kits sugeridos ou montados, aprovados e cadastrados na Magazord e na Shopify.
CREATE TABLE "kits" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "code" SERIAL NOT NULL,
    "kind" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "machineBrand" TEXT,
    "machineModel" TEXT,
    "items" JSONB NOT NULL,
    "score" INTEGER NOT NULL DEFAULT 0,
    "discountPct" DECIMAL(5,2),
    "status" TEXT NOT NULL DEFAULT 'SUGERIDO',
    "stores" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "title" TEXT,
    "description" TEXT,
    "titleEs" TEXT,
    "descriptionEs" TEXT,
    "coverFileId" UUID,
    "mzCode" TEXT,
    "mzStatus" TEXT,
    "mzAt" TIMESTAMP(3),
    "mzError" TEXT,
    "mzSteps" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "shopifyId" TEXT,
    "shopifyStatus" TEXT,
    "shopifyAt" TIMESTAMP(3),
    "shopifyError" TEXT,
    "approvedAt" TIMESTAMP(3),
    "approvedByName" TEXT,
    "createdByName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "kits_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "kits_tenantId_key_key" ON "kits"("tenantId", "key");
CREATE UNIQUE INDEX "kits_tenantId_code_key" ON "kits"("tenantId", "code");
CREATE INDEX "kits_tenantId_status_idx" ON "kits"("tenantId", "status");
ALTER TABLE "kits" ADD CONSTRAINT "kits_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
