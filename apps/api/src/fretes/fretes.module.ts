import { EtiquetasController } from './etiquetas.controller'
import { EtiquetasService } from './etiquetas.service'
import { FretesSefazController } from './sefaz.controller'
import { SefazService } from './sefaz.service'
import { IntegracoesService } from './integracoes.service'
import { Module } from '@nestjs/common'
import { FilesModule } from '../files/files.module'
import { CotacaoService } from './cotacao.service'
import { FretesController } from './fretes.controller'
import { ImportacaoService } from './importacao.service'
import { PainelService } from './painel.service'
import { TabelasService } from './tabelas.service'
import { TransportadorasService } from './transportadoras.service'
import { CteService } from './cte.service'
import { FaturasService } from './faturas.service'
import { FretesOperacaoController } from './operacao.controller'
import { PedidosService } from './pedidos.service'
import { FretesRelatoriosService } from './relatorios.service'
import { TcarModule } from '../tcar/tcar.module'
import { NfeService } from './nfe.service'
import { FretesResumoSemanalService } from './resumo-semanal.service'
import { PoupancaService } from './poupanca.service'
import { RastreioService } from './rastreio.service'
import { MarketplaceTaxModule } from '../marketplaces/precos/impostos.module'
import { AppMovelModule } from '../app-movel/app-movel.module'
import { ColetasAvisoService } from './coletas-aviso.service'
import { RastreamentoModule } from '../rastreamento/rastreamento.module'
import { MarketplacesModule } from '../marketplaces/marketplaces.module'
import { MlTarifarioController, MlTarifarioWebhookController } from './ml-tarifario.controller'
import { MlTarifarioService } from './ml-tarifario.service'
import { MlMe1SituacaoController } from './ml-me1-situacao.controller'
import { MlMe1SituacaoService } from './ml-me1-situacao.service'

/** Gestão de fretes: transportadoras, tabelas versionadas, motor de cálculo, importação de planilhas e cotações por filial. */
@Module({
  imports: [FilesModule, TcarModule, MarketplaceTaxModule, AppMovelModule, RastreamentoModule, MarketplacesModule],
  controllers: [FretesController, FretesOperacaoController, FretesSefazController, MlTarifarioController, MlTarifarioWebhookController, EtiquetasController, MlMe1SituacaoController],
  providers: [PainelService, TransportadorasService, TabelasService, ImportacaoService, CotacaoService, PedidosService, CteService, FaturasService, FretesRelatoriosService, SefazService, IntegracoesService, NfeService, FretesResumoSemanalService, PoupancaService, RastreioService, ColetasAvisoService, MlTarifarioService, EtiquetasService, MlMe1SituacaoService],
  exports: [IntegracoesService, CotacaoService],
})
export class FretesModule {}
