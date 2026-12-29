-- Automações da loja: cupom (criado à mão na Magazord) e desconto (%) de cada fluxo, para {cupom} e {desconto}.
ALTER TABLE "automations" ADD COLUMN "coupon" TEXT;
ALTER TABLE "automations" ADD COLUMN "discount" INTEGER;
