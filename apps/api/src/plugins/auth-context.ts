// apps/api/src/plugins/auth-context.ts

import type { FastifyReply, FastifyRequest } from 'fastify';
import { prisma } from '@gas/db';
import {
  PERMISSIONS,
  ROLE_CODES,
  type AccessScope,
  type PermissionCode,
  type RoleCode,
} from '@gas/shared';
import { verifyAccessToken } from '../lib/crypto.js';
import { AppError } from '../lib/errors.js';

export interface AuthUserContext {
  id: string;
  username: string;
  email: string;
  displayName: string;
  linkedPlayerId: string | null;
  totpEnabled: boolean;
  roles: Array<{ code: RoleCode; name: string; gangId: string | null }>;
  permissions: Set<PermissionCode>;
  scope: AccessScope;
}

declare module 'fastify' {
  interface FastifyRequest {
    authUser?: AuthUserContext;
  }
}

export async function hydrateUserContext(userId: string): Promise<AuthUserContext | null> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: {
      linkedPlayer: { select: { id: true, currentGangId: true } },
      userRoles: {
        include: {
          role: {
            include: {
              rolePermissions: {
                include: { permission: true },
              },
            },
          },
        },
      },
    },
  });

  if (!user || user.status !== 'ACTIVE') return null;

  const roles = user.userRoles.map((ur) => ({
    code: ur.role.code as RoleCode,
    name: ur.role.name,
    gangId: ur.gangId,
  }));

  const permissions = new Set<PermissionCode>();
  for (const ur of user.userRoles) {
    for (const rp of ur.role.rolePermissions) {
      permissions.add(rp.permission.code as PermissionCode);
    }
  }

  const hasGlobal = roles.some(
    (r) =>
      r.code === ROLE_CODES.SUPER_ADMIN ||
      r.code === ROLE_CODES.ADMIN ||
      r.code === ROLE_CODES.FACTION_MANAGEMENT
  );

  let scope: AccessScope;
  if (hasGlobal) {
    scope = { type: 'GLOBAL' };
  } else {
    const leadershipGangs = roles
      .filter(
        (r) =>
          (r.code === ROLE_CODES.GANG_LEADER || r.code === ROLE_CODES.GANG_CO_LEADER) &&
          r.gangId !== null
      )
      .map((r) => r.gangId as string);

    if (leadershipGangs.length > 0) {
      scope = { type: 'GANGS', gangIds: Array.from(new Set(leadershipGangs)) };
    } else {
      const ownGangs = user.linkedPlayer?.currentGangId ? [user.linkedPlayer.currentGangId] : [];
      scope = { type: 'SELF', playerId: user.linkedPlayerId, gangIds: ownGangs };
    }
  }

  return {
    id: user.id,
    username: user.username,
    email: user.email,
    displayName: user.displayName,
    linkedPlayerId: user.linkedPlayerId,
    totpEnabled: user.totpEnabled,
    roles,
    permissions,
    scope,
  };
}

export async function requireAuth(request: FastifyRequest, _reply: FastifyReply) {
  if (request.authUser) return;

  const cookieToken = request.cookies?.gas_access;
  const authHeader = request.headers.authorization;
  const bearerToken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : undefined;
  const token = cookieToken || bearerToken;

  if (!token) {
    throw new AppError(401, 'AUTH_UNAUTHORIZED', 'Sesi login tidak ditemukan atau telah berakhir.');
  }

  try {
    const payload = await verifyAccessToken(token);
    const ctx = await hydrateUserContext(payload.sub);
    if (!ctx) {
      throw new AppError(401, 'AUTH_UNAUTHORIZED', 'Akun tidak aktif atau sesi tidak valid.');
    }
    request.authUser = ctx;
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError(401, 'AUTH_TOKEN_EXPIRED', 'Token akses tidak valid atau kedaluwarsa.');
  }
}

export function requireAnyPermission(...required: PermissionCode[]) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    await requireAuth(request, reply);
    const user = request.authUser!;
    const allowed = required.some((code) => user.permissions.has(code));
    if (!allowed) {
      throw new AppError(
        403,
        'FORBIDDEN_PERMISSION',
        `Akses ditolak. Membutuhkan salah satu izin: ${required.join(', ')}.`
      );
    }
  };
}

export function canReadPii(user: AuthUserContext): boolean {
  return user.permissions.has(PERMISSIONS.MEMBERS_READ_PII);
}

export function assertGangScope(user: AuthUserContext, gangId: string) {
  if (user.scope.type === 'GLOBAL') return;
  if (user.scope.type === 'GANGS' && user.scope.gangIds.includes(gangId)) return;
  if (user.scope.type === 'SELF' && user.scope.gangIds.includes(gangId)) return;
  throw new AppError(
    403,
    'FORBIDDEN_GANG_SCOPE',
    'Anda tidak memiliki izin untuk mengakses data gang di luar cakupan Anda.'
  );
}

export function assertPlayerScope(
  user: AuthUserContext,
  playerId: string,
  playerCurrentGangId: string | null
) {
  if (user.scope.type === 'GLOBAL') return;
  if (user.scope.type === 'GANGS' && playerCurrentGangId && user.scope.gangIds.includes(playerCurrentGangId)) {
    return;
  }
  if (user.scope.type === 'SELF' && user.scope.playerId === playerId) return;
  throw new AppError(
    403,
    'FORBIDDEN_GANG_SCOPE',
    'Anda tidak memiliki izin untuk melihat profil karakter ini.'
  );
}

export function serializeIdentifiersForUser(
  user: AuthUserContext,
  identifiers: Array<{ identifierType: string; identifierValue: string | null }>
) {
  const allowPii = canReadPii(user);
  const restricted = new Set(['STEAM_HEX', 'LICENSE', 'LICENSE2', 'FIVEM_ID']);
  const out: Record<string, string | null> = {
    steamHex: null,
    license: null,
    license2: null,
    discordId: null,
    fivemId: null,
    citizenId: null,
  };

  for (const row of identifiers) {
    if (!allowPii && restricted.has(row.identifierType)) continue;
    switch (row.identifierType) {
      case 'STEAM_HEX':
        out.steamHex = row.identifierValue;
        break;
      case 'LICENSE':
        out.license = row.identifierValue;
        break;
      case 'LICENSE2':
        out.license2 = row.identifierValue;
        break;
      case 'DISCORD_ID':
        out.discordId = row.identifierValue;
        break;
      case 'FIVEM_ID':
        out.fivemId = row.identifierValue;
        break;
      case 'CITIZEN_ID':
        out.citizenId = row.identifierValue;
        break;
    }
  }
  return out;
}
