// apps/api/src/modules/auth/auth.routes.ts

import type { FastifyInstance } from 'fastify';
import { prisma, hashPassword, verifyPassword } from '@gas/db';
import {
  disable2faSchema,
  forgotPasswordSchema,
  loginSchema,
  resetPasswordSchema,
  verify2faSchema,
} from '@gas/shared';
import { env } from '../../config/env.js';
import { recordAuditLog } from '../../lib/audit-logger.js';
import {
  decryptAesGcm,
  encryptAesGcm,
  generateTotpSecret,
  randomToken,
  sha256Hex,
  signAccessToken,
  verifyTotpCode,
} from '../../lib/crypto.js';
import { AppError, ok } from '../../lib/errors.js';
import { hydrateUserContext, requireAuth } from '../../plugins/auth-context.js';

const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_MINUTES = 15;
const REFRESH_DAYS = 7;

function setAuthCookies(reply: { setCookie: Function }, accessToken: string, refreshToken: string) {
  const isSecure = env.COOKIE_SECURE ?? env.NODE_ENV === 'production';
  const sameSite = isSecure ? 'none' : 'lax';
  reply.setCookie('gas_access', accessToken, {
    httpOnly: true,
    secure: isSecure,
    sameSite,
    path: '/',
    maxAge: 15 * 60,
  });
  reply.setCookie('gas_refresh', refreshToken, {
    httpOnly: true,
    secure: isSecure,
    sameSite,
    path: '/api/v1/auth',
    maxAge: REFRESH_DAYS * 24 * 60 * 60,
  });
}

