-- Resumo da conversa do WhatsApp pela IA (Gemini), guardado até chegar mensagem nova.
ALTER TABLE "whatsapp_conversations" ADD COLUMN "aiSummary" JSONB, ADD COLUMN "aiSummaryFor" TIMESTAMP(3);
