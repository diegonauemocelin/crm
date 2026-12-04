-- Estado e cidade de entrega do pedido da loja (mapa de vendas de pedidos sem cliente cadastrado).
ALTER TABLE "ecommerce_orders" ADD COLUMN "state" CHAR(2);
ALTER TABLE "ecommerce_orders" ADD COLUMN "city" TEXT;
ALTER TABLE "ecommerce_orders" ADD COLUMN "addressAt" TIMESTAMP(3);
