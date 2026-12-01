-- Texto da postagem já aprovado (plano com IA ou aprovado sem o material): com a mídia, sai agendada direto.
ALTER TABLE "social_posts" ADD COLUMN "preApproved" BOOLEAN NOT NULL DEFAULT false;
