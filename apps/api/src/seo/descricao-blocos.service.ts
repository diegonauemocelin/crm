import { createHash } from 'node:crypto'
import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common'
import { AuditService } from '../audit/audit.service'
import type { RequestCtx } from '../common/decorators'
import { type Action, can } from '../common/permissions'
import type { AuthUser } from '../common/types'
import type { Prisma } from '../generated/prisma/client'
import { DEFAULT_MAGAZORD, MagazordService, type MagazordSettings } from '../integracoes/magazord.service'
import { PrismaService } from '../prisma/prisma.service'
import { SettingsService } from '../settings/settings.service'
import { buildBlocos, cleanOriginal, isBlocos, normalizeForHash, originalFor, partNumberOf } from './descricao-blocos'

type JobKind = 'previa' | 'gravacao' | 'desfazer'
type Job = { kind: JobKind; total: number; done: number; errors: number; startedAt: string; by: string | null; lastError: string | null; stop: boolean }

/** Configuração da descrição em blocos (por empresa). */
export interface DescricaoBlocosSettings {
  /** Produto novo no catálogo ganha a prévia sozinho (nunca grava sem aprovação). Desligado por padrão. */
  autoNew: boolean
  /** Desde quando vale o "produtos novos" (os que já existiam antes de ligar não contam). */
  since: string | null
}
const SETTINGS_KEY = 'seo_descricao_blocos'
const DEFAULT_SETTINGS: DescricaoBlocosSettings = { autoNew: false, since: null }

const TICK_MS = 30 * 60_000
/** Produtos novos com prévia automática por rodada. */
const AUTO_PER_RUN = 50
/** Pausa entre produtos (a Magazord limita as requisições; o cliente HTTP já espera e tenta de novo no 429). */
const GAP_MS = 1_000
const PAGE = 50
const MAX_PREVIEW = 20_000

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms).unref())
const hashOf = (html: string | null | undefined) => createHash('sha256').update(normalizeForHash(html)).digest('hex')

/**
 * Descrição em blocos dos produtos da loja (Magazord): gera a prévia da Descrição Geral no layout padrão a partir do
 * cadastro, guarda a descrição original, grava na loja só o que a pessoa aprovar (um produto por vez, em segundo
 * plano) e desfaz voltando a original. Não mexe em nome, preço, estoque nem no Subtítulo.
 */
