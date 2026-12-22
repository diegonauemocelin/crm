import { HttpException, HttpStatus, Injectable, Logger, UnauthorizedException } from '@nestjs/common'
import { JwtService } from '@nestjs/jwt'
import { randomUUID } from 'node:crypto'
import { AuditService } from '../audit/audit.service'
import { env } from '../config/env'
import { decrypt, randomToken, sha256 } from '../common/crypto'
import type { RequestCtx } from '../common/decorators'
import { PrismaService } from '../prisma/prisma.service'
import { TenantService } from '../prisma/prisma.module'
import { MailService } from '../settings/mail.service'
import { SettingsService } from '../settings/settings.service'
import { dummyVerify, hashPassword, needsRehash, passwordProblems, verifyPassword } from './password'
import { SecurityService } from './security.service'
import { outsideHoursMessage, withinLoginHours } from '../common/horario-acesso'
import { checkTotp } from './totp'
import { refreshTtlSec } from './cookies'

export const MAX_FAILED_LOGINS = 5
const LOCK_MINUTES = [15, 60, 240]
const GENERIC_LOGIN_ERROR = 'E-mail ou senha inválidos.'

export interface AccessPayload {
  sub: string
  tid: string
  fam: string
  p2fa: boolean
}

interface MfaPayload {
  sub: string
  purpose: 'mfa'
}

/** Quanto tempo o app instalado fica confiável depois do código de 2 fatores. */
export const TRUSTED_DEVICE_DAYS = 30

export type LoginResult =
  | { status: 'ok' | 'mfa_setup_required'; accessToken: string; refreshToken: string }
  | { status: 'mfa_required'; mfaToken: string }

/** Tempo de bloqueio cresce a cada nova rodada de 5 tentativas erradas. */
export function lockDurationMinutes(failedLogins: number): number | null {
  if (failedLogins < MAX_FAILED_LOGINS) return null
  const round = Math.floor(failedLogins / MAX_FAILED_LOGINS) - 1
  return LOCK_MINUTES[Math.min(round, LOCK_MINUTES.length - 1)]!
}

