-- Cancelamento de CT-e que chegou (SEFAZ ou XML) antes do próprio CT-e: guardado para marcar o CT-e quando ele entrar.
CREATE TABLE "freight_cte_cancels" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "key" CHAR(44) NOT NULL,
    "protocol" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "freight_cte_cancels_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "freight_cte_cancels_tenantId_key_key" ON "freight_cte_cancels"("tenantId", "key");
