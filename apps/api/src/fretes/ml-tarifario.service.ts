// Tarifário do Mercado Envios 1 a partir das tabelas de frete do CRM (regras em ml-tarifario.ts): gera as duas
// tabelas (mais barata e mais rápida) em segundo plano, baixa a planilha no modelo oficial, envia ao Mercado Livre
// (POST /shipping/me1/v1/tariff/update), recebe o aviso de publicado/erro e simula a cotação do Mercado Livre.

import { randomBytes, timingSafeEqual } from 'node:crypto'
import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common'
import { AuditService } from '../audit/audit.service'
import type { RequestCtx } from '../common/decorators'
import type { AuthUser } from '../common/types'
import { env } from '../config/env'
import { MercadoLivreService } from '../marketplaces/mercadolivre.service'
import { cleanCeps, REGIONS, type RegionKey } from '../merchant/frete-google'
import { PrismaService } from '../prisma/prisma.service'
import { SettingsService } from '../settings/settings.service'
import { assertCan } from './acesso'
import { CotacaoService } from './cotacao.service'
import { carrierIdsOf } from './filtro-transportadoras'
import {
  type CarrierQuote,
  type CepQuote,
  EXCESS_SAMPLE_KG,
  fillTemplate,
  NF_HIGH,
  NF_LOW,
  pick,
  TARIFF_MODE_LABEL,
  tariffRows,
  type TariffMode,
  type TariffRow,
  validateTariff,
  WEIGHT_BANDS,
} from './ml-tarifario'

const CONFIG_KEY = 'fretes.ml_tarifario'
const STATE_KEY = 'fretes.ml_tarifario.estado'
const TEMPLATE_KEY = 'fretes.ml_tarifario.modelo'
const TEMPLATE_DAYS = 7
const MODES: TariffMode[] = ['BARATA', 'RAPIDA']

export interface MlTariffConfig {
  /** Filial de origem (vazio = a matriz). */
  unitId: string | null
  /** Só estas transportadoras (vazio = todas as ativas da filial). */
  carrierIds: string[]
  /** CEPs cotados por região ("SC-INT": [...]); vazio = o CEP de referência da região. Vale a média. */
  ceps: Partial<Record<string, string[]>>
  /** Cubagem (kg/m³) informada na planilha; vazio = só peso real. */
  cubage: number | null
  /** Serviço (transportadora) no Mercado Livre de cada tabela, em minúsculas (ex.: transportadora-16). */
  services: Record<TariffMode, string>
  /** Segredo do endereço de aviso do Mercado Livre. */
  callbackToken: string | null
}

const DEFAULT_CONFIG: MlTariffConfig = { unitId: null, carrierIds: [], ceps: {}, cubage: 300, services: { BARATA: '', RAPIDA: '' }, callbackToken: null }

interface Upload {
  mode: TariffMode
  service: string
  resourceId: string | null
  status: string
  submittedAt: string
  finishedAt: string | null
  byName: string
  errors: { error?: string; field?: string; lines?: string }[]
  warnings: { warning?: string; field?: string; lines?: string }[]
  message: string | null
}

interface MlTariffState {
  generatedAt: string | null
  generatedBy: string | null
  /** Versões das tabelas na geração: diferente de agora = gerar de novo. */
  tablesKey: string | null
  unitId: string | null
  rows: Record<TariffMode, TariffRow[]>
  problems: Record<TariffMode, string[]>
  /** CEPs sem nenhuma cotação (região sem entrega). */
  uncovered: string[]
  uploads: Upload[]
}

const EMPTY_STATE: MlTariffState = { generatedAt: null, generatedBy: null, tablesKey: null, unitId: null, rows: { BARATA: [], RAPIDA: [] }, problems: { BARATA: [], RAPIDA: [] }, uncovered: [], uploads: [] }

