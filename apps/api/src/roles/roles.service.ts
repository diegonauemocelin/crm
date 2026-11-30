import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { AuditService } from '../audit/audit.service'
import type { RequestCtx } from '../common/decorators'
import { cleanLoginHours } from '../common/horario-acesso'
import { MODULE_KEYS, type ModuleKey, type Scope } from '../common/permissions'
import type { AuthUser } from '../common/types'
import { Prisma } from '../generated/prisma/client'
import { PrismaService } from '../prisma/prisma.service'

export interface PermissionInput {
  module: ModuleKey
  view: boolean
  create: boolean
  edit: boolean
  delete: boolean
  export: boolean
  scope: Scope
}

export interface RoleInput {
  name: string
  description?: string
  require2fa: boolean
  loginHours?: unknown
  monitorNumberIds?: string[]
  hiddenScreens?: string[]
  freightQuoteMode?: 'VENDA' | 'COMPRA' | 'AMBOS'
  active: boolean
  permissions: PermissionInput[]
}

@Injectable()
export class RolesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(tenantId: string) {
    const roles = await this.prisma.role.findMany({
      where: { tenantId },
      include: { permissions: true, _count: { select: { users: { where: { deletedAt: null } } } } },
      orderBy: [{ isSystem: 'desc' }, { name: 'asc' }],
    })
    return roles.map(view)
  }

  async get(tenantId: string, id: string) {
    const role = await this.prisma.role.findFirst({
      where: { id, tenantId },
      include: { permissions: true, _count: { select: { users: { where: { deletedAt: null } } } } },
    })
    if (!role) throw new NotFoundException('Perfil não encontrado.')
    return view(role)
  }

  whatsappNumbers(tenantId: string) {
    return this.prisma.whatsappNumber.findMany({ where: { tenantId, deletedAt: null }, select: { id: true, name: true, phone: true }, orderBy: { name: 'asc' } })
  }

  /** Só números de WhatsApp da empresa (os outros são descartados). */
  private async cleanNumbers(tenantId: string, ids: string[] | undefined) {
    if (!ids?.length) return []
    const rows = await this.prisma.whatsappNumber.findMany({ where: { tenantId, id: { in: [...new Set(ids)] }, deletedAt: null }, select: { id: true } })
    return rows.map((r) => r.id)
  }

  /**
   * Quem não é Administrador não muda o próprio perfil nem dá a um perfil o que ele mesmo não tem (ação ou escopo):
   * senão, a permissão "perfis" viraria acesso total.
   */
  private assertGrantable(actor: AuthUser, input: RoleInput, editingId?: string) {
    if (actor.role.isSystem) return
    if (editingId && editingId === actor.role.id) throw new ForbiddenException('Você não pode alterar o seu próprio perfil de acesso.')
    const rank: Record<string, number> = { OWN: 0, UNIT: 1, ALL: 2 }
    for (const p of input.permissions) {
      const mine = actor.permissions[p.module]
      for (const a of ['view', 'create', 'edit', 'delete', 'export'] as const) {
        if (p[a] && !mine?.[a]) throw new ForbiddenException('Você não pode dar a um perfil uma permissão que o seu perfil não tem.')
      }
      const any = p.view || p.create || p.edit || p.delete || p.export
      if (any && (rank[p.scope] ?? 2) > (rank[mine?.scope ?? 'OWN'] ?? 0)) throw new ForbiddenException('Você não pode dar a um perfil um escopo maior que o do seu perfil.')
    }
  }

  async create(actor: AuthUser, input: RoleInput, ctx: RequestCtx) {
    this.assertGrantable(actor, input)
    await this.assertUniqueName(actor.tenantId, input.name)
    const role = await this.prisma.role.create({
      data: {
        tenantId: actor.tenantId,
        name: input.name.trim(),
        description: input.description,
        require2fa: input.require2fa,
        loginHours: hoursData(input.loginHours),
        monitorNumberIds: await this.cleanNumbers(actor.tenantId, input.monitorNumberIds),
        hiddenScreens: [...new Set(input.hiddenScreens ?? [])],
        freightQuoteMode: input.freightQuoteMode ?? 'AMBOS',
        active: input.active,
        permissions: { create: toRows(input.permissions) },
      },
      include: { permissions: true, _count: { select: { users: { where: { deletedAt: null } } } } },
    })
    await this.audit.byUser(actor, ctx, 'role.created', 'role', role.id, { name: role.name, permissions: input.permissions })
    return view(role)
  }

  async update(actor: AuthUser, id: string, input: RoleInput, ctx: RequestCtx) {
    const current = await this.prisma.role.findFirst({ where: { id, tenantId: actor.tenantId } })
    if (!current) throw new NotFoundException('Perfil não encontrado.')
    if (current.isSystem) throw new BadRequestException('O perfil Administrador é do sistema e não pode ser alterado.')
    this.assertGrantable(actor, input, id)
    if (input.name.trim() !== current.name) await this.assertUniqueName(actor.tenantId, input.name)

    const role = await this.prisma.$transaction(async (tx) => {
      await tx.rolePermission.deleteMany({ where: { roleId: id } })
      return tx.role.update({
        where: { id },
        data: {
          name: input.name.trim(),
          description: input.description,
          require2fa: input.require2fa,
          ...(input.loginHours !== undefined ? { loginHours: hoursData(input.loginHours) } : {}),
          ...(input.monitorNumberIds !== undefined ? { monitorNumberIds: await this.cleanNumbers(actor.tenantId, input.monitorNumberIds) } : {}),
          ...(input.hiddenScreens !== undefined ? { hiddenScreens: [...new Set(input.hiddenScreens)] } : {}),
          ...(input.freightQuoteMode ? { freightQuoteMode: input.freightQuoteMode } : {}),
          active: input.active,
          permissions: { create: toRows(input.permissions) },
        },
        include: { permissions: true, _count: { select: { users: { where: { deletedAt: null } } } } },
      })
    })
    await this.audit.byUser(actor, ctx, 'role.updated', 'role', id, { name: role.name, permissions: input.permissions })
    return view(role)
  }

  async remove(actor: AuthUser, id: string, ctx: RequestCtx) {
    const role = await this.prisma.role.findFirst({ where: { id, tenantId: actor.tenantId }, include: { _count: { select: { users: { where: { deletedAt: null } } } } } })
    if (!role) throw new NotFoundException('Perfil não encontrado.')
    if (role.isSystem) throw new BadRequestException('O perfil Administrador não pode ser excluído.')
    if (role._count.users > 0) {
      throw new BadRequestException(`Há ${role._count.users} usuário(s) neste perfil. Mova-os para outro perfil ou desative o perfil.`)
    }
    // Usuários já excluídos (exclusão lógica) ainda apontam para o perfil e impediam apagar (erro no servidor): passam
    // para o perfil Administrador da empresa. Continuam excluídos e inativos: não entram nem aparecem nas listas.
    const fallback = await this.prisma.role.findFirst({ where: { tenantId: actor.tenantId, isSystem: true }, select: { id: true } })
    if (fallback) await this.prisma.user.updateMany({ where: { tenantId: actor.tenantId, roleId: id, deletedAt: { not: null } }, data: { roleId: fallback.id, active: false } })
    await this.prisma.role.delete({ where: { id } })
    await this.audit.byUser(actor, ctx, 'role.deleted', 'role', id, { name: role.name })
  }

  private async assertUniqueName(tenantId: string, name: string) {
    const exists = await this.prisma.role.findFirst({ where: { tenantId, name: { equals: name.trim(), mode: 'insensitive' } } })
    if (exists) throw new ConflictException('Já existe um perfil com este nome.')
  }
}

