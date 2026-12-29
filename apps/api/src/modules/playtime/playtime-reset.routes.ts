// apps/api/src/modules/playtime/playtime-reset.routes.ts
// Endpoints for password-protected playtime reset (Weekly / Monthly / All Time) and password management

import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  PERMISSIONS,
  playtimeResetSchema,
  updatePlaytimeResetPasswordSchema,
} from '@gas/shared';
import { verifyAccessToken } from '../../lib/crypto.js';
import { ok } from '../../lib/errors.js';
import { hydrateUserContext, requireAnyPermission } from '../../plugins/auth-context.js';
import {
  enqueueAllGangRosterBoards,
  enqueueGangRosterBoard,
} from '../discord/gang-board.service.js';
import {
  executePlaytimeReset,
  getPlaytimeResetPasswordStatus,
  getPlaytimeResetState,
  setPlaytimeResetPassword,
} from './playtime-reset.service.js';

async function resolveOptionalActor(
  request: FastifyRequest
): Promise<{ id: string; displayName: string } | null> {
  try {
    const cookieToken = request.cookies?.gas_access;
    const authHeader = request.headers.authorization;
    const bearerToken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : undefined;
    const token = cookieToken || bearerToken;
    if (!token) return null;
    const payload = await verifyAccessToken(token);
    const ctx = await hydrateUserContext(payload.sub);
    if (!ctx) return null;
    return { id: ctx.id, displayName: ctx.displayName };
  } catch {
    return null;
  }
}

export async function playtimeResetRoutes(app: FastifyInstance) {
  // Password-protected reset endpoint (usable from Public Playtime Board & Admin Dashboard)
  app.post(
    '/public/playtime/reset',
    {
      config: {
        rateLimit: {
          max: 20,
          timeWindow: '5 minutes',
        },
      },
    },
    async (request) => {
      const body = playtimeResetSchema.parse(request.body);
      const actorUser = await resolveOptionalActor(request);

      const result = await executePlaytimeReset({
        period: body.period,
        password: body.password,
        gangId: body.gangId,
        gangKey: body.gangKey,
        reason: body.reason,
        ipAddress: request.ip,
        actorUser,
      });

      // Refresh Discord gang roster boards so Discord mirrors the reset immediately
      if (result.gangId) {
        void enqueueGangRosterBoard(result.gangId, { updateInPlace: true }).catch(() => {});
      } else {
        void enqueueAllGangRosterBoards({ updateInPlace: true }).catch(() => {});
      }

      return ok(result);
    }
  );

  // Admin overview of reset password status, active watermarks, and reset history
  app.get(
    '/playtime/reset-config',
    {
      preHandler: [
        requireAnyPermission(PERMISSIONS.SETTINGS_READ, PERMISSIONS.DASHBOARD_READ),
      ],
    },
    async () => {
      const [passwordStatus, state] = await Promise.all([
        getPlaytimeResetPasswordStatus(),
        getPlaytimeResetState(),
      ]);

      return ok({
        password: passwordStatus,
        globalWatermarks: state.global,
        perGangOverrideCount: Object.keys(state.byGang).length,
        recentHistory: state.history.slice(0, 20),
      });
    }
  );

  // Admin endpoint to set or change the Playtime Reset Password (stored scrypt-hashed in DB)
  app.put(
    '/playtime/reset-password',
    { preHandler: [requireAnyPermission(PERMISSIONS.SETTINGS_WRITE)] },
    async (request) => {
      const body = updatePlaytimeResetPasswordSchema.parse(request.body);
      const res = await setPlaytimeResetPassword({
        newPassword: body.newPassword,
        actorUserId: request.authUser!.id,
        ipAddress: request.ip,
      });
      return ok(res);
    }
  );
}
