// apps/api/src/modules/players/players.routes.ts

import type { FastifyInstance } from 'fastify';
import { prisma } from '@gas/db';
import {
  calculateAttendanceRate,
  getWibMonthRange,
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
import {
  calcSegmentOverlapSec,
  getPlaytimeResetState,
  resolvePlaytimeCutoffs,
  type PlaytimeCutoffs,
} from '../playtime/playtime-reset.service.js';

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

      const [total, players, resetState] = await Promise.all([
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
        getPlaytimeResetState(),
      ]);

      const playerIds = players.map((p) => p.id);
      const segments =
        playerIds.length > 0
          ? await prisma.sessionDailySegment.findMany({
              where: { playerId: { in: playerIds } },
              select: { playerId: true, gangId: true, segmentStartAt: true, segmentEndAt: true, durationSec: true },
            })
          : [];

      const cutoffsByGang = new Map<string, PlaytimeCutoffs>();
      const getCutoffs = (gangId: string) => {
        let c = cutoffsByGang.get(gangId);
        if (!c) {
          c = resolvePlaytimeCutoffs(resetState, todayStr, gangId);
          cutoffsByGang.set(gangId, c);
        }
        return c;
      };

      const agg = new Map<string, { todaySec: number; weekSec: number; monthSec: number; totalSec: number }>();
      for (const seg of segments) {
        const cutoffs = getCutoffs(seg.gangId);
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
        players.map((p) => {
          const stats = agg.get(p.id) ?? { todaySec: 0, weekSec: 0, monthSec: 0, totalSec: 0 };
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
            monthlyPlaytimeSec: stats.monthSec,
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
      const month = getWibMonthRange(todayStr);

      const [playerSegments, monthDaily, recentSessions, resetState] = await Promise.all([
        prisma.sessionDailySegment.findMany({
          where: { playerId: id },
          select: { gangId: true, segmentStartAt: true, segmentEndAt: true, durationSec: true },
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
        getPlaytimeResetState(),
      ]);

      const cutoffsByGang = new Map<string, PlaytimeCutoffs>();
      const getCutoffs = (gangId: string) => {
        let c = cutoffsByGang.get(gangId);
        if (!c) {
          c = resolvePlaytimeCutoffs(resetState, todayStr, gangId);
          cutoffsByGang.set(gangId, c);
        }
        return c;
      };

      let totalPlaytimeSec = 0;
      let dailyPlaytimeSec = 0;
      let weeklyPlaytimeSec = 0;
      let monthlyPlaytimeSec = 0;
      for (const seg of playerSegments) {
        const c = getCutoffs(seg.gangId);
        dailyPlaytimeSec += calcSegmentOverlapSec(seg, c.todayStartUtc, c.todayEndUtc);
        weeklyPlaytimeSec += calcSegmentOverlapSec(seg, c.weekStartUtc, c.weekEndUtc);
        monthlyPlaytimeSec += calcSegmentOverlapSec(seg, c.monthStartUtc, c.monthEndUtc);
        totalPlaytimeSec += calcSegmentOverlapSec(seg, c.allTimeStartUtc, null);
      }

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
          totalPlaytimeSec,
          dailyPlaytimeSec,
          weeklyPlaytimeSec,
          monthlyPlaytimeSec,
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
