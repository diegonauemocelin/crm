import { Module } from '@nestjs/common'
import { ComprasController } from './compras.controller'
import { ComprasService } from './compras.service'

/** Compras: fornecedores, tabelas de peças, busca para cotar e cotação pelo WhatsApp Web. */
@Module({
  controllers: [ComprasController],
  providers: [ComprasService],
})
export class ComprasModule {}
