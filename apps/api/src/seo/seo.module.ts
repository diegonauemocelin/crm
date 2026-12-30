import { Module } from '@nestjs/common'
import { EmailModule } from '../email/email.module'
import { RastreamentoModule } from '../rastreamento/rastreamento.module'
import { DescricaoBlocosController } from './descricao-blocos.controller'
import { DescricaoBlocosService } from './descricao-blocos.service'
import { SeoAutoController } from './seo-automatico.controller'
import { SeoAutoService } from './seo-automatico.service'
import { SeoController } from './seo.controller'
import { SeoService } from './seo.service'

/** SEO do e-commerce (produtos da Magazord): nota, sugestões da IA gratuita, revisão, envio e desfazer; e a descrição em blocos. */
@Module({
  imports: [EmailModule, RastreamentoModule],
  controllers: [DescricaoBlocosController, SeoAutoController, SeoController],
  providers: [SeoService, DescricaoBlocosService, SeoAutoService],
})
export class SeoModule {}
