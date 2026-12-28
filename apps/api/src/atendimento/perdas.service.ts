import { Controller, Get, Injectable, Query } from '@nestjs/common'
import { ApiTags } from '@nestjs/swagger'
import { CurrentUser, RequirePermission } from '../common/decorators'
import type { AuthUser } from '../common/types'
import { PrismaService } from '../prisma/prisma.service'
import { type LossRow, lossReport, monthOf } from './perdas'

/** Pré-Vendas › Perdas do mês: por que as vendas não saíram, e o que vai para Compras. */
@Injectable()
export class PerdasService {
  constructor(private readonly prisma: PrismaService) {}

  private async rows(tenantId: string, from: Date, to: Date): Promise<LossRow[]> {
    const recs = await this.prisma.serviceRecord.findMany({
      where: { tenantId, kind: 'PRE_VENDAS', deletedAt: null, saleStatus: 'NAO', resultAt: { gte: from, lt: to } },
      select: { id: true, name: true, notes: true, resultAt: true, brandIds: true, partTypeIds: true, lostReason: { select: { name: true } }, seller: { select: { name: true } } },
      take: 5000,
    })
    const ids = [...new Set(recs.flatMap((r) => [...r.brandIds, ...r.partTypeIds]))]
    const names = new Map((await this.prisma.lookupItem.findMany({ where: { tenantId, id: { in: ids } }, select: { id: true, name: true } })).map((l) => [l.id, l.name]))
    return recs.map((r) => ({
      id: r.id,
      name: r.name,
      reason: r.lostReason?.name ?? null,
      seller: r.seller?.name ?? null,
      brands: r.brandIds.map((i) => names.get(i)).filter((x): x is string => !!x),
      parts: r.partTypeIds.map((i) => names.get(i)).filter((x): x is string => !!x),
      notes: r.notes,
      at: r.resultAt!,
    }))
  }

  /** Relatório do mês (AAAA-MM; vazio = o atual), comparado com o anterior. */
  async report(user: AuthUser, month?: string) {
    const m = monthOf(month)
    const [cur, prev, finished] = await Promise.all([
      this.rows(user.tenantId, m.from, m.to),
      this.rows(user.tenantId, m.prevFrom, m.from),
      this.prisma.serviceRecord.count({ where: { tenantId: user.tenantId, kind: 'PRE_VENDAS', deletedAt: null, saleStatus: { in: ['SIM', 'NAO'] }, resultAt: { gte: m.from, lt: m.to } } }),
    ])
    return { month: m.key, ...lossReport(cur, prev, finished) }
  }

  /** Para Compras: os grupos de perda por estoque, preço e prazo do mês. */
  async purchaseGroups(tenantId: string, month?: string) {
    const m = monthOf(month)
    return { month: m.key, groups: lossReport(await this.rows(tenantId, m.from, m.to), [], 0).purchase }
  }
}

@ApiTags('Atendimento')
@Controller('atendimentos/perdas')
export class PerdasController {
  constructor(private readonly perdas: PerdasService) {}

  @Get()
  @RequirePermission('pre_vendas', 'view')
  report(@CurrentUser() user: AuthUser, @Query('mes') month?: string) {
    return this.perdas.report(user, month)
  }
}
