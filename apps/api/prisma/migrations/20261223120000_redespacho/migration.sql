-- Redespacho: transportadora que faz redespacho e tabela de redespacho (sai do Centro Logístico)
-- AlterTable
ALTER TABLE "freight_carriers" ADD COLUMN     "redispatch" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "freight_tables" ADD COLUMN     "redispatch" BOOLEAN NOT NULL DEFAULT false;

