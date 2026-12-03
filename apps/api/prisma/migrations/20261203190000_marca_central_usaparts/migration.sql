-- Nome do sistema da Usaparts (pedido de 03/12/2026): "Central Usaparts", com o título e o subtítulo do login.
-- Só dados (Configurações › Marca); o resto da marca (cores, logos, nome curto) continua como está.
INSERT INTO "tenant_settings" ("id", "tenantId", "key", "value", "updatedAt")
SELECT gen_random_uuid(), t."id", 'branding',
  '{"appName": "Central Usaparts", "loginTitle": "Bem-vindo à Central Usaparts", "loginSubtitle": "Atendimento, vendas, marketing e fretes da linha amarela num lugar só."}'::jsonb,
  now()
FROM "tenants" t
ON CONFLICT ("tenantId", "key") DO UPDATE
SET "value" = "tenant_settings"."value"::jsonb || EXCLUDED."value"::jsonb, "updatedAt" = now();