function toRows(perms: PermissionInput[]) {
  const seen = new Set<string>()
  return perms
    .filter((p) => MODULE_KEYS.includes(p.module) && !seen.has(p.module) && seen.add(p.module))
    .map((p) => ({
      module: p.module,
      // Quem pode criar, editar, excluir ou exportar precisa ao menos ver o módulo.
      canView: p.view || p.create || p.edit || p.delete || p.export,
      canCreate: p.create,
      canEdit: p.edit,
      canDelete: p.delete,
      canExport: p.export,
      scope: p.scope,
    }))
}

function view(role: {
  id: string
  name: string
  description: string | null
  isSystem: boolean
  require2fa: boolean
  loginHours: unknown
  monitorNumberIds: string[]
  hiddenScreens: string[]
  freightQuoteMode: string
  active: boolean
  permissions: { module: string; canView: boolean; canCreate: boolean; canEdit: boolean; canDelete: boolean; canExport: boolean; scope: Scope }[]
  _count: { users: number }
}) {
  return {
    id: role.id,
    name: role.name,
    description: role.description,
    isSystem: role.isSystem,
    require2fa: role.require2fa,
    loginHours: cleanLoginHours(role.loginHours),
    monitorNumberIds: role.monitorNumberIds,
    hiddenScreens: role.hiddenScreens,
    freightQuoteMode: role.freightQuoteMode,
    active: role.active,
    userCount: role._count.users,
    permissions: role.permissions.map((p) => ({
      module: p.module,
      view: p.canView,
      create: p.canCreate,
      edit: p.canEdit,
      delete: p.canDelete,
      export: p.canExport,
      scope: p.scope,
    })),
  }
}

/** Horário de acesso limpo; desligado ou vazio grava nulo. */
function hoursData(raw: unknown) {
  const h = cleanLoginHours(raw)
  return h?.enabled ? (h as unknown as Prisma.InputJsonValue) : Prisma.JsonNull
}
