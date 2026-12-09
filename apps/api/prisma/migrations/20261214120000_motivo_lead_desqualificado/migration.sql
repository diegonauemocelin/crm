-- Motivo de perda "Lead desqualificado" em todas as empresas (quem já tem o nome fica como está).
INSERT INTO "lookup_items" ("id", "tenantId", "type", "name", "active", "createdAt")
SELECT gen_random_uuid(), t."id", 'MOTIVO_PERDA'::"LookupType", 'Lead desqualificado', true, now()
FROM "tenants" t
ON CONFLICT ("tenantId", "type", "name") DO NOTHING;
