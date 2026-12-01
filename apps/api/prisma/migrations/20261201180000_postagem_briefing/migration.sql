-- Briefing do material da postagem (imagem, roteiro do vídeo, lâminas do carrossel), responsável pelo material,
-- histórico das alterações e o último lembrete de prazo enviado.
ALTER TABLE "social_posts" ADD COLUMN "briefing" TEXT;
ALTER TABLE "social_posts" ADD COLUMN "assigneeId" UUID;
ALTER TABLE "social_posts" ADD COLUMN "assigneeName" TEXT;
ALTER TABLE "social_posts" ADD COLUMN "history" JSONB NOT NULL DEFAULT '[]';
ALTER TABLE "social_posts" ADD COLUMN "remindedAt" TIMESTAMP(3);
