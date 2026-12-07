-- Qualidade do atendimento no WhatsApp: apontamentos (regras e IA) e a cor na conversa.
ALTER TABLE "whatsapp_conversations" ADD COLUMN "qualityLevel" TEXT;
ALTER TABLE "whatsapp_conversations" ADD COLUMN "qualityReason" TEXT;
ALTER TABLE "whatsapp_conversations" ADD COLUMN "qualityAt" TIMESTAMP(3);

CREATE TABLE "chat_quality_flags" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "conversationId" UUID NOT NULL,
    "numberId" UUID NOT NULL,
    "messageId" UUID,
    "code" TEXT NOT NULL,
    "level" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "snippet" TEXT,
    "author" TEXT,
    "aiVerdict" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),
    "resolvedByName" TEXT,
    CONSTRAINT "chat_quality_flags_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "chat_quality_flags_tenantId_createdAt_idx" ON "chat_quality_flags"("tenantId", "createdAt");
CREATE INDEX "chat_quality_flags_conversationId_resolvedAt_idx" ON "chat_quality_flags"("conversationId", "resolvedAt");
