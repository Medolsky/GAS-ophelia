// apps/api/src/modules/dashboard/dashboard.routes.ts

import type { FastifyInstance } from 'fastify';
import { prisma } from '@gas/db';
import {
  addCalendarDays,
  calculateAttendanceRate,
  enumerateDateRange,
  formatSqlDate,
  getWibMonthRange,
  getWibWeekRange,
  parseSqlDate,
  PERMISSIONS,
  toWibDateString,
} from '@gas/shared';
import { ok } from '../../lib/errors.js';
import { sseBus } from '../../lib/sse-bus.js';
import { requireAnyPermission } from '../../plugins/auth-context.js';

export async function dashboardRoutes(app: FastifyInstance) {
  app.get(
    '/dashboard/overview',
    { preHandler: [requireAnyPermission(PERMISSIONS.DASHBOARD_READ, PERMISSIONS.DASHBOARD_GLOBAL)] },
    async (request) => {
      const user = request.authUser!;
      const todayStr = toWibDateString(new Date());
      const todaySql = parseSqlDate(todayStr);
      const weekRange = getWibWeekRange(todayStr);
      const monthRange = getWibMonthRange(todayStr);

      const scopedGangIds =
        user.scope.type === 'GLOBAL' ? undefined : user.scope.gangIds;

      const gangWhere = {
        isArchived: false,
        ...(scopedGangIds ? { id: { in: scopedGangIds } } : {}),
      };

      const playerWhere = {
        ...(scopedGangIds ? { currentGangId: { in: scopedGangIds } } : { currentGangId: { not: null } }),
        ...(user.scope.type === 'SELF' && user.scope.playerId ? { id: user.scope.playerId } : {}),
      };

      const [
        totalGangs,
        totalMembers,
        onlineMembers,
        todaySegments,
        weekSegments,
        monthSegments,
        todayDaily,
        gangsWithStats,
        recentSessions,
        bridgeInstances,
      ] = await Promise.all([
        prisma.gang.count({ where: gangWhere }),
        prisma.player.count({ where: playerWhere }),
        prisma.player.count({ where: { ...playerWhere, isOnline: true } }),
        prisma.sessionDailySegment.aggregate({
          _sum: { durationSec: true },
          where: {
            attendanceDate: todaySql,
            ...(scopedGangIds ? { gangId: { in: scopedGangIds } } : {}),
            ...(user.scope.type === 'SELF' && user.scope.playerId ? { playerId: user.scope.playerId } : {}),
          },
        }),
        prisma.sessionDailySegment.aggregate({
          _sum: { durationSec: true },
          where: {
            attendanceDate: { gte: parseSqlDate(weekRange.startDate), lte: parseSqlDate(weekRange.endDate) },
            ...(scopedGangIds ? { gangId: { in: scopedGangIds } } : {}),
            ...(user.scope.type === 'SELF' && user.scope.playerId ? { playerId: user.scope.playerId } : {}),
          },
        }),
        prisma.sessionDailySegment.aggregate({
          _sum: { durationSec: true },
          where: {
            attendanceDate: { gte: parseSqlDate(monthRange.startDate), lte: parseSqlDate(monthRange.endDate) },
            ...(scopedGangIds ? { gangId: { in: scopedGangIds } } : {}),
            ...(user.scope.type === 'SELF' && user.scope.playerId ? { playerId: user.scope.playerId } : {}),
          },
        }),
        prisma.attendanceDaily.findMany({
          where: {
            attendanceDate: todaySql,
            ...(scopedGangIds ? { gangId: { in: scopedGangIds } } : {}),
            ...(user.scope.type === 'SELF' && user.scope.playerId ? { playerId: user.scope.playerId } : {}),
          },
        }),
        prisma.gang.findMany({
          where: gangWhere,
          include: {
            _count: { select: { currentMembers: true } },
            currentMembers: { where: { isOnline: true }, select: { id: true } },
            sessionDailySegments: {
              where: {
                attendanceDate: { gte: parseSqlDate(weekRange.startDate), lte: parseSqlDate(weekRange.endDate) },
              },
              select: { durationSec: true },
            },
          },
        }),
        prisma.session.findMany({
          where: {
            ...(scopedGangIds ? { gangId: { in: scopedGangIds } } : {}),
            ...(user.scope.type === 'SELF' && user.scope.playerId ? { playerId: user.scope.playerId } : {}),
          },
          include: {
            player: { select: { id: true, citizenId: true, characterName: true } },
            gang: { select: { id: true, label: true, gangKey: true } },
          },
          orderBy: { updatedAt: 'desc' },
          take: 12,
        }),
        prisma.bridgeInstance.findMany({
          include: { server: { select: { id: true, serverSlug: true, name: true } } },
        }),
      ]);

      // Add only the small live delta since last heartbeat (segments already updated on each heartbeat)
      const activeSessions = await prisma.session.findMany({
        where: {
          status: 'ACTIVE',
          ...(scopedGangIds ? { gangId: { in: scopedGangIds } } : {}),
          ...(user.scope.type === 'SELF' && user.scope.playerId ? { playerId: user.scope.playerId } : {}),
        },
        select: { lastHeartbeatAt: true },
      });
      const nowMs = Date.now();
      const liveExtraSec = activeSessions.reduce((acc, s) => {
        const endMs = Math.min(nowMs, s.lastHeartbeatAt.getTime() + 90_000);
        return acc + Math.max(0, Math.floor((endMs - s.lastHeartbeatAt.getTime()) / 1000));
      }, 0);

      const presentToday = todayDaily.filter((d) => d.status === 'PRESENT').length;
      const exemptToday = todayDaily.filter((d) => d.status === 'EXEMPT').length;
      const attendanceRate = calculateAttendanceRate(
        presentToday,
        Math.max(totalMembers, todayDaily.length),
        exemptToday
      );

      const gangRankings = gangsWithStats
        .map((g) => ({
          id: g.id,
          gangKey: g.gangKey,
          label: g.label,
          monitoringEnabled: g.monitoringEnabled,
          memberCount: g._count.currentMembers,
          onlineCount: g.currentMembers.length,
          weeklyPlaytimeSec: g.sessionDailySegments.reduce((s, x) => s + x.durationSec, 0),
        }))
        .sort((a, b) => b.weeklyPlaytimeSec - a.weeklyPlaytimeSec);

      return ok({
        todayWib: todayStr,
        kpis: {
          totalGangs,
          totalMembers,
          onlineMembers,
          offlineMembers: Math.max(0, totalMembers - onlineMembers),
          totalPlaytimeTodaySec: (todaySegments._sum.durationSec ?? 0) + liveExtraSec,
          totalPlaytimeWeekSec: (weekSegments._sum.durationSec ?? 0) + liveExtraSec,
          totalPlaytimeMonthSec: (monthSegments._sum.durationSec ?? 0) + liveExtraSec,
          attendanceRate,
        },
        mostActiveGang: gangRankings[0] ?? null,
        leastActiveGang: gangRankings.length > 1 ? gangRankings[gangRankings.length - 1] : null,
        gangHealthMatrix: gangRankings,
        recentActivities: recentSessions.map((s) => ({
          id: s.id,
          playerId: s.player.id,
          characterName: s.player.characterName,
          citizenId: s.player.citizenId,
          gangId: s.gang.id,
          gangLabel: s.gang.label,
          gradeName: s.gradeName,
          status: s.status,
          loginAt: s.loginAt,
          logoutAt: s.logoutAt,
          durationSec: s.durationSec,
        })),
        bridges: bridgeInstances.map((b) => ({
          serverId: b.server.id,
          serverSlug: b.server.serverSlug,
          serverName: b.server.name,
          status: b.status,
          bridgeVersion: b.bridgeVersion,
          onlinePlayerCount: b.onlinePlayerCount,
          queueDepth: b.queueDepth,
          lastHeartbeatAt: b.lastHeartbeatAt,
        })),
      });
    }
  );

  app.get(
    '/dashboard/analytics',
    { preHandler: [requireAnyPermission(PERMISSIONS.ANALYTICS_READ, PERMISSIONS.DASHBOARD_READ)] },
    async (request) => {
      const user = request.authUser!;
      const q = request.query as {
        startDate?: string;
        endDate?: string;
        gangId?: string;
        playerId?: string;
        period?: 'daily' | 'weekly' | 'monthly';
      };

      const todayStr = toWibDateString(new Date());
      const endDate = q.endDate && /^\d{4}-\d{2}-\d{2}$/.test(q.endDate) ? q.endDate : todayStr;
      const startDate =
        q.startDate && /^\d{4}-\d{2}-\d{2}$/.test(q.startDate)
          ? q.startDate
          : addCalendarDays(endDate, -13);

      const scopedGangIds =
        user.scope.type === 'GLOBAL'
          ? q.gangId
            ? [q.gangId]
            : undefined
          : q.gangId && user.scope.gangIds.includes(q.gangId)
            ? [q.gangId]
            : user.scope.gangIds;

      const playerIdFilter =
        user.scope.type === 'SELF' ? (user.scope.playerId ?? '__none__') : q.playerId;

      const startSql = parseSqlDate(startDate);
      const endSql = parseSqlDate(endDate);
      const dates = enumerateDateRange(startDate, endDate);

      const [segments, dailyRows, gangs] = await Promise.all([
        prisma.sessionDailySegment.findMany({
          where: {
            attendanceDate: { gte: startSql, lte: endSql },
            ...(scopedGangIds ? { gangId: { in: scopedGangIds } } : {}),
            ...(playerIdFilter ? { playerId: playerIdFilter } : {}),
          },
          select: { attendanceDate: true, gangId: true, playerId: true, durationSec: true },
        }),
        prisma.attendanceDaily.findMany({
          where: {
            attendanceDate: { gte: startSql, lte: endSql },
            ...(scopedGangIds ? { gangId: { in: scopedGangIds } } : {}),
            ...(playerIdFilter ? { playerId: playerIdFilter } : {}),
          },
          select: { attendanceDate: true, status: true, gangId: true, totalPlaytimeSec: true },
        }),
        prisma.gang.findMany({
          where: {
            isArchived: false,
            ...(scopedGangIds ? { id: { in: scopedGangIds } } : {}),
          },
          select: { id: true, label: true, gangKey: true, colorHex: true },
        }),
      ]);

      const dailySeries = dates.map((d) => {
        const daySegs = segments.filter((s) => formatSqlDate(s.attendanceDate) === d);
        const dayAtt = dailyRows.filter((a) => formatSqlDate(a.attendanceDate) === d);
        const uniquePlayers = new Set(daySegs.map((s) => s.playerId)).size;
        const totalSec = daySegs.reduce((sum, s) => sum + s.durationSec, 0);
        const present = dayAtt.filter((a) => a.status === 'PRESENT').length;
        const exempt = dayAtt.filter((a) => a.status === 'EXEMPT').length;
        const rate = dayAtt.length > 0 ? calculateAttendanceRate(present, dayAtt.length, exempt) : 0;

        return {
          date: d,
          totalPlaytimeHours: Math.round((totalSec / 3600) * 100) / 100,
          totalPlaytimeSec: totalSec,
          uniqueActiveMembers: uniquePlayers,
          attendanceRate: rate,
          presentCount: present,
          absentCount: dayAtt.filter((a) => a.status === 'ABSENT' || a.status === 'PARTIAL').length,
          exemptCount: exempt,
        };
      });

      const gangComparison = gangs
        .map((g) => {
          const gSegs = segments.filter((s) => s.gangId === g.id);
          const gAtt = dailyRows.filter((a) => a.gangId === g.id);
          const totalSec = gSegs.reduce((sum, s) => sum + s.durationSec, 0);
          const present = gAtt.filter((a) => a.status === 'PRESENT').length;
          const exempt = gAtt.filter((a) => a.status === 'EXEMPT').length;
          return {
            gangId: g.id,
            gangKey: g.gangKey,
            label: g.label,
            colorHex: g.colorHex ?? '#3B82F6',
            totalPlaytimeHours: Math.round((totalSec / 3600) * 100) / 100,
            totalPlaytimeSec: totalSec,
            attendanceRate: gAtt.length > 0 ? calculateAttendanceRate(present, gAtt.length, exempt) : 0,
            activeMemberCount: new Set(gSegs.map((s) => s.playerId)).size,
          };
        })
        .sort((a, b) => b.totalPlaytimeSec - a.totalPlaytimeSec);

      const statusDistribution = {
        PRESENT: dailyRows.filter((r) => r.status === 'PRESENT').length,
        PARTIAL: dailyRows.filter((r) => r.status === 'PARTIAL').length,
        ABSENT: dailyRows.filter((r) => r.status === 'ABSENT').length,
        EXEMPT: dailyRows.filter((r) => r.status === 'EXEMPT').length,
      };

      return ok({
        range: { startDate, endDate },
        dailySeries,
        gangComparison,
        statusDistribution,
      });
    }
  );

  // Server-Sent Events for live updates
  app.get(
    '/dashboard/live',
    { preHandler: [requireAnyPermission(PERMISSIONS.DASHBOARD_READ, PERMISSIONS.DASHBOARD_GLOBAL)] },
    async (request, reply) => {
      const user = request.authUser!;
      reply.raw.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });

      reply.raw.write(`event: connected\ndata: ${JSON.stringify({ ok: true, at: new Date().toISOString() })}\n\n`);

      const unsub = sseBus.subscribe((msg) => {
        if (user.scope.type !== 'GLOBAL' && msg.gangId && !user.scope.gangIds.includes(msg.gangId)) {
          return;
        }
        reply.raw.write(`event: ${msg.event}\ndata: ${JSON.stringify(msg)}\n\n`);
      });

      const keepAlive = setInterval(() => {
        reply.raw.write(`: ping ${Date.now()}\n\n`);
      }, 25_000);

      request.raw.on('close', () => {
        clearInterval(keepAlive);
        unsub();
      });

      return reply;
    }
  );
}
