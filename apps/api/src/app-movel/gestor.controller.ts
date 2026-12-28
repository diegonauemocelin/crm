import { Body, Controller, Get, Put } from '@nestjs/common'
import { ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import { IsBoolean, IsInt, IsOptional, Max, Min } from 'class-validator'
import { CurrentUser } from '../common/decorators'
import type { AuthUser } from '../common/types'
import { GestorService } from './gestor.service'

class AvisoDto {
  @ApiProperty() @IsBoolean() enabled!: boolean
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(500) threshold?: number
}

/** Painel do gestor no app do celular (vendas de hoje, fila parada e vendedores sem retorno). */
@ApiTags('App no celular')
@Controller('app/gestor')
export class GestorController {
  constructor(private readonly gestor: GestorService) {}

  @Get()
  panel(@CurrentUser() user: AuthUser) {
    return this.gestor.panel(user)
  }

  /** Aviso no celular quando a fila parar (liga/desliga para quem pediu; o limite vale para a empresa). */
  @Put('aviso')
  aviso(@CurrentUser() user: AuthUser, @Body() dto: AvisoDto) {
    return this.gestor.setAviso(user, dto)
  }
}
