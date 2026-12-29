// apps/api/src/modules/admin/admin.routes.ts
// Servers, API Key Rotation/Revocation, Users, Roles & Permissions, Audit Logs, System Settings

import { randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { prisma, hashPassword, type Prisma } from '@gas/db';
import {
  createServerSchema,
  createUserSchema,
  paginationQuerySchema,
  PERMISSIONS,
  ROLE_CODES,
} from '@gas/shared';
import { z } from 'zod';
import { recordAuditLog } from '../../lib/audit-logger.js';
import { encryptAesGcm, sha256Hex } from '../../lib/crypto.js';
import { AppError, ok } from '../../lib/errors.js';
import { requireAnyPermission } from '../../plugins/auth-context.js';
import {
  PLAYTIME_RESET_PASSWORD_KEY,
  PLAYTIME_RESET_WATERMARKS_KEY,
} from '../playtime/playtime-reset.service.js';

export async function adminRoutes(app: FastifyInstance) {
  // =========================================================================
  // SERVERS & BRIDGE API KEYS
  // =========================================================================

  app.get('/servers', { preHandler: [requireAnyPermission(PERMISSIONS.SERVERS_READ)] }, async () => {
    const servers = await prisma.server.findMany({
      include: {
        bridgeInstance: true,
        apiKeys: {
          select: {
            id: true,
            keyId: true,
            label: true,
            isActive: true,
            expiresAt: true,
            revokedAt: true,
            lastUsedAt: true,
            createdAt: true,
          },
          orderBy: { createdAt: 'desc' },
        },
        _count: { select: { gangs: true, players: true } },
      },
      orderBy: { createdAt: 'asc' },
    });
    return ok(servers);
  });

  app.post('/servers', { preHandler: [requireAnyPermission(PERMISSIONS.SERVERS_MANAGE)] }, async (request, reply) => {
    const body = createServerSchema.parse(request.body);
    const exists = await prisma.server.findUnique({ where: { serverSlug: body.serverSlug } });
    if (exists) throw new AppError(409, 'CONFLICT_DUPLICATE', 'Server slug sudah digunakan.');

    const server = await prisma.server.create({
      data: {
        serverSlug: body.serverSlug,
        name: body.name,
        framework: body.framework,
        heartbeatIntervalSec: body.heartbeatIntervalSec,
      },
    });

    await prisma.attendanceRule.create({
      data: {
        serverId: server.id,
        scopeKey: 'DEFAULT',
        activeWeekdays: [1, 2, 3, 4, 5, 6, 7],
        updatedBy: request.authUser!.id,
      },
    });

    await recordAuditLog({
      actorUserId: request.authUser!.id,
      action: 'SERVER_CREATE',
      targetType: 'Server',
      targetId: server.id,
      newValue: server,
      ipAddress: request.ip,
    });

    return reply.status(201).send(ok(server));
  });

  app.post(
    '/servers/:id/keys',
    { preHandler: [requireAnyPermission(PERMISSIONS.SERVERS_KEYS)] },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const { label } = z.object({ label: z.string().min(2).max(80).default('Server API Key') }).parse(request.body ?? {});

      const server = await prisma.server.findUnique({ where: { id } });
      if (!server) throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Server tidak ditemukan.');

      const keyId = randomBytes(6).toString('hex');
      const secret = randomBytes(24).toString('hex');
      const row = await prisma.serverApiKey.create({
        data: {
          serverId: server.id,
          keyId,
          secretHash: sha256Hex(secret),
          secretEnc: encryptAesGcm(secret),
          label,
          isActive: true,
        },
      });

      await recordAuditLog({
        actorUserId: request.authUser!.id,
        action: 'API_KEY_CREATE',
        targetType: 'ServerApiKey',
        targetId: row.id,
        newValue: { keyId, label },
        ipAddress: request.ip,
      });

      // Plaintext key returned ONCE only
      return reply.status(201).send(
        ok({
          id: row.id,
          keyId: row.keyId,
          label: row.label,
          plaintextKey: `gas_${keyId}.${secret}`,
          warning: 'Simpan API Key ini sekarang ke server.cfg FiveM. Key tidak dapat ditampilkan ulang.',
        })
      );
    }
  );

  app.post(
    '/servers/:id/keys/:keyId/rotate',
    { preHandler: [requireAnyPermission(PERMISSIONS.SERVERS_KEYS)] },
    async (request) => {
      const { id, keyId } = request.params as { id: string; keyId: string };
      const { graceHours } = z
        .object({ graceHours: z.number().int().min(0).max(168).default(24) })
        .parse(request.body ?? {});

      const oldKey = await prisma.serverApiKey.findFirst({ where: { id: keyId, serverId: id } });
      if (!oldKey) throw new AppError(404, 'RESOURCE_NOT_FOUND', 'API Key tidak ditemukan.');

      const nextKeyId = randomBytes(6).toString('hex');
      const nextSecret = randomBytes(24).toString('hex');
      const graceExpiry = new Date(Date.now() + graceHours * 3600_000);

      const [newRow] = await prisma.$transaction([
        prisma.serverApiKey.create({
          data: {
            serverId: id,
            keyId: nextKeyId,
            secretHash: sha256Hex(nextSecret),
            secretEnc: encryptAesGcm(nextSecret),
            label: `${oldKey.label} (Rotated)`,
            isActive: true,
          },
        }),
        prisma.serverApiKey.update({
          where: { id: oldKey.id },
          data: {
            expiresAt: graceExpiry,
            isActive: graceHours > 0,
            revokedAt: graceHours === 0 ? new Date() : null,
            revokedBy: graceHours === 0 ? request.authUser!.id : null,
          },
        }),
      ]);

      await recordAuditLog({
        actorUserId: request.authUser!.id,
        action: 'API_KEY_ROTATE',
        targetType: 'ServerApiKey',
        targetId: newRow.id,
        previousValue: { oldKeyId: oldKey.keyId },
        newValue: { newKeyId: nextKeyId, graceHours },
        ipAddress: request.ip,
      });

      return ok({
        id: newRow.id,
        keyId: nextKeyId,
        plaintextKey: `gas_${nextKeyId}.${nextSecret}`,
        oldKeyExpiresAt: graceExpiry.toISOString(),
      });
    }
  );

  app.post(
    '/servers/:id/keys/:keyId/revoke',
    { preHandler: [requireAnyPermission(PERMISSIONS.SERVERS_KEYS)] },
    async (request) => {
      const { id, keyId } = request.params as { id: string; keyId: string };
      const existing = await prisma.serverApiKey.findFirst({ where: { id: keyId, serverId: id } });
      if (!existing) throw new AppError(404, 'RESOURCE_NOT_FOUND', 'API Key tidak ditemukan.');

      await prisma.serverApiKey.update({
        where: { id: existing.id },
        data: { isActive: false, revokedAt: new Date(), revokedBy: request.authUser!.id },
      });

      await recordAuditLog({
        actorUserId: request.authUser!.id,
        action: 'API_KEY_REVOKE',
        targetType: 'ServerApiKey',
        targetId: existing.id,
        previousValue: { keyId: existing.keyId, isActive: true },
        newValue: { isActive: false },
        ipAddress: request.ip,
      });

      return ok({ revoked: true, keyId: existing.keyId });
    }
  );

  // =========================================================================
  // USERS & ROLES
  // =========================================================================

  app.get('/users', { preHandler: [requireAnyPermission(PERMISSIONS.USERS_MANAGE)] }, async () => {
    const users = await prisma.user.findMany({
      include: {
        linkedPlayer: { select: { id: true, citizenId: true, characterName: true } },
        discordAccount: { select: { discordUserId: true, discordUsername: true } },
        userRoles: {
          include: {
            role: { select: { id: true, code: true, name: true } },
            gang: { select: { id: true, label: true } },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    return ok(
      users.map((u) => ({
        id: u.id,
        username: u.username,
        email: u.email,
        displayName: u.displayName,
        status: u.status,
        totpEnabled: u.totpEnabled,
        failedLoginAttempts: u.failedLoginAttempts,
        lockedUntil: u.lockedUntil,
        lastLoginAt: u.lastLoginAt,
        linkedPlayer: u.linkedPlayer,
        discordAccount: u.discordAccount,
        roles: u.userRoles.map((ur) => ({
          id: ur.id,
          roleCode: ur.role.code,
          roleName: ur.role.name,
          gangId: ur.gang?.id ?? null,
          gangLabel: ur.gang?.label ?? null,
        })),
      }))
    );
  });

  app.post('/users', { preHandler: [requireAnyPermission(PERMISSIONS.USERS_MANAGE)] }, async (request, reply) => {
    const body = createUserSchema.parse(request.body);
    const isSuperAdmin = request.authUser!.roles.some((r) => r.code === ROLE_CODES.SUPER_ADMIN);
    if (body.roleCode === ROLE_CODES.SUPER_ADMIN && !isSuperAdmin) {
      throw new AppError(403, 'FORBIDDEN_PERMISSION', 'Hanya Super Admin yang dapat membuat Super Admin.');
    }

    const dup = await prisma.user.findFirst({
      where: { OR: [{ username: body.username }, { email: body.email }] },
    });
    if (dup) throw new AppError(409, 'CONFLICT_DUPLICATE', 'Username atau email sudah terdaftar.');

    const role = await prisma.role.findUnique({ where: { code: body.roleCode } });
    if (!role) throw new AppError(400, 'INVALID_ROLE', 'Role tidak valid.');

    const passwordHash = await hashPassword(body.password);
    const created = await prisma.user.create({
      data: {
        username: body.username,
        email: body.email,
        displayName: body.displayName,
        passwordHash,
        linkedPlayerId: body.linkedPlayerId ?? null,
        userRoles: {
          create: {
            roleId: role.id,
            gangId: body.gangId ?? null,
            assignedBy: request.authUser!.id,
          },
        },
      },
    });

    await recordAuditLog({
      actorUserId: request.authUser!.id,
      action: 'USER_CREATE',
      targetType: 'User',
      targetId: created.id,
      newValue: { username: body.username, email: body.email, roleCode: body.roleCode, gangId: body.gangId },
      ipAddress: request.ip,
    });

    return reply.status(201).send(
      ok({
        id: created.id,
        username: created.username,
        email: created.email,
        displayName: created.displayName,
      })
    );
  });

  app.patch(
    '/users/:id/status',
    { preHandler: [requireAnyPermission(PERMISSIONS.USERS_MANAGE)] },
    async (request) => {
      const { id } = request.params as { id: string };
      const { status } = z.object({ status: z.enum(['ACTIVE', 'LOCKED', 'DISABLED']) }).parse(request.body);
      const prev = await prisma.user.findUnique({ where: { id } });
      if (!prev) throw new AppError(404, 'RESOURCE_NOT_FOUND', 'User tidak ditemukan.');

      const updated = await prisma.user.update({
        where: { id },
        data: {
          status,
          failedLoginAttempts: status === 'ACTIVE' ? 0 : prev.failedLoginAttempts,
          lockedUntil: status === 'ACTIVE' ? null : prev.lockedUntil,
        },
      });

      await recordAuditLog({
        actorUserId: request.authUser!.id,
        action: 'USER_STATUS_UPDATE',
        targetType: 'User',
        targetId: id,
        previousValue: { status: prev.status },
        newValue: { status: updated.status },
        ipAddress: request.ip,
      });

      return ok({ id: updated.id, status: updated.status });
    }
  );

  app.get('/roles', { preHandler: [requireAnyPermission(PERMISSIONS.ROLES_MANAGE, PERMISSIONS.USERS_MANAGE)] }, async () => {
    const [roles, allPermissions] = await Promise.all([
      prisma.role.findMany({
        include: {
          rolePermissions: { include: { permission: true } },
          _count: { select: { userRoles: true } },
        },
        orderBy: { hierarchyLevel: 'desc' },
      }),
      prisma.permission.findMany({ orderBy: [{ module: 'asc' }, { code: 'asc' }] }),
    ]);

    return ok({
      roles: roles.map((r) => ({
        id: r.id,
        code: r.code,
        name: r.name,
        hierarchyLevel: r.hierarchyLevel,
        userCount: r._count.userRoles,
        permissions: r.rolePermissions.map((rp) => rp.permission.code),
      })),
      catalog: allPermissions,
    });
  });

  app.put('/roles/:id/permissions', { preHandler: [requireAnyPermission(PERMISSIONS.ROLES_MANAGE)] }, async (request) => {
    const { id } = request.params as { id: string };
    const { permissionCodes } = z.object({ permissionCodes: z.array(z.string()) }).parse(request.body);

    const role = await prisma.role.findUnique({ where: { id } });
    if (!role) throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Role tidak ditemukan.');
    if (role.code === ROLE_CODES.SUPER_ADMIN) {
      throw new AppError(400, 'PROTECTED_ROLE', 'Permission Super Admin tidak boleh dikurangi.');
    }

    const perms = await prisma.permission.findMany({ where: { code: { in: permissionCodes } } });
    await prisma.$transaction([
      prisma.rolePermission.deleteMany({ where: { roleId: id } }),
      prisma.rolePermission.createMany({
        data: perms.map((p) => ({ roleId: id, permissionId: p.id })),
      }),
    ]);

    await recordAuditLog({
      actorUserId: request.authUser!.id,
      action: 'ROLE_PERMISSIONS_UPDATE',
      targetType: 'Role',
      targetId: id,
      newValue: { roleCode: role.code, permissionCount: perms.length },
      ipAddress: request.ip,
    });

    return ok({ roleId: id, permissions: perms.map((p) => p.code) });
  });

  // =========================================================================
  // AUDIT LOGS & SYSTEM SETTINGS
  // =========================================================================

  app.get('/audit-logs', { preHandler: [requireAnyPermission(PERMISSIONS.AUDIT_READ)] }, async (request) => {
    const q = request.query as { page?: string; limit?: string; action?: string; targetType?: string };
    const { page, limit } = paginationQuerySchema.parse(q);
    const where: Record<string, unknown> = {};
    if (q.action) where.action = { contains: q.action };
    if (q.targetType) where.targetType = q.targetType;

    const [total, logs] = await Promise.all([
      prisma.auditLog.count({ where }),
      prisma.auditLog.findMany({
        where,
        include: { actorUser: { select: { id: true, username: true, displayName: true } } },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
    ]);

    return ok(logs, { page, limit, total });
  });

  app.get('/settings', { preHandler: [requireAnyPermission(PERMISSIONS.SETTINGS_READ)] }, async () => {
    const settings = await prisma.systemSetting.findMany({ orderBy: { key: 'asc' } });
    return ok(
      settings
        .filter((s) => s.key !== PLAYTIME_RESET_PASSWORD_KEY)
        .map((s) => s)
    );
  });

  app.put('/settings', { preHandler: [requireAnyPermission(PERMISSIONS.SETTINGS_WRITE)] }, async (request) => {
    const body = z
      .object({
        key: z.string().min(2).max(96),
        valueJson: z.unknown(),
        description: z.string().optional(),
      })
      .parse(request.body);

    if (body.key === PLAYTIME_RESET_PASSWORD_KEY) {
      throw new AppError(
        400,
        'PROTECTED_SETTING',
        'Gunakan menu khusus Password Reset Playtime untuk mengubah password reset.'
      );
    }
    if (body.key === PLAYTIME_RESET_WATERMARKS_KEY) {
      throw new AppError(
        400,
        'PROTECTED_SETTING',
        'Gunakan fitur Reset Playtime untuk memperbarui watermark reset.'
      );
    }

    const prev = await prisma.systemSetting.findUnique({ where: { key: body.key } });
    const updated = await prisma.systemSetting.upsert({
      where: { key: body.key },
      update: {
        valueJson: body.valueJson as Prisma.InputJsonValue,
        description: body.description ?? prev?.description ?? body.key,
        updatedBy: request.authUser!.id,
      },
      create: {
        key: body.key,
        valueJson: body.valueJson as Prisma.InputJsonValue,
        description: body.description ?? body.key,
        updatedBy: request.authUser!.id,
      },
    });

    await recordAuditLog({
      actorUserId: request.authUser!.id,
      action: 'SYSTEM_SETTING_UPDATE',
      targetType: 'SystemSetting',
      targetId: body.key,
      previousValue: prev?.valueJson,
      newValue: body.valueJson,
      ipAddress: request.ip,
    });

    return ok(updated);
  });
}
