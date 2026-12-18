import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common'
import { AuditService } from '../audit/audit.service'
import type { RequestCtx } from '../common/decorators'
import type { AuthUser } from '../common/types'
import { FilesService } from '../files/files.service'
import { Prisma } from '../generated/prisma/client'
import { PrismaService } from '../prisma/prisma.service'
import { allowedUnits, assertCan } from './acesso'
import { correiosMsg, labelFromNfe, labelProblems, type LabelNfe, labelTarget, pdfOf, prePostagemBody, reciboOf } from './etiqueta-correios'
import { IntegracoesService } from './integracoes.service'
import { expandUpload } from './nfe'

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

/**
 * Etiquetas dos Correios pelo XML da NF-e: importa as notas (rascunho), gera a pré-postagem no contrato da empresa e o
 * rótulo 10×15 em PDF (vários de uma vez), cancela e liga o código de rastreio ao pedido da nota.
 */
@Injectable()
export class EtiquetasService {
  private readonly logger = new Logger(EtiquetasService.name)

  constructor(
    private readonly prisma: PrismaService,
    private readonly integrations: IntegracoesService,
    private readonly files: FilesService,
    private readonly audit: AuditService,
  ) {}

  private where(user: AuthUser): Prisma.CorreiosLabelWhereInput {
    const units = allowedUnits(user, 'fretes_pedidos')
    return { tenantId: user.tenantId, ...(units ? { OR: [{ unitId: { in: units } }, { unitId: null }] } : {}) }
  }

  async list(user: AuthUser, f: { status?: string; search?: string; page?: number }) {
    assertCan(user, 'fretes_pedidos', 'view')
    const and: Prisma.CorreiosLabelWhereInput[] = [this.where(user)]
    if (f.status) and.push({ status: f.status })
    const t = f.search?.trim()
    if (t) and.push({ OR: [{ nfNumber: { contains: t } }, { recipientName: { contains: t, mode: 'insensitive' } }, { objectCode: { contains: t.toUpperCase() } }, { nfeKey: { contains: t.replace(/\D/g, '') || t } }] })
    const page = Math.max(1, f.page ?? 1)
    const [total, rows, svc] = await Promise.all([
      this.prisma.correiosLabel.count({ where: { AND: and } }),
      this.prisma.correiosLabel.findMany({ where: { AND: and }, orderBy: { createdAt: 'desc' }, skip: (page - 1) * 50, take: 50 }),
      this.integrations.correiosProducts(user.tenantId),
    ])
    return { total, pageSize: 50, correios: svc, items: rows.map((r) => this.view(r)) }
  }

  private view(r: Prisma.CorreiosLabelGetPayload<object>) {
    const d = r.data as unknown as LabelNfe
    return {
      id: r.id,
      code: r.code,
      nfeKey: r.nfeKey,
      nfNumber: r.nfNumber,
      recipientName: r.recipientName,
      destCity: r.destCity,
      destUf: r.destUf,
      value: d.value,
      address: labelTarget(d).endereco,
      recipientAddress: d.recipient.endereco,
      delivery: d.delivery ? { nome: d.delivery.nome, endereco: d.delivery.endereco } : null,
      useDelivery: !!(d.useDelivery && d.delivery),
      service: r.service,
      serviceName: r.serviceName,
      weightKg: r.weightKg === null ? null : Number(r.weightKg),
      lengthCm: r.lengthCm,
      widthCm: r.widthCm,
      heightCm: r.heightCm,
      status: r.status,
      error: r.error,
      objectCode: r.objectCode,
      price: r.price === null ? null : Number(r.price),
      pdfFileId: r.pdfFileId,
      createdByName: r.createdByName,
      createdAt: r.createdAt,
      problems: r.status === 'RASCUNHO' || r.status === 'ERRO' ? labelProblems(d, { weightKg: r.weightKg === null ? null : Number(r.weightKg), length: r.lengthCm, width: r.widthCm, height: r.heightCm, service: r.service }) : [],
    }
  }

  /** Importa os XMLs (ou .zip): cada nota vira um rascunho com o peso da nota. Nota que já tem etiqueta ativa fica de fora. */
  async importXml(user: AuthUser, files: Express.Multer.File[], ctx: RequestCtx) {
    assertCan(user, 'fretes_pedidos', 'create')
    if (!files.length) throw new BadRequestException('Envie o XML da nota (ou um .zip com vários).')
    const { docs, skipped } = expandUpload(
      files.map((f) => ({ name: f.originalname, buffer: f.buffer })),
      { files: 500, entryBytes: 2 * 1024 * 1024, totalBytes: 50 * 1024 * 1024 },
    )
    const issues = skipped.map((s) => `${s.name}: ${s.reason}`)
    const units = await this.prisma.unit.findMany({ where: { tenantId: user.tenantId }, select: { id: true, cnpj: true } })
    let created = 0
    for (const d of docs) {
      let n: LabelNfe
      try {
        n = labelFromNfe(d.text)
      } catch (e) {
        issues.push(`${d.name}: ${(e as Error).message}`)
        continue
      }
      const active = await this.prisma.correiosLabel.findFirst({ where: { tenantId: user.tenantId, nfeKey: n.key, status: { in: ['RASCUNHO', 'PREPOSTADO', 'ETIQUETA', 'ERRO'] } }, select: { code: true } })
      if (active) {
        issues.push(`NF ${n.number}: já está na etiqueta nº ${active.code}.`)
        continue
      }
      const unitId = units.find((u) => (u.cnpj ?? '').replace(/\D/g, '') === n.sender.doc)?.id ?? null
      await this.prisma.correiosLabel.create({
        data: {
          tenantId: user.tenantId,
          unitId,
          nfeKey: n.key,
          nfNumber: n.number,
          recipientName: labelTarget(n).nome,
          destCity: labelTarget(n).endereco.cidade,
          destUf: labelTarget(n).endereco.uf || null,
          data: n as unknown as Prisma.InputJsonValue,
          weightKg: n.weightKg,
          createdByName: user.name,
        },
      })
      created++
    }
    if (created) await this.audit.byUser(user, ctx, 'fretes.etiquetas.importar', 'correios_label', undefined, { notas: created })
    return { created, issues }
  }

