import { Module } from '@nestjs/common'
import { AtendimentoModule } from '../atendimento/atendimento.module'
import { WhatsappModule } from '../whatsapp/whatsapp.module'
import { GestorController } from './gestor.controller'
import { GestorService } from './gestor.service'

/** Painel do gestor no app do celular: junta pré-vendas, chat e pedidos da loja (o PushService vem do AppMovelModule). */
@Module({
  imports: [AtendimentoModule, WhatsappModule],
  controllers: [GestorController],
  providers: [GestorService],
})
export class GestorModule {}
