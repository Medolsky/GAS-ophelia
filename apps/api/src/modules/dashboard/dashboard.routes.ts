// apps/api/src/modules/dashboard/dashboard.routes.ts

import type { FastifyInstance } from 'fastify';
import { prisma } from '@gas/db';
import {
  addCalendarDays,
  calculateAttendanceRate,
  DEFAULT_MONTHLY_GANG_TARGET_HOURS,
  enumerateDateRange,
  formatAttendanceWindowLabel,
  formatSqlDate,
  getActiveAttendanceDateWib,
  getWibMonthRange,
  getWibWeekRange,
  isWithinAttendanceWindowWib,
  parseSqlDate,
  PERMISSIONS,
  toWibDateString,
} from '@gas/shared';
import { ok } from '../../lib/errors.js';
import { sseBus } from '../../lib/sse-bus.js';
import { requireAnyPermission } from '../../plugins/auth-context.js';
import { resolveAttendanceWindowConfig } from '../attendance/attendance.engine.js';
import {
  calcSegmentOverlapSec,
  getPlaytimeResetState,
  resolvePlaytimeCutoffs,
  type PlaytimeCutoffs,
} from '../playtime/playtime-reset.service.js';

export async function dashboardRoutes(app: FastifyInstance) {
  app.get(
    '/dashboard/overview',
    { preHandler: [requireAnyPermission(PERMISSIONS.DASHBOARD_READ, PERMISSIONS.DASHBOARD_GLOBAL)] },
    async (request) => {
      const user = request.authUser!;
      const now = new Date();
      const winCfg = await resolveAttendanceWindowConfig();
      const todayStr = toWibDateString(now);
      const attendanceShiftDateStr = getActiveAttendanceDateWib(now, winCfg.startHour, winCfg.endHour);
      const attendanceShiftSql = parseSqlDate(attendanceShiftDateStr);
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
        monthAndWeekSegments,
        todayDaily,
        gangsList,
        recentSessions,
        bridgeInstances,
        resetState,
      ] = await Promise.all([
        prisma.gang.count({ where: gangWhere }),
        prisma.player.count({ where: playerWhere }),
        prisma.player.count({ where: { ...playerWhere, isOnline: true } }),
        prisma.sessionDailySegment.findMany({
          where: {
            attendanceDate: {
              gte: parseSqlDate(
                weekRange.startDate < monthRange.startDate ? weekRange.startDate : monthRange.startDate
              ),
              lte: parseSqlDate(
                weekRange.endDate > monthRange.endDate ? weekRange.endDate : monthRange.endDate
              ),
            },
            ...(scopedGangIds ? { gangId: { in: scopedGangIds } } : {}),
            ...(user.scope.type === 'SELF' && user.scope.playerId ? { playerId: user.scope.playerId } : {}),
          },
          select: {
            gangId: true,
            segmentStartAt: true,
            segmentEndAt: true,
            durationSec: true,
          },
        }),
        prisma.attendanceDaily.findMany({
          where: {
            attendanceDate: attendanceShiftSql,
            ...(scopedGangIds ? { gangId: { in: scopedGangIds } } : {}),
            ...(user.scope.type === 'SELF' && user.scope.playerId ? { playerId: user.scope.playerId } : {}),
          },
        }),
        prisma.gang.findMany({
          where: gangWhere,
          include: {
            attendanceRule: { select: { monthlyTargetMinutes: true } },
            _count: { select: { currentMembers: true } },
            currentMembers: { where: { isOnline: true }, select: { id: true } },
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

      let todayPlaytimeTotal = 0;
      let weekPlaytimeTotal = 0;
      let monthPlaytimeTotal = 0;
      const gangWeeklySec = new Map<string, number>();
      const gangMonthlySec = new Map<string, number>();

      for (const seg of monthAndWeekSegments) {
        const c = getCutoffs(seg.gangId);
        todayPlaytimeTotal += calcSegmentOverlapSec(seg, c.todayStartUtc, c.todayEndUtc);
        const w = calcSegmentOverlapSec(seg, c.weekStartUtc, c.weekEndUtc);
        weekPlaytimeTotal += w;
        if (w > 0) {
          gangWeeklySec.set(seg.gangId, (gangWeeklySec.get(seg.gangId) ?? 0) + w);
        }
        const m = calcSegmentOverlapSec(seg, c.monthStartUtc, c.monthEndUtc);
        monthPlaytimeTotal += m;
        if (m > 0) {
          gangMonthlySec.set(seg.gangId, (gangMonthlySec.get(seg.gangId) ?? 0) + m);
        }
      }

      // Add only the small live delta since last heartbeat (respecting reset cutoffs)
      const activeSessions = await prisma.session.findMany({
        where: {
          status: 'ACTIVE',
          ...(scopedGangIds ? { gangId: { in: scopedGangIds } } : {}),
          ...(user.scope.type === 'SELF' && user.scope.playerId ? { playerId: user.scope.playerId } : {}),
        },
        select: { gangId: true, lastHeartbeatAt: true },
      });
      const nowMs = Date.now();
      let liveTodayExtra = 0;
      let liveWeekExtra = 0;
      let liveMonthExtra = 0;
      for (const s of activeSessions) {
        const c = getCutoffs(s.gangId);
        const hbMs = s.lastHeartbeatAt.getTime();
        const endMs = Math.min(nowMs, hbMs + 90_000);
        const delta = (startMs: number) => Math.max(0, Math.floor((endMs - Math.max(hbMs, startMs)) / 1000));
        liveTodayExtra += delta(c.todayStartUtc.getTime());
        liveWeekExtra += delta(c.weekStartUtc.getTime());
        liveMonthExtra += delta(c.monthStartUtc.getTime());
      }

      const presentToday = todayDaily.filter((d) => d.status === 'PRESENT').length;
      const exemptToday = todayDaily.filter((d) => d.status === 'EXEMPT').length;
      const attendanceRate = calculateAttendanceRate(
        presentToday,
        Math.max(totalMembers, todayDaily.length),
        exemptToday
      );

      const gangRankings = gangsList
        .map((g) => {
          const monthlyPlaytimeSec = gangMonthlySec.get(g.id) ?? 0;
          const targetHours = g.attendanceRule?.monthlyTargetMinutes
            ? Math.round((g.attendanceRule.monthlyTargetMinutes / 60) * 10) / 10
            : DEFAULT_MONTHLY_GANG_TARGET_HOURS;
          return {
            id: g.id,
            gangKey: g.gangKey,
            label: g.label,
            monitoringEnabled: g.monitoringEnabled,
            memberCount: g._count.currentMembers,
            onlineCount: g.currentMembers.length,
            weeklyPlaytimeSec: gangWeeklySec.get(g.id) ?? 0,
            monthlyPlaytimeSec,
            monthlyTargetHours: targetHours,
          };
        })
        .sort((a, b) => b.weeklyPlaytimeSec - a.weeklyPlaytimeSec);

      const totalMonthWithLive = monthPlaytimeTotal + liveMonthExtra;
      const avgMonthlyPlaytimePerGangSec =
        gangsList.length > 0 ? Math.floor(totalMonthWithLive / gangsList.length) : 0;

      return ok({
        todayWib: todayStr,
        attendanceWindow: {
          startHour: winCfg.startHour,
          endHour: winCfg.endHour,
          label: formatAttendanceWindowLabel(winCfg.startHour, winCfg.endHour),
          isActiveNow: isWithinAttendanceWindowWib(now, winCfg.startHour, winCfg.endHour),
        },
        kpis: {
          totalGangs,
          totalMembers,
          onlineMembers,
          offlineMembers: Math.max(0, totalMembers - onlineMembers),
          totalPlaytimeTodaySec: todayPlaytimeTotal + liveTodayExtra,
          totalPlaytimeWeekSec: weekPlaytimeTotal + liveWeekExtra,
          totalPlaytimeMonthSec: totalMonthWithLive,
          avgMonthlyPlaytimePerGangSec,
          monthlyTargetHoursPerGang: DEFAULT_MONTHLY_GANG_TARGET_HOURS,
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
