// apps/api/src/modules/public/public.routes.ts
// Strictly read-only, unauthenticated public playtime board for all players (ZERO sensitive PII exposed)

import type { FastifyInstance } from 'fastify';
import { prisma } from '@gas/db';
import {
  getWibMonthRange,
  getWibWeekRange,
  parseSqlDate,
  toWibDateString,
} from '@gas/shared';
import { ok } from '../../lib/errors.js';

export async function publicRoutes(app: FastifyInstance) {
  app.get('/public/playtime', async (request) => {
    const q = request.query as {
      gangKey?: string;
      search?: string;
      online?: string;
      sort?: 'total' | 'week' | 'today' | 'name';
    };

    const todayWib = toWibDateString(new Date());
    const todaySql = parseSqlDate(todayWib);
    const week = getWibWeekRange(todayWib);
    const weekStart = parseSqlDate(week.startDate);
    const weekEnd = parseSqlDate(week.endDate);
    const month = getWibMonthRange(todayWib);
    const monthStart = parseSqlDate(month.startDate);
    const monthEnd = parseSqlDate(month.endDate);

    const [gangs, memberships, segments] = await Promise.all([
      prisma.gang.findMany({
        where: { isArchived: false, monitoringEnabled: true },
        select: {
          id: true,
          gangKey: true,
          label: true,
          colorHex: true,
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
          attendanceDate: true,
          durationSec: true,
        },
      }),
    ]);

    const gangMap = new Map(gangs.map((g) => [g.id, g]));

    const playerAgg = new Map<
      string,
      { todaySec: number; weekSec: number; monthSec: number; totalSec: number }
    >();
    const gangAgg = new Map<
      string,
      { todaySec: number; weekSec: number; totalSec: number }
    >();

    for (const seg of segments) {
      const key = `${seg.gangId}:${seg.playerId}`;
      let pb = playerAgg.get(key);
      if (!pb) {
        pb = { todaySec: 0, weekSec: 0, monthSec: 0, totalSec: 0 };
        playerAgg.set(key, pb);
      }

      let gb = gangAgg.get(seg.gangId);
      if (!gb) {
        gb = { todaySec: 0, weekSec: 0, totalSec: 0 };
        gangAgg.set(seg.gangId, gb);
      }

      pb.totalSec += seg.durationSec;
      gb.totalSec += seg.durationSec;

      if (seg.attendanceDate.getTime() === todaySql.getTime()) {
        pb.todaySec += seg.durationSec;
        gb.todaySec += seg.durationSec;
      }
      if (seg.attendanceDate >= weekStart && seg.attendanceDate <= weekEnd) {
        pb.weekSec += seg.durationSec;
        gb.weekSec += seg.durationSec;
      }
      if (seg.attendanceDate >= monthStart && seg.attendanceDate <= monthEnd) {
        pb.monthSec += seg.durationSec;
      }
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

    const gangSummaries = gangs
      .map((g) => {
        const counts = memberCountByGang.get(g.id) ?? { total: 0, online: 0 };
        const stats = gangAgg.get(g.id) ?? { todaySec: 0, weekSec: 0, totalSec: 0 };
        return {
          id: g.id,
          gangKey: g.gangKey,
          label: g.label,
          colorHex: g.colorHex,
          memberCount: counts.total,
          onlineCount: counts.online,
          todayPlaytimeSec: stats.todaySec,
          weeklyPlaytimeSec: stats.weekSec,
          totalPlaytimeSec: stats.totalSec,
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
    const totalPlaytimeAllSec = gangSummaries.reduce((s, g) => s + g.totalPlaytimeSec, 0);

    return ok({
      todayWib,
      weekRange: week,
      updatedAt: new Date().toISOString(),
      summary: {
        totalGangs: gangSummaries.length,
        totalMembers,
        onlineMembers,
        totalPlaytimeTodaySec,
        totalPlaytimeWeekSec,
        totalPlaytimeAllSec,
      },
      gangs: gangSummaries,
      players,
    });
  });
}
