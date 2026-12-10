import { Module } from '@nestjs/common'
import { AutomacoesModule } from '../automacoes/automacoes.module'
import { WhatsappModule } from '../whatsapp/whatsapp.module'
import { ReativacaoController } from './reativacao.controller'
import { ReativacaoService } from './reativacao.service'

/** Reativação de clientes adormecidos (listas do ERP, envio pelo WhatsApp do vendedor, fluxos e painel). */
@Module({
  imports: [WhatsappModule, AutomacoesModule],
  controllers: [ReativacaoController],
  providers: [ReativacaoService],
})
export class ReativacaoModule {}
