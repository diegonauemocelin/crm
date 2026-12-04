-- Automação: sai do fluxo quando o lead responde no WhatsApp.
ALTER TABLE "automations" ADD COLUMN "exitOnReply" BOOLEAN NOT NULL DEFAULT false;
