import { Module } from '@nestjs/common'
import { LeadsModule } from '../leads/leads.module'
import { RastreamentoModule } from '../rastreamento/rastreamento.module'
import { EmailController, EmailTrackingController } from './email.controller'
import { EmailService } from './email.service'
import { EmailAiService } from './ia.service'
import { EmailDashboardService } from './painel.service'
import { EmailValidationService } from './validacao.service'
import { EmailPlanService } from './plano-ia.service'

/** Fase 5: e-mail marketing (segmentos, campanhas em blocos, envio pelo SMTP, aberturas e cliques). */
@Module({
  imports: [LeadsModule, RastreamentoModule],
  controllers: [EmailController, EmailTrackingController],
  providers: [EmailService, EmailAiService, EmailDashboardService, EmailValidationService, EmailPlanService],
  exports: [EmailService, EmailAiService],
})
export class EmailModule {}
