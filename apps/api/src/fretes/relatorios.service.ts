import { BadRequestException, Injectable } from '@nestjs/common'
import type { AuthUser } from '../common/types'
import { can } from '../common/permissions'
import { Prisma } from '../generated/prisma/client'
import { PrismaService } from '../prisma/prisma.service'
import { allowedUnits, assertCan, assertUnit } from './acesso'
import { REC_TYPE_LABEL, type RecType } from './conciliacao'
import { CteService } from './cte.service'
import { todayUtc } from './tabelas.service'
import { type ChannelFact, type ChannelMap, channelPanel, SALES_CHANNELS, type SalesChannel, sellerKey } from './canais'
import { type CteFact, summarize } from './gerencial'
import { SettingsService } from '../settings/settings.service'
import { sefazSituation } from './sefaz-situacao'
import { carrierIdsOf, expandCarrierFilter } from './filtro-transportadoras'

type ColType = 'text' | 'money' | 'int' | 'pct' | 'date' | 'num'
interface Report {
  title: string
  description: string
  columns: { key: string; label: string; type: ColType }[]
  rows: Record<string, string | number | null>[]
}

export const REPORTS = {
  transportadoras: 'Gastos e desempenho por transportadora',
  filiais: 'Gastos por filial',
  ufs: 'Gastos por UF de destino',
  mensal: 'Gastos por mês',
  vendedores: 'Frete cobrado na nota por vendedor',
  divergencias: 'Divergências por tipo',
  contestacoes: 'Contestações',
  faturas: 'Faturas: a pagar e pagas',
  tabelas: 'Tabelas vigentes e vencidas',
} as const
export type ReportKey = keyof typeof REPORTS

const DAY = 86_400_000

/** Frete das NF-es CIF que o CT-e transporta (null sem nota CIF importada) e o vendedor da nota. */
const NOTA_JOIN = Prisma.sql`LEFT JOIN LATERAL (
  SELECT sum(COALESCE(n."freightValue", 0)) AS nota, min(n.seller) AS seller FROM freight_nfes n
  WHERE n."tenantId" = c."tenantId" AND n.key = ANY(c."nfeKeys") AND n."freightMode" = '0' HAVING count(*) > 0
) nf ON true`
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v))

