// apps/api/src/modules/attendance/attendance.routes.ts

import type { FastifyInstance } from 'fastify';
import { prisma } from '@gas/db';
import {
  addCalendarDays,
  calculateAttendanceRate,
  createExemptionSchema,
  formatAttendanceWindowLabel,
  formatSqlDate,
  getActiveAttendanceDateWib,
  getWibMonthRange,
  getWibWeekRange,
  isWithinAttendanceWindowWib,
  paginationQuerySchema,
  parseSqlDate,
  PERMISSIONS,
  reviewExemptionSchema,
  toWibDateString,
  type InactivityTier,
} from '@gas/shared';
import { recordAuditLog } from '../../lib/audit-logger.js';
import { AppError, ok } from '../../lib/errors.js';
import { sseBus } from '../../lib/sse-bus.js';
import {
  assertGangScope,
  requireAnyPermission,
} from '../../plugins/auth-context.js';
import {
  computeInactivityList,
  computeMemberRanking,
  recomputeAttendanceRange,
  resolveAttendanceWindowConfig,
} from './attendance.engine.js';

export async function attendanceRoutes(app: FastifyInstance) {
  function resolveScopedFilters(
    user: NonNullable<Parameters<typeof assertGangScope>[0]>,
    gangId?: string
  ) {
    if (user.scope.type === 'GLOBAL') {
      return { gangIds: gangId ? [gangId] : undefined, playerId: undefined };
    }
    if (user.scope.type === 'GANGS') {
      if (gangId) assertGangScope(user, gangId);
      return { gangIds: gangId ? [gangId] : user.scope.gangIds, playerId: undefined };
    }
    return { gangIds: user.scope.gangIds, playerId: user.scope.playerId ?? '__none__' };
  }

  // Daily Attendance
  app.get(
    '/attendance/daily',
    {
      preHandler: [
        requireAnyPermission(
          PERMISSIONS.ATTENDANCE_READ_ALL,
          PERMISSIONS.ATTENDANCE_READ_OWN_GANG,
          PERMISSIONS.ATTENDANCE_READ_SELF
        ),
      ],
    },
    async (request) => {
      const user = request.authUser!;
      const q = request.query as {
        date?: string;
        gangId?: string;
        status?: string;
        search?: string;
        page?: string;
        limit?: string;
      };
      const { page, limit } = paginationQuerySchema.parse(q);
      const winCfg = await resolveAttendanceWindowConfig();
      const now = new Date();
      const dateStr =
        q.date && /^\d{4}-\d{2}-\d{2}$/.test(q.date)
          ? q.date
          : getActiveAttendanceDateWib(now, winCfg.startHour, winCfg.endHour);
      const { gangIds, playerId } = resolveScopedFilters(user, q.gangId);

      const where: Record<string, unknown> = {
        attendanceDate: parseSqlDate(dateStr),
        ...(gangIds ? { gangId: { in: gangIds } } : {}),
        ...(playerId ? { playerId } : {}),
        ...(q.status ? { status: q.status } : {}),
        ...(q.search
          ? {
              player: {
                OR: [
                  { characterName: { contains: q.search } },
                  { citizenId: { contains: q.search } },
                ],
              },
            }
          : {}),
      };

      const [total, rows, allForSummary] = await Promise.all([
        prisma.attendanceDaily.count({ where }),
        prisma.attendanceDaily.findMany({
          where,
          include: {
            player: { select: { id: true, citizenId: true, characterName: true, isOnline: true } },
            gang: { select: { id: true, gangKey: true, label: true } },
          },
          orderBy: [{ totalPlaytimeSec: 'desc' }, { player: { characterName: 'asc' } }],
          skip: (page - 1) * limit,
          take: limit,
        }),
        prisma.attendanceDaily.findMany({
          where: {
            attendanceDate: parseSqlDate(dateStr),
            ...(gangIds ? { gangId: { in: gangIds } } : {}),
            ...(playerId ? { playerId } : {}),
          },
          select: { status: true, totalPlaytimeSec: true, sessionCount: true },
        }),
      ]);

      const present = allForSummary.filter((r) => r.status === 'PRESENT').length;
      const partial = allForSummary.filter((r) => r.status === 'PARTIAL').length;
      const absent = allForSummary.filter((r) => r.status === 'ABSENT').length;
      const exempt = allForSummary.filter((r) => r.status === 'EXEMPT').length;
      const totalPlaytimeSec = allForSummary.reduce((s, r) => s + r.totalPlaytimeSec, 0);

      return ok(
        {
          date: dateStr,
          attendanceWindow: {
            startHour: winCfg.startHour,
            endHour: winCfg.endHour,
            label: formatAttendanceWindowLabel(winCfg.startHour, winCfg.endHour),
            isActiveNow: isWithinAttendanceWindowWib(now, winCfg.startHour, winCfg.endHour),
          },
          summary: {
            totalMembers: allForSummary.length,
            present,
            partial,
            absent,
            exempt,
            totalPlaytimeSec,
            avgPlaytimeSec:
              allForSummary.length > 0 ? Math.floor(totalPlaytimeSec / allForSummary.length) : 0,
            totalSessions: allForSummary.reduce((s, r) => s + r.sessionCount, 0),
            attendanceRate:
              allForSummary.length > 0
                ? calculateAttendanceRate(present, allForSummary.length, exempt)
                : 0,
          },
          records: rows.map((r) => ({
            id: r.id,
            date: formatSqlDate(r.attendanceDate),
            player: r.player,
            gang: r.gang,
            totalPlaytimeSec: r.totalPlaytimeSec,
            minRequiredSec: r.minRequiredSec,
            sessionCount: r.sessionCount,
            status: r.status,
            firstLoginAt: r.firstLoginAt,
            lastSeenAt: r.lastSeenAt,
          })),
        },
        { page, limit, total }
      );
    }
  );

  // Period Aggregated Attendance (Weekly, Monthly, Custom)
  async function handlePeriodAttendance(
    user: NonNullable<Parameters<typeof assertGangScope>[0]>,
    startDate: string,
    endDate: string,
    q: { gangId?: string; search?: string; page?: string; limit?: string }
  ) {
    const { page, limit } = paginationQuerySchema.parse(q);
    const { gangIds, playerId } = resolveScopedFilters(user, q.gangId);

    const rows = await prisma.attendanceDaily.findMany({
      where: {
        attendanceDate: { gte: parseSqlDate(startDate), lte: parseSqlDate(endDate) },
        ...(gangIds ? { gangId: { in: gangIds } } : {}),
        ...(playerId ? { playerId } : {}),
        ...(q.search
          ? {
              player: {
                OR: [
                  { characterName: { contains: q.search } },
                  { citizenId: { contains: q.search } },
                ],
              },
            }
          : {}),
      },
      include: {
        player: { select: { id: true, citizenId: true, characterName: true, isOnline: true } },
        gang: { select: { id: true, gangKey: true, label: true } },
      },
    });

    const grouped = new Map<
      string,
      {
        player: { id: string; citizenId: string; characterName: string; isOnline: boolean };
        gang: { id: string; gangKey: string; label: string };
        totalPlaytimeSec: number;
        presentDays: number;
        partialDays: number;
        absentDays: number;
        exemptDays: number;
        totalDays: number;
        sessionCount: number;
      }
    >();

    for (const r of rows) {
      const key = `${r.playerId}:${r.gangId}`;
      let acc = grouped.get(key);
      if (!acc) {
        acc = {
          player: r.player,
          gang: r.gang,
          totalPlaytimeSec: 0,
          presentDays: 0,
          partialDays: 0,
          absentDays: 0,
          exemptDays: 0,
          totalDays: 0,
          sessionCount: 0,
        };
        grouped.set(key, acc);
      }
      acc.totalPlaytimeSec += r.totalPlaytimeSec;
      acc.sessionCount += r.sessionCount;
      acc.totalDays += 1;
      if (r.status === 'PRESENT') acc.presentDays += 1;
      else if (r.status === 'PARTIAL') acc.partialDays += 1;
      else if (r.status === 'EXEMPT') acc.exemptDays += 1;
      else acc.absentDays += 1;
    }

    const list = Array.from(grouped.values())
      .map((item) => ({
        ...item,
        attendanceRate: calculateAttendanceRate(item.presentDays, item.totalDays, item.exemptDays),
        avgDailyPlaytimeSec: Math.floor(item.totalPlaytimeSec / Math.max(1, item.totalDays)),
      }))
      .sort((a, b) => b.totalPlaytimeSec - a.totalPlaytimeSec);

    const total = list.length;
    const paged = list.slice((page - 1) * limit, page * limit);
    const totalPlaytimeSec = list.reduce((s, r) => s + r.totalPlaytimeSec, 0);
    const avgRate =
      list.length > 0
        ? Math.round((list.reduce((s, r) => s + r.attendanceRate, 0) / list.length) * 100) / 100
        : 0;

    return ok(
      {
        range: { startDate, endDate },
        summary: {
          memberCount: total,
          totalPlaytimeSec,
          avgPlaytimeSec: total > 0 ? Math.floor(totalPlaytimeSec / total) : 0,
          avgAttendanceRate: avgRate,
          totalSessions: list.reduce((s, r) => s + r.sessionCount, 0),
        },
        records: paged,
      },
      { page, limit, total }
    );
  }

  app.get(
    '/attendance/weekly',
    {
      preHandler: [
        requireAnyPermission(
          PERMISSIONS.ATTENDANCE_READ_ALL,
          PERMISSIONS.ATTENDANCE_READ_OWN_GANG,
          PERMISSIONS.ATTENDANCE_READ_SELF
        ),
      ],
    },
    async (request) => {
      const q = request.query as {
        date?: string;
        gangId?: string;
        search?: string;
        page?: string;
        limit?: string;
      };
      const anchor = q.date && /^\d{4}-\d{2}-\d{2}$/.test(q.date) ? q.date : toWibDateString(new Date());
      const { startDate, endDate } = getWibWeekRange(anchor);
      return handlePeriodAttendance(request.authUser!, startDate, endDate, q);
    }
  );

  app.get(
    '/attendance/monthly',
    {
      preHandler: [
        requireAnyPermission(
          PERMISSIONS.ATTENDANCE_READ_ALL,
          PERMISSIONS.ATTENDANCE_READ_OWN_GANG,
          PERMISSIONS.ATTENDANCE_READ_SELF
        ),
      ],
    },
    async (request) => {
      const q = request.query as {
        month?: string;
        gangId?: string;
        search?: string;
        page?: string;
        limit?: string;
      };
      const monthStr =
        q.month && /^\d{4}-\d{2}/.test(q.month) ? q.month : toWibDateString(new Date()).slice(0, 7);
      const { startDate, endDate } = getWibMonthRange(monthStr);
      return handlePeriodAttendance(request.authUser!, startDate, endDate, q);
    }
  );

  app.get(
    '/attendance/custom',
    {
      preHandler: [
        requireAnyPermission(
          PERMISSIONS.ATTENDANCE_READ_ALL,
          PERMISSIONS.ATTENDANCE_READ_OWN_GANG,
          PERMISSIONS.ATTENDANCE_READ_SELF
        ),
      ],
    },
    async (request) => {
      const q = request.query as {
        startDate?: string;
        endDate?: string;
        gangId?: string;
        search?: string;
        page?: string;
        limit?: string;
      };
      const today = toWibDateString(new Date());
      const endDate = q.endDate && /^\d{4}-\d{2}-\d{2}$/.test(q.endDate) ? q.endDate : today;
      const startDate =
        q.startDate && /^\d{4}-\d{2}-\d{2}$/.test(q.startDate)
          ? q.startDate
          : addCalendarDays(endDate, -6);

      if (startDate > endDate) {
        throw new AppError(400, 'VALIDATION_ERROR', 'startDate tidak boleh lebih besar dari endDate.');
      }
      return handlePeriodAttendance(request.authUser!, startDate, endDate, q);
    }
  );

  // Inactivity Monitoring
  app.get(
    '/attendance/inactivity',
    {
      preHandler: [
        requireAnyPermission(
          PERMISSIONS.ATTENDANCE_READ_ALL,
          PERMISSIONS.ATTENDANCE_READ_OWN_GANG
        ),
      ],
    },
    async (request) => {
      const user = request.authUser!;
      const q = request.query as { gangId?: string; tier?: InactivityTier };
      const { gangIds } = resolveScopedFilters(user, q.gangId);
      const list = await computeInactivityList({
        gangIds,
        tierFilter: q.tier,
      });

      return ok({
        counts: {
          CRITICAL: list.filter((x) => x.tier === 'CRITICAL').length,
          INACTIVE: list.filter((x) => x.tier === 'INACTIVE').length,
          WARNING: list.filter((x) => x.tier === 'WARNING').length,
          NORMAL: list.filter((x) => x.tier === 'NORMAL').length,
        },
        records: list,
      });
    }
  );

  // Exemptions
  app.get(
    '/exemptions',
    { preHandler: [requireAnyPermission(PERMISSIONS.EXEMPTIONS_READ)] },
    async (request) => {
      const user = request.authUser!;
      const q = request.query as { gangId?: string; status?: string };
      const { gangIds } = resolveScopedFilters(user, q.gangId);

      const rows = await prisma.attendanceExemption.findMany({
        where: {
          ...(gangIds ? { gangId: { in: gangIds } } : {}),
          ...(q.status ? { status: q.status as 'PENDING' | 'APPROVED' | 'REJECTED' | 'REVOKED' } : {}),
        },
        include: {
          player: { select: { id: true, citizenId: true, characterName: true } },
          gang: { select: { id: true, label: true } },
          requestedByUser: { select: { id: true, displayName: true } },
          approvedByUser: { select: { id: true, displayName: true } },
        },
        orderBy: { createdAt: 'desc' },
        take: 100,
      });

      return ok(
        rows.map((r) => ({
          ...r,
          startDate: formatSqlDate(r.startDate),
          endDate: formatSqlDate(r.endDate),
        }))
      );
    }
  );

  app.post(
    '/exemptions',
    {
      preHandler: [
        requireAnyPermission(PERMISSIONS.EXEMPTIONS_APPROVE, PERMISSIONS.EXEMPTIONS_REQUEST),
      ],
    },
    async (request, reply) => {
      const user = request.authUser!;
      const body = createExemptionSchema.parse(request.body);
      if (body.endDate < body.startDate) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Tanggal akhir izin harus >= tanggal mulai.');
      }

      assertGangScope(user, body.gangId);
      const gang = await prisma.gang.findUnique({ where: { id: body.gangId } });
      if (!gang) throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Gang tidak ditemukan.');

      const canApproveDirectly = user.permissions.has(PERMISSIONS.EXEMPTIONS_APPROVE);
      const created = await prisma.attendanceExemption.create({
        data: {
          serverId: gang.serverId,
          playerId: body.playerId,
          gangId: body.gangId,
          startDate: parseSqlDate(body.startDate),
          endDate: parseSqlDate(body.endDate),
          reason: body.reason,
          status: canApproveDirectly ? 'APPROVED' : 'PENDING',
          requestedBy: user.id,
          approvedBy: canApproveDirectly ? user.id : null,
          reviewedAt: canApproveDirectly ? new Date() : null,
        },
      });

      if (canApproveDirectly) {
        await recomputeAttendanceRange(gang.serverId, gang.id, body.startDate, body.endDate);
      }

      await recordAuditLog({
        actorUserId: user.id,
        action: canApproveDirectly ? 'EXEMPTION_CREATE_APPROVED' : 'EXEMPTION_REQUEST',
        targetType: 'AttendanceExemption',
        targetId: created.id,
        newValue: body,
        reason: body.reason,
        ipAddress: request.ip,
      });

      sseBus.publish({
        event: 'exemption.updated',
        gangId: gang.id,
        timestamp: new Date().toISOString(),
        payload: { exemptionId: created.id, status: created.status },
      });

      return reply.status(201).send(ok(created));
    }
  );

  app.patch(
    '/exemptions/:id/review',
    { preHandler: [requireAnyPermission(PERMISSIONS.EXEMPTIONS_APPROVE)] },
    async (request) => {
      const { id } = request.params as { id: string };
      const body = reviewExemptionSchema.parse(request.body);

      const prev = await prisma.attendanceExemption.findUnique({ where: { id } });
      if (!prev) throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Exemption tidak ditemukan.');

      const updated = await prisma.attendanceExemption.update({
        where: { id },
        data: {
          status: body.status,
          approvedBy: request.authUser!.id,
          reviewNote: body.reviewNote ?? null,
          reviewedAt: new Date(),
        },
      });

      await recomputeAttendanceRange(
        prev.serverId,
        prev.gangId,
        formatSqlDate(prev.startDate),
        formatSqlDate(prev.endDate)
      );

      await recordAuditLog({
        actorUserId: request.authUser!.id,
        action: `EXEMPTION_${body.status}`,
        targetType: 'AttendanceExemption',
        targetId: id,
        previousValue: { status: prev.status },
        newValue: { status: updated.status, reviewNote: body.reviewNote },
        reason: body.reviewNote,
        ipAddress: request.ip,
      });

      return ok(updated);
    }
  );

  // Period-Isolated Ranking
  app.get(
    '/ranking',
    { preHandler: [requireAnyPermission(PERMISSIONS.RANKING_READ)] },
    async (request) => {
      const user = request.authUser!;
      const q = request.query as {
        period?: 'daily' | 'weekly' | 'monthly' | 'custom';
        date?: string;
        startDate?: string;
        endDate?: string;
        gangId?: string;
        metric?: 'total_playtime' | 'attendance_rate' | 'attendance_days' | 'consistency';
        limit?: string;
      };

      const todayStr = toWibDateString(new Date());
      const period = q.period ?? 'weekly';
      let startDate = todayStr;
      let endDate = todayStr;

      if (period === 'daily') {
        startDate = q.date && /^\d{4}-\d{2}-\d{2}$/.test(q.date) ? q.date : todayStr;
        endDate = startDate;
      } else if (period === 'weekly') {
        const range = getWibWeekRange(q.date && /^\d{4}-\d{2}-\d{2}$/.test(q.date) ? q.date : todayStr);
        startDate = range.startDate;
        endDate = range.endDate;
      } else if (period === 'monthly') {
        const range = getWibMonthRange(q.date ?? todayStr.slice(0, 7));
        startDate = range.startDate;
        endDate = range.endDate;
      } else {
        startDate = q.startDate && /^\d{4}-\d{2}-\d{2}$/.test(q.startDate) ? q.startDate : addCalendarDays(todayStr, -6);
        endDate = q.endDate && /^\d{4}-\d{2}-\d{2}$/.test(q.endDate) ? q.endDate : todayStr;
      }

      const { gangIds } = resolveScopedFilters(user, q.gangId);
      const metric = q.metric ?? 'total_playtime';
      const limit = Math.min(200, Math.max(1, Number(q.limit) || 50));

      const members = await computeMemberRanking({
        startDate,
        endDate,
        gangIds,
        metric,
        limit,
      });

      // Gang leaderboard aggregated over exact same period
      const gangTotals = new Map<
        string,
        { gangId: string; gangLabel: string; totalPlaytimeSec: number; memberCount: number; rateSum: number }
      >();
      for (const m of members) {
        let g = gangTotals.get(m.gangId);
        if (!g) {
          g = { gangId: m.gangId, gangLabel: m.gangLabel, totalPlaytimeSec: 0, memberCount: 0, rateSum: 0 };
          gangTotals.set(m.gangId, g);
        }
        g.totalPlaytimeSec += m.totalPlaytimeSec;
        g.memberCount += 1;
        g.rateSum += m.attendanceRate;
      }

      const gangs = Array.from(gangTotals.values())
        .map((g) => ({
          gangId: g.gangId,
          gangLabel: g.gangLabel,
          totalPlaytimeSec: g.totalPlaytimeSec,
          activeMembers: g.memberCount,
          avgAttendanceRate: Math.round((g.rateSum / Math.max(1, g.memberCount)) * 100) / 100,
        }))
        .sort((a, b) => b.totalPlaytimeSec - a.totalPlaytimeSec)
        .map((g, i) => ({ rank: i + 1, ...g }));

      return ok({
        period,
        metric,
        range: { startDate, endDate },
        members,
        gangs,
      });
    }
  );
}
