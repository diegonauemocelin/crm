-- CreateTable
CREATE TABLE "reactivation_lists" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'CONSUMIDOR',
    "createdByName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "reactivation_lists_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reactivation_members" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "listId" UUID NOT NULL,
    "leadId" UUID,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "sellerName" TEXT,
    "sellerId" UUID,
    "state" TEXT,
    "branch" TEXT,
    "registeredAt" DATE,
    "lastSaleAt" DATE,
    "revenue360" DECIMAL(14,2),
    "phone" TEXT,
    "firstSentAt" TIMESTAMP(3),
    "lastSentAt" TIMESTAMP(3),
    "sentCount" INTEGER NOT NULL DEFAULT 0,
    "respondedAt" TIMESTAMP(3),
    "recordId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "reactivation_members_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reactivation_sends" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "listId" UUID NOT NULL,
    "text" TEXT NOT NULL,
    "imageId" UUID,
    "status" TEXT NOT NULL DEFAULT 'FILA',
    "total" INTEGER NOT NULL DEFAULT 0,
    "createdByName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "reactivation_sends_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reactivation_send_items" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "sendId" UUID NOT NULL,
    "memberId" UUID NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDENTE',
    "numberId" UUID,
    "sentAt" TIMESTAMP(3),
    "error" TEXT,

    CONSTRAINT "reactivation_send_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "reactivation_lists_tenantId_idx" ON "reactivation_lists"("tenantId");

-- CreateIndex
CREATE INDEX "reactivation_members_tenantId_leadId_idx" ON "reactivation_members"("tenantId", "leadId");

-- CreateIndex
CREATE UNIQUE INDEX "reactivation_members_listId_code_key" ON "reactivation_members"("listId", "code");

-- CreateIndex
CREATE INDEX "reactivation_sends_tenantId_status_idx" ON "reactivation_sends"("tenantId", "status");

-- CreateIndex
CREATE INDEX "reactivation_send_items_sendId_status_idx" ON "reactivation_send_items"("sendId", "status");

