-- Busca da SEFAZ: o que veio e não virou CT-e novo (tipo, chave e motivo)
-- AlterTable
ALTER TABLE "freight_sefaz_runs" ADD COLUMN     "details" JSONB;

