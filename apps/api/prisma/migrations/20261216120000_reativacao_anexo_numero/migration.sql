-- Envio da reativação: anexo do computador (imagem, PDF, vídeo) com o nome do arquivo, e número fixo que envia.
ALTER TABLE "reactivation_sends" ADD COLUMN "fileName" TEXT;
ALTER TABLE "reactivation_sends" ADD COLUMN "numberId" UUID;
