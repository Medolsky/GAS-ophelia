// apps/api/src/modules/gangs/gangs.routes.ts

import type { FastifyInstance } from 'fastify';
import { prisma } from '@gas/db';
import {
  addCalendarDays,
  calculateAttendanceRate,
  createGangSchema,
  DEFAULT_MONTHLY_GANG_TARGET_HOURS,
  getWibMonthRange,
  getWibWeekRange,
  parseSqlDate,
  PERMISSIONS,
  ROLE_CODES,
  toWibDateString,
  updateGangRulesSchema,
  updateGangSchema,
} from '@gas/shared';
import { z } from 'zod';
import { recordAuditLog } from '../../lib/audit-logger.js';
import { AppError, ok } from '../../lib/errors.js';
import {
  assertGangScope,
  requireAnyPermission,
} from '../../plugins/auth-context.js';
import { recomputeAttendanceRange, resolveEffectiveRule } from '../attendance/attendance.engine.js';
import {
  enqueueAllGangRosterBoards,
  enqueueGangRosterBoard,
} from '../discord/gang-board.service.js';
import {
  calcSegmentOverlapSec,
  getPlaytimeResetState,
  resolvePlaytimeCutoffs,
} from '../playtime/playtime-reset.service.js';

export async function gangsRoutes(app: FastifyInstance) {
  app.get(
    '/gangs',
    { preHandler: [requireAnyPermission(PERMISSIONS.GANGS_READ_ALL, PERMISSIONS.GANGS_READ_OWN)] },
    async (request) => {
      const user = request.authUser!;
      const q = request.query as { includeArchived?: string; search?: string };
      const includeArchived = q.includeArchived === 'true';

      const todayStr = toWibDateString(new Date());
      const week = getWibWeekRange(todayStr);
      const month = getWibMonthRange(todayStr);
      const segMinDate = week.startDate < month.startDate ? week.startDate : month.startDate;
      const segMaxDate = week.endDate > month.endDate ? week.endDate : month.endDate;

      const [gangs, resetState, defaultRules] = await Promise.all([
        prisma.gang.findMany({
          where: {
            ...(includeArchived ? {} : { isArchived: false }),
            ...(user.scope.type === 'GLOBAL' ? {} : { id: { in: user.scope.gangIds } }),
            ...(q.search
              ? {
                  OR: [
                    { label: { contains: q.search } },
                    { gangKey: { contains: q.search } },
                  ],
                }
              : {}),
          },
          include: {
            attendanceRule: true,
            _count: { select: { currentMembers: true } },
            currentMembers: { where: { isOnline: true }, select: { id: true } },
            sessionDailySegments: {
              where: {
                attendanceDate: { gte: parseSqlDate(segMinDate), lte: parseSqlDate(segMaxDate) },
              },
              select: { segmentStartAt: true, segmentEndAt: true, durationSec: true },
            },
            attendanceDaily: {
              where: {
                attendanceDate: { gte: parseSqlDate(week.startDate), lte: parseSqlDate(week.endDate) },
              },
              select: { status: true },
            },
          },
          orderBy: { label: 'asc' },
        }),
        getPlaytimeResetState(),
        prisma.attendanceRule.findMany({
          where: { scopeKey: 'DEFAULT' },
          select: { serverId: true, monthlyTargetMinutes: true },
        }),
      ]);

      const defaultMonthlyByServer = new Map(
        defaultRules.map((r) => [r.serverId, r.monthlyTargetMinutes])
      );

      return ok(
        gangs.map((g) => {
          const present = g.attendanceDaily.filter((d) => d.status === 'PRESENT').length;
          const exempt = g.attendanceDaily.filter((d) => d.status === 'EXEMPT').length;
          const cutoffs = resolvePlaytimeCutoffs(resetState, todayStr, g.id);
          const weeklyPlaytimeSec = g.sessionDailySegments.reduce(
            (s, x) => s + calcSegmentOverlapSec(x, cutoffs.weekStartUtc, cutoffs.weekEndUtc),
            0
          );
          const monthlyPlaytimeSec = g.sessionDailySegments.reduce(
            (s, x) => s + calcSegmentOverlapSec(x, cutoffs.monthStartUtc, cutoffs.monthEndUtc),
            0
          );
          const targetMin =
            g.attendanceRule?.monthlyTargetMinutes ??
            defaultMonthlyByServer.get(g.serverId) ??
            DEFAULT_MONTHLY_GANG_TARGET_HOURS * 60;
          const monthlyTargetHours = Math.round((targetMin / 60) * 10) / 10;
          const monthlyProgressPct = Math.min(
            999,
            Math.round((monthlyPlaytimeSec / Math.max(3600, targetMin * 60)) * 1000) / 10
          );
          return {
            id: g.id,
            serverId: g.serverId,
            gangKey: g.gangKey,
            label: g.label,
            colorHex: g.colorHex,
            monitoringEnabled: g.monitoringEnabled,
            discordRoleId: g.discordRoleId,
            discordChannelId: g.discordChannelId,
            discordRosterMessageId: g.discordRosterMessageId,
            isArchived: g.isArchived,
            archivedAt: g.archivedAt,
            memberCount: g._count.currentMembers,
            onlineCount: g.currentMembers.length,
            weeklyPlaytimeSec,
            monthlyPlaytimeSec,
            monthlyTargetHours,
            monthlyProgressPct,
            weeklyAttendanceRate:
              g.attendanceDaily.length > 0
                ? calculateAttendanceRate(present, g.attendanceDaily.length, exempt)
                : 0,
            rule: g.attendanceRule,
          };
        })
      );
    }
  );

  app.post(
    '/gangs',
    { preHandler: [requireAnyPermission(PERMISSIONS.GANGS_WRITE)] },
    async (request, reply) => {
      const body = createGangSchema.parse(request.body);
      const server = body.serverId
        ? await prisma.server.findUnique({ where: { id: body.serverId } })
        : await prisma.server.findFirst({ where: { status: 'ACTIVE' } });

      if (!server) {
        throw new AppError(400, 'SERVER_NOT_FOUND', 'Belum ada server FiveM terdaftar.');
      }

      const existing = await prisma.gang.findUnique({
        where: { serverId_gangKey: { serverId: server.id, gangKey: body.gangKey.toLowerCase() } },
      });
      if (existing) {
        throw new AppError(409, 'CONFLICT_DUPLICATE', `Gang key "${body.gangKey}" sudah terdaftar.`);
      }

      const [gang] = await prisma.$transaction([
        prisma.gang.create({
          data: {
            serverId: server.id,
            gangKey: body.gangKey.toLowerCase(),
            label: body.label,
            colorHex: body.colorHex ?? '#3B82F6',
            monitoringEnabled: body.monitoringEnabled,
            discordRoleId: body.discordRoleId ?? null,
            discordChannelId: body.discordChannelId ?? null,
          },
        }),
        prisma.server.update({
          where: { id: server.id },
          data: { configVersion: { increment: 1 } },
        }),
      ]);

      await recordAuditLog({
        actorUserId: request.authUser!.id,
        action: 'GANG_CREATE',
        targetType: 'Gang',
        targetId: gang.id,
        newValue: gang,
        ipAddress: request.ip,
      });

      return reply.status(201).send(ok(gang));
    }
  );

  app.post(
    '/gangs/discord-roster/all',
    { preHandler: [requireAnyPermission(PERMISSIONS.GANGS_WRITE, PERMISSIONS.DISCORD_MANAGE)] },
    async (request) => {
      const result = await enqueueAllGangRosterBoards({ updateInPlace: true });
      await recordAuditLog({
        actorUserId: request.authUser!.id,
        action: 'GANG_ROSTER_BOARD_PUSH_ALL',
        targetType: 'Gang',
        targetId: 'ALL',
        newValue: result,
        ipAddress: request.ip,
      });
      return ok(result);
    }
  );

  app.get(
    '/gangs/:id',
    { preHandler: [requireAnyPermission(PERMISSIONS.GANGS_READ_ALL, PERMISSIONS.GANGS_READ_OWN)] },
    async (request) => {
      const { id } = request.params as { id: string };
      assertGangScope(request.authUser!, id);

      const gang = await prisma.gang.findUnique({
        where: { id },
        include: {
          grades: { orderBy: { gradeLevel: 'desc' } },
          userRoles: {
            include: {
              user: { select: { id: true, username: true, displayName: true } },
              role: { select: { code: true, name: true } },
            },
          },
          _count: { select: { currentMembers: true } },
        },
      });

      if (!gang) {
        throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Gang tidak ditemukan.');
      }

      const todayStr = toWibDateString(new Date());
      const start14 = addCalendarDays(todayStr, -13);
      const effectiveRule = await resolveEffectiveRule(gang.serverId, gang.id);

      const [onlineCount, recentDaily, recentSessions] = await Promise.all([
        prisma.player.count({ where: { currentGangId: gang.id, isOnline: true } }),
        prisma.attendanceDaily.findMany({
          where: { gangId: gang.id, attendanceDate: { gte: parseSqlDate(start14) } },
          include: { player: { select: { id: true, citizenId: true, characterName: true } } },
          orderBy: [{ attendanceDate: 'desc' }, { totalPlaytimeSec: 'desc' }],
          take: 100,
        }),
        prisma.session.findMany({
          where: { gangId: gang.id },
          include: { player: { select: { id: true, citizenId: true, characterName: true } } },
          orderBy: { loginAt: 'desc' },
          take: 25,
        }),
      ]);

      const totalPlaytimeSec = recentDaily.reduce((s, r) => s + r.totalPlaytimeSec, 0);
      const present = recentDaily.filter((r) => r.status === 'PRESENT').length;
      const exempt = recentDaily.filter((r) => r.status === 'EXEMPT').length;

      return ok({
        ...gang,
        memberCount: gang._count.currentMembers,
        onlineCount,
        effectiveRule,
        last14DaysPlaytimeSec: totalPlaytimeSec,
        last14DaysAttendanceRate:
          recentDaily.length > 0 ? calculateAttendanceRate(present, recentDaily.length, exempt) : 0,
        recentDaily,
        recentSessions,
      });
    }
  );

  app.put(
    '/gangs/:id',
    { preHandler: [requireAnyPermission(PERMISSIONS.GANGS_WRITE)] },
    async (request) => {
      const { id } = request.params as { id: string };
      const body = updateGangSchema.parse(request.body);
      const prev = await prisma.gang.findUnique({ where: { id } });
      if (!prev) throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Gang tidak ditemukan.');

      const channelChanged =
        body.discordChannelId !== undefined && body.discordChannelId !== prev.discordChannelId;

      const [updated] = await prisma.$transaction([
        prisma.gang.update({
          where: { id },
          data: {
            gangKey: body.gangKey ? body.gangKey.toLowerCase() : undefined,
            label: body.label,
            colorHex: body.colorHex,
            monitoringEnabled: body.monitoringEnabled,
            discordRoleId: body.discordRoleId,
            discordChannelId: body.discordChannelId,
            ...(channelChanged ? { discordRosterMessageId: null } : {}),
          },
        }),
        prisma.server.update({
          where: { id: prev.serverId },
          data: { configVersion: { increment: 1 } },
        }),
      ]);

      await recordAuditLog({
        actorUserId: request.authUser!.id,
        action: 'GANG_UPDATE',
        targetType: 'Gang',
        targetId: id,
        previousValue: prev,
        newValue: updated,
        ipAddress: request.ip,
      });

      return ok(updated);
    }
  );

  app.patch(
    '/gangs/:id/discord',
    { preHandler: [requireAnyPermission(PERMISSIONS.GANGS_WRITE, PERMISSIONS.DISCORD_MANAGE)] },
    async (request) => {
      const { id } = request.params as { id: string };
      const body = z
        .object({
          discordChannelId: z.string().trim().max(32).nullable().optional(),
          discordRoleId: z.string().trim().max(32).nullable().optional(),
        })
        .parse(request.body);

      const prev = await prisma.gang.findUnique({ where: { id } });
      if (!prev) throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Gang tidak ditemukan.');

      const nextChannelId =
        body.discordChannelId === undefined
          ? prev.discordChannelId
          : body.discordChannelId === '' || body.discordChannelId === null
            ? null
            : body.discordChannelId;

      const nextRoleId =
        body.discordRoleId === undefined
          ? prev.discordRoleId
          : body.discordRoleId === '' || body.discordRoleId === null
            ? null
            : body.discordRoleId;

      const channelChanged = nextChannelId !== prev.discordChannelId;

      const updated = await prisma.gang.update({
        where: { id },
        data: {
          discordChannelId: nextChannelId,
          discordRoleId: nextRoleId,
          ...(channelChanged ? { discordRosterMessageId: null } : {}),
        },
      });

      await recordAuditLog({
        actorUserId: request.authUser!.id,
        action: 'GANG_DISCORD_UPDATE',
        targetType: 'Gang',
        targetId: id,
        previousValue: {
          discordChannelId: prev.discordChannelId,
          discordRoleId: prev.discordRoleId,
        },
        newValue: {
          discordChannelId: updated.discordChannelId,
          discordRoleId: updated.discordRoleId,
        },
        ipAddress: request.ip,
      });

      return ok(updated);
    }
  );

  app.post(
    '/gangs/:id/discord-roster',
    {
      preHandler: [
        requireAnyPermission(
          PERMISSIONS.GANGS_WRITE,
          PERMISSIONS.DISCORD_MANAGE,
          PERMISSIONS.REPORTS_EXPORT_OWN_GANG
        ),
      ],
    },
    async (request) => {
      const { id } = request.params as { id: string };
      assertGangScope(request.authUser!, id);

      const res = await enqueueGangRosterBoard(id, { updateInPlace: true });
      if (!res.queued) {
        if (res.reason === 'NO_DISCORD_CHANNEL') {
          throw new AppError(
            400,
            'NO_DISCORD_CHANNEL',
            'Atur Discord Channel ID (Room Chat) untuk gang ini terlebih dahulu.'
          );
        }
        throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Gang tidak ditemukan atau sudah diarsipkan.');
      }

      await recordAuditLog({
        actorUserId: request.authUser!.id,
        action: 'GANG_ROSTER_BOARD_PUSH',
        targetType: 'Gang',
        targetId: id,
        newValue: { outboxId: res.outboxId, channelId: res.channelId },
        ipAddress: request.ip,
      });

      return ok(res);
    }
  );

  app.patch(
    '/gangs/:id/monitoring',
    { preHandler: [requireAnyPermission(PERMISSIONS.GANGS_WRITE)] },
    async (request) => {
      const { id } = request.params as { id: string };
      const { monitoringEnabled } = z.object({ monitoringEnabled: z.boolean() }).parse(request.body);
      const prev = await prisma.gang.findUnique({ where: { id } });
      if (!prev) throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Gang tidak ditemukan.');

      const [updated] = await prisma.$transaction([
        prisma.gang.update({ where: { id }, data: { monitoringEnabled } }),
        prisma.server.update({
          where: { id: prev.serverId },
          data: { configVersion: { increment: 1 } },
        }),
      ]);

      await recordAuditLog({
        actorUserId: request.authUser!.id,
        action: 'GANG_MONITORING_TOGGLE',
        targetType: 'Gang',
        targetId: id,
        previousValue: { monitoringEnabled: prev.monitoringEnabled },
        newValue: { monitoringEnabled: updated.monitoringEnabled },
        ipAddress: request.ip,
      });

      return ok(updated);
    }
  );

  app.post(
    '/gangs/:id/archive',
    { preHandler: [requireAnyPermission(PERMISSIONS.GANGS_ARCHIVE)] },
    async (request) => {
      const { id } = request.params as { id: string };
      const prev = await prisma.gang.findUnique({ where: { id } });
      if (!prev) throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Gang tidak ditemukan.');

      const nextArchived = !prev.isArchived;
      const [updated] = await prisma.$transaction([
        prisma.gang.update({
          where: { id },
          data: {
            isArchived: nextArchived,
            monitoringEnabled: nextArchived ? false : prev.monitoringEnabled,
            archivedAt: nextArchived ? new Date() : null,
          },
        }),
        prisma.server.update({
          where: { id: prev.serverId },
          data: { configVersion: { increment: 1 } },
        }),
      ]);

      await recordAuditLog({
        actorUserId: request.authUser!.id,
        action: nextArchived ? 'GANG_ARCHIVE' : 'GANG_RESTORE',
        targetType: 'Gang',
        targetId: id,
        previousValue: { isArchived: prev.isArchived },
        newValue: { isArchived: updated.isArchived },
        ipAddress: request.ip,
      });

      return ok(updated);
    }
  );

  app.put(
    '/gangs/:id/rules',
    { preHandler: [requireAnyPermission(PERMISSIONS.GANGS_WRITE)] },
    async (request) => {
      const { id } = request.params as { id: string };
      const body = updateGangRulesSchema.parse(request.body);
      const gang = await prisma.gang.findUnique({ where: { id } });
      if (!gang) throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Gang tidak ditemukan.');

      const prev = await prisma.attendanceRule.findFirst({ where: { gangId: id } });
      const rule = await prisma.attendanceRule.upsert({
        where: { serverId_scopeKey: { serverId: gang.serverId, scopeKey: gang.id } },
        update: {
          minDailyMinutes: body.minDailyMinutes,
          weeklyTargetMinutes: body.weeklyTargetMinutes,
          monthlyTargetMinutes: body.monthlyTargetMinutes,
          requiredDaysPerWeek: body.requiredDaysPerWeek,
          activeWeekdays: body.activeWeekdays,
          inactivityWarningDays: body.inactivityWarningDays,
          inactivityInactiveDays: body.inactivityInactiveDays,
          inactivityCriticalDays: body.inactivityCriticalDays,
          updatedBy: request.authUser!.id,
        },
        create: {
          serverId: gang.serverId,
          gangId: gang.id,
          scopeKey: gang.id,
          minDailyMinutes: body.minDailyMinutes,
          weeklyTargetMinutes: body.weeklyTargetMinutes,
          monthlyTargetMinutes: body.monthlyTargetMinutes,
          requiredDaysPerWeek: body.requiredDaysPerWeek,
          activeWeekdays: body.activeWeekdays,
          inactivityWarningDays: body.inactivityWarningDays,
          inactivityInactiveDays: body.inactivityInactiveDays,
          inactivityCriticalDays: body.inactivityCriticalDays,
          updatedBy: request.authUser!.id,
        },
      });

      await prisma.server.update({
        where: { id: gang.serverId },
        data: { configVersion: { increment: 1 } },
      });

      const todayStr = toWibDateString(new Date());
      await recomputeAttendanceRange(gang.serverId, gang.id, addCalendarDays(todayStr, -7), todayStr);

      await recordAuditLog({
        actorUserId: request.authUser!.id,
        action: 'GANG_RULES_UPDATE',
        targetType: 'AttendanceRule',
        targetId: rule.id,
        previousValue: prev,
        newValue: rule,
        ipAddress: request.ip,
      });

      return ok(rule);
    }
  );

  app.get(
    '/gangs/:id/members',
    { preHandler: [requireAnyPermission(PERMISSIONS.MEMBERS_READ_ALL, PERMISSIONS.MEMBERS_READ_OWN_GANG)] },
    async (request) => {
      const { id } = request.params as { id: string };
      assertGangScope(request.authUser!, id);

      const todayStr = toWibDateString(new Date());

      const [memberships, allSegments, resetState] = await Promise.all([
        prisma.gangMembership.findMany({
          where: { gangId: id, isCurrent: true },
          include: { player: true },
          orderBy: [{ gradeLevel: 'desc' }, { joinedAt: 'asc' }],
        }),
        prisma.sessionDailySegment.findMany({
          where: { gangId: id },
          select: { playerId: true, segmentStartAt: true, segmentEndAt: true, durationSec: true },
        }),
        getPlaytimeResetState(),
      ]);

      const cutoffs = resolvePlaytimeCutoffs(resetState, todayStr, id);
      const agg = new Map<string, { todaySec: number; weekSec: number; monthSec: number; totalSec: number }>();
      for (const seg of allSegments) {
        let bucket = agg.get(seg.playerId);
        if (!bucket) {
          bucket = { todaySec: 0, weekSec: 0, monthSec: 0, totalSec: 0 };
          agg.set(seg.playerId, bucket);
        }
        bucket.todaySec += calcSegmentOverlapSec(seg, cutoffs.todayStartUtc, cutoffs.todayEndUtc);
        bucket.weekSec += calcSegmentOverlapSec(seg, cutoffs.weekStartUtc, cutoffs.weekEndUtc);
        bucket.monthSec += calcSegmentOverlapSec(seg, cutoffs.monthStartUtc, cutoffs.monthEndUtc);
        bucket.totalSec += calcSegmentOverlapSec(seg, cutoffs.allTimeStartUtc, null);
      }

      return ok(
        memberships.map((m) => {
          const stats = agg.get(m.playerId) ?? { todaySec: 0, weekSec: 0, monthSec: 0, totalSec: 0 };
          return {
            membershipId: m.id,
            playerId: m.player.id,
            citizenId: m.player.citizenId,
            characterName: m.player.characterName,
            gradeLevel: m.gradeLevel,
            gradeName: m.gradeName,
            isOnline: m.player.isOnline,
            joinedAt: m.joinedAt,
            lastSeenAt: m.player.lastSeenAt,
            todayPlaytimeSec: stats.todaySec,
            weeklyPlaytimeSec: stats.weekSec,
            monthlyPlaytimeSec: stats.monthSec,
            totalPlaytimeSec: stats.totalSec,
          };
        })
      );
    }
  );

  app.post(
    '/gangs/:id/leaders',
    { preHandler: [requireAnyPermission(PERMISSIONS.GANGS_WRITE)] },
    async (request) => {
      const { id } = request.params as { id: string };
      const body = z
        .object({
          userId: z.string().uuid(),
          roleCode: z.enum([ROLE_CODES.GANG_LEADER, ROLE_CODES.GANG_CO_LEADER]),
        })
        .parse(request.body);

      const [gang, role] = await Promise.all([
        prisma.gang.findUnique({ where: { id } }),
        prisma.role.findUnique({ where: { code: body.roleCode } }),
      ]);
      if (!gang || !role) throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Gang atau role tidak ditemukan.');

      const existing = await prisma.userRole.findFirst({
        where: { userId: body.userId, roleId: role.id, gangId: id },
      });
      if (existing) return ok(existing);

      const created = await prisma.userRole.create({
        data: {
          userId: body.userId,
          roleId: role.id,
          gangId: id,
          assignedBy: request.authUser!.id,
        },
      });

      await recordAuditLog({
        actorUserId: request.authUser!.id,
        action: 'GANG_LEADER_ASSIGN',
        targetType: 'Gang',
        targetId: id,
        newValue: { userId: body.userId, roleCode: body.roleCode },
        ipAddress: request.ip,
      });

      return ok(created);
    }
  );
}
