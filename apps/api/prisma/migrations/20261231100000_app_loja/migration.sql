-- Marketing › App da loja: notificações do app da loja pelo Firebase Cloud Messaging (por tópico).

-- CreateEnum
CREATE TYPE "AppPushStatus" AS ENUM ('RASCUNHO', 'AGENDADO', 'ENVIANDO', 'ENVIADO', 'CANCELADO', 'ERRO');

-- CreateTable
CREATE TABLE "app_push_campaigns" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "title" TEXT NOT NULL DEFAULT '',
    "body" TEXT NOT NULL DEFAULT '',
    "imageFileId" UUID,
    "imageUrl" TEXT,
    "channelId" TEXT,
    "sound" BOOLEAN NOT NULL DEFAULT true,
    "ttlSeconds" INTEGER,
    "analyticsLabel" TEXT,
    "data" JSONB NOT NULL DEFAULT '{}',
    "status" "AppPushStatus" NOT NULL DEFAULT 'RASCUNHO',
    "scheduledAt" TIMESTAMP(3),
    "sentAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "target" TEXT,
    "fcmMessageId" TEXT,
    "error" TEXT,
    "createdById" UUID,
    "createdByName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "app_push_campaigns_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "app_push_campaigns_tenantId_status_idx" ON "app_push_campaigns"("tenantId", "status");

-- CreateIndex
CREATE INDEX "app_push_campaigns_status_scheduledAt_idx" ON "app_push_campaigns"("status", "scheduledAt");

-- Quem já cuida do Web Push passa a ver e usar o App da loja com as mesmas permissões.
INSERT INTO "role_permissions" ("id", "roleId", "module", "canView", "canCreate", "canEdit", "canDelete", "canExport", "scope")
SELECT gen_random_uuid(), "roleId", 'app_loja', "canView", "canCreate", "canEdit", "canDelete", false, 'ALL'
FROM "role_permissions" WHERE "module" = 'web_push'
ON CONFLICT ("roleId", "module") DO NOTHING;
