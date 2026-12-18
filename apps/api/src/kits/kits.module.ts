import { Module } from '@nestjs/common'
import { RastreamentoModule } from '../rastreamento/rastreamento.module'
import { ShopifyModule } from '../shopify/shopify.module'
import { KitsPublishService } from './kits-publish.service'
import { KitsController } from './kits.controller'
import { KitsService } from './kits.service'

/** Kits e Combos: kits sugeridos pelas vendas e pela máquina, montados à mão, aprovados e cadastrados nas lojas. */
@Module({
  imports: [RastreamentoModule, ShopifyModule],
  controllers: [KitsController],
  providers: [KitsService, KitsPublishService],
})
export class KitsModule {}
