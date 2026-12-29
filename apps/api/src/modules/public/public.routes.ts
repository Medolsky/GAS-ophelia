// apps/api/src/modules/public/public.routes.ts
// Strictly read-only, unauthenticated public playtime board for all players (ZERO sensitive PII exposed)

import type { FastifyInstance } from 'fastify';
import { prisma } from '@gas/db';
import {
  DEFAULT_MONTHLY_GANG_TARGET_HOURS,
  DISCORD_ROSTER_SCHEDULE_HOURS_WIB,
  formatAttendanceWindowLabel,
  getNextDiscordRosterSlotWib,
  getWibMonthRange,
  getWibWeekRange,
  isWithinAttendanceWindowWib,
  toWibDateString,
} from '@gas/shared';
import { ok } from '../../lib/errors.js';
import { resolveAttendanceWindowConfig } from '../attendance/attendance.engine.js';
import {
  calcSegmentOverlapSec,
  getPlaytimeResetState,
  resolvePlaytimeCutoffs,
  type ActiveResetsSummary,
  type PlaytimeCutoffs,
} from '../playtime/playtime-reset.service.js';

export async function publicRoutes(app: FastifyInstance) {
  app.get('/public/playtime', async (request) => {
    const q = request.query as {
      gangKey?: string;
      search?: string;
      online?: string;
      sort?: 'total' | 'month' | 'week' | 'today' | 'name';
    };

    const now = new Date();
    const todayWib = toWibDateString(now);
    const week = getWibWeekRange(todayWib);
    const month = getWibMonthRange(todayWib);

    const [gangs, memberships, segments, resetState, defaultRules, winCfg] = await Promise.all([
      prisma.gang.findMany({
        where: { isArchived: false, monitoringEnabled: true },
        select: {
          id: true,
          serverId: true,
          gangKey: true,
          label: true,
          colorHex: true,
          attendanceRule: { select: { monthlyTargetMinutes: true } },
        },
        orderBy: { label: 'asc' },
      }),
      prisma.gangMembership.findMany({
        where: {
          isCurrent: true,
          gang: { isArchived: false, monitoringEnabled: true },
        },
        select: {
          gangId: true,
          gradeName: true,
          gradeLevel: true,
          player: {
            select: {
              id: true,
              characterName: true,
              isOnline: true,
              lastSeenAt: true,
            },
          },
        },
      }),
      prisma.sessionDailySegment.findMany({
        where: {
          gang: { isArchived: false, monitoringEnabled: true },
        },
        select: {
          playerId: true,
          gangId: true,
          segmentStartAt: true,
          segmentEndAt: true,
          durationSec: true,
        },
      }),
      getPlaytimeResetState(),
      prisma.attendanceRule.findMany({
        where: { scopeKey: 'DEFAULT' },
        select: { serverId: true, monthlyTargetMinutes: true },
      }),
      resolveAttendanceWindowConfig(),
    ]);

    const defaultMonthlyMinByServer = new Map(
      defaultRules.map((r) => [r.serverId, r.monthlyTargetMinutes])
    );

    const gangMap = new Map(gangs.map((g) => [g.id, g]));
    const cutoffsByGang = new Map<string, PlaytimeCutoffs>();
    const getCutoffs = (gangId: string) => {
      let c = cutoffsByGang.get(gangId);
      if (!c) {
        c = resolvePlaytimeCutoffs(resetState, todayWib, gangId);
        cutoffsByGang.set(gangId, c);
      }
      return c;
    };

    const playerAgg = new Map<
      string,
      { todaySec: number; weekSec: number; monthSec: number; totalSec: number }
    >();
    const gangAgg = new Map<
      string,
      { todaySec: number; weekSec: number; monthSec: number; totalSec: number }
    >();

    for (const seg of segments) {
      const cutoffs = getCutoffs(seg.gangId);
      const todayAdd = calcSegmentOverlapSec(seg, cutoffs.todayStartUtc, cutoffs.todayEndUtc);
      const weekAdd = calcSegmentOverlapSec(seg, cutoffs.weekStartUtc, cutoffs.weekEndUtc);
      const monthAdd = calcSegmentOverlapSec(seg, cutoffs.monthStartUtc, cutoffs.monthEndUtc);
      const totalAdd = calcSegmentOverlapSec(seg, cutoffs.allTimeStartUtc, null);

      if (todayAdd === 0 && weekAdd === 0 && monthAdd === 0 && totalAdd === 0) {
        continue;
      }

      const key = `${seg.gangId}:${seg.playerId}`;
      let pb = playerAgg.get(key);
      if (!pb) {
        pb = { todaySec: 0, weekSec: 0, monthSec: 0, totalSec: 0 };
        playerAgg.set(key, pb);
      }

      let gb = gangAgg.get(seg.gangId);
      if (!gb) {
        gb = { todaySec: 0, weekSec: 0, monthSec: 0, totalSec: 0 };
        gangAgg.set(seg.gangId, gb);
      }

      pb.todaySec += todayAdd;
      pb.weekSec += weekAdd;
      pb.monthSec += monthAdd;
      pb.totalSec += totalAdd;

      gb.todaySec += todayAdd;
      gb.weekSec += weekAdd;
      gb.monthSec += monthAdd;
      gb.totalSec += totalAdd;
    }

    const memberCountByGang = new Map<string, { total: number; online: number }>();
    for (const m of memberships) {
      let c = memberCountByGang.get(m.gangId);
      if (!c) {
        c = { total: 0, online: 0 };
        memberCountByGang.set(m.gangId, c);
      }
      c.total += 1;
      if (m.player.isOnline) c.online += 1;
    }

    const byGangResets: Record<string, ActiveResetsSummary> = {};
    const gangSummaries = gangs
      .map((g) => {
        const counts = memberCountByGang.get(g.id) ?? { total: 0, online: 0 };
        const stats = gangAgg.get(g.id) ?? { todaySec: 0, weekSec: 0, monthSec: 0, totalSec: 0 };
        const gangCutoffs = getCutoffs(g.id);
        byGangResets[g.gangKey] = gangCutoffs.activeResets;
        const targetMin =
          g.attendanceRule?.monthlyTargetMinutes ??
          defaultMonthlyMinByServer.get(g.serverId) ??
          DEFAULT_MONTHLY_GANG_TARGET_HOURS * 60;
        const monthlyTargetSec = Math.max(3600, targetMin * 60);
        const monthlyTargetHours = Math.round((monthlyTargetSec / 3600) * 10) / 10;
        const monthlyProgressPct = Math.min(
          999,
          Math.round((stats.monthSec / monthlyTargetSec) * 1000) / 10
        );
        return {
          id: g.id,
          gangKey: g.gangKey,
          label: g.label,
          colorHex: g.colorHex,
          memberCount: counts.total,
          onlineCount: counts.online,
          todayPlaytimeSec: stats.todaySec,
          weeklyPlaytimeSec: stats.weekSec,
          monthlyPlaytimeSec: stats.monthSec,
          monthlyTargetHours,
          monthlyTargetSec,
          monthlyProgressPct,
          totalPlaytimeSec: stats.totalSec,
          activeResets: gangCutoffs.activeResets,
        };
      })
      .sort((a, b) => {
        if (b.totalPlaytimeSec !== a.totalPlaytimeSec) return b.totalPlaytimeSec - a.totalPlaytimeSec;
        if (b.memberCount !== a.memberCount) return b.memberCount - a.memberCount;
        return a.label.localeCompare(b.label);
      });

    const filterGangKey = q.gangKey?.trim().toLowerCase() || '';
    const searchLower = q.search?.trim().toLowerCase() || '';
    const onlineOnly = q.online === 'true';
    const offlineOnly = q.online === 'false';
    const sortBy = q.sort ?? 'total';

    const players = memberships
      .map((m) => {
        const g = gangMap.get(m.gangId);
        if (!g) return null;
        const stats = playerAgg.get(`${m.gangId}:${m.player.id}`) ?? {
          todaySec: 0,
          weekSec: 0,
          monthSec: 0,
          totalSec: 0,
        };
        return {
          id: m.player.id,
          characterName: m.player.characterName,
          gangKey: g.gangKey,
          gangLabel: g.label,
          gangColorHex: g.colorHex,
          gradeName: m.gradeName,
          isOnline: m.player.isOnline,
          todayPlaytimeSec: stats.todaySec,
          weeklyPlaytimeSec: stats.weekSec,
          monthlyPlaytimeSec: stats.monthSec,
          totalPlaytimeSec: stats.totalSec,
          lastSeenAt: m.player.lastSeenAt.toISOString(),
        };
      })
      .filter((item): item is NonNullable<typeof item> => {
        if (!item) return false;
        if (filterGangKey && item.gangKey !== filterGangKey) return false;
        if (onlineOnly && !item.isOnline) return false;
        if (offlineOnly && item.isOnline) return false;
        if (
          searchLower &&
          !item.characterName.toLowerCase().includes(searchLower) &&
          !item.gangLabel.toLowerCase().includes(searchLower)
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (sortBy === 'name') return a.characterName.localeCompare(b.characterName);
        if (sortBy === 'today') {
          if (b.todayPlaytimeSec !== a.todayPlaytimeSec) return b.todayPlaytimeSec - a.todayPlaytimeSec;
        } else if (sortBy === 'week') {
          if (b.weeklyPlaytimeSec !== a.weeklyPlaytimeSec) return b.weeklyPlaytimeSec - a.weeklyPlaytimeSec;
        } else if (sortBy === 'month') {
          if (b.monthlyPlaytimeSec !== a.monthlyPlaytimeSec) return b.monthlyPlaytimeSec - a.monthlyPlaytimeSec;
        } else {
          if (b.totalPlaytimeSec !== a.totalPlaytimeSec) return b.totalPlaytimeSec - a.totalPlaytimeSec;
        }
        if (a.isOnline !== b.isOnline) return a.isOnline ? -1 : 1;
        return a.characterName.localeCompare(b.characterName);
      });

    const totalMembers = memberships.length;
    const onlineMembers = memberships.filter((m) => m.player.isOnline).length;
    const totalPlaytimeTodaySec = gangSummaries.reduce((s, g) => s + g.todayPlaytimeSec, 0);
    const totalPlaytimeWeekSec = gangSummaries.reduce((s, g) => s + g.weeklyPlaytimeSec, 0);
    const totalPlaytimeMonthSec = gangSummaries.reduce((s, g) => s + g.monthlyPlaytimeSec, 0);
    const totalPlaytimeAllSec = gangSummaries.reduce((s, g) => s + g.totalPlaytimeSec, 0);
    const avgMonthlyPlaytimePerGangSec =
      gangSummaries.length > 0 ? Math.floor(totalPlaytimeMonthSec / gangSummaries.length) : 0;
    const globalCutoffs = resolvePlaytimeCutoffs(resetState, todayWib, null);
    const nextDiscordSlot = getNextDiscordRosterSlotWib(now);

    return ok({
      todayWib,
      weekRange: week,
      monthRange: month,
      updatedAt: now.toISOString(),
      attendanceWindow: {
        startHour: winCfg.startHour,
        endHour: winCfg.endHour,
        label: formatAttendanceWindowLabel(winCfg.startHour, winCfg.endHour),
        isActiveNow: isWithinAttendanceWindowWib(now, winCfg.startHour, winCfg.endHour),
      },
      discordSchedule: {
        intervalHours: 3,
        hoursWib: [...DISCORD_ROSTER_SCHEDULE_HOURS_WIB],
        nextSlot: nextDiscordSlot,
      },
      resetInfo: {
        global: globalCutoffs.activeResets,
        byGangKey: byGangResets,
        recentResets: resetState.history.slice(0, 5).map((h) => ({
          id: h.id,
          period: h.period,
          gangKey: h.gangKey,
          gangLabel: h.gangLabel,
          resetAt: h.resetAt,
          reason: h.reason,
        })),
      },
      summary: {
        totalGangs: gangSummaries.length,
        totalMembers,
        onlineMembers,
        totalPlaytimeTodaySec,
        totalPlaytimeWeekSec,
        totalPlaytimeMonthSec,
        avgMonthlyPlaytimePerGangSec,
        monthlyTargetHoursPerGang: DEFAULT_MONTHLY_GANG_TARGET_HOURS,
        totalPlaytimeAllSec,
      },
      gangs: gangSummaries,
      players,
    });
  });
}
