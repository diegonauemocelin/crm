import { Module } from '@nestjs/common'
import { WhatsappModule } from '../whatsapp/whatsapp.module'
import { GarantiaController } from './garantia.controller'
import { GarantiaService } from './garantia.service'

/** Garantia e devoluções: chamados a partir da conversa, etapas, avisos ao cliente e relatório de defeitos. */
@Module({
  imports: [WhatsappModule],
  controllers: [GarantiaController],
  providers: [GarantiaService],
})
export class GarantiaModule {}
