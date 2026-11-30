-- Transportadora: só cotar as cidades da lista de cidades atendidas (regiões importadas ou o site).
ALTER TABLE "freight_carriers" ADD COLUMN "onlyListedCities" BOOLEAN NOT NULL DEFAULT false;