/** App no celular: intervalo mínimo entre trocas do token de renovação. */
const APP_ROTATE_MS = 12 * 3_600_000
@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name)

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly audit: AuditService,
    private readonly tenants: TenantService,
    private readonly settings: SettingsService,
    private readonly mail: MailService,
    private readonly security: SecurityService,
  ) {}

  async login(emailRaw: string, password: string, ctx: RequestCtx, app = false, trustedToken?: string): Promise<LoginResult> {
    const email = emailRaw.trim().toLowerCase()
    const tenantId = await this.tenants.defaultId()
    const user = await this.prisma.user.findUnique({
      where: { tenantId_email: { tenantId, email } },
      include: { role: true },
    })

    if (!user) {
      await dummyVerify(password)
      await this.audit.log({ tenantId, userEmail: email, action: 'auth.login_failed', ...ctx, data: { reason: 'usuario_inexistente' } })
      throw new UnauthorizedException(GENERIC_LOGIN_ERROR)
    }

    this.assertNotLocked(user.lockedUntil)

    const valid = await verifyPassword(user.passwordHash, password)
    if (!valid) {
      await this.registerFailure(user.id, user.tenantId, user.email, user.failedLogins, ctx, 'senha_incorreta')
      throw new UnauthorizedException(GENERIC_LOGIN_ERROR)
    }

    if (!user.active || !user.role.active) {
      await this.audit.log({ tenantId, userId: user.id, userEmail: email, action: 'auth.login_failed', ...ctx, data: { reason: 'usuario_inativo' } })
      throw new UnauthorizedException(GENERIC_LOGIN_ERROR)
    }

    // Horário de acesso do perfil: senha certa, mas fora do horário, não entra (e o motivo aparece).
    if (!withinLoginHours(user.role.loginHours, user.role.isSystem)) {
      await this.audit.log({ tenantId, userId: user.id, userEmail: email, action: 'auth.login_failed', ...ctx, data: { reason: 'fora_do_horario' } })
      throw new UnauthorizedException(outsideHoursMessage(user.role.loginHours))
    }

    if (needsRehash(user.passwordHash)) {
      await this.prisma.user.update({ where: { id: user.id }, data: { passwordHash: await hashPassword(password) } })
    }

    // App instalado marcado como confiável (até 30 dias depois do código): entra só com a senha. No site, sempre pede.
    if (user.totpEnabled && app && trustedToken) {
      const device = await this.prisma.trustedDevice.findUnique({ where: { tokenHash: sha256(trustedToken) } })
      // Senha trocada depois de confiar no aparelho: pede o código de novo.
      const stale = !!device && !!user.passwordChangedAt && user.passwordChangedAt > device.createdAt
      if (device && device.userId === user.id && device.expiresAt > new Date() && !stale) {
        await this.prisma.trustedDevice.update({ where: { id: device.id }, data: { lastUsedAt: new Date() } })
        const session = await this.startSession(user.id, user.tenantId, user.email, ctx, 'auth.login_trusted_device', app)
        return { status: 'ok', ...session }
      }
    }

    if (user.totpEnabled) {
      // Não zera as tentativas aqui: só depois do código (startSession). Senão dava para errar o código sem nunca bloquear.
      const mfaToken = await this.jwt.signAsync({ sub: user.id, purpose: 'mfa' } satisfies MfaPayload, { expiresIn: 300 })
      return { status: 'mfa_required', mfaToken }
    }

    const session = await this.startSession(user.id, user.tenantId, user.email, ctx, 'auth.login', app)
    const pending = user.role.require2fa
    return { status: pending ? 'mfa_setup_required' : 'ok', ...session }
  }

  /**
   * Sessão aberta pela chave de acesso do aparelho (Face ID / Touch ID / digital): as mesmas regras do login com senha
   * (ativo, bloqueio, horário do perfil). A biometria com a chave do aparelho já vale como segundo fator.
   */
  async passkeySession(userId: string, ctx: RequestCtx, app = false) {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, include: { role: true } })
    if (!user || user.deletedAt || !user.active || !user.role.active) throw new UnauthorizedException(GENERIC_LOGIN_ERROR)
    this.assertNotLocked(user.lockedUntil)
    if (!withinLoginHours(user.role.loginHours, user.role.isSystem)) throw new UnauthorizedException(outsideHoursMessage(user.role.loginHours))
    const session = await this.startSession(user.id, user.tenantId, user.email, ctx, 'auth.login_passkey', app)
    const pending = user.role.require2fa && !user.totpEnabled
    return { status: pending ? ('mfa_setup_required' as const) : ('ok' as const), ...session }
  }

  async verifyMfa(mfaToken: string | undefined, code: string, ctx: RequestCtx, app = false, trust = false) {
    if (!mfaToken) throw new UnauthorizedException('Sessão de verificação expirada. Faça login novamente.')
    let payload: MfaPayload
    try {
      payload = await this.jwt.verifyAsync<MfaPayload>(mfaToken, { algorithms: ['HS256'] })
    } catch {
      throw new UnauthorizedException('Sessão de verificação expirada. Faça login novamente.')
    }
    if (payload.purpose !== 'mfa') throw new UnauthorizedException()

    const user = await this.prisma.user.findUnique({ where: { id: payload.sub }, include: { role: true } })
    if (!user || !user.active || !user.totpEnabled || !user.totpSecretEnc) throw new UnauthorizedException()
    this.assertNotLocked(user.lockedUntil)

    const normalized = code.replace(/\s|-/g, '')
    const totp = await checkTotp(decrypt(user.totpSecretEnc), normalized, user.totpLastStep)
    let usedRecovery = false
    if (totp === null) {
      usedRecovery = await this.consumeRecoveryCode(user.id, normalized)
      if (!usedRecovery) {
        await this.registerFailure(user.id, user.tenantId, user.email, user.failedLogins, ctx, 'codigo_2fa_incorreto')
        throw new UnauthorizedException('Código inválido.')
      }
    }

    if (totp !== null) {
      await this.prisma.user.update({ where: { id: user.id }, data: { totpLastStep: totp.step } })
      // Relógio do celular ou do servidor fora da hora: aceita, mas avisa no log para corrigir.
      if (Math.abs(totp.driftSeconds) >= 60) this.logger.warn(`2FA aceito com ${totp.driftSeconds} s de diferença de relógio (${user.email}). Confira o horário do servidor (timedatectl) e do celular.`)
    }
    const session = await this.startSession(user.id, user.tenantId, user.email, ctx, usedRecovery ? 'auth.login_recovery_code' : 'auth.login', app)
    if (usedRecovery) this.security.alert(user.id, 'codigo_recuperacao', ctx)
    // Só no app instalado (chat no computador ou celular): no site o código continua sendo pedido sempre.
    let trustedToken: string | null = null
    if (app && trust && !usedRecovery) {
      trustedToken = randomToken()
      await this.prisma.trustedDevice.create({ data: { userId: user.id, tokenHash: sha256(trustedToken), userAgent: ctx.userAgent?.slice(0, 300) ?? null, ip: ctx.ip ?? null, expiresAt: new Date(Date.now() + TRUSTED_DEVICE_DAYS * 86_400_000) } })
      await this.prisma.trustedDevice.deleteMany({ where: { userId: user.id, expiresAt: { lt: new Date() } } })
      await this.audit.log({ tenantId: user.tenantId, userId: user.id, userEmail: user.email, action: 'auth.aparelho_confiavel', ...ctx, data: { dias: TRUSTED_DEVICE_DAYS } })
    }
    return { status: 'ok' as const, ...session, trustedToken }
  }

  async refresh(refreshToken: string | undefined, ctx: RequestCtx, app = false) {
    if (!refreshToken) throw new UnauthorizedException()
    const stored = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: sha256(refreshToken) },
      include: { user: { include: { role: true } } },
    })
    if (!stored) throw new UnauthorizedException()

    // Token já trocado ou revogado sendo reapresentado: indício de roubo. Derruba a sessão inteira.
    // Resposta perdida: o celular pausou o app no meio da renovação e o token novo nunca chegou nem foi usado. Não é
    // roubo: cancela o novo que ficou sem dono e renova a partir deste (antes, derrubava a sessão do app).
    const lost = !stored.revokedAt && stored.replacedAt ? await this.prisma.refreshToken.findFirst({ where: { familyId: stored.familyId, revokedAt: null, replacedAt: null, createdAt: { gte: new Date(stored.replacedAt.getTime() - 5_000), lte: new Date(stored.replacedAt.getTime() + 5_000) } } }) : null
    // Duas renovações ao mesmo tempo (o app volta do segundo plano e várias telas pedem juntas): a primeira já trocou o
    // token e o cookie novo está chegando. Esta só ganha o acesso e não mexe no cookie (antes, uma cancelava a outra e,
    // se o cookie cancelado chegasse por último, a sessão caía na renovação seguinte).
    const concurrent = !!lost && Date.now() - lost.createdAt.getTime() < 30_000
    if (lost && !concurrent) await this.prisma.refreshToken.update({ where: { id: lost.id }, data: { revokedAt: new Date() } })
    if (!lost && (stored.revokedAt || stored.replacedAt)) {
      await this.prisma.refreshToken.updateMany({ where: { familyId: stored.familyId, revokedAt: null }, data: { revokedAt: new Date() } })
      await this.audit.log({
        tenantId: stored.user.tenantId,
        userId: stored.userId,
        userEmail: stored.user.email,
        action: 'auth.refresh_reuse_detected',
        ...ctx,
      })
      throw new UnauthorizedException()
    }
    if (stored.expiresAt < new Date() || !stored.user.active || !stored.user.role.active) throw new UnauthorizedException()
    if (!withinLoginHours(stored.user.role.loginHours, stored.user.role.isSystem)) {
      await this.prisma.refreshToken.updateMany({ where: { familyId: stored.familyId, revokedAt: null }, data: { revokedAt: new Date() } })
      throw new UnauthorizedException(outsideHoursMessage(stored.user.role.loginHours))
    }

    const pending = stored.user.role.require2fa && !stored.user.totpEnabled
    const access = () => this.signAccess({ sub: stored.userId, tid: stored.user.tenantId, fam: stored.familyId, p2fa: pending })
    if (concurrent) return { accessToken: await access(), refreshToken: null }
    // App no celular: o token de renovação só troca a cada 12 horas. O iPhone às vezes fecha o app antes de gravar o
    // cookie novo e, ao abrir, manda o anterior; trocando a cada 15 minutos isso derrubava a sessão em menos de 1 hora.
    if (app && Date.now() - stored.createdAt.getTime() < APP_ROTATE_MS) return { accessToken: await access(), refreshToken }

    const newToken = randomToken()
    await this.prisma.$transaction([
      this.prisma.refreshToken.update({ where: { id: stored.id }, data: { replacedAt: new Date() } }),
      this.prisma.refreshToken.create({
        data: {
          userId: stored.userId,
          familyId: stored.familyId,
          tokenHash: sha256(newToken),
          expiresAt: new Date(Date.now() + refreshTtlSec(app) * 1000),
          ip: ctx.ip,
          userAgent: ctx.userAgent,
        },
      }),
    ])
    return { accessToken: await access(), refreshToken: newToken }
  }

  async logout(refreshToken: string | undefined, familyId: string | undefined, ctx: RequestCtx) {
    let family = familyId
    if (!family && refreshToken) {
      family = (await this.prisma.refreshToken.findUnique({ where: { tokenHash: sha256(refreshToken) } }))?.familyId
    }
    if (!family) return
    const token = await this.prisma.refreshToken.findFirst({ where: { familyId: family }, include: { user: true } })
    await this.prisma.refreshToken.updateMany({ where: { familyId: family, revokedAt: null }, data: { revokedAt: new Date() } })
    if (token) {
      await this.audit.log({ tenantId: token.user.tenantId, userId: token.userId, userEmail: token.user.email, action: 'auth.logout', ...ctx })
    }
  }

  async revokeAllSessions(userId: string, exceptFamilyId?: string) {
    await this.prisma.refreshToken.updateMany({
      where: { userId, revokedAt: null, ...(exceptFamilyId ? { NOT: { familyId: exceptFamilyId } } : {}) },
      data: { revokedAt: new Date() },
    })
    // Encerrou tudo: o celular também para de receber notificações (com o nome e o texto dos clientes).
    if (!exceptFamilyId) await this.prisma.pushSubscription.deleteMany({ where: { userId } })
    // Nenhum app fica confiável: volta a pedir o código de 2 fatores.
    await this.prisma.trustedDevice.deleteMany({ where: { userId } })
  }

  /** Sempre responde igual, exista ou não o e-mail, para não permitir descobrir contas. */
  async requestPasswordReset(emailRaw: string, ctx: RequestCtx) {
    const email = emailRaw.trim().toLowerCase()
    const tenantId = await this.tenants.defaultId()
    const user = await this.prisma.user.findUnique({ where: { tenantId_email: { tenantId, email } } })
    await this.audit.log({ tenantId, userId: user?.id, userEmail: email, action: 'auth.password_reset_requested', ...ctx })
    if (!user || !user.active) return
    await this.sendPasswordLink(user.id, user.tenantId, user.email, user.name, 'reset')
  }

  /** Envia link de definição de senha (convite de novo usuário ou recuperação). */
  async sendPasswordLink(userId: string, tenantId: string, email: string, name: string, kind: 'reset' | 'invite') {
    const token = randomToken()
    const ttlHours = kind === 'invite' ? 72 : 1
    await this.prisma.passwordResetToken.create({
      data: { userId, tokenHash: sha256(token), expiresAt: new Date(Date.now() + ttlHours * 3600_000) },
    })
    const branding = await this.settings.branding(tenantId)
    const link = `${env.appUrl}/redefinir-senha?token=${encodeURIComponent(token)}`
    const title = kind === 'invite' ? `Seu acesso ao ${branding.appName}` : `Redefinição de senha - ${branding.appName}`
    const intro =
      kind === 'invite'
        ? `Você recebeu acesso ao ${branding.appName}. Clique no botão abaixo para criar sua senha.`
        : 'Recebemos um pedido para redefinir sua senha. Se não foi você, ignore este e-mail.'
    try {
      await this.mail.sendNotice(tenantId, {
        to: email,
        subject: title,
        text: `Olá, ${name}.\n\n${intro}\n\n${link}\n\nO link expira em ${ttlHours} hora(s).`,
        html: this.mail.simpleTemplate(branding, {
          title,
          greeting: `Olá, ${name}.`,
          body: intro,
          buttonLabel: kind === 'invite' ? 'Criar minha senha' : 'Redefinir senha',
          buttonUrl: link,
          footnote: `O link expira em ${ttlHours} hora(s).`,
        }),
      })
    } catch (err) {
      this.logger.error(`Falha ao enviar e-mail de senha para ${email}: ${(err as Error).message}`)
      if (kind === 'invite') throw err
    }
  }

  async resetPassword(token: string, password: string, ctx: RequestCtx) {
    const stored = await this.prisma.passwordResetToken.findUnique({
      where: { tokenHash: sha256(token) },
      include: { user: true },
    })
    if (!stored || stored.usedAt || stored.expiresAt < new Date() || !stored.user.active) {
      throw new HttpException('Link inválido ou expirado. Solicite um novo.', HttpStatus.BAD_REQUEST)
    }
    const problem = passwordProblems(password, stored.user.email)
    if (problem) throw new HttpException(problem, HttpStatus.BAD_REQUEST)

    await this.prisma.$transaction([
      // Este e todos os outros links ainda não usados deste usuário deixam de valer.
      this.prisma.passwordResetToken.updateMany({ where: { userId: stored.userId, usedAt: null }, data: { usedAt: new Date() } }),
      this.prisma.user.update({
        where: { id: stored.userId },
        data: {
          passwordHash: await hashPassword(password),
          passwordChangedAt: new Date(),
          mustChangePassword: false,
          failedLogins: 0,
          lockedUntil: null,
        },
      }),
    ])
    await this.revokeAllSessions(stored.userId)
    this.security.alert(stored.userId, 'senha_redefinida', ctx)
    await this.audit.log({
      tenantId: stored.user.tenantId,
      userId: stored.userId,
      userEmail: stored.user.email,
      action: 'auth.password_reset',
      ...ctx,
    })
  }

  signAccess(payload: AccessPayload) {
    return this.jwt.signAsync(payload, { expiresIn: env.accessTokenTtlSec })
  }

  private async startSession(userId: string, tenantId: string, email: string, ctx: RequestCtx, action: string, app = false) {
    const user = await this.prisma.user.update({
      where: { id: userId },
      data: { failedLogins: 0, lockedUntil: null, lastLoginAt: new Date(), lastLoginIp: ctx.ip },
      include: { role: true },
    })
    const newDevice = await this.security.isNewDevice(userId, ctx.userAgent)
    const familyId = randomUUID()
    const refreshToken = randomToken()
    await this.prisma.refreshToken.create({
      data: {
        userId,
        familyId,
        tokenHash: sha256(refreshToken),
        expiresAt: new Date(Date.now() + refreshTtlSec(app) * 1000),
        ip: ctx.ip,
        userAgent: ctx.userAgent,
      },
    })
    const pending = user.role.require2fa && !user.totpEnabled
    const accessToken = await this.signAccess({ sub: userId, tid: tenantId, fam: familyId, p2fa: pending })
    await this.audit.log({ tenantId, userId, userEmail: email, action, ...ctx, ...(newDevice ? { data: { aparelhoNovo: true } } : {}) })
    if (newDevice) this.security.alert(userId, 'novo_dispositivo', ctx)
    return { accessToken, refreshToken }
  }

  private assertNotLocked(lockedUntil: Date | null) {
    if (lockedUntil && lockedUntil > new Date()) {
      const minutes = Math.ceil((lockedUntil.getTime() - Date.now()) / 60_000)
      throw new HttpException(
        `Acesso temporariamente bloqueado por excesso de tentativas. Tente novamente em ${minutes} minuto(s).`,
        HttpStatus.TOO_MANY_REQUESTS,
      )
    }
  }

  private async registerFailure(userId: string, tenantId: string, email: string, previous: number, ctx: RequestCtx, reason: string) {
    const failedLogins = previous + 1
    const lockMinutes = failedLogins % MAX_FAILED_LOGINS === 0 ? lockDurationMinutes(failedLogins) : null
    await this.prisma.user.update({
      where: { id: userId },
      data: { failedLogins, ...(lockMinutes ? { lockedUntil: new Date(Date.now() + lockMinutes * 60_000) } : {}) },
    })
    await this.audit.log({
      tenantId,
      userId,
      userEmail: email,
      action: lockMinutes ? 'auth.account_locked' : 'auth.login_failed',
      ...ctx,
      data: { reason, failedLogins, ...(lockMinutes ? { lockMinutes } : {}) },
    })
    if (lockMinutes) this.security.alert(userId, 'conta_bloqueada', ctx)
  }

  private async consumeRecoveryCode(userId: string, code: string): Promise<boolean> {
    if (!/^[a-z0-9]{10}$/i.test(code)) return false
    const codes = await this.prisma.recoveryCode.findMany({ where: { userId, usedAt: null } })
    const hash = sha256(code.toLowerCase())
    const match = codes.find((c) => c.codeHash === hash)
    if (!match) return false
    await this.prisma.recoveryCode.update({ where: { id: match.id }, data: { usedAt: new Date() } })
    return true
  }
}