  /** Serviço, peso e medidas (de um ou vários rascunhos de uma vez). */
  async update(user: AuthUser, ids: string[], d: { service?: string | null; weightKg?: number | null; lengthCm?: number | null; widthCm?: number | null; heightCm?: number | null; useDelivery?: boolean }) {
    assertCan(user, 'fretes_pedidos', 'edit')
    const products = (await this.integrations.correiosProducts(user.tenantId)).products
    if (d.service && !products.some((p) => p.code === d.service)) throw new BadRequestException('Serviço fora do contrato cadastrado.')
    const data: Prisma.CorreiosLabelUpdateManyMutationInput = {}
    if (d.service !== undefined) {
      data.service = d.service || null
      data.serviceName = products.find((p) => p.code === d.service)?.name ?? null
    }
    if (d.weightKg !== undefined) data.weightKg = d.weightKg
    if (d.lengthCm !== undefined) data.lengthCm = d.lengthCm
    if (d.widthCm !== undefined) data.widthCm = d.widthCm
    if (d.heightCm !== undefined) data.heightCm = d.heightCm
    const where = { AND: [this.where(user), { id: { in: ids.slice(0, 500) } }, { status: { in: ['RASCUNHO', 'ERRO'] } }] }
    const r = await this.prisma.correiosLabel.updateMany({ where, data })
    // Endereço da etiqueta: destinatário da nota ou local de entrega (só nas notas que têm o grupo <entrega>).
    if (d.useDelivery !== undefined) {
      for (const row of await this.prisma.correiosLabel.findMany({ where, select: { id: true, data: true } })) {
        const n = row.data as unknown as LabelNfe
        if (!n.delivery) continue
        const next: LabelNfe = { ...n, useDelivery: d.useDelivery }
        const t = labelTarget(next)
        await this.prisma.correiosLabel.update({
          where: { id: row.id },
          data: { data: next as unknown as Prisma.InputJsonValue, recipientName: t.nome, destCity: t.endereco.cidade, destUf: t.endereco.uf || null, status: 'RASCUNHO', error: null },
        })
      }
    }
    return { count: r.count }
  }

  /**
   * Gera as etiquetas: pré-postagem de cada nota no contrato e, depois, um PDF 10×15 com todos os rótulos gerados
   * agora. A nota com problema fica com o erro dos Correios; as outras seguem.
   */
  async generate(user: AuthUser, ids: string[], ctx: RequestCtx) {
    assertCan(user, 'fretes_pedidos', 'create')
    const rows = await this.prisma.correiosLabel.findMany({ where: { AND: [this.where(user), { id: { in: ids.slice(0, 100) } }, { status: { in: ['RASCUNHO', 'ERRO', 'PREPOSTADO'] } }] } })
    if (!rows.length) throw new NotFoundException('Nenhuma etiqueta para gerar.')
    const done: { id: string; prePostId: string }[] = []
    let failed = 0
    for (const r of rows) {
      if (r.status === 'PREPOSTADO' && r.prePostId) {
        done.push({ id: r.id, prePostId: r.prePostId })
        continue
      }
      const n = r.data as unknown as LabelNfe
      const o = { service: r.service, weightKg: r.weightKg === null ? null : Number(r.weightKg), length: r.lengthCm, width: r.widthCm, height: r.heightCm }
      const problems = labelProblems(n, o)
      if (problems.length) {
        await this.prisma.correiosLabel.update({ where: { id: r.id }, data: { status: 'ERRO', error: problems.join(' ') } })
        failed++
        continue
      }
      try {
        const res = await this.integrations.correiosCall(user.tenantId, 'POST', '/prepostagem/v1/prepostagens', prePostagemBody(n, { service: o.service!, weightKg: o.weightKg!, length: o.length!, width: o.width!, height: o.height! }))
        const b = res.body as { id?: unknown; codigoObjeto?: unknown; precoPrePostagem?: unknown } | null
        if (res.status >= 300 || !b?.id) throw new Error(correiosMsg(res.body, res.status))
        const price = Number(b.precoPrePostagem)
        await this.prisma.correiosLabel.update({
          where: { id: r.id },
          data: { status: 'PREPOSTADO', error: null, prePostId: String(b.id), objectCode: typeof b.codigoObjeto === 'string' ? b.codigoObjeto : null, price: Number.isFinite(price) && price > 0 ? price : null },
        })
        done.push({ id: r.id, prePostId: String(b.id) })
        // Código de rastreio no pedido da nota (o rastreio automático passa a acompanhar).
        if (typeof b.codigoObjeto === 'string') await this.prisma.freightShipment.updateMany({ where: { tenantId: user.tenantId, invoiceKey: r.nfeKey, trackingCode: null }, data: { trackingCode: b.codigoObjeto } })
      } catch (e) {
        failed++
        await this.prisma.correiosLabel.update({ where: { id: r.id }, data: { status: 'ERRO', error: `Correios: ${(e as Error).message}`.slice(0, 600) } })
      }
    }
    let pdfError: string | null = null
    if (done.length) {
      try {
        const fileId = await this.labelPdf(
          user.tenantId,
          done.map((x) => x.prePostId),
        )
        await this.prisma.correiosLabel.updateMany({ where: { id: { in: done.map((x) => x.id) } }, data: { status: 'ETIQUETA', pdfFileId: fileId } })
      } catch (e) {
        pdfError = (e as Error).message
        this.logger.warn(`Rótulo dos Correios: ${pdfError}`)
      }
    }
    await this.audit.byUser(user, ctx, 'fretes.etiquetas.gerar', 'correios_label', undefined, { geradas: done.length, erros: failed })
    return { generated: done.length, failed, pdfError }
  }