@Injectable()
export class MlTarifarioService {
  private readonly logger = new Logger(MlTarifarioService.name)
  private readonly jobs = new Map<string, { done: number; total: number; startedAt: number; error: string | null }>()

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly cotacao: CotacaoService,
    private readonly ml: MercadoLivreService,
    private readonly audit: AuditService,
  ) {}

  private config(tenantId: string) {
    return this.settings.get<MlTariffConfig>(tenantId, CONFIG_KEY, DEFAULT_CONFIG)
  }

  private state(tenantId: string) {
    return this.settings.get<MlTariffState>(tenantId, STATE_KEY, EMPTY_STATE)
  }

  /** Filial de origem: a escolhida ou a matriz (com CEP de expedição). */
  private async unitOf(tenantId: string, cfg: MlTariffConfig) {
    const u = cfg.unitId
      ? await this.prisma.unit.findFirst({ where: { id: cfg.unitId, tenantId }, select: { id: true, name: true, zip: true } })
      : await this.prisma.unit.findFirst({ where: { tenantId, active: true, zip: { not: null } }, orderBy: [{ isHeadquarters: 'desc' }, { createdAt: 'asc' }], select: { id: true, name: true, zip: true } })
    if (!u?.zip) throw new BadRequestException('Escolha a filial de origem (com o CEP de expedição cadastrado em Fretes › Filiais).')
    return u
  }

  async view(user: AuthUser) {
    assertCan(user, 'fretes_tabelas', 'view')
    const [cfg, st] = await Promise.all([this.config(user.tenantId), this.state(user.tenantId)])
    const unit = await this.unitOf(user.tenantId, cfg).catch(() => null)
    const tablesKey = unit ? await this.cotacao.tablesKey(user.tenantId, unit.id, cfg.carrierIds) : null
    const job = this.jobs.get(user.tenantId) ?? null
    return {
      config: { ...cfg, callbackToken: undefined },
      unit,
      regions: REGIONS.map((r) => ({ key: r.key, uf: r.uf, zone: r.zone, refCep: r.refCep, ceps: cleanCeps(cfg.ceps[r.key]) })),
      weightBands: WEIGHT_BANDS,
      state: { ...st, tablesChanged: !!st.generatedAt && !!tablesKey && st.tablesKey !== tablesKey },
      job: job ? { done: job.done, total: job.total, startedAt: new Date(job.startedAt), error: job.error } : null,
    }
  }

  async saveConfig(user: AuthUser, d: Partial<Pick<MlTariffConfig, 'unitId' | 'carrierIds' | 'ceps' | 'cubage'>> & { services?: Partial<Record<TariffMode, string>> }, ctx: RequestCtx) {
    assertCan(user, 'fretes_tabelas', 'edit')
    const cur = await this.config(user.tenantId)
    const ceps: Partial<Record<string, string[]>> = {}
    for (const r of REGIONS) {
      const list = cleanCeps((d.ceps ?? cur.ceps)[r.key]).slice(0, 10)
      if (list.length) ceps[r.key] = list
    }
    const service = (v: unknown) => String(v ?? '').trim().toLowerCase().slice(0, 60)
    const services = { BARATA: service(d.services?.BARATA ?? cur.services.BARATA), RAPIDA: service(d.services?.RAPIDA ?? cur.services.RAPIDA) }
    for (const s of Object.values(services)) if (s && !/^[a-z0-9][a-z0-9_-]*$/.test(s)) throw new BadRequestException(`Serviço "${s}" inválido: use letras minúsculas, números e hífen (ex.: transportadora-16).`)
    const unitId = d.unitId === undefined ? cur.unitId : d.unitId
    if (unitId && !(await this.prisma.unit.count({ where: { id: unitId, tenantId: user.tenantId } }))) throw new BadRequestException('Filial inválida.')
    const cubage = d.cubage === undefined ? cur.cubage : d.cubage === null ? null : Math.round(d.cubage)
    const next: MlTariffConfig = { ...cur, unitId, carrierIds: d.carrierIds ? carrierIdsOf(d.carrierIds) : cur.carrierIds, ceps, cubage, services }
    await this.settings.set(user.tenantId, CONFIG_KEY, next)
    await this.audit.byUser(user, ctx, 'frete.ml_tarifario.config', 'tenant_setting', 'ml-tarifario', { filial: unitId, servicos: services, cubagem: cubage })
    return this.view(user)
  }

  // ---------- Geração ----------

  async generate(user: AuthUser, ctx: RequestCtx) {
    assertCan(user, 'fretes_tabelas', 'edit')
    if (this.jobs.get(user.tenantId) && !this.jobs.get(user.tenantId)!.error && this.jobs.get(user.tenantId)!.done < this.jobs.get(user.tenantId)!.total) throw new BadRequestException('A geração já está em andamento.')
    const cfg = await this.config(user.tenantId)
    const unit = await this.unitOf(user.tenantId, cfg)
    const points = REGIONS.flatMap((r) => (cleanCeps(cfg.ceps[r.key]).length ? cleanCeps(cfg.ceps[r.key]) : [r.refCep]).map((cep) => ({ region: r.key, cep })))
    const job = { done: 0, total: points.length, startedAt: Date.now(), error: null as string | null }
    this.jobs.set(user.tenantId, job)
    await this.audit.byUser(user, ctx, 'frete.ml_tarifario.gerar', 'tenant_setting', 'ml-tarifario', { filial: unit.name, ceps: points.length })
    void this.run(user, cfg, unit.id, points, job).catch((e: unknown) => {
      job.error = (e as Error).message
      this.logger.warn(`Tarifário ML: ${(e as Error).message}`)
    })
    return { started: true, total: points.length }
  }

  /** Cota um CEP: cada faixa (no peso máximo) e o excedente, nos dois valores de nota; a melhor tabela de cada transportadora. */
  private async quoteCep(tenantId: string, unitId: string, carrierIds: string[], cep: string): Promise<CepQuote> {
    const at = async (weight: number): Promise<CarrierQuote[]> => {
      const quoteAt = (v: number) => this.cotacao.tableResults(tenantId, { unitId, destZip: cep, cargoValue: v, weight, dims: null }, carrierIds)
      const [low, high] = await Promise.all([quoteAt(NF_LOW), quoteAt(NF_HIGH)])
      const best = (list: Awaited<ReturnType<typeof quoteAt>>) => {
        const m = new Map<string, { total: number; days: number | null }>()
        for (const r of list) {
          if (r.status !== 'OK' || r.total === null || r.total < 0) continue
          const cur = m.get(r.carrierId)
          if (!cur || r.total < cur.total) m.set(r.carrierId, { total: r.total, days: r.deadlineDays })
        }
        return m
      }
      const l = best(low)
      const h = best(high)
      return [...l.entries()].filter(([id]) => h.has(id)).map(([carrierId, x]) => ({ carrierId, low: x.total, high: h.get(carrierId)!.total, days: x.days }))
    }
    const weights = [...WEIGHT_BANDS.map((b) => b[1]), WEIGHT_BANDS[WEIGHT_BANDS.length - 1]![1] + EXCESS_SAMPLE_KG]
    const res: CarrierQuote[][] = []
    for (const w of weights) res.push(await at(w))
    return { cep, bands: res.slice(0, WEIGHT_BANDS.length), excess: res[WEIGHT_BANDS.length]! }
  }

  private async run(user: AuthUser, cfg: MlTariffConfig, unitId: string, points: { region: RegionKey; cep: string }[], job: { done: number; total: number; error: string | null }) {
    const tenantId = user.tenantId
    const byRegion = new Map<RegionKey, CepQuote[]>()
    const uncovered: string[] = []
    let next = 0
    const worker = async () => {
      while (next < points.length) {
        const p = points[next++]!
        try {
          const q = await this.quoteCep(tenantId, unitId, cfg.carrierIds, p.cep)
          if (q.bands.every((b) => !b.length)) uncovered.push(`${p.region} ${p.cep}`)
          byRegion.set(p.region, [...(byRegion.get(p.region) ?? []), q])
        } catch (e) {
          uncovered.push(`${p.region} ${p.cep} (${(e as Error).message.slice(0, 80)})`)
        }
        job.done++
      }
    }
    await Promise.all(Array.from({ length: 3 }, worker))
    const rows = { BARATA: tariffRows(byRegion, 'BARATA'), RAPIDA: tariffRows(byRegion, 'RAPIDA') }
    const prev = await this.state(tenantId)
    await this.settings.set<MlTariffState>(tenantId, STATE_KEY, {
      ...prev,
      generatedAt: new Date().toISOString(),
      generatedBy: user.name.slice(0, 120),
      tablesKey: await this.cotacao.tablesKey(tenantId, unitId, cfg.carrierIds),
      unitId,
      rows,
      problems: { BARATA: validateTariff(rows.BARATA), RAPIDA: validateTariff(rows.RAPIDA) },
      uncovered: uncovered.slice(0, 200),
    })
  }

  // ---------- Planilha ----------

  /** Modelo oficial: baixado do Mercado Livre (guardado por 7 dias) ou o enviado à mão na tela. */
  private async template(tenantId: string): Promise<Uint8Array> {
    const cached = await this.settings.get<{ fetchedAt: string | null; base64: string | null; manual?: boolean }>(tenantId, TEMPLATE_KEY, { fetchedAt: null, base64: null })
    const fresh = cached.base64 && (cached.manual || (cached.fetchedAt && Date.now() - Date.parse(cached.fetchedAt) < TEMPLATE_DAYS * 86_400_000))
    if (fresh) return new Uint8Array(Buffer.from(cached.base64!, 'base64'))
    try {
      const r = await this.ml.apiGet<{ content?: string; encoding?: string }>(tenantId, '/shipping/me1/v1/tariff/template', { site: 'MLB' })
      if (!r.content || (r.encoding && r.encoding !== 'base64')) throw new Error('modelo vazio')
      await this.settings.set(tenantId, TEMPLATE_KEY, { fetchedAt: new Date().toISOString(), base64: r.content })
      return new Uint8Array(Buffer.from(r.content, 'base64'))
    } catch (e) {
      if (cached.base64) return new Uint8Array(Buffer.from(cached.base64, 'base64'))
      throw new BadRequestException(`Não foi possível baixar o modelo do Mercado Livre (${(e as Error).message}). Envie o modelo (.xlsx) na tela, baixado em Preferências de vendas › Transportadoras.`)
    }
  }

  async uploadTemplate(user: AuthUser, file: { buffer: Buffer; size: number; originalname: string } | undefined, ctx: RequestCtx) {
    assertCan(user, 'fretes_tabelas', 'edit')
    if (!file?.buffer?.length) throw new BadRequestException('Envie o modelo .xlsx do Mercado Livre.')
    if (file.size > 7 * 1024 * 1024) throw new BadRequestException('O modelo passa de 7 MB.')
    // Confere que é o modelo (tem a aba Tabela) antes de guardar.
    fillTemplate(new Uint8Array(file.buffer), [], { cubage: null })
    await this.settings.set(user.tenantId, TEMPLATE_KEY, { fetchedAt: new Date().toISOString(), base64: file.buffer.toString('base64'), manual: true })
    await this.audit.byUser(user, ctx, 'frete.ml_tarifario.modelo', 'tenant_setting', 'ml-tarifario', { arquivo: file.originalname.slice(0, 120) })
    return { ok: true }
  }

  private async file(tenantId: string, mode: TariffMode) {
    const [st, cfg] = await Promise.all([this.state(tenantId), this.config(tenantId)])
    const rows = st.rows[mode] ?? []
    if (!rows.length) throw new BadRequestException('Gere o tarifário antes.')
    if (st.problems[mode]?.length) throw new BadRequestException(`A tabela ${TARIFF_MODE_LABEL[mode].toLowerCase()} tem problemas: ${st.problems[mode]![0]}`)
    const content = Buffer.from(fillTemplate(await this.template(tenantId), rows, { cubage: cfg.cubage }))
    if (content.length > 7 * 1024 * 1024) throw new BadRequestException('A planilha passou de 7 MB (limite do Mercado Livre).')
    return { content, name: `tarifario-ml-${mode === 'BARATA' ? 'mais-barata' : 'mais-rapida'}.xlsx` }
  }

  async download(user: AuthUser, mode: TariffMode) {
    assertCan(user, 'fretes_tabelas', 'view')
    return this.file(user.tenantId, mode)
  }

  // ---------- Envio ao Mercado Livre ----------

  async send(user: AuthUser, mode: TariffMode, ctx: RequestCtx) {
    assertCan(user, 'fretes_tabelas', 'edit')
    let cfg = await this.config(user.tenantId)
    const service = cfg.services[mode]
    if (!service) throw new BadRequestException(`Informe o serviço do Mercado Livre da tabela ${TARIFF_MODE_LABEL[mode].toLowerCase()} (ex.: transportadora-16).`)
    if (!cfg.callbackToken) {
      cfg = { ...cfg, callbackToken: randomBytes(24).toString('base64url') }
      await this.settings.set(user.tenantId, CONFIG_KEY, cfg)
    }
    const { content, name } = await this.file(user.tenantId, mode)
    const callback = `${env.appUrl}/api/webhooks/ml-tarifario/${user.tenantId}/${cfg.callbackToken}`
    const r = await this.ml.apiUpload<{ resource_id?: string; status?: string; message?: string }>(user.tenantId, '/shipping/me1/v1/tariff/update', () => {
      const f = new FormData()
      f.append('site', 'MLB')
      f.append('service', service)
      f.append('callback_url', callback)
      f.append('file', new Blob([new Uint8Array(content)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), name)
      return f
    })
    const up: Upload = { mode, service, resourceId: r.resource_id ?? null, status: r.status ?? 'accepted', submittedAt: new Date().toISOString(), finishedAt: null, byName: user.name.slice(0, 120), errors: [], warnings: [], message: r.message ?? null }
    const st = await this.state(user.tenantId)
    await this.settings.set<MlTariffState>(user.tenantId, STATE_KEY, { ...st, uploads: [up, ...st.uploads].slice(0, 20) })
    await this.audit.byUser(user, ctx, 'frete.ml_tarifario.enviar', 'tenant_setting', 'ml-tarifario', { tabela: mode, servico: service, recurso: up.resourceId })
    return up
  }

  /** Aviso do Mercado Livre (callback_url): publicado ou erro, com as linhas. Endereço com o segredo da empresa. */
  async notify(tenantId: string, token: string, body: unknown) {
    const cfg = await this.config(tenantId).catch(() => null)
    const a = Buffer.from(cfg?.callbackToken ?? '')
    const b = Buffer.from(token)
    if (!cfg?.callbackToken || a.length !== b.length || !timingSafeEqual(a, b)) throw new ForbiddenException()
    const data = ((body ?? {}) as { data?: { resource_id?: string; status?: string; errors?: Upload['errors']; warnings?: Upload['warnings'] } }).data
    if (!data?.resource_id) return { ok: true }
    await this.applyStatus(tenantId, data.resource_id, data.status === 'success' ? 'active' : (data.status ?? 'error'), data.errors ?? [], data.warnings ?? [])
    return { ok: true }
  }

  private async applyStatus(tenantId: string, resourceId: string, status: string, errors: Upload['errors'], warnings: Upload['warnings']) {
    const st = await this.state(tenantId)
    const uploads = st.uploads.map((u) => (u.resourceId === resourceId ? { ...u, status: status.toLowerCase(), finishedAt: new Date().toISOString(), errors: (errors ?? []).slice(0, 50), warnings: (warnings ?? []).slice(0, 50) } : u))
    await this.settings.set<MlTariffState>(tenantId, STATE_KEY, { ...st, uploads })
  }

  /** Situação do envio consultada no Mercado Livre (sem o arquivo). */
  async refresh(user: AuthUser, resourceId: string) {
    assertCan(user, 'fretes_tabelas', 'view')
    const st = await this.state(user.tenantId)
    if (!st.uploads.some((u) => u.resourceId === resourceId)) throw new NotFoundException('Envio não encontrado.')
    const r = await this.ml.apiGet<{ status?: string; errors?: Upload['errors']; warnings?: Upload['warnings'] }>(user.tenantId, `/shipping/me1/v1/tariff/${encodeURIComponent(resourceId)}`)
    await this.applyStatus(user.tenantId, resourceId, r.status ?? 'desconhecido', r.errors ?? [], r.warnings ?? [])
    return { status: (r.status ?? 'desconhecido').toLowerCase(), errors: r.errors ?? [], warnings: r.warnings ?? [] }
  }

  /** Simula no Mercado Livre (a tabela ativa) e cota no CRM com o mesmo pacote, para comparar. */
  async simulate(user: AuthUser, d: { cep: string; weightKg: number; length: number; width: number; height: number; value: number }) {
    assertCan(user, 'fretes_tabelas', 'view')
    const cep = d.cep.replace(/\D/g, '')
    if (cep.length !== 8) throw new BadRequestException('CEP inválido.')
    const cfg = await this.config(user.tenantId)
    const unit = await this.unitOf(user.tenantId, cfg)
    const [ml, crm] = await Promise.all([
      this.ml
        .apiSend<{ quotations?: { price: number; speed: number; service: string }[] }>(user.tenantId, 'POST', '/shipping/me1/v1/quotation/simulate', {
          declared_value: d.value,
          dimensions: { width: d.width, height: d.height, length: d.length, weight: Math.round(d.weightKg * 1000) },
          destination: { type: 'zipcode', value: cep },
        })
        .then((r) => ({ ok: true as const, quotations: r.quotations ?? [] }))
        .catch((e: unknown) => ({ ok: false as const, error: (e as Error).message })),
      this.cotacao.tableResults(user.tenantId, { unitId: unit.id, destZip: cep, cargoValue: d.value, weight: d.weightKg, dims: { length: d.length, width: d.width, height: d.height } }, cfg.carrierIds),
    ])
    const options = crm.filter((r) => r.status === 'OK' && r.total !== null).map((r) => ({ carrierId: r.carrierId, low: r.total!, high: r.total!, days: r.deadlineDays, name: r.carrierName }))
    const best = (m: TariffMode) => {
      const o = pick(options, m)
      return o ? { carrier: options.find((x) => x === o)?.name ?? '', price: o.low, days: o.days } : null
    }
    return { ml, crm: { BARATA: best('BARATA'), RAPIDA: best('RAPIDA') } }
  }

  static modeOf(v: string): TariffMode {
    const m = v.toUpperCase()
    if (!MODES.includes(m as TariffMode)) throw new BadRequestException('Tabela inválida: use BARATA ou RAPIDA.')
    return m as TariffMode
  }
}
