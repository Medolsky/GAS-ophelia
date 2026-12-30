// apps/api/src/modules/playtime/playtime-reset.routes.ts
// Endpoints for password-protected playtime reset (Weekly / Monthly / All Time) and password management

import type { FastifyInstance } from 'fastify';
import {
  PERMISSIONS,
  playtimeResetSchema,
  updatePlaytimeResetPasswordSchema,
} from '@gas/shared';
import { ok } from '../../lib/errors.js';
import { requireAnyPermission } from '../../plugins/auth-context.js';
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

export async function playtimeResetRoutes(app: FastifyInstance) {
  // Password + RBAC protected reset endpoint (restricted strictly to Super Admin & Administrator with SETTINGS_WRITE)
  app.post(
    '/public/playtime/reset',
    {
      preHandler: [requireAnyPermission(PERMISSIONS.SETTINGS_WRITE)],
      config: {
        rateLimit: {
          max: 20,
          timeWindow: '5 minutes',
        },
      },
    },
    async (request) => {
      const body = playtimeResetSchema.parse(request.body);
      const actor = request.authUser!;

      const result = await executePlaytimeReset({
        period: body.period,
        password: body.password,
        gangId: body.gangId,
        gangKey: body.gangKey,
        reason: body.reason,
        ipAddress: request.ip,
        actorUser: { id: actor.id, displayName: actor.displayName },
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
