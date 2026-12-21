-- Números com "Importar mensagens do aparelho": as conversas que a importação tinha arquivado voltam para a lista do chat
-- (como no celular). As não lidas do celular entram na próxima importação (desconectar e ler o QR Code de novo).
UPDATE "whatsapp_conversations" c
SET "status" = 'ABERTA', "closedAt" = NULL, "closedByName" = NULL
FROM "whatsapp_numbers" n
WHERE c."numberId" = n."id" AND n."importHistory" = true AND n."deletedAt" IS NULL
  AND c."status" = 'ARQUIVADA' AND c."closedByName" = 'Histórico do WhatsApp';
