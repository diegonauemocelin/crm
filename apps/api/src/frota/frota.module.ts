import { Module } from '@nestjs/common'
import { WhatsappModule } from '../whatsapp/whatsapp.module'
import { FrotaController } from './frota.controller'
import { FrotaService } from './frota.service'
import { RecompraLojaController, RecompraLojaService } from './recompra-loja.service'

/** Frota do cliente (máquinas de cada cliente) e lembretes de recompra. */
@Module({
  imports: [WhatsappModule],
  controllers: [FrotaController, RecompraLojaController],
  providers: [FrotaService, RecompraLojaService],
})
export class FrotaModule {}
