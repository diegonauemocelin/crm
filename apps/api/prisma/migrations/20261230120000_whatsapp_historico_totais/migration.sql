-- Totais da importação do histórico do aparelho (o que o WhatsApp mandou).
ALTER TABLE "whatsapp_numbers" ADD COLUMN "historyStats" JSONB;
