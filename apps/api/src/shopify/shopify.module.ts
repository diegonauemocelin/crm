import { Module } from '@nestjs/common'
import { RastreamentoModule } from '../rastreamento/rastreamento.module'
import { ShopifyController } from './shopify.controller'
import { ShopifyService } from './shopify.service'

/** Loja internacional no Shopify, alimentada pelo catálogo da Magazord. */
@Module({
  imports: [RastreamentoModule],
  controllers: [ShopifyController],
  providers: [ShopifyService],
  exports: [ShopifyService],
})
export class ShopifyModule {}
