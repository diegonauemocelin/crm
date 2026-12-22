import { Module } from '@nestjs/common'
import { AppLojaController } from './app-loja.controller'
import { AppLojaService } from './app-loja.service'

/** Marketing › App da loja: números do app (GA4) e notificações pelo Firebase Cloud Messaging. */
@Module({ controllers: [AppLojaController], providers: [AppLojaService] })
export class AppLojaModule {}
