-- Garantia e Devoluções: chamados (a partir da conversa do cliente) e o histórico de cada um.
CREATE TABLE "warranty_claims" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'GARANTIA',
    "stage" TEXT NOT NULL DEFAULT 'ANALISE',
    "outcome" TEXT,
    "leadId" UUID,
    "conversationId" UUID,
    "customerName" TEXT,
    "phone" TEXT,
    "zip" TEXT,
    "orderCode" TEXT,
    "invoiceNumber" TEXT,
    "sku" TEXT,
    "partName" TEXT NOT NULL,
    "partBrand" TEXT,
    "supplier" TEXT,
    "machine" TEXT,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "defect" TEXT NOT NULL,
    "reason" TEXT NOT NULL DEFAULT 'DEFEITO',
    "fileIds" TEXT[],
    "notes" TEXT,
    "freightQuoteId" UUID,
    "freightValue" DECIMAL(12,2),
    "refundValue" DECIMAL(12,2),
    "notify" BOOLEAN NOT NULL DEFAULT true,
    "assignedUserId" UUID,
    "createdById" UUID,
    "createdByName" TEXT,
    "closedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "warranty_claims_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "warranty_events" (
    "id" UUID NOT NULL,
    "claimId" UUID NOT NULL,
    "stage" TEXT,
    "text" TEXT NOT NULL,
    "notice" TEXT,
    "userName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "warranty_events_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "warranty_claims_tenantId_number_key" ON "warranty_claims"("tenantId", "number");
CREATE INDEX "warranty_claims_tenantId_stage_idx" ON "warranty_claims"("tenantId", "stage");
CREATE INDEX "warranty_claims_tenantId_createdAt_idx" ON "warranty_claims"("tenantId", "createdAt");
CREATE INDEX "warranty_claims_leadId_idx" ON "warranty_claims"("leadId");
CREATE INDEX "warranty_events_claimId_createdAt_idx" ON "warranty_events"("claimId", "createdAt");

ALTER TABLE "warranty_events" ADD CONSTRAINT "warranty_events_claimId_fkey" FOREIGN KEY ("claimId") REFERENCES "warranty_claims"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Quem já trabalha no Pós-Vendas passa a ver e tratar os chamados (o administrador ajusta nos perfis).
INSERT INTO "role_permissions" ("id", "roleId", "module", "canView", "canCreate", "canEdit", "canDelete", "canExport", "scope")
SELECT gen_random_uuid(), r.id, 'garantia', p."canView", p."canCreate", p."canEdit", false, p."canExport", 'ALL'
FROM "roles" r
JOIN "role_permissions" p ON p."roleId" = r.id AND p."module" = 'pos_vendas' AND p."canView"
WHERE r."isSystem" = false
  AND NOT EXISTS (SELECT 1 FROM "role_permissions" x WHERE x."roleId" = r.id AND x."module" = 'garantia');
