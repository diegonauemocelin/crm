-- Captura de CT-e por CNPJ (matriz e filiais): primeira leitura completa.
ALTER TABLE "freight_sefaz_configs" ADD COLUMN "catchUp" BOOLEAN NOT NULL DEFAULT false;

-- A matriz lê de novo desde o começo do que a SEFAZ guarda, uma vez, para não faltar CT-e (os que já estão no CRM contam como repetidos).
UPDATE "freight_sefaz_configs" SET "lastNsu" = '0', "maxNsu" = NULL, "nextAllowedAt" = NULL, "catchUp" = true WHERE "certEnc" IS NOT NULL;