@Injectable()
export class DescricaoBlocosService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(DescricaoBlocosService.name)
  private timer: NodeJS.Timeout | null = null
  /** Tarefa em andamento por empresa (uma por vez: prévia, gravação ou desfazer). */
  private readonly jobs = new Map<string, Job>()

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
    private readonly magazord: MagazordService,
  ) {}

  onApplicationBootstrap() {
    this.timer = setInterval(() => void this.tick(), TICK_MS)
    this.timer.unref()
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer)
  }

  private assertCan(user: AuthUser, action: Action) {
    if (!can(user.permissions, user.role.isSystem, 'seo_ecommerce', action)) throw new ForbiddenException('Você não tem permissão para esta ação.')
  }

  private async store(tenantId: string) {
    return { ...DEFAULT_MAGAZORD, ...(await this.settings.get<Partial<MagazordSettings>>(tenantId, 'magazord', {})) }
  }

  config(tenantId: string) {
    return this.settings.get<DescricaoBlocosSettings>(tenantId, SETTINGS_KEY, DEFAULT_SETTINGS)
  }

  /** A cada 30 minutos: quem ligou "aplicar em produtos novos" ganha a prévia dos produtos novos (sem gravar). */
  async tick() {
    const rows = await this.prisma.tenantSetting.findMany({ where: { key: SETTINGS_KEY }, select: { tenantId: true, value: true } })
    for (const r of rows) {
      const cfg = { ...DEFAULT_SETTINGS, ...(r.value as Partial<DescricaoBlocosSettings>) }
      if (!cfg.autoNew || !cfg.since || this.jobs.get(r.tenantId)) continue
      const s = await this.store(r.tenantId)
      if (!s.enabled) continue
      try {
        const known = new Set((await this.prisma.descricaoBloco.findMany({ where: { tenantId: r.tenantId }, select: { derivations: true } })).flatMap((x) => x.derivations))
        const fresh = await this.prisma.storeProduct.findMany({ where: { tenantId: r.tenantId, active: true, code: { not: '' }, createdAt: { gte: new Date(cfg.since) } }, distinct: ['code'], orderBy: { createdAt: 'asc' }, select: { code: true }, take: 2000 })
        const todo = fresh.map((f) => f.code).filter((c) => !known.has(c)).slice(0, AUTO_PER_RUN)
        if (todo.length) this.startPreview(r.tenantId, todo, null, false)
      } catch (err) {
        this.logger.warn(`Descrição em blocos: prévia automática falhou: ${(err as Error).message}`)
      }
    }
  }

  // ---------- Prévia ----------

  /** Lê o produto na Magazord, monta a descrição em blocos e guarda como prévia (não grava na loja). */
  private async previewOne(tenantId: string, derivationCode: string, redoWritten: boolean) {
    const r = await this.magazord.descricaoRead(tenantId, derivationCode)
    const existing = await this.prisma.descricaoBloco.findUnique({ where: { tenantId_productCode: { tenantId, productCode: r.productCode } } })
    const derivations = [...new Set([...(existing?.derivations ?? []), derivationCode, r.derivationCode].filter(Boolean))].slice(0, 200)
    const current = r.description
    if (existing && existing.writtenAt && existing.status === 'GRAVADA' && isBlocos(current) && !redoWritten) {
      await this.prisma.descricaoBloco.update({ where: { id: existing.id }, data: { derivations } })
      return existing
    }
    const original = originalFor(current, existing?.original)
    // Sem foto no detalhe: a do catálogo da loja (mesmo produto).
    const photo = r.photo ?? (await this.prisma.storeProduct.findFirst({ where: { tenantId, code: { in: derivations }, image: { not: null } }, select: { image: true } }))?.image ?? null
    const html = buildBlocos({ name: r.name || r.derivationCode, sku: r.derivationCode, partNumber: partNumberOf(r.attributes, original, r.subtitle), brand: r.brand, original, photo })
    const already = isBlocos(current) && normalizeForHash(current) === normalizeForHash(html)
    const message = already ? 'Já está em blocos na loja.' : !cleanOriginal(original) ? 'Produto sem descrição na loja: os blocos saem só com código, part number e marca.' : null
    const data = {
      derivationCode: r.derivationCode,
      derivations,
      name: (r.name || r.derivationCode).slice(0, 300),
      brand: r.brand,
      original,
      html,
      baseHash: hashOf(current),
      status: already ? 'GRAVADA' : 'PREVIA',
      message,
      generatedAt: new Date(),
    }
    return this.prisma.descricaoBloco.upsert({
      where: { tenantId_productCode: { tenantId, productCode: r.productCode } },
      create: { tenantId, productCode: r.productCode, ...data, ...(already ? { writtenAt: new Date() } : {}) },
      update: { ...data, ...(already ? {} : { approvedById: null, approvedByName: null, approvedAt: null }) },
    })
  }

  private startPreview(tenantId: string, codes: string[], by: string | null, redoWritten: boolean) {
    const job: Job = { kind: 'previa', total: codes.length, done: 0, errors: 0, startedAt: new Date().toISOString(), by, lastError: null, stop: false }
    this.jobs.set(tenantId, job)
    void (async () => {
      const seen = new Set<string>()
      try {
        for (const [i, code] of codes.entries()) {
          if (job.stop) break
          if (seen.has(code)) {
            job.done++
            continue
          }
          if (i) await sleep(GAP_MS)
          try {
            const row = await this.previewOne(tenantId, code, redoWritten)
            for (const d of row.derivations) seen.add(d)
          } catch (err) {
            job.errors++
            job.lastError = `${code}: ${(err as Error).message}`.slice(0, 300)
          }
          job.done++
        }
      } finally {
        this.jobs.delete(tenantId)
      }
    })()
    return job
  }

  /** "Gerar prévia": todos os produtos ativos da loja, ou os que passam na busca (nome, código ou marca). */
  async generate(user: AuthUser, q: { search?: string; redoWritten?: boolean }) {
    this.assertCan(user, 'edit')
    const T = user.tenantId
    const s = await this.store(T)
    if (!s.enabled) throw new BadRequestException('Ligue a integração com a Magazord em Configurações › Loja virtual (Magazord).')
    if (this.jobs.get(T)) throw new BadRequestException('Já há uma tarefa da descrição em blocos rodando. Aguarde terminar ou pare.')
    const term = q.search?.trim()
    const where: Prisma.StoreProductWhereInput = { tenantId: T, active: true, code: { not: '' } }
    if (term) where.OR = [{ name: { contains: term, mode: 'insensitive' } }, { code: { contains: term, mode: 'insensitive' } }, { brand: { contains: term, mode: 'insensitive' } }]
    const rows = await this.prisma.storeProduct.findMany({ where, distinct: ['code'], orderBy: { name: 'asc' }, select: { code: true } })
    let codes = rows.map((r) => r.code)
    if (!q.redoWritten) {
      const written = new Set((await this.prisma.descricaoBloco.findMany({ where: { tenantId: T, status: 'GRAVADA' }, select: { derivations: true } })).flatMap((r) => r.derivations))
      codes = codes.filter((c) => !written.has(c))
    }
    if (!codes.length) return { job: null, message: term ? 'Nenhum produto da loja com essa busca (ou todos já estão gravados em blocos).' : 'Nenhum produto para gerar prévia (todos já estão gravados em blocos).' }
    const job = this.startPreview(T, codes, user.name, !!q.redoWritten)
    return { job, message: `Gerando a prévia de ${codes.length} produto(s), um por vez. Nada é gravado na loja até você aprovar.` }
  }

  // ---------- Telas ----------

  async list(user: AuthUser, q: { status?: string; search?: string; page?: number }) {
    this.assertCan(user, 'view')
    const T = user.tenantId
    const where: Prisma.DescricaoBlocoWhereInput = { tenantId: T }
    if (q.status && ['PREVIA', 'GRAVADA', 'DESFEITA', 'ERRO'].includes(q.status)) where.status = q.status
    const s = q.search?.trim()
    if (s) where.OR = [{ name: { contains: s, mode: 'insensitive' } }, { productCode: { contains: s, mode: 'insensitive' } }, { derivations: { has: s } }, { brand: { contains: s, mode: 'insensitive' } }]
    const page = Math.max(1, q.page ?? 1)
    const [total, rows, groups, catalog, cfg] = await Promise.all([
      this.prisma.descricaoBloco.count({ where }),
      this.prisma.descricaoBloco.findMany({
        where,
        orderBy: [{ updatedAt: 'desc' }, { name: 'asc' }],
        skip: (page - 1) * PAGE,
        take: PAGE,
        select: { id: true, productCode: true, derivationCode: true, name: true, brand: true, status: true, message: true, generatedAt: true, approvedByName: true, writtenAt: true, undoneAt: true, updatedAt: true },
      }),
      this.prisma.descricaoBloco.groupBy({ by: ['status'], where: { tenantId: T }, _count: true }),
      this.prisma.storeProduct.findMany({ where: { tenantId: T, active: true, code: { not: '' } }, distinct: ['code'], select: { code: true } }).then((r) => r.length),
      this.config(T),
    ])
    const n = (st: string) => groups.find((g) => g.status === st)?._count ?? 0
    const job = this.jobs.get(T) ?? null
    return {
      total,
      page,
      pageSize: PAGE,
      stats: { catalog, previa: n('PREVIA'), gravadas: n('GRAVADA'), desfeitas: n('DESFEITA'), erros: n('ERRO') },
      job: job ? { kind: job.kind, total: job.total, done: job.done, errors: job.errors, lastError: job.lastError, by: job.by, stopping: job.stop } : null,
      settings: { autoNew: cfg.autoNew },
      items: rows,
    }
  }

  async get(user: AuthUser, id: string) {
    this.assertCan(user, 'view')
    const r = await this.prisma.descricaoBloco.findFirst({ where: { id, tenantId: user.tenantId } })
    if (!r) throw new NotFoundException('Produto não encontrado na descrição em blocos.')
    return { ...r, original: r.original.slice(0, MAX_PREVIEW), html: r.html.slice(0, MAX_PREVIEW) }
  }

  async saveConfig(user: AuthUser, autoNew: boolean, ctx: RequestCtx) {
    this.assertCan(user, 'edit')
    const cur = await this.config(user.tenantId)
    const next: DescricaoBlocosSettings = { autoNew, since: autoNew ? (cur.autoNew && cur.since ? cur.since : new Date().toISOString()) : null }
    await this.settings.set(user.tenantId, SETTINGS_KEY, next)
    await this.audit.byUser(user, ctx, 'seo.descricao_blocos.config', 'tenant_setting', undefined, { aplicarEmNovos: autoNew })
    return { settings: { autoNew }, message: autoNew ? 'Produtos novos da loja vão ganhar a prévia sozinhos. A gravação continua só com a sua aprovação.' : 'Prévia automática dos produtos novos desligada.' }
  }

  stop(user: AuthUser) {
    this.assertCan(user, 'edit')
    const job = this.jobs.get(user.tenantId)
    if (!job) return { ok: true, message: 'Nenhuma tarefa rodando.' }
    job.stop = true
    return { ok: true, message: 'Parando depois do produto atual.' }
  }

  // ---------- Gravar e desfazer na Magazord ----------

  /** Grava a descrição em blocos aprovada. Antes confere se a descrição da loja ainda é a mesma da prévia. */
  private async writeOne(user: AuthUser, id: string, ctx: RequestCtx) {
    const row = await this.prisma.descricaoBloco.findFirst({ where: { id, tenantId: user.tenantId, status: { in: ['PREVIA', 'ERRO'] } } })
    if (!row) return
    const fail = async (message: string) => {
      await this.prisma.descricaoBloco.update({ where: { id: row.id }, data: { status: 'ERRO', message: message.slice(0, 500) } })
      throw new Error(`${row.derivationCode}: ${message}`)
    }
    let now: Awaited<ReturnType<MagazordService['descricaoRead']>>
    try {
      now = await this.magazord.descricaoRead(user.tenantId, row.derivationCode)
    } catch (err) {
      return fail(`não foi possível ler o produto na Magazord: ${(err as Error).message}`)
    }
    if (normalizeForHash(now.description) === normalizeForHash(row.html)) {
      await this.prisma.descricaoBloco.update({ where: { id: row.id }, data: { status: 'GRAVADA', message: 'Já estava em blocos na loja.', writtenAt: row.writtenAt ?? new Date() } })
      return
    }
    if (hashOf(now.description) !== row.baseHash) return fail('A descrição mudou na loja depois da prévia. Gere a prévia de novo para não perder a alteração.')
    try {
      await this.magazord.seoWrite(user.tenantId, { productCode: now.productCode, pageId: null, fields: { description: row.html } })
    } catch (err) {
      return fail(`a Magazord não aceitou: ${(err as Error).message}`)
    }
    // Confere o que ficou gravado (a loja pode limpar parte do HTML).
    const after = await this.magazord.descricaoRead(user.tenantId, row.derivationCode).catch(() => null)
    const message = !after ? 'Gravada; não foi possível conferir na loja.' : !isBlocos(after.description) ? 'A Magazord gravou, mas tirou o layout em blocos. Confira o produto no painel ou desfaça.' : !/<style/i.test(after.description) ? 'A Magazord gravou, mas tirou o estilo (<style>). Confira a página do produto ou desfaça.' : null
    await this.prisma.descricaoBloco.update({
      where: { id: row.id },
      data: { status: after && !isBlocos(after.description) ? 'ERRO' : 'GRAVADA', message, writtenAt: new Date(), undoneAt: null, approvedById: user.id, approvedByName: user.name.slice(0, 120), approvedAt: new Date() },
    })
    await this.audit.byUser(user, ctx, 'seo.descricao_blocos.gravada', 'descricao_bloco', row.id, { produto: row.productCode })
  }

  /** Volta a descrição original guardada. Só se a loja ainda estiver com a descrição em blocos (ninguém mexeu depois). */
  private async undoOne(user: AuthUser, id: string, ctx: RequestCtx) {
    const row = await this.prisma.descricaoBloco.findFirst({ where: { id, tenantId: user.tenantId, writtenAt: { not: null }, status: { in: ['GRAVADA', 'ERRO'] } } })
    if (!row) return
    const keep = async (message: string) => {
      await this.prisma.descricaoBloco.update({ where: { id: row.id }, data: { message: message.slice(0, 500) } })
      throw new Error(`${row.derivationCode}: ${message}`)
    }
    let now: Awaited<ReturnType<MagazordService['descricaoRead']>>
    try {
      now = await this.magazord.descricaoRead(user.tenantId, row.derivationCode)
    } catch (err) {
      return keep(`Não foi possível desfazer (leitura na Magazord): ${(err as Error).message}`)
    }
    // Com erro depois de gravar (a loja limpou o layout), desfaz mesmo assim: o que está lá veio da gravação do CRM.
    if (row.status === 'GRAVADA' && !isBlocos(now.description) && normalizeForHash(now.description) !== normalizeForHash(row.html)) return keep('Não desfeito: a descrição foi alterada na loja depois da gravação (desfazer apagaria essa alteração).')
    try {
      await this.magazord.seoWrite(user.tenantId, { productCode: now.productCode, pageId: null, fields: { description: row.original } })
    } catch (err) {
      return keep(`Não foi possível desfazer: a Magazord não aceitou: ${(err as Error).message}`)
    }
    await this.prisma.descricaoBloco.update({ where: { id: row.id }, data: { status: 'DESFEITA', message: null, undoneAt: new Date(), baseHash: hashOf(row.original) } })
    await this.audit.byUser(user, ctx, 'seo.descricao_blocos.desfeita', 'descricao_bloco', row.id, { produto: row.productCode })
  }

  private run(user: AuthUser, kind: JobKind, ids: string[], ctx: RequestCtx) {
    const job: Job = { kind, total: ids.length, done: 0, errors: 0, startedAt: new Date().toISOString(), by: user.name, lastError: null, stop: false }
    this.jobs.set(user.tenantId, job)
    void (async () => {
      try {
        for (const [i, id] of ids.entries()) {
          if (job.stop) break
          if (i) await sleep(GAP_MS)
          try {
            await (kind === 'gravacao' ? this.writeOne(user, id, ctx) : this.undoOne(user, id, ctx))
          } catch (err) {
            job.errors++
            job.lastError = (err as Error).message.slice(0, 300)
          }
          job.done++
        }
      } finally {
        this.jobs.delete(user.tenantId)
      }
    })()
    return job
  }

  /** "Aprovar e gravar": os escolhidos (prévia ou erro) ou todas as prévias. Em segundo plano, um por vez. */
  async approve(user: AuthUser, d: { ids?: string[]; all?: boolean }, ctx: RequestCtx) {
    this.assertCan(user, 'edit')
    if (this.jobs.get(user.tenantId)) throw new BadRequestException('Já há uma tarefa da descrição em blocos rodando. Aguarde terminar ou pare.')
    const where: Prisma.DescricaoBlocoWhereInput = d.all ? { tenantId: user.tenantId, status: 'PREVIA' } : { tenantId: user.tenantId, id: { in: [...new Set(d.ids ?? [])] }, status: { in: ['PREVIA', 'ERRO'] } }
    if (!d.all && !d.ids?.length) throw new BadRequestException('Escolha ao menos um produto.')
    const ids = (await this.prisma.descricaoBloco.findMany({ where, orderBy: { name: 'asc' }, select: { id: true } })).map((r) => r.id)
    if (!ids.length) throw new BadRequestException('Nenhuma prévia para gravar.')
    const job = this.run(user, 'gravacao', ids, ctx)
    return { job, message: `Gravando a descrição em blocos de ${ids.length} produto(s) na loja, um por vez. A descrição anterior fica guardada para desfazer.` }
  }

  /** "Desfazer": os escolhidos ou todos os gravados. Volta a descrição original guardada. */
  async undo(user: AuthUser, d: { ids?: string[]; all?: boolean }, ctx: RequestCtx) {
    this.assertCan(user, 'edit')
    if (this.jobs.get(user.tenantId)) throw new BadRequestException('Já há uma tarefa da descrição em blocos rodando. Aguarde terminar ou pare.')
    if (!d.all && !d.ids?.length) throw new BadRequestException('Escolha ao menos um produto.')
    const base: Prisma.DescricaoBlocoWhereInput = { tenantId: user.tenantId, writtenAt: { not: null }, status: { in: ['GRAVADA', 'ERRO'] } }
    const ids = (await this.prisma.descricaoBloco.findMany({ where: d.all ? base : { ...base, id: { in: [...new Set(d.ids ?? [])] } }, orderBy: { name: 'asc' }, select: { id: true } })).map((r) => r.id)
    if (!ids.length) throw new BadRequestException('Nenhum produto gravado para desfazer.')
    const job = this.run(user, 'desfazer', ids, ctx)
    return { job, message: `Voltando a descrição original de ${ids.length} produto(s) na loja, um por vez.` }
  }
}