export async function authRoutes(app: FastifyInstance) {
  app.post('/auth/login', async (request, reply) => {
    const body = loginSchema.parse(request.body);
    const user = await prisma.user.findFirst({
      where: {
        OR: [{ username: body.identifier }, { email: body.identifier }],
      },
    });

    if (!user) {
      throw new AppError(401, 'AUTH_INVALID_CREDENTIALS', 'Username/email atau kata sandi salah.');
    }

    if (user.status === 'DISABLED') {
      throw new AppError(403, 'AUTH_ACCOUNT_DISABLED', 'Akun ini dinonaktifkan oleh administrator.');
    }

    if (user.lockedUntil && user.lockedUntil.getTime() > Date.now()) {
      throw new AppError(
        403,
        'AUTH_ACCOUNT_LOCKED',
        `Akun terkunci sementara karena percobaan login gagal beruntun. Coba lagi setelah ${user.lockedUntil.toISOString()}.`
      );
    }

    const validPwd = await verifyPassword(body.password, user.passwordHash);
    if (!validPwd) {
      const nextAttempts = user.failedLoginAttempts + 1;
      const shouldLock = nextAttempts >= MAX_FAILED_ATTEMPTS;
      await prisma.user.update({
        where: { id: user.id },
        data: {
          failedLoginAttempts: nextAttempts,
          status: shouldLock ? 'LOCKED' : user.status,
          lockedUntil: shouldLock ? new Date(Date.now() + LOCKOUT_MINUTES * 60_000) : null,
        },
      });
      throw new AppError(
        shouldLock ? 403 : 401,
        shouldLock ? 'AUTH_ACCOUNT_LOCKED' : 'AUTH_INVALID_CREDENTIALS',
        shouldLock
          ? 'Akun terkunci 15 menit karena terlalu banyak percobaan gagal.'
          : 'Username/email atau kata sandi salah.'
      );
    }

    if (user.totpEnabled) {
      if (!body.totpCode) {
        return reply.status(200).send(ok({ requires2fa: true }));
      }
      if (!user.totpSecretEnc || !verifyTotpCode(decryptAesGcm(user.totpSecretEnc), body.totpCode)) {
        throw new AppError(401, 'AUTH_INVALID_2FA', 'Kode autentikator 2FA tidak valid.');
      }
    }

    const refreshToken = randomToken(48);
    const session = await prisma.userSession.create({
      data: {
        userId: user.id,
        refreshTokenHash: sha256Hex(refreshToken),
        userAgent: String(request.headers['user-agent'] ?? ''),
        ipAddress: request.ip,
        expiresAt: new Date(Date.now() + REFRESH_DAYS * 86_400_000),
      },
    });

    await prisma.user.update({
      where: { id: user.id },
      data: {
        failedLoginAttempts: 0,
        status: 'ACTIVE',
        lockedUntil: null,
        lastLoginAt: new Date(),
      },
    });

    const accessToken = await signAccessToken({
      sub: user.id,
      username: user.username,
      sid: session.id,
    });
    setAuthCookies(reply, accessToken, refreshToken);

    const ctx = await hydrateUserContext(user.id);
    await recordAuditLog({
      actorUserId: user.id,
      action: 'AUTH_LOGIN',
      targetType: 'User',
      targetId: user.id,
      ipAddress: request.ip,
    });

    return ok({
      requires2fa: false,
      user: ctx
        ? {
            ...ctx,
            permissions: Array.from(ctx.permissions),
          }
        : null,
    });
  });

  app.post('/auth/refresh', async (request, reply) => {
    const rawRefresh = request.cookies?.gas_refresh;
    if (!rawRefresh) {
      throw new AppError(401, 'AUTH_UNAUTHORIZED', 'Refresh token tidak tersedia.');
    }

    const hash = sha256Hex(rawRefresh);
    const existing = await prisma.userSession.findUnique({
      where: { refreshTokenHash: hash },
      include: { user: true },
    });

    if (!existing) {
      throw new AppError(401, 'AUTH_UNAUTHORIZED', 'Sesi refresh tidak valid.');
    }

    if (existing.revokedAt) {
      // Reuse detection: revoke all sessions of this user
      await prisma.userSession.updateMany({
        where: { userId: existing.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await recordAuditLog({
        actorUserId: existing.userId,
        action: 'AUTH_REFRESH_REUSE_DETECTED',
        targetType: 'User',
        targetId: existing.userId,
        ipAddress: request.ip,
      });
      throw new AppError(401, 'AUTH_UNAUTHORIZED', 'Sesi dicabut demi keamanan. Silakan login kembali.');
    }

    if (existing.expiresAt.getTime() <= Date.now() || existing.user.status !== 'ACTIVE') {
      throw new AppError(401, 'AUTH_UNAUTHORIZED', 'Sesi telah kedaluwarsa.');
    }

    const nextRefresh = randomToken(48);
    await prisma.$transaction([
      prisma.userSession.update({
        where: { id: existing.id },
        data: { revokedAt: new Date() },
      }),
      prisma.userSession.create({
        data: {
          userId: existing.userId,
          refreshTokenHash: sha256Hex(nextRefresh),
          userAgent: String(request.headers['user-agent'] ?? ''),
          ipAddress: request.ip,
          expiresAt: new Date(Date.now() + REFRESH_DAYS * 86_400_000),
        },
      }),
    ]);

    const accessToken = await signAccessToken({
      sub: existing.user.id,
      username: existing.user.username,
      sid: existing.id,
    });
    setAuthCookies(reply, accessToken, nextRefresh);

    return ok({ refreshed: true });
  });

  app.post('/auth/logout', async (request, reply) => {
    const rawRefresh = request.cookies?.gas_refresh;
    if (rawRefresh) {
      await prisma.userSession.updateMany({
        where: { refreshTokenHash: sha256Hex(rawRefresh), revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }
    reply.clearCookie('gas_access', { path: '/' });
    reply.clearCookie('gas_refresh', { path: '/api/v1/auth' });
    return ok({ loggedOut: true });
  });

  app.get('/auth/me', { preHandler: [requireAuth] }, async (request) => {
    const user = request.authUser!;
    const discordAccount = await prisma.discordAccount.findUnique({
      where: { userId: user.id },
    });
    return ok({
      id: user.id,
      username: user.username,
      email: user.email,
      displayName: user.displayName,
      linkedPlayerId: user.linkedPlayerId,
      totpEnabled: user.totpEnabled,
      roles: user.roles,
      permissions: Array.from(user.permissions),
      scope: user.scope,
      discordAccount: discordAccount
        ? {
            discordUserId: discordAccount.discordUserId,
            discordUsername: discordAccount.discordUsername,
            linkedAt: discordAccount.linkedAt,
          }
        : null,
    });
  });

  app.post('/auth/password/forgot', async (request) => {
    const { email } = forgotPasswordSchema.parse(request.body);
    const user = await prisma.user.findUnique({ where: { email } });
    if (user) {
      const token = randomToken(24);
      await prisma.user.update({
        where: { id: user.id },
        data: {
          passwordResetToken: sha256Hex(token),
          passwordResetExpiry: new Date(Date.now() + 30 * 60_000),
        },
      });
      await recordAuditLog({
        actorUserId: user.id,
        action: 'AUTH_PASSWORD_RESET_REQUEST',
        targetType: 'User',
        targetId: user.id,
        ipAddress: request.ip,
      });
      if (env.NODE_ENV === 'development') {
        request.log.info({ email, resetToken: token }, 'Dev password reset token generated');
      }
    }
    return ok({
      message: 'Jika email terdaftar, instruksi reset password telah diproses.',
    });
  });

  app.post('/auth/password/reset', async (request) => {
    const { token, newPassword } = resetPasswordSchema.parse(request.body);
    const user = await prisma.user.findFirst({
      where: {
        passwordResetToken: sha256Hex(token),
        passwordResetExpiry: { gt: new Date() },
      },
    });
    if (!user) {
      throw new AppError(400, 'INVALID_RESET_TOKEN', 'Token reset tidak valid atau telah kedaluwarsa.');
    }

    const passwordHash = await hashPassword(newPassword);
    await prisma.$transaction([
      prisma.user.update({
        where: { id: user.id },
        data: {
          passwordHash,
          passwordResetToken: null,
          passwordResetExpiry: null,
          failedLoginAttempts: 0,
          lockedUntil: null,
          status: 'ACTIVE',
        },
      }),
      prisma.userSession.updateMany({
        where: { userId: user.id, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    ]);

    await recordAuditLog({
      actorUserId: user.id,
      action: 'AUTH_PASSWORD_RESET_COMPLETE',
      targetType: 'User',
      targetId: user.id,
      ipAddress: request.ip,
    });
    return ok({ reset: true });
  });

  app.post('/auth/2fa/setup', { preHandler: [requireAuth] }, async (request) => {
    const user = request.authUser!;
    const { secretBase32, otpauthUrl } = generateTotpSecret(user.username);
    await prisma.user.update({
      where: { id: user.id },
      data: { totpSecretEnc: encryptAesGcm(secretBase32) },
    });
    return ok({ secretBase32, otpauthUrl });
  });

  app.post('/auth/2fa/verify', { preHandler: [requireAuth] }, async (request) => {
    const { totpCode } = verify2faSchema.parse(request.body);
    const user = await prisma.user.findUnique({ where: { id: request.authUser!.id } });
    if (!user?.totpSecretEnc) {
      throw new AppError(400, 'TOTP_NOT_INITIALIZED', 'Silakan mulai setup 2FA terlebih dahulu.');
    }
    if (!verifyTotpCode(decryptAesGcm(user.totpSecretEnc), totpCode)) {
      throw new AppError(400, 'AUTH_INVALID_2FA', 'Kode TOTP tidak cocok.');
    }
    await prisma.user.update({
      where: { id: user.id },
      data: { totpEnabled: true },
    });
    await recordAuditLog({
      actorUserId: user.id,
      action: 'AUTH_2FA_ENABLED',
      targetType: 'User',
      targetId: user.id,
      ipAddress: request.ip,
    });
    return ok({ totpEnabled: true });
  });

  app.post('/auth/2fa/disable', { preHandler: [requireAuth] }, async (request) => {
    const { password, totpCode } = disable2faSchema.parse(request.body);
    const user = await prisma.user.findUnique({ where: { id: request.authUser!.id } });
    if (!user || !(await verifyPassword(password, user.passwordHash))) {
      throw new AppError(401, 'AUTH_INVALID_CREDENTIALS', 'Password konfirmasi salah.');
    }
    if (!user.totpSecretEnc || !verifyTotpCode(decryptAesGcm(user.totpSecretEnc), totpCode)) {
      throw new AppError(401, 'AUTH_INVALID_2FA', 'Kode TOTP tidak valid.');
    }
    await prisma.user.update({
      where: { id: user.id },
      data: { totpEnabled: false, totpSecretEnc: null },
    });
    await recordAuditLog({
      actorUserId: user.id,
      action: 'AUTH_2FA_DISABLED',
      targetType: 'User',
      targetId: user.id,
      ipAddress: request.ip,
    });
    return ok({ totpEnabled: false });
  });
}
