-- Envio programado para grupos do WhatsApp (e a partir de postagens).
ALTER TABLE "social_posts" ADD COLUMN "whatsapp" JSONB, ADD COLUMN "whatsappSendId" UUID;

CREATE TABLE "whatsapp_broadcasts" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "numberId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "text" TEXT NOT NULL DEFAULT '',
    "files" JSONB NOT NULL DEFAULT '[]',
    "groups" JSONB NOT NULL DEFAULT '[]',
    "runs" TIMESTAMP(3)[] DEFAULT ARRAY[]::TIMESTAMP(3)[],
    "nextRunAt" TIMESTAMP(3),
    "gapMin" INTEGER NOT NULL DEFAULT 2,
    "gapMax" INTEGER NOT NULL DEFAULT 10,
    "status" TEXT NOT NULL DEFAULT 'ATIVO',
    "postId" UUID,
    "createdById" UUID,
    "createdByName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "whatsapp_broadcasts_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "whatsapp_broadcasts_tenantId_createdAt_idx" ON "whatsapp_broadcasts"("tenantId", "createdAt");
CREATE INDEX "whatsapp_broadcasts_status_nextRunAt_idx" ON "whatsapp_broadcasts"("status", "nextRunAt");

CREATE TABLE "whatsapp_broadcast_sends" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "broadcastId" UUID NOT NULL,
    "runAt" TIMESTAMP(3) NOT NULL,
    "jid" TEXT NOT NULL,
    "name" TEXT,
    "status" TEXT NOT NULL DEFAULT 'AGUARDANDO',
    "dueAt" TIMESTAMP(3) NOT NULL,
    "sentAt" TIMESTAMP(3),
    "error" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "whatsapp_broadcast_sends_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "whatsapp_broadcast_sends_status_dueAt_idx" ON "whatsapp_broadcast_sends"("status", "dueAt");
CREATE INDEX "whatsapp_broadcast_sends_broadcastId_runAt_idx" ON "whatsapp_broadcast_sends"("broadcastId", "runAt");
ALTER TABLE "whatsapp_broadcast_sends" ADD CONSTRAINT "whatsapp_broadcast_sends_broadcastId_fkey" FOREIGN KEY ("broadcastId") REFERENCES "whatsapp_broadcasts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
