import { Module } from '@nestjs/common'
import { EcommerceConcorrentesController } from './ecommerce-concorrentes.controller'
import { EcommerceConcorrentesService } from './ecommerce-concorrentes.service'

@Module({
  controllers: [EcommerceConcorrentesController],
  providers: [EcommerceConcorrentesService],
})
export class EcommerceConcorrentesModule {}
