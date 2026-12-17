-- Rastreio dos envios do Mercado Livre: número do pedido no marketplace (pedido da Magazord) e o envio achado.
ALTER TABLE "ecommerce_orders" ADD COLUMN "marketplaceOrderId" TEXT;
ALTER TABLE "ecommerce_orders" ADD COLUMN "marketplaceAt" TIMESTAMP(3);
ALTER TABLE "freight_shipments" ADD COLUMN "mlShipmentId" TEXT;
