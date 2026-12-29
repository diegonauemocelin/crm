/**
 * Cadastra a TodoBrasil nos Fretes (só Usaparts, não vai para o SaaS): a transportadora (redespacho a partir do Centro
 * Logístico SP) e a tabela "TodoBrasil — saída Guarulhos/SP (proposta 0001/2026)" em RASCUNHO, com as regras por cidade
 * numa versão rascunho. Nada muda nas cotações até alguém conferir e publicar a versão em Logística e Fretes › Tabelas.
 *
 * Roda dentro do container da API (o deploy/todobrasil.sh faz tudo, com backup antes):
 *   node dist/fretes/cadastrar-todobrasil.js [--cnpj 00000000000000] [--razao-social "..."] [--empresa <id>] [--simular] < tabela.csv
 *   node dist/fretes/cadastrar-todobrasil.js caminho/da/tabela.csv ...   (local, lendo o arquivo)
 *
 * Pode rodar de novo: reaproveita a transportadora (pelo CNPJ ou pelo nome) e a tabela (pelo nome) e troca as regras do
 * rascunho pelas do CSV, sem duplicar. Se a versão já foi publicada, cria um rascunho novo (a publicada segue valendo).
 */
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { PrismaPg } from '@prisma/adapter-pg'
import { AuditService } from '../audit/audit.service'
import { env } from '../config/env'
import { type Prisma, PrismaClient } from '../generated/prisma/client'
import type { PrismaService } from '../prisma/prisma.service'
import { validCnpj } from './cep'
import { cleanRedispatches, REDISPATCH_KEY } from './redespacho'
import { todayUtc, validateComponents, validateSettings } from './tabelas.service'
import { buildRules, CARRIER_NAME, isTodoBrasilName, SCRIPT_USER, TABLE_NAME, tableNotes, todoBrasilComponents, todoBrasilSettings, VALID_TO, VERSION_NOTE } from './todobrasil'

const BATCH = 2_000

function args(argv: string[]) {
  const out: { file?: string; cnpj?: string; legalName?: string; tenant?: string; dryRun: boolean } = { dryRun: false }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!
    const next = () => {
      const v = argv[++i]
      if (!v) throw new Error(`Informe o valor de ${a}.`)
      return v
    }
    if (a === '--cnpj') out.cnpj = next().replace(/\D/g, '')
    else if (a === '--razao-social') out.legalName = next().trim()
    else if (a === '--empresa') out.tenant = next()
    else if (a === '--simular') out.dryRun = true
    else if (a.startsWith('--')) throw new Error(`Opção desconhecida: ${a}`)
    else out.file = a
  }
  return out
}

async function readInput(file?: string) {
  if (file) return readFileSync(file, 'utf8')
  if (process.stdin.isTTY) throw new Error('Envie o CSV pela entrada padrão (< tabela.csv) ou informe o caminho do arquivo.')
  const chunks: Buffer[] = []
  for await (const c of process.stdin) chunks.push(c as Buffer)
  return Buffer.concat(chunks).toString('utf8')
}

