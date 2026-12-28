import { Module } from '@nestjs/common'
import { AtendimentoModule } from '../atendimento/atendimento.module'
import { ComprasAvisosController, ComprasAvisosService } from './avisos.service'
import { ComprasController } from './compras.controller'
import { ComprasService } from './compras.service'

/** Compras: fornecedores, tabelas de peças, busca para cotar, cotação pelo WhatsApp Web e avisos (ruptura e perdas). */
@Module({
  imports: [AtendimentoModule],
  controllers: [ComprasAvisosController, ComprasController],
  providers: [ComprasService, ComprasAvisosService],
})
export class ComprasModule {}
