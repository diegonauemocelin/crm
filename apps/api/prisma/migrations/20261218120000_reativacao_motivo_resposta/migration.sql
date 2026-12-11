-- Reativação: por que a mensagem do cliente não contou como resposta (automática, conversa arquivada, sem resposta).
ALTER TABLE "reactivation_members" ADD COLUMN "replyNote" TEXT;
