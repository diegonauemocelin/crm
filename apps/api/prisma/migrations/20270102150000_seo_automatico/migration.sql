-- SEO automático dos produtos da loja: fila do "Aplicar em todos" e o último texto enviado pelo CRM (conferência diária).
CREATE TABLE "seo_auto_items" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "seoProductId" UUID NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'NENHUM',
    "priority" INTEGER NOT NULL DEFAULT 0,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "queuedAt" TIMESTAMP(3),
    "processedAt" TIMESTAMP(3),
    "sent" JSONB NOT NULL DEFAULT '{}',
    "sentAt" TIMESTAMP(3),
    "driftFields" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "driftValues" JSONB,
    "driftAt" TIMESTAMP(3),
    "resentAt" TIMESTAMP(3),
    "resendCount" INTEGER NOT NULL DEFAULT 0,
    "checkedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "seo_auto_items_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "seo_auto_items_seoProductId_key" ON "seo_auto_items"("seoProductId");
CREATE INDEX "seo_auto_items_tenantId_status_priority_idx" ON "seo_auto_items"("tenantId", "status", "priority");
ALTER TABLE "seo_auto_items" ADD CONSTRAINT "seo_auto_items_seoProductId_fkey" FOREIGN KEY ("seoProductId") REFERENCES "seo_products"("id") ON DELETE CASCADE ON UPDATE CASCADE;