  /** Pede o rótulo 10×15 dos ids (assíncrono) e baixa o PDF quando ficar pronto (até ~40 s). */
  private async labelPdf(tenantId: string, prePostIds: string[]) {
    const req = await this.integrations.correiosCall(tenantId, 'POST', '/prepostagem/v1/prepostagens/rotulo/assincrono/pdf', {
      idsPrePostagem: prePostIds,
      tipoRotulo: 'P',
      formatoRotulo: 'ET',
      imprimeRemetente: 'S',
      layoutImpressao: 'LINEAR_100_150',
    })
    const recibo = reciboOf(req.body)
    if (req.status >= 300 || !recibo) throw new Error(`Os Correios não aceitaram o pedido do rótulo: ${correiosMsg(req.body, req.status)}`)
    let last = ''
    for (let i = 0; i < 10; i++) {
      await wait(i ? 4000 : 1500)
      const r = await this.integrations.correiosCall(tenantId, 'GET', `/prepostagem/v1/prepostagens/rotulo/download/assincrono/${encodeURIComponent(recibo)}`)
      const pdf = pdfOf(r.body)
      if (pdf) {
        const asset = await this.files.saveBuffer(tenantId, 'etiqueta-correios', Buffer.from(pdf, 'base64'), 'application/pdf', 'pdf')
        return asset.id
      }
      last = correiosMsg(r.body, r.status)
    }
    throw new Error(`O rótulo ainda não ficou pronto nos Correios (${last}). Clique em Gerar de novo em instantes.`)
  }

  /** PDF da etiqueta (download). */
  async pdf(user: AuthUser, id: string) {
    assertCan(user, 'fretes_pedidos', 'view')
    const r = await this.prisma.correiosLabel.findFirst({ where: { AND: [this.where(user), { id }] } })
    if (!r?.pdfFileId) throw new NotFoundException('Etiqueta sem PDF.')
    const { content } = await this.files.read(r.pdfFileId)
    return { fileName: `etiqueta-correios-nf-${r.nfNumber ?? r.code}.pdf`, content }
  }

  /** Cancela nos Correios (pré-postagem ainda não postada) ou apaga o rascunho. */
  async cancel(user: AuthUser, id: string, ctx: RequestCtx) {
    assertCan(user, 'fretes_pedidos', 'edit')
    const r = await this.prisma.correiosLabel.findFirst({ where: { AND: [this.where(user), { id }] } })
    if (!r) throw new NotFoundException('Etiqueta não encontrada.')
    if (!r.prePostId) {
      await this.prisma.correiosLabel.delete({ where: { id } })
      return { ok: true, removed: true }
    }
    const res = await this.integrations.correiosCall(user.tenantId, 'DELETE', `/prepostagem/v1/prepostagens/${encodeURIComponent(r.prePostId)}`)
    if (res.status >= 300) throw new BadRequestException(`Os Correios não cancelaram: ${correiosMsg(res.body, res.status)}`)
    await this.prisma.correiosLabel.update({ where: { id }, data: { status: 'CANCELADA' } })
    if (r.objectCode) await this.prisma.freightShipment.updateMany({ where: { tenantId: user.tenantId, invoiceKey: r.nfeKey, trackingCode: r.objectCode }, data: { trackingCode: null } })
    await this.audit.byUser(user, ctx, 'fretes.etiquetas.cancelar', 'correios_label', id, { nf: r.nfNumber, objeto: r.objectCode })
    return { ok: true, removed: false }
  }
}