/** Relatórios do módulo (sempre sobre os registros: CT-es, pedidos, faturas e tabelas) e a central de alertas. */
@Injectable()
export class FretesRelatoriosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ctes: CteService,
    private readonly settings: SettingsService,
  ) {}

  /**
   * Custo do frete por canal: CT-es de venda do período (a empresa é remetente ou expedidora) com o valor das notas que
   * levaram, o frete destacado nas notas CIF e o vendedor da nota (que dá o canal).
   */
  async channels(user: AuthUser, f: { from?: string; to?: string; unitId?: string }) {
    assertCan(user, 'fretes_cte', 'view')
    const { from, end } = this.period(f)
    const t = user.tenantId
    const rows = await this.prisma.$queryRaw<{ month: string; unit: string | null; carrier: string; seller: string | null; cost: Prisma.Decimal; sales: Prisma.Decimal | null; charged: Prisma.Decimal | null; cargo: Prisma.Decimal | null }[]>`
      SELECT to_char((COALESCE(c."issuedAt", c."createdAt") AT TIME ZONE 'UTC') AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM') AS month,
        u.name AS unit, COALESCE(fc."quoteName", fc.name, c."emitName", 'Não cadastrada') AS carrier,
        nf.seller, c.total AS cost, nf.sales, nf.charged, c."cargoValue" AS cargo
      FROM freight_ctes c
      LEFT JOIN freight_carriers fc ON fc.id = c."carrierId"
      LEFT JOIN units u ON u.id = c."unitId"
      LEFT JOIN LATERAL (
        SELECT sum(n.value) AS sales, sum(CASE WHEN n."freightMode" = '0' THEN COALESCE(n."freightValue", 0) ELSE 0 END) AS charged, min(n.seller) AS seller
        FROM freight_nfes n WHERE n."tenantId" = c."tenantId" AND n.key = ANY(c."nfeKeys") AND n.status <> 'CANCELADA' HAVING count(*) > 0
      ) nf ON true
      WHERE c."tenantId" = ${t}::uuid AND c."fiscalStatus" <> 'CANCELADO' AND c."ignoredAt" IS NULL AND c."companyRoles" && ARRAY['REMETENTE', 'EXPEDIDOR']::text[]
        AND COALESCE(c."issuedAt", c."createdAt") >= ${from} AND COALESCE(c."issuedAt", c."createdAt") < ${end} ${this.unitSql(user, f.unitId, 'c."unitId"')}
      LIMIT 200000`
    const map = (await this.settings.get<{ map: ChannelMap }>(t, 'fretes_canais', { map: {} })).map
    const facts: ChannelFact[] = rows.map((r) => ({ month: r.month, unit: r.unit ?? 'Filial não identificada', carrier: r.carrier, seller: r.seller, cost: Number(r.cost), sales: num(r.sales) ?? num(r.cargo) ?? 0, charged: num(r.charged) ?? 0 }))
    return { from: from.toISOString(), to: new Date(end.getTime() - DAY).toISOString(), withoutNotes: rows.filter((r) => r.sales === null).length, channelsList: SALES_CHANNELS, ...channelPanel(facts, map) }
  }

  /** Troca o canal de um vendedor (vale para todo o painel). Sem canal: volta ao automático. */
  async setSellerChannel(user: AuthUser, d: { seller: string; channel?: string | null }) {
    assertCan(user, 'fretes_cte', 'edit')
    const key = sellerKey(d.seller)
    if (!key) throw new BadRequestException('Informe o vendedor.')
    if (d.channel && !(SALES_CHANNELS as readonly string[]).includes(d.channel)) throw new BadRequestException('Canal inválido.')
    const cur = await this.settings.get<{ map: ChannelMap }>(user.tenantId, 'fretes_canais', { map: {} })
    const map = { ...cur.map }
    if (d.channel) map[key] = d.channel as SalesChannel
    else delete map[key]
    await this.settings.set(user.tenantId, 'fretes_canais', { map })
    return { ok: true }
  }

  private period(f: { from?: string; to?: string }) {
    const to = f.to ? new Date(`${f.to}T00:00:00-03:00`) : new Date(todayUtc().getTime() + 3 * 3_600_000)
    const from = f.from ? new Date(`${f.from}T00:00:00-03:00`) : new Date(to.getTime() - 89 * DAY)
    const end = new Date(to.getTime() + DAY)
    if (end.getTime() - from.getTime() > 800 * DAY) throw new BadRequestException('Período máximo de 800 dias.')
    return { from, end }
  }

  /** Filtro de filial em SQL: a escolhida, ou as liberadas para a pessoa. */
  private unitSql(user: AuthUser, unitId: string | undefined, col: string) {
    if (unitId) {
      assertUnit(user, 'fretes_cte', unitId)
      return Prisma.sql`AND ${Prisma.raw(col)} = ${unitId}::uuid`
    }
    const units = allowedUnits(user, 'fretes_cte')
    return units ? Prisma.sql`AND ${Prisma.raw(col)} = ANY(${units}::uuid[])` : Prisma.empty
  }

  /** Um registro por CT-e (não cancelado) para a visão gerencial. */
  async facts(where: Prisma.Sql): Promise<CteFact[]> {
    const rows = await this.prisma.$queryRaw<
      { carrier: string; month: string; total: Prisma.Decimal; expected: Prisma.Decimal | null; recStatus: string; credit: Prisma.Decimal | null; weight: Prisma.Decimal | null; nota: Prisma.Decimal | null; seller: string | null; uf: string | null; city: string | null; customer: string | null }[]
    >`
      SELECT COALESCE(fc.name, c."emitName", 'Não cadastrada') AS carrier,
        to_char((COALESCE(c."issuedAt", c."createdAt") AT TIME ZONE 'UTC') AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM') AS month,
        c.total, c."expectedTotal" AS expected, c."recStatus", c."creditValue" AS credit, c.weight, nf.nota, nf.seller,
        c."ufFim" AS uf, c."cityFim" AS city, c."recipientName" AS customer
      FROM freight_ctes c LEFT JOIN freight_carriers fc ON fc.id = c."carrierId" ${NOTA_JOIN}
      WHERE ${where}
      LIMIT 200000`
    return rows.map((r) => ({ ...r, total: Number(r.total), expected: num(r.expected), credit: num(r.credit), weight: num(r.weight), nota: num(r.nota) }))
  }

  /**
   * Painel gerencial dos fretes: CT-es do período (emissão) com o frete das notas CIF e o esperado pela tabela, em
   * totais, meses e rankings (transportadora, UF, cidade, cliente, vendedor).
   */
  async gerencial(user: AuthUser, f: { from?: string; to?: string; unitId?: string; carrierId?: string; uf?: string }) {
    // Filtro "todas menos estas" (!,id1,id2) vira a lista das escolhidas.
    f = { ...f, carrierId: await expandCarrierFilter(this.prisma, user.tenantId, f.carrierId) }
    assertCan(user, 'fretes_cte', 'view')
    const { from, end } = this.period(f)
    const t = user.tenantId
    const extra = [
      carrierIdsOf(f.carrierId).length ? Prisma.sql`AND c."carrierId" = ANY(${carrierIdsOf(f.carrierId)}::uuid[])` : Prisma.empty,
      f.uf ? Prisma.sql`AND c."ufFim" = ${f.uf.toUpperCase().slice(0, 2)}` : Prisma.empty,
    ]
    const where = Prisma.sql`c."tenantId" = ${t}::uuid AND c."fiscalStatus" <> 'CANCELADO' AND c."ignoredAt" IS NULL AND COALESCE(c."issuedAt", c."createdAt") >= ${from} AND COALESCE(c."issuedAt", c."createdAt") < ${end} ${this.unitSql(user, f.unitId, 'c."unitId"')} ${Prisma.join(extra, ' ')}`
    const [rows, rec] = await Promise.all([this.facts(where), this.ctes.recSettings(t)])
    return { from: from.toISOString(), to: new Date(end.getTime() - DAY).toISOString(), tolerance: rec.nfeValor, ...summarize(rows, rec.nfeValor) }
  }

  async run(user: AuthUser, key: string, f: { from?: string; to?: string; unitId?: string }): Promise<Report> {
    if (!(key in REPORTS)) throw new BadRequestException('Relatório desconhecido.')
    assertCan(user, key === 'faturas' ? 'fretes_financeiro' : key === 'tabelas' ? 'fretes_tabelas' : 'fretes_cte', 'view')
    const { from, end } = this.period(f)
    const t = user.tenantId
    const unit = this.unitSql(user, f.unitId, 'c."unitId"')
    const base = Prisma.sql`c."tenantId" = ${t}::uuid AND c."fiscalStatus" <> 'CANCELADO' AND c."ignoredAt" IS NULL AND COALESCE(c."issuedAt", c."createdAt") >= ${from} AND COALESCE(c."issuedAt", c."createdAt") < ${end} ${unit}`
    const money = [
      { key: 'ctes', label: 'CT-es', type: 'int' as const },
      { key: 'cobrado', label: 'Cobrado', type: 'money' as const },
      { key: 'nota', label: 'Cobrado na nota (CIF)', type: 'money' as const },
      { key: 'esperado', label: 'Cotado/tabela', type: 'money' as const },
      { key: 'aprovado', label: 'Aprovado', type: 'money' as const },
      { key: 'recuperado', label: 'Crédito recuperado', type: 'money' as const },
      { key: 'divergentes', label: 'Divergentes', type: 'int' as const },
      { key: 'kg', label: 'Peso (kg)', type: 'num' as const },
      { key: 'porKg', label: 'R$/kg', type: 'money' as const },
    ]
    const agg = Prisma.sql`count(*)::int AS ctes, sum(c.total) AS cobrado, sum(nf.nota) AS nota, sum(c."expectedTotal") AS esperado, sum(c."approvedValue") AS aprovado, sum(c."creditValue") AS recuperado,
      count(*) FILTER (WHERE c."recStatus" = 'DIVERGENTE')::int AS divergentes, sum(c.weight) AS kg, CASE WHEN sum(c.weight) > 0 THEN sum(c.total) / sum(c.weight) END AS "porKg"`
    const fix = (rows: Record<string, unknown>[]) => rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v instanceof Prisma.Decimal || typeof v === 'bigint' ? Number(v) : (v as string | number | null)])))

    if (key === 'transportadoras') {
      const rows = await this.prisma.$queryRaw<Record<string, unknown>[]>`
        SELECT COALESCE(fc.name, c."emitName", 'Não cadastrada') AS nome, ${agg},
          (SELECT count(*) FILTER (WHERE s."deliveredAt" IS NOT NULL AND s."expectedDeliveryAt" IS NOT NULL)::int FROM freight_shipments s WHERE s."tenantId" = ${t}::uuid AND s."carrierId" = c."carrierId" AND s."createdAt" >= ${from} AND s."createdAt" < ${end}) AS entregas,
          (SELECT count(*) FILTER (WHERE s."deliveredAt" IS NOT NULL AND s."expectedDeliveryAt" IS NOT NULL AND (s."deliveredAt" AT TIME ZONE 'UTC' AT TIME ZONE 'America/Sao_Paulo')::date <= s."expectedDeliveryAt")::int FROM freight_shipments s WHERE s."tenantId" = ${t}::uuid AND s."carrierId" = c."carrierId" AND s."createdAt" >= ${from} AND s."createdAt" < ${end}) AS "noPrazo"
        FROM freight_ctes c LEFT JOIN freight_carriers fc ON fc.id = c."carrierId" ${NOTA_JOIN}
        WHERE ${base} GROUP BY 1, c."carrierId" ORDER BY sum(c.total) DESC`
      return {
        title: REPORTS.transportadoras,
        description: 'Valores dos CT-es no período (data de emissão). Prazo cumprido: pedidos entregues até a data prevista.',
        columns: [{ key: 'nome', label: 'Transportadora', type: 'text' }, ...money, { key: 'pctDiv', label: '% divergente', type: 'pct' }, { key: 'pctPrazo', label: '% no prazo', type: 'pct' }],
        rows: fix(rows).map((r) => ({ ...r, pctDiv: r.ctes ? ((r.divergentes as number) / (r.ctes as number)) * 100 : null, pctPrazo: r.entregas ? ((r.noPrazo as number) / (r.entregas as number)) * 100 : null })),
      }
    }
    if (key === 'filiais' || key === 'ufs' || key === 'mensal') {
      const group =
        key === 'filiais'
          ? Prisma.sql`COALESCE(u.name, 'Não identificada')`
          : key === 'ufs'
            ? Prisma.sql`COALESCE(c."ufFim", '—')`
            : Prisma.sql`to_char((COALESCE(c."issuedAt", c."createdAt") AT TIME ZONE 'UTC') AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM')`
      const rows = await this.prisma.$queryRaw<Record<string, unknown>[]>`
        SELECT ${group} AS nome, ${agg} FROM freight_ctes c LEFT JOIN units u ON u.id = c."unitId" ${NOTA_JOIN}
        WHERE ${base} GROUP BY 1 ORDER BY ${key === 'mensal' ? Prisma.sql`1` : Prisma.sql`sum(c.total) DESC`}`
      return { title: REPORTS[key], description: 'Valores dos CT-es no período (data de emissão).', columns: [{ key: 'nome', label: key === 'filiais' ? 'Filial' : key === 'ufs' ? 'UF' : 'Mês', type: 'text' }, ...money], rows: fix(rows) }
    }
    if (key === 'vendedores') {
      const sum = summarize(await this.facts(Prisma.sql`${base}`), (await this.ctes.recSettings(t)).nfeValor)
      return {
        title: REPORTS.vendedores,
        description: 'CT-es do período com NF-e CIF importada (a empresa paga a transportadora e cobra o frete do cliente na nota). Vendedor dos dados adicionais da nota. "A menos": a nota cobrou menos que o CT-e (além da folga da conciliação).',
        columns: [
          { key: 'name', label: 'Vendedor', type: 'text' },
          { key: 'ctes', label: 'CT-es', type: 'int' },
          { key: 'nota', label: 'Cobrado na nota', type: 'money' },
          { key: 'cte', label: 'Cobrado no CT-e', type: 'money' },
          { key: 'resultado', label: 'Nota − CT-e', type: 'money' },
          { key: 'menos', label: 'Notas a menos', type: 'int' },
          { key: 'menosValor', label: 'Cobrado a menos', type: 'money' },
          { key: 'mais', label: 'Notas a mais', type: 'int' },
          { key: 'maisValor', label: 'Cobrado a mais', type: 'money' },
        ],
        rows: sum.sellers,
      }
    }
    if (key === 'divergencias') {
      const rows = await this.prisma.$queryRaw<Record<string, unknown>[]>`
        SELECT tipo, count(*)::int AS ctes, sum(c.difference) AS diferenca, sum(c.total) AS cobrado
        FROM freight_ctes c, unnest(c."recTypes") AS tipo WHERE ${base} GROUP BY 1 ORDER BY 2 DESC`
      return {
        title: REPORTS.divergencias,
        description: 'Um CT-e pode ter mais de um tipo de divergência. Diferença = cobrado − cotado/tabela.',
        columns: [{ key: 'tipo', label: 'Tipo', type: 'text' }, { key: 'ctes', label: 'CT-es', type: 'int' }, { key: 'diferenca', label: 'Diferença', type: 'money' }, { key: 'cobrado', label: 'Cobrado', type: 'money' }],
        rows: fix(rows).map((r) => ({ ...r, tipo: REC_TYPE_LABEL[r.tipo as RecType] ?? r.tipo })),
      }
    }
    if (key === 'contestacoes') {
      const rows = await this.prisma.$queryRaw<Record<string, unknown>[]>`
        SELECT c.number AS cte, to_char(c."issuedAt", 'DD/MM/YYYY') AS emissao, COALESCE(fc.name, c."emitName") AS transportadora, c."cityFim" || '/' || c."ufFim" AS destino,
          c.total AS cobrado, c."expectedTotal" AS esperado, c."approvedValue" AS aprovado, c."creditValue" AS credito, c."contestStatus" AS situacao, c."decisionNote" AS motivo
        FROM freight_ctes c LEFT JOIN freight_carriers fc ON fc.id = c."carrierId"
        WHERE ${base} AND c."contestStatus" IS NOT NULL ORDER BY c."issuedAt" DESC LIMIT 2000`
      return {
        title: REPORTS.contestacoes,
        description: 'Contestação aceita = crédito recuperado; recusada = pago o cobrado.',
        columns: [
          { key: 'cte', label: 'CT-e', type: 'text' },
          { key: 'emissao', label: 'Emissão', type: 'text' },
          { key: 'transportadora', label: 'Transportadora', type: 'text' },
          { key: 'destino', label: 'Destino', type: 'text' },
          { key: 'cobrado', label: 'Cobrado', type: 'money' },
          { key: 'esperado', label: 'Cotado/tabela', type: 'money' },
          { key: 'aprovado', label: 'Aprovado', type: 'money' },
          { key: 'credito', label: 'Crédito', type: 'money' },
          { key: 'situacao', label: 'Situação', type: 'text' },
          { key: 'motivo', label: 'Motivo', type: 'text' },
        ],
        rows: fix(rows).map((r) => ({ ...r, situacao: ({ ABERTA: 'Aberta', ACEITA: 'Aceita', RECUSADA: 'Recusada' } as Record<string, string>)[r.situacao as string] ?? r.situacao ?? null })),
      }
    }
    if (key === 'faturas') {
      const units = allowedUnits(user, 'fretes_financeiro')
      const u = f.unitId ? Prisma.sql`AND i."unitId" = ${f.unitId}::uuid` : units ? Prisma.sql`AND i."unitId" = ANY(${units}::uuid[])` : Prisma.empty
      const rows = await this.prisma.$queryRaw<Record<string, unknown>[]>`
        SELECT fc.name AS transportadora, i.number AS fatura, to_char(i."dueAt", 'DD/MM/YYYY') AS vencimento, i.total AS valor,
          (SELECT sum(c."approvedValue") FROM freight_ctes c WHERE c."invoiceId" = i.id AND c."fiscalStatus" <> 'CANCELADO' AND c."ignoredAt" IS NULL) AS aprovado,
          i."paidValue" AS pago, to_char(i."paidAt", 'DD/MM/YYYY') AS pagamento, i.status AS situacao
        FROM freight_invoices i JOIN freight_carriers fc ON fc.id = i."carrierId"
        WHERE i."tenantId" = ${t}::uuid AND i."dueAt" >= ${from} AND i."dueAt" < ${end} ${u} ORDER BY i."dueAt"`
      return {
        title: REPORTS.faturas,
        description: 'Faturas com vencimento no período. Aprovado = soma aprovada na conciliação dos CT-es da fatura.',
        columns: [
          { key: 'transportadora', label: 'Transportadora', type: 'text' },
          { key: 'fatura', label: 'Fatura', type: 'text' },
          { key: 'vencimento', label: 'Vencimento', type: 'text' },
          { key: 'valor', label: 'Valor', type: 'money' },
          { key: 'aprovado', label: 'Aprovado', type: 'money' },
          { key: 'pago', label: 'Pago', type: 'money' },
          { key: 'pagamento', label: 'Pagamento', type: 'text' },
          { key: 'situacao', label: 'Situação', type: 'text' },
        ],
        rows: fix(rows),
      }
    }
    // tabelas
    const units = allowedUnits(user, 'fretes_tabelas')
    const rows = await this.prisma.freightTable.findMany({
      where: { tenantId: t, ...(units ? { OR: [{ unitIds: { isEmpty: true } }, { unitIds: { hasSome: units } }] } : {}) },
      include: { carrier: { select: { name: true } } },
      orderBy: [{ validTo: 'asc' }],
    })
    const today = todayUtc()
    return {
      title: REPORTS.tabelas,
      description: 'Todas as tabelas, com a vigência e a versão publicada.',
      columns: [
        { key: 'transportadora', label: 'Transportadora', type: 'text' },
        { key: 'tabela', label: 'Tabela', type: 'text' },
        { key: 'situacao', label: 'Situação', type: 'text' },
        { key: 'inicio', label: 'Início', type: 'text' },
        { key: 'fim', label: 'Fim', type: 'text' },
        { key: 'vigencia', label: 'Vigência', type: 'text' },
        { key: 'dias', label: 'Dias para vencer', type: 'int' },
      ],
      rows: rows.map((r) => ({
        transportadora: r.carrier.name,
        tabela: r.name,
        situacao: r.status,
        inicio: r.validFrom.toISOString().slice(0, 10).split('-').reverse().join('/'),
        fim: r.validTo.toISOString().slice(0, 10).split('-').reverse().join('/'),
        vigencia: r.validTo < today ? 'Vencida' : r.validFrom > today ? 'Futura' : 'Vigente',
        dias: Math.round((r.validTo.getTime() - today.getTime()) / DAY),
      })),
    }
  }

  /** CSV (separador ;, decimal com vírgula) do mesmo relatório. */
  async csv(user: AuthUser, key: string, f: { from?: string; to?: string; unitId?: string }) {
    const r = await this.run(user, key, f)
    const cell = (v: unknown, type: ColType) => {
      if (v === null || v === undefined) return ''
      if (type === 'money' || type === 'num' || type === 'pct') return Number(v).toFixed(type === 'num' ? 3 : 2).replace('.', ',')
      const s = String(v)
      return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
    }
    const lines = [r.columns.map((c) => c.label).join(';'), ...r.rows.map((row) => r.columns.map((c) => cell(row[c.key], c.type)).join(';'))]
    return { fileName: `fretes-${key}-${new Date().toISOString().slice(0, 10)}.csv`, content: `﻿${lines.join('\r\n')}\r\n` }
  }

  /**
   * Central de alertas: só o que a pessoa pode ver. Calculada na hora a partir dos registros (nenhuma rotina em
   * segundo plano para falhar calada).
   */
  async alerts(user: AuthUser) {
    const t = user.tenantId
    const today = todayUtc()
    const settings = await this.ctes.recSettings(t)
    const out: { kind: string; severity: 'alta' | 'media' | 'baixa'; title: string; detail: string; link: string; count: number }[] = []
    const allow = (m: Parameters<typeof allowedUnits>[1]) => can(user.permissions, user.role.isSystem, m, 'view')

    // SEFAZ fora do ar ou busca de CT-e atrasada.
    if (allow('fretes_cte') || allow('fretes_painel')) {
      const s = await sefazSituation(this.prisma, t)
      if (s && s.state !== 'OK') out.push({ kind: 'sefaz', severity: s.state === 'INSTAVEL' ? 'media' : 'alta', title: s.state === 'FORA' ? 'SEFAZ fora do ar' : s.state === 'ATRASADA' ? 'Busca de CT-e na SEFAZ atrasada' : 'SEFAZ instável', detail: s.message, link: '/fretes/filiais', count: 1 })
    }

    if (allow('fretes_tabelas')) {
      const units = allowedUnits(user, 'fretes_tabelas')
      const scope = units ? { OR: [{ unitIds: { isEmpty: true } }, { unitIds: { hasSome: units } }] } : {}
      const [expired, expiring] = await Promise.all([
        this.prisma.freightTable.count({ where: { tenantId: t, status: 'ATIVA', validTo: { lt: today }, ...scope } }),
        this.prisma.freightTable.count({ where: { tenantId: t, status: 'ATIVA', validTo: { gte: today, lte: new Date(today.getTime() + 30 * DAY) }, ...scope } }),
      ])
      if (expired) out.push({ kind: 'tabela_vencida', severity: 'alta', title: 'Tabelas vencidas', detail: 'Ativas, mas fora da vigência: não entram nas cotações.', link: '/fretes/tabelas?vigencia=VENCIDA', count: expired })
      if (expiring) out.push({ kind: 'tabela_vencendo', severity: 'media', title: 'Tabelas vencendo em 30 dias', detail: 'Peça a tabela nova à transportadora.', link: '/fretes/tabelas?vigencia=A_VENCER', count: expiring })
    }
    if (allow('fretes_pedidos')) {
      const units = allowedUnits(user, 'fretes_pedidos')
      const scope = { tenantId: t, ...(units ? { unitId: { in: units } } : {}) }
      const limit = new Date(Date.now() - settings.diasSemCte * DAY)
      const [noQuote, late, noCte] = await Promise.all([
        this.prisma.freightShipment.count({ where: { ...scope, status: 'AGUARDANDO_COTACAO' } }),
        this.prisma.freightShipment.count({ where: { ...scope, status: { in: ['DESPACHADO', 'EM_TRANSITO', 'AGUARDANDO_COLETA'] }, expectedDeliveryAt: { lt: today } } }),
        this.prisma.freightShipment.count({ where: { ...scope, status: { in: ['DESPACHADO', 'EM_TRANSITO', 'ENTREGUE', 'AGUARDANDO_CTE'] }, shippedAt: { lt: limit } } }).then(async (count) => {
          if (!count) return 0
          const ids = await this.prisma.freightShipment.findMany({ where: { ...scope, status: { in: ['DESPACHADO', 'EM_TRANSITO', 'ENTREGUE', 'AGUARDANDO_CTE'] }, shippedAt: { lt: limit } }, select: { id: true }, take: 5000 })
          const withCte = await this.prisma.freightCte.findMany({ where: { shipmentId: { in: ids.map((i) => i.id) } }, select: { shipmentId: true }, distinct: ['shipmentId'] })
          return ids.length - withCte.length
        }),
      ])
      if (noQuote) out.push({ kind: 'pedido_sem_cotacao', severity: 'media', title: 'Pedidos sem cotação', detail: 'Aguardando cotação de frete.', link: '/fretes/pedidos?situacao=AGUARDANDO_COTACAO', count: noQuote })
      if (late) out.push({ kind: 'entrega_atrasada', severity: 'alta', title: 'Entregas atrasadas', detail: 'Previsão de entrega já passou e o pedido não foi entregue.', link: '/fretes/pedidos?atrasados=1', count: late })
      if (noCte) out.push({ kind: 'pedido_sem_cte', severity: 'media', title: `Despachados há mais de ${settings.diasSemCte} dias sem CT-e`, detail: 'Importe o XML do CT-e ou confira com a transportadora.', link: '/fretes/pedidos?situacao=DESPACHADO', count: noCte })
    }
    if (allow('fretes_cte')) {
      const units = allowedUnits(user, 'fretes_cte')
      const scope = { tenantId: t, fiscalStatus: { not: 'CANCELADO' }, ignoredAt: null, ...(units ? { unitId: { in: units } } : {}) }
      const [divergent, noRef, contest] = await Promise.all([
        this.prisma.freightCte.aggregate({ where: { ...scope, recStatus: 'DIVERGENTE', decision: null }, _count: { _all: true }, _sum: { difference: true } }),
        this.prisma.freightCte.count({ where: { ...scope, recStatus: 'SEM_REFERENCIA', decision: null } }),
        this.prisma.freightCte.count({ where: { ...scope, contestStatus: 'ABERTA', decidedAt: { lt: new Date(Date.now() - 15 * DAY) } } }),
      ])
      if (divergent._count._all) out.push({ kind: 'cte_divergente', severity: 'alta', title: 'CT-es com divergência de cobrança', detail: `Diferença somada de R$ ${(num(divergent._sum.difference) ?? 0).toFixed(2).replace('.', ',')} esperando decisão.`, link: '/fretes/conciliacao', count: divergent._count._all })
      if (noRef) out.push({ kind: 'cte_sem_referencia', severity: 'media', title: 'CT-es sem cotação nem tabela para conferir', detail: 'Cadastre a transportadora/tabela ou ligue o CT-e ao pedido.', link: '/fretes/conciliacao?situacao=SEM_REFERENCIA', count: noRef })
      // CT-e cancelado depois de recebido: pode já estar lançado no ERP (Tcar) e precisa ser ajustado lá.
      const cancelled = await this.prisma.freightCte.count({ where: { tenantId: t, ...(units ? { unitId: { in: units } } : {}), fiscalStatus: 'CANCELADO', cancelledAt: { not: null }, cancelAckAt: null } })
      if (cancelled) out.push({ kind: 'cte_cancelado', severity: 'alta', title: 'CT-es cancelados depois de autorizados', detail: 'A transportadora cancelou o CT-e (geralmente para refazer). Ajuste no Tcar pelo CT-e correto e marque como conferido.', link: '/fretes/ctes?cancelados=pendentes', count: cancelled })
      if (contest) out.push({ kind: 'contestacao_parada', severity: 'media', title: 'Contestações abertas há mais de 15 dias', detail: 'Cobre a resposta da transportadora.', link: '/fretes/conciliacao?decisao=CONTESTACAO_ABERTA', count: contest })
    }
    if (allow('fretes_financeiro')) {
      const units = allowedUnits(user, 'fretes_financeiro')
      const scope = { tenantId: t, status: { in: ['ABERTA', 'APROVADA'] }, ...(units ? { unitId: { in: units } } : {}) }
      const [overdue, dueSoon] = await Promise.all([
        this.prisma.freightInvoice.count({ where: { ...scope, dueAt: { lt: today } } }),
        this.prisma.freightInvoice.count({ where: { ...scope, dueAt: { gte: today, lte: new Date(today.getTime() + settings.diasFatura * DAY) } } }),
      ])
      if (overdue) out.push({ kind: 'fatura_vencida', severity: 'alta', title: 'Faturas vencidas sem pagamento', detail: 'Registre o pagamento ou confira com a transportadora.', link: '/fretes/faturas?situacao=VENCIDA', count: overdue })
      if (dueSoon) out.push({ kind: 'fatura_vencendo', severity: 'media', title: `Faturas vencendo em ${settings.diasFatura} dias`, detail: 'Confira se os CT-es estão conciliados antes de pagar.', link: '/fretes/faturas', count: dueSoon })
    }
    return out.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'alta' ? -1 : b.severity === 'alta' ? 1 : 0))
  }
}
