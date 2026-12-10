-- Envio da reativação com início programado (vazio = começa já).
ALTER TABLE "reactivation_sends" ADD COLUMN "startAt" TIMESTAMP(3);
