-- Tabela de frete: faixa de peso por volume (ex.: até 70 kg por volume).
ALTER TABLE "freight_tables" ADD COLUMN "weightPerVolume" BOOLEAN NOT NULL DEFAULT false;
