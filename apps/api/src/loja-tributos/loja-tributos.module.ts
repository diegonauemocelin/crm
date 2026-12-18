import { Module } from '@nestjs/common'
import { LojaTributosController } from './loja-tributos.controller'

/** Transparência dos tributos (CBS e IBS) na loja virtual. */
@Module({ controllers: [LojaTributosController] })
export class LojaTributosModule {}
