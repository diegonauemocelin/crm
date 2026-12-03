import { Body, Controller, Get, HttpCode, Post, Put, Query } from '@nestjs/common'
import { ApiTags } from '@nestjs/swagger'
import { CurrentUser } from '../common/decorators'
import type { AuthUser } from '../common/types'
import type { ServerAlertConfig } from './monitor'
import { MonitorService } from './monitor.service'

/** Administração › Monitoramento (só o Administrador). */
@ApiTags('Monitoramento')
@Controller('monitoramento')
export class MonitorController {
  constructor(private readonly svc: MonitorService) {}

  @Get()
  view(@CurrentUser() user: AuthUser, @Query('horas') horas?: string) {
    const h = [1, 6, 24, 72, 168].includes(Number(horas)) ? Number(horas) : 24
    return this.svc.view(user, h)
  }

  /** Avisos do servidor: e-mails que recebem e limites (memória, disco). */
  @Get('avisos')
  alerts(@CurrentUser() user: AuthUser) {
    return this.svc.alertConfig(user)
  }

  @Put('avisos')
  saveAlerts(@CurrentUser() user: AuthUser, @Body() body: Partial<ServerAlertConfig>) {
    return this.svc.saveAlertConfig(user, body ?? {})
  }

  @Post('avisos/teste')
  @HttpCode(200)
  testAlerts(@CurrentUser() user: AuthUser) {
    return this.svc.testAlert(user)
  }
}