async function main() {
  const opt = args(process.argv.slice(2))
  if (opt.cnpj && !validCnpj(opt.cnpj)) throw new Error(`CNPJ inválido: ${opt.cnpj}.`)
  const built = buildRules(await readInput(opt.file))
  if (!built.rules.length) throw new Error('Nenhuma regra válida no CSV.')
  const errors = built.issues.filter((i) => i.level === 'erro')
  const components = validateComponents(todoBrasilComponents())
  const settings = validateSettings(todoBrasilSettings())

  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: env.databaseUrl }) })
  try {
    const tenants = await prisma.tenant.findMany({ select: { id: true, name: true } })
    const tenant = opt.tenant ? tenants.find((t) => t.id === opt.tenant) : tenants.length === 1 ? tenants[0] : null
    if (!tenant) throw new Error(opt.tenant ? `Empresa ${opt.tenant} não encontrada.` : `O CRM tem ${tenants.length} empresas: informe qual com --empresa <id>.`)
    const T = tenant.id
    const audit = new AuditService(prisma as unknown as PrismaService)

    // Centro Logístico SP (de onde sai o redespacho): Logística e Fretes › Redespacho. É a origem da tabela.
    const rawCfg = await prisma.tenantSetting.findUnique({ where: { tenantId_key: { tenantId: T, key: REDISPATCH_KEY } } })
    const cfg = cleanRedispatches({ hubs: [], list: [], ...((rawCfg?.value as object | undefined) ?? {}) }, () => randomUUID())
    const spHubs = cfg.hubs.filter((h) => h.uf === 'SP')
    const warnings: string[] = []
    if (!spHubs.length) warnings.push('Não há endereço do Centro Logístico em SP em Logística e Fretes › Redespacho: cadastre-o lá para a tabela entrar nas cotações com redespacho.')
    else if (!spHubs.some((h) => h.active)) warnings.push('O endereço do Centro Logístico em SP está desligado em Logística e Fretes › Redespacho.')

    // Transportadora: pelo CNPJ informado; senão pelo nome (TodoBrasil, Todo Brasil...).
    const byCnpj = opt.cnpj ? await prisma.freightCarrier.findUnique({ where: { tenantId_cnpj: { tenantId: T, cnpj: opt.cnpj } } }) : null
    const byName = byCnpj ? [] : (await prisma.freightCarrier.findMany({ where: { tenantId: T, kind: 'TRANSPORTADORA' } })).filter((c) => isTodoBrasilName(c.name) || isTodoBrasilName(c.legalName))
    if (byName.length > 1) throw new Error(`Há ${byName.length} transportadoras com o nome TodoBrasil (${byName.map((c) => `${c.name} ${c.cnpj}`).join(', ')}): informe qual com --cnpj.`)
    let carrier = byCnpj ?? byName[0] ?? null
    if (carrier && opt.cnpj && carrier.cnpj.trim() !== opt.cnpj) warnings.push(`A transportadora ${carrier.name} já existe com o CNPJ ${carrier.cnpj.trim()} (diferente do informado): o CNPJ dela não foi alterado.`)
    if (!carrier && !opt.cnpj && opt.dryRun) warnings.push('A TodoBrasil ainda não está cadastrada: para gravar, informe o CNPJ dela (está na proposta) com --cnpj.')
    else if (!carrier && !opt.cnpj) throw new Error('A TodoBrasil ainda não está cadastrada: informe o CNPJ dela (está na proposta) com --cnpj. Nada foi alterado.')

    const existingTable = carrier ? await prisma.freightTable.findFirst({ where: { tenantId: T, carrierId: carrier.id, name: TABLE_NAME } }) : null
    const summary = {
      empresa: tenant.name,
      simulacao: opt.dryRun,
      linhasDoCsv: built.rows,
      regras: built.rules.length,
      linhasRejeitadas: built.errorLines,
      rejeitadas: errors.slice(0, 50).map((i) => `linha ${i.line}: ${i.message}`),
      alertasDaLeitura: built.issues.filter((i) => i.level === 'alerta').slice(0, 30).map((i) => (i.line ? `linha ${i.line}: ${i.message}` : i.message)),
      cidadesSemFaixaDeCep: built.cepDropped.map((d) => `linha ${d.line}: ${d.city}/${d.uf} (${d.reason})`),
      centroLogistico: spHubs.map((h) => `${h.name} (${h.city}/${h.uf}, CEP ${h.zip})${h.active ? '' : ' desligado'}`),
      transportadora: carrier ? { id: carrier.id, nome: carrier.name, cnpj: carrier.cnpj.trim(), acao: 'reaproveitada' } : { id: null as string | null, nome: CARRIER_NAME, cnpj: opt.cnpj, acao: 'nova' },
      tabela: existingTable ? { id: existingTable.id as string | null, acao: 'reaproveitada', situacao: existingTable.status } : { id: null as string | null, acao: 'nova', situacao: 'RASCUNHO' },
      versao: null as null | { id: string; numero: number; acao: string },
      avisos: warnings,
    }
    if (opt.dryRun) {
      console.log(JSON.stringify(summary, null, 2))
      return
    }

    // 1. Transportadora: nova com o que a proposta diz; existente só ganha o redespacho (e volta a ficar ativa).
    if (!carrier) {
      carrier = await prisma.freightCarrier.create({
        data: {
          tenantId: T,
          cnpj: opt.cnpj!,
          legalName: opt.legalName || CARRIER_NAME,
          name: CARRIER_NAME,
          city: 'Guarulhos',
          state: 'SP',
          modes: ['RODOVIARIO'],
          kind: 'TRANSPORTADORA',
          // A Usaparts entrega a carga no terminal dela em Guarulhos (sem custo de despacho cadastrado) e ela não coleta.
          pickupMode: 'DESPACHO',
          pickup: false,
          // Só o 2º trecho do redespacho: não aparece como "sem tabela" nas cotações saindo das filiais.
          quote: false,
          redispatch: true,
          reconcile: true,
          notes: 'Redespacho a partir do Centro Logístico SP (carga entregue no terminal da TodoBrasil em Guarulhos/SP). Proposta 0001/2026.',
        },
      })
      await audit.log({ tenantId: T, userEmail: SCRIPT_USER, action: 'frete.transportadora.criada', entity: 'freight_carrier', entityId: carrier.id, data: { cnpj: carrier.cnpj, nome: carrier.name, origem: 'script TodoBrasil' } })
      summary.transportadora = { id: carrier.id, nome: carrier.name, cnpj: carrier.cnpj.trim(), acao: 'criada' }
    } else if (!carrier.redispatch || !carrier.active) {
      carrier = await prisma.freightCarrier.update({ where: { id: carrier.id }, data: { redispatch: true, active: true } })
      await audit.log({ tenantId: T, userEmail: SCRIPT_USER, action: 'frete.transportadora.alterada', entity: 'freight_carrier', entityId: carrier.id, data: { redespacho: true, ativa: true, origem: 'script TodoBrasil' } })
      summary.transportadora = { id: carrier.id, nome: carrier.name, cnpj: carrier.cnpj.trim(), acao: 'atualizada (redespacho ligado)' }
    }
    const carrierId = carrier.id

    // 2. Tabela (rascunho) + versão rascunho com as regras, numa transação só.
    const notes = tableNotes(built.cepDropped.length)
    const result = await prisma.$transaction(
      async (tx) => {
        let table = await tx.freightTable.findFirst({ where: { tenantId: T, carrierId, name: TABLE_NAME } })
        let tableAction = 'reaproveitada'
        if (!table) {
          table = await tx.freightTable.create({
            data: {
              tenantId: T,
              carrierId,
              name: TABLE_NAME,
              kind: 'COMPRA_VENDA',
              status: 'RASCUNHO',
              modal: 'RODOVIARIO',
              validFrom: todayUtc(),
              validTo: new Date(`${VALID_TO}T00:00:00Z`),
              // Tabela de redespacho: a origem é o Centro Logístico SP (não uma filial).
              unitIds: [],
              redispatch: true,
              personType: 'AMBOS',
              usage: 'COTACAO_CONCILIACAO',
              loadType: 'FRACIONADA',
              notes,
            },
          })
          tableAction = 'criada'
        } else {
          table = await tx.freightTable.update({ where: { id: table.id }, data: { redispatch: true, unitIds: [], notes } })
        }
        await tx.$executeRaw`SELECT id FROM freight_tables WHERE id = ${table.id}::uuid FOR UPDATE`
        const draft = await tx.freightTableVersion.findFirst({ where: { tableId: table.id, status: 'RASCUNHO' } })
        if (draft?.copyFromId) throw new Error(`O rascunho da versão ${draft.number} ainda está copiando regras: aguarde terminar ou descarte o rascunho. Nada foi alterado.`)
        let version = draft
        let versionAction = 'rascunho reaproveitado (regras trocadas)'
        if (version) {
          await tx.freightRule.deleteMany({ where: { versionId: version.id } })
        } else {
          const last = await tx.freightTableVersion.aggregate({ where: { tableId: table.id }, _max: { number: true } })
          version = await tx.freightTableVersion.create({
            data: { tenantId: T, tableId: table.id, number: (last._max.number ?? 0) + 1, components: [], settings: {}, createdByName: SCRIPT_USER },
          })
          versionAction = table.publishedVersionId ? 'rascunho novo (a versão publicada segue valendo até publicar este)' : 'criada'
        }
        const versionId = version.id
        for (let i = 0; i < built.rules.length; i += BATCH) {
          await tx.freightRule.createMany({
            data: built.rules.slice(i, i + BATCH).map((x) => ({
              versionId,
              line: x.line,
              cepStart: x.cepStart,
              cepEnd: x.cepEnd,
              uf: x.uf,
              city: x.city,
              cityKey: x.cityKey,
              weightMin: x.weightMin,
              weightMax: x.weightMax,
              deadlineDays: x.deadlineDays,
              restricted: x.restricted,
              values: x.values,
              note: x.note,
            })),
          })
        }
        version = await tx.freightTableVersion.update({
          where: { id: versionId },
          data: {
            components: components as unknown as Prisma.InputJsonValue,
            settings: settings as unknown as Prisma.InputJsonValue,
            rulesCount: built.rules.length,
            source: 'IMPORTACAO',
            note: VERSION_NOTE,
          },
        })
        return { table, tableAction, version, versionAction }
      },
      { timeout: 280_000 },
    )

    // 3. Centro Logístico SP com lista própria de tabelas: a da TodoBrasil entra nela (só vale depois de publicada).
    const hubsWithList = spHubs.filter((h) => h.tableIds.length && !h.tableIds.includes(result.table.id))
    if (hubsWithList.length) {
      for (const h of hubsWithList) h.tableIds.push(result.table.id)
      await prisma.tenantSetting.update({ where: { tenantId_key: { tenantId: T, key: REDISPATCH_KEY } }, data: { value: cfg as unknown as Prisma.InputJsonValue } })
      summary.avisos.push(`Tabela incluída na lista de tabelas de ${hubsWithList.map((h) => h.name).join(', ')} (Logística e Fretes › Redespacho).`)
    }

    await audit.log({
      tenantId: T,
      userEmail: SCRIPT_USER,
      action: 'frete.importacao.concluida',
      entity: 'freight_table',
      entityId: result.table.id,
      data: { origem: 'script TodoBrasil', tabela: TABLE_NAME, versao: result.version.number, regras: built.rules.length, linhasRejeitadas: built.errorLines, cidadesSemFaixaDeCep: built.cepDropped.length },
    })
    summary.tabela = { id: result.table.id, acao: result.tableAction, situacao: result.table.status }
    summary.versao = { id: result.version.id, numero: result.version.number, acao: result.versionAction }
    console.log(JSON.stringify(summary, null, 2))
  } finally {
    await prisma.$disconnect()
  }
}

main().catch((e: unknown) => {
  console.error(`ERRO: ${(e as Error).message}`)
  process.exit(1)
})
