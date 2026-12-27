// apps/api/src/modules/sessions/sessions.routes.ts

import type { FastifyInstance } from 'fastify';
import { prisma } from '@gas/db';
import {
  formatSqlDate,
  invalidateSessionSchema,
  paginationQuerySchema,
  PERMISSIONS,
} from '@gas/shared';
import { recordAuditLog } from '../../lib/audit-logger.js';
import { AppError, ok } from '../../lib/errors.js';
import {
  assertGangScope,
  requireAnyPermission,
} from '../../plugins/auth-context.js';
import {
  recomputeDailyAttendanceForGang,
  syncSessionDailySegments,
} from '../attendance/attendance.engine.js';

export async function sessionsRoutes(app: FastifyInstance) {
  app.get(
    '/sessions',
    {
      preHandler: [
        requireAnyPermission(
          PERMISSIONS.SESSIONS_READ_ALL,
          PERMISSIONS.SESSIONS_READ_OWN_GANG,
          PERMISSIONS.SESSIONS_READ_SELF
        ),
      ],
    },
    async (request) => {
      const user = request.authUser!;
      const q = request.query as {
        page?: string;
        limit?: string;
        gangId?: string;
        playerId?: string;
        status?: string;
        search?: string;
      };
      const { page, limit } = paginationQuerySchema.parse(q);

      const where: Record<string, unknown> = {};
      if (user.scope.type === 'GANGS') {
        if (q.gangId) assertGangScope(user, q.gangId);
        where.gangId = q.gangId ? q.gangId : { in: user.scope.gangIds };
      } else if (user.scope.type === 'SELF') {
        where.playerId = user.scope.playerId ?? '__none__';
      } else {
        if (q.gangId) where.gangId = q.gangId;
        if (q.playerId) where.playerId = q.playerId;
      }

      if (q.status) where.status = q.status;
      if (q.search) {
        where.player = {
          OR: [
            { characterName: { contains: q.search } },
            { citizenId: { contains: q.search } },
          ],
        };
      }

      const [total, sessions] = await Promise.all([
        prisma.session.count({ where }),
        prisma.session.findMany({
          where,
          include: {
            player: { select: { id: true, citizenId: true, characterName: true } },
            gang: { select: { id: true, gangKey: true, label: true } },
            server: { select: { id: true, serverSlug: true, name: true } },
          },
          orderBy: { loginAt: 'desc' },
          skip: (page - 1) * limit,
          take: limit,
        }),
      ]);

      return ok(
        sessions.map((s) => ({
          id: s.id,
          server: s.server,
          player: s.player,
          gang: s.gang,
          gradeName: s.gradeName,
          gradeLevel: s.gradeLevel,
          loginAt: s.loginAt,
          lastHeartbeatAt: s.lastHeartbeatAt,
          logoutAt: s.logoutAt,
          durationSec: s.durationSec,
          status: s.status,
          closeReason: s.closeReason,
          bridgeVersion: s.bridgeVersion,
        })),
        { page, limit, total }
      );
    }
  );

  app.get(
    '/sessions/:id',
    {
      preHandler: [
        requireAnyPermission(
          PERMISSIONS.SESSIONS_READ_ALL,
          PERMISSIONS.SESSIONS_READ_OWN_GANG,
          PERMISSIONS.SESSIONS_READ_SELF
        ),
      ],
    },
    async (request) => {
      const { id } = request.params as { id: string };
      const session = await prisma.session.findUnique({
        where: { id },
        include: {
          player: { select: { id: true, citizenId: true, characterName: true } },
          gang: { select: { id: true, gangKey: true, label: true } },
          events: { orderBy: { eventAt: 'asc' } },
          dailySegments: { orderBy: { attendanceDate: 'asc' } },
        },
      });

      if (!session) throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Sesi tidak ditemukan.');
      assertGangScope(request.authUser!, session.gangId);

      return ok({
        ...session,
        lastSeq: Number(session.lastSeq),
        events: session.events.map((e) => ({
          ...e,
          sequenceNo: e.sequenceNo !== null ? Number(e.sequenceNo) : null,
        })),
        dailySegments: session.dailySegments.map((seg) => ({
          ...seg,
          attendanceDate: formatSqlDate(seg.attendanceDate),
        })),
      });
    }
  );

  app.patch(
    '/sessions/:id/invalidate',
    { preHandler: [requireAnyPermission(PERMISSIONS.SESSIONS_INVALIDATE)] },
    async (request) => {
      const { id } = request.params as { id: string };
      const { reason } = invalidateSessionSchema.parse(request.body);

      const prev = await prisma.session.findUnique({
        where: { id },
        include: { dailySegments: true },
      });
      if (!prev) throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Sesi tidak ditemukan.');

      const affectedDates = prev.dailySegments.map((s) => formatSqlDate(s.attendanceDate));

      await prisma.$transaction(async (tx) => {
        const updated = await tx.session.update({
          where: { id },
          data: {
            status: 'INVALID',
            activeKey: null,
            closeReason: 'ADMIN_INVALIDATE',
          },
        });
        await syncSessionDailySegments(tx, updated);
        await tx.sessionEvent.create({
          data: {
            serverId: prev.serverId,
            sessionId: id,
            playerId: prev.playerId,
            eventType: 'ADMIN_INVALIDATE',
            idempotencyKey: `admin_invalidate:${id}:${Date.now()}`,
            eventAt: new Date(),
            payload: { reason, actorUserId: request.authUser!.id },
          },
        });
      });

      for (const d of affectedDates) {
        await recomputeDailyAttendanceForGang(prev.serverId, prev.gangId, d);
      }

      await recordAuditLog({
        actorUserId: request.authUser!.id,
        action: 'SESSION_INVALIDATE',
        targetType: 'Session',
        targetId: id,
        previousValue: { status: prev.status, durationSec: prev.durationSec },
        newValue: { status: 'INVALID' },
        reason,
        ipAddress: request.ip,
      });

      return ok({ id, status: 'INVALID' });
    }
  );
}
