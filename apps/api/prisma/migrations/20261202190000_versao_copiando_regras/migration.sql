-- Nova versão de tabela: cópia das regras em segundo plano, em partes (versão de origem enquanto copia).
ALTER TABLE "freight_table_versions" ADD COLUMN "copyFromId" UUID;
