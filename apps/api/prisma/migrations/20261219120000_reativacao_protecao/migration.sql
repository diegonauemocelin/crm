-- Reativação: proteção do número (cliente que pediu para sair, motivo da pausa automática, linha de saída no texto).
ALTER TABLE "reactivation_members" ADD COLUMN "optOutAt" TIMESTAMP(3);
ALTER TABLE "reactivation_sends" ADD COLUMN "pauseReason" TEXT;
ALTER TABLE "reactivation_sends" ADD COLUMN "optOutLine" BOOLEAN NOT NULL DEFAULT true;
