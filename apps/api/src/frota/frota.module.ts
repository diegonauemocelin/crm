import { Module } from '@nestjs/common'
import { WhatsappModule } from '../whatsapp/whatsapp.module'
import { FrotaController } from './frota.controller'
import { FrotaService } from './frota.service'

/** Frota do cliente (máquinas de cada cliente) e lembretes de recompra. */
@Module({
  imports: [WhatsappModule],
  controllers: [FrotaController],
  providers: [FrotaService],
})
export class FrotaModule {}
