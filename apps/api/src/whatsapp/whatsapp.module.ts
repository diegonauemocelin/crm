import { Module } from '@nestjs/common'
import { CapturaModule } from '../captura/captura.module'
import { EmailModule } from '../email/email.module'
import { LeadsModule } from '../leads/leads.module'
import { ChatController, WhatsappRulesController } from './chat.controller'
import { ChatService } from './chat.service'
import { WhatsappDashboardService } from './dashboard.service'
import { DiaSeguinteService } from './dia-seguinte.service'
import { PerdasIaController, PerdasIaService } from './perdas-ia.service'
import { RelatorioSemanalController, RelatorioSemanalService } from './relatorio-semanal.service'
import { RepasseService } from './repasse.service'
import { ReativacaoService } from './reativacao.service'
import { ResumoVendedoresService } from './resumo-vendedores.service'
import { FluxosController, SetoresController, WhatsappController, WhatsappWebhookController } from './whatsapp.controller'
import { FluxosService } from './fluxos.service'
import { SetoresService } from './setores.service'
import { IaChatService } from './ia-chat.service'
import { ChatQualityController, ChatQualityService } from './qualidade.service'
import { WhatsappService } from './whatsapp.service'
import { GruposEnvioController } from './grupos-envio.controller'
import { GruposEnvioService } from './grupos-envio.service'

/** Fase 9: números de WhatsApp da empresa pela Evolution API (conexão por QR Code, limites de números e de conexões). */
@Module({
  imports: [LeadsModule, CapturaModule, EmailModule],
  controllers: [WhatsappController, WhatsappWebhookController, SetoresController, FluxosController, ChatController, WhatsappRulesController, RelatorioSemanalController, PerdasIaController, ChatQualityController, GruposEnvioController],
  providers: [WhatsappService, ChatService, WhatsappDashboardService, DiaSeguinteService, RepasseService, ReativacaoService, ResumoVendedoresService, RelatorioSemanalService, PerdasIaService, SetoresService, FluxosService, IaChatService, ChatQualityService, GruposEnvioService],
  exports: [WhatsappService, ChatService],
})
export class WhatsappModule {}
