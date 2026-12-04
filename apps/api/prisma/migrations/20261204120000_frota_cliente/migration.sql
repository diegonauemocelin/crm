-- Frota do cliente (máquinas de cada cliente) e lembretes de recompra.
CREATE TABLE "customer_machines" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "leadId" UUID NOT NULL,
    "brand" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "serial" TEXT,
    "year" INTEGER,
    "hoursPerDay" DOUBLE PRECISION,
    "hourMeter" INTEGER,
    "hourMeterAt" TIMESTAMP(3),
    "notes" TEXT,
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "customer_machines_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "machine_reminders" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "machineId" UUID NOT NULL,
    "item" TEXT NOT NULL,
    "sku" TEXT,
    "intervalHours" INTEGER,
    "intervalDays" INTEGER,
    "lastDoneAt" TIMESTAMP(3) NOT NULL,
    "nextAt" TIMESTAMP(3) NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "lastSentAt" TIMESTAMP(3),
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "machine_reminders_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "customer_machines_tenantId_leadId_idx" ON "customer_machines"("tenantId", "leadId");
CREATE INDEX "customer_machines_tenantId_brand_idx" ON "customer_machines"("tenantId", "brand");
CREATE INDEX "machine_reminders_tenantId_active_nextAt_idx" ON "machine_reminders"("tenantId", "active", "nextAt");
CREATE INDEX "machine_reminders_machineId_idx" ON "machine_reminders"("machineId");

ALTER TABLE "customer_machines" ADD CONSTRAINT "customer_machines_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "leads"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "machine_reminders" ADD CONSTRAINT "machine_reminders_machineId_fkey" FOREIGN KEY ("machineId") REFERENCES "customer_machines"("id") ON DELETE CASCADE ON UPDATE CASCADE;
