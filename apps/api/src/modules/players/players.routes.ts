// apps/api/src/modules/players/players.routes.ts

import type { FastifyInstance } from 'fastify';
import { prisma } from '@gas/db';
import {
  calculateAttendanceRate,
  getWibMonthRange,
  getWibWeekRange,
  paginationQuerySchema,
  parseSqlDate,
  PERMISSIONS,
  toWibDateString,
} from '@gas/shared';
import { AppError, ok } from '../../lib/errors.js';
import {
  assertPlayerScope,
  requireAnyPermission,
  serializeIdentifiersForUser,
} from '../../plugins/auth-context.js';

export async function playersRoutes(app: FastifyInstance) {
  app.get(
    '/players',
    {
      preHandler: [
        requireAnyPermission(
          PERMISSIONS.MEMBERS_READ_ALL,
          PERMISSIONS.MEMBERS_READ_OWN_GANG,
          PERMISSIONS.MEMBERS_READ_SELF
        ),
      ],
    },
    async (request) => {
      const user = request.authUser!;
      const q = request.query as {
        page?: string;
        limit?: string;
        search?: string;
        gangId?: string;
        online?: string;
      };
      const { page, limit } = paginationQuerySchema.parse(q);

      const where: Record<string, unknown> = {};
      if (user.scope.type === 'GANGS') {
        where.currentGangId =
          q.gangId && user.scope.gangIds.includes(q.gangId)
            ? q.gangId
            : { in: user.scope.gangIds };
      } else if (user.scope.type === 'SELF') {
        where.id = user.scope.playerId ?? '__none__';
      } else if (q.gangId) {
        where.currentGangId = q.gangId;
      }

      if (q.online === 'true') where.isOnline = true;
      if (q.online === 'false') where.isOnline = false;

      if (q.search) {
        where.OR = [
          { characterName: { contains: q.search } },
          { citizenId: { contains: q.search } },
        ];
      }

      const todayStr = toWibDateString(new Date());
      const todaySql = parseSqlDate(todayStr);
      const week = getWibWeekRange(todayStr);
      const weekStart = parseSqlDate(week.startDate);
      const weekEnd = parseSqlDate(week.endDate);

      const [total, players] = await Promise.all([
        prisma.player.count({ where }),
        prisma.player.findMany({
          where,
          include: {
            currentGang: { select: { id: true, gangKey: true, label: true, colorHex: true } },
            _count: { select: { sessions: true } },
          },
          orderBy: [{ isOnline: 'desc' }, { lastSeenAt: 'desc' }],
          skip: (page - 1) * limit,
          take: limit,
        }),
      ]);

      const playerIds = players.map((p) => p.id);
      const segments =
        playerIds.length > 0
          ? await prisma.sessionDailySegment.findMany({
              where: { playerId: { in: playerIds } },
              select: { playerId: true, attendanceDate: true, durationSec: true },
            })
          : [];

      const agg = new Map<string, { todaySec: number; weekSec: number; totalSec: number }>();
      for (const seg of segments) {
        let bucket = agg.get(seg.playerId);
        if (!bucket) {
          bucket = { todaySec: 0, weekSec: 0, totalSec: 0 };
          agg.set(seg.playerId, bucket);
        }
        bucket.totalSec += seg.durationSec;
        if (seg.attendanceDate.getTime() === todaySql.getTime()) {
          bucket.todaySec += seg.durationSec;
        }
        if (seg.attendanceDate >= weekStart && seg.attendanceDate <= weekEnd) {
          bucket.weekSec += seg.durationSec;
        }
      }

      return ok(
        players.map((p) => {
          const stats = agg.get(p.id) ?? { todaySec: 0, weekSec: 0, totalSec: 0 };
          return {
            id: p.id,
            citizenId: p.citizenId,
            characterName: p.characterName,
            currentGang: p.currentGang,
            currentGradeLevel: p.currentGradeLevel,
            currentGradeName: p.currentGradeName,
            isOnline: p.isOnline,
            firstSeenAt: p.firstSeenAt,
            lastSeenAt: p.lastSeenAt,
            todayPlaytimeSec: stats.todaySec,
            weeklyPlaytimeSec: stats.weekSec,
            totalPlaytimeSec: stats.totalSec,
            totalSessions: p._count.sessions,
          };
        }),
        { page, limit, total }
      );
    }
  );

  app.get(
    '/players/:id',
    {
      preHandler: [
        requireAnyPermission(
          PERMISSIONS.MEMBERS_READ_ALL,
          PERMISSIONS.MEMBERS_READ_OWN_GANG,
          PERMISSIONS.MEMBERS_READ_SELF
        ),
      ],
    },
    async (request) => {
      const user = request.authUser!;
      const { id } = request.params as { id: string };

      const player = await prisma.player.findUnique({
        where: { id },
        include: {
          currentGang: true,
          identifiers: true,
          memberships: {
            include: { gang: { select: { id: true, gangKey: true, label: true } } },
            orderBy: { joinedAt: 'desc' },
          },
          exemptions: {
            include: { gang: { select: { id: true, label: true } } },
            orderBy: { createdAt: 'desc' },
            take: 20,
          },
          _count: { select: { sessions: true } },
        },
      });

      if (!player) throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Karakter tidak ditemukan.');
      assertPlayerScope(user, player.id, player.currentGangId);

      const todayStr = toWibDateString(new Date());
      const week = getWibWeekRange(todayStr);
      const month = getWibMonthRange(todayStr);

      const [totalAgg, todayAgg, weekAgg, monthAgg, monthDaily, recentSessions] = await Promise.all([
        prisma.sessionDailySegment.aggregate({
          _sum: { durationSec: true },
          where: { playerId: id },
        }),
        prisma.sessionDailySegment.aggregate({
          _sum: { durationSec: true },
          where: { playerId: id, attendanceDate: parseSqlDate(todayStr) },
        }),
        prisma.sessionDailySegment.aggregate({
          _sum: { durationSec: true },
          where: {
            playerId: id,
            attendanceDate: { gte: parseSqlDate(week.startDate), lte: parseSqlDate(week.endDate) },
          },
        }),
        prisma.sessionDailySegment.aggregate({
          _sum: { durationSec: true },
          where: {
            playerId: id,
            attendanceDate: { gte: parseSqlDate(month.startDate), lte: parseSqlDate(month.endDate) },
          },
        }),
        prisma.attendanceDaily.findMany({
          where: {
            playerId: id,
            attendanceDate: { gte: parseSqlDate(month.startDate), lte: parseSqlDate(month.endDate) },
          },
          orderBy: { attendanceDate: 'desc' },
        }),
        prisma.session.findMany({
          where: { playerId: id },
          include: { gang: { select: { id: true, label: true } } },
          orderBy: { loginAt: 'desc' },
          take: 30,
        }),
      ]);

      const presentDays = monthDaily.filter((d) => d.status === 'PRESENT').length;
      const exemptDays = monthDaily.filter((d) => d.status === 'EXEMPT').length;
      const currentMem = player.memberships.find((m) => m.isCurrent);
      const previousMem = player.memberships.find((m) => !m.isCurrent);

      return ok({
        id: player.id,
        citizenId: player.citizenId,
        characterName: player.characterName,
        firstName: player.firstName,
        lastName: player.lastName,
        identifiers: serializeIdentifiersForUser(user, player.identifiers),
        gang: {
          current: player.currentGang
            ? {
                id: player.currentGang.id,
                gangKey: player.currentGang.gangKey,
                label: player.currentGang.label,
              }
            : null,
          gradeName: player.currentGradeName,
          gradeLevel: player.currentGradeLevel,
          joinDate: currentMem?.joinedAt ?? null,
          previousGang: previousMem ? previousMem.gang.label : null,
        },
        activity: {
          isOnline: player.isOnline,
          firstSeenAt: player.firstSeenAt,
          lastSeenAt: player.lastSeenAt,
          totalPlaytimeSec: totalAgg._sum.durationSec ?? 0,
          dailyPlaytimeSec: todayAgg._sum.durationSec ?? 0,
          weeklyPlaytimeSec: weekAgg._sum.durationSec ?? 0,
          monthlyPlaytimeSec: monthAgg._sum.durationSec ?? 0,
          monthlyAttendanceRate:
            monthDaily.length > 0 ? calculateAttendanceRate(presentDays, monthDaily.length, exemptDays) : 0,
          totalSessions: player._count.sessions,
        },
        memberships: player.memberships,
        attendanceHistory: monthDaily,
        recentSessions,
        exemptions: player.exemptions,
      });
    }
  );
}
