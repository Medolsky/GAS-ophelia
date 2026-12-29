// apps/api/src/jobs/scheduler.ts
// Timezone-aware (WIB) background scheduler:
// - 60s stale session & bridge health sweeps
// - Exact 3-hour Discord Gang Roster Board updates at 00, 03, 06, 09, 12, 15, 18, 21 WIB
// - Daily/Weekly/Monthly attendance rollups after the 19:00–02:00 WIB attendance window closes (02:05+ WIB)

import { unlinkSync, existsSync } from 'node:fs';
import { prisma } from '@gas/db';
import {
  addCalendarDays,
  formatDuration,
  getIsoWeekday,
  isDiscordRosterScheduleHourWib,
  toWibDateString,
  WIB_OFFSET_MS,
} from '@gas/shared';
import {
  computeInactivityList,
  recomputeAttendanceForTouchedDates,
  recomputeDailyAttendanceForGang,
  recomputePeriodRollups,
  syncLegacyDefaultTargets,
  syncSessionDailySegments,
} from '../modules/attendance/attendance.engine.js';
import {
  dispatchDiscordNotification,
  flushLoginLogoutDigests,
} from '../modules/discord/notification.service.js';
import { enqueueAllGangRosterBoards } from '../modules/discord/gang-board.service.js';
import { sseBus } from '../lib/sse-bus.js';

const completedScheduleKeys = new Set<string>();
let intervals: NodeJS.Timeout[] = [];

async function sweepStaleSessions() {
  const servers = await prisma.server.findMany({ where: { status: 'ACTIVE' } });
  const now = Date.now();

  for (const server of servers) {
    const timeoutMs = (server.heartbeatIntervalSec * 3 + 30) * 1000;
    const cutoff = new Date(now - timeoutMs);

    const stale = await prisma.session.findMany({
      where: {
        serverId: server.id,
        status: 'ACTIVE',
        lastHeartbeatAt: { lt: cutoff },
      },
    });

    for (const sess of stale) {
      const durationSec = Math.max(
        0,
        Math.floor((sess.lastHeartbeatAt.getTime() - sess.loginAt.getTime()) / 1000)
      );

      let touchedDates: string[] = [];
      await prisma.$transaction(async (tx) => {
        const updated = await tx.session.update({
          where: { id: sess.id },
          data: {
            status: 'INTERRUPTED',
            activeKey: null,
            logoutAt: sess.lastHeartbeatAt,
            durationSec,
            closeReason: 'HEARTBEAT_TIMEOUT',
          },
        });
        await tx.player.update({
          where: { id: sess.playerId },
          data: { isOnline: false },
        });
        touchedDates = await syncSessionDailySegments(tx, updated);
      });

      await recomputeAttendanceForTouchedDates(sess.serverId, sess.gangId, touchedDates);
    }
  }
}

async function checkBridgeHealth() {
  const instances = await prisma.bridgeInstance.findMany({
    include: { server: true },
  });
  const now = Date.now();

  for (const inst of instances) {
    if (!inst.lastHeartbeatAt) continue;
    const thresholdMs = inst.server.heartbeatIntervalSec * 3 * 1000;
    const isStale = now - inst.lastHeartbeatAt.getTime() > thresholdMs;

    if (isStale && inst.status !== 'OFFLINE') {
      await prisma.bridgeInstance.update({
        where: { id: inst.id },
        data: { status: 'OFFLINE' },
      });
      sseBus.publish({
        event: 'bridge.status',
        serverId: inst.serverId,
        timestamp: new Date().toISOString(),
        payload: { serverSlug: inst.server.serverSlug, status: 'OFFLINE' },
      });
      await dispatchDiscordNotification({
        serverId: inst.serverId,
        category: 'BRIDGE_OFFLINE',
        title: `Bridge Offline — ${inst.server.name}`,
        payload: {
          serverName: inst.server.name,
          serverSlug: inst.server.serverSlug,
          lastHeartbeatAt: inst.lastHeartbeatAt.toISOString(),
        },
      });
    }
  }
}

async function checkScheduledWibJobs() {
  const nowUtc = new Date();
  const wib = new Date(nowUtc.getTime() + WIB_OFFSET_MS);
  const todayStr = toWibDateString(nowUtc);
  const hh = wib.getUTCHours();
  const mm = wib.getUTCMinutes();
  const dd = wib.getUTCDate();
  const weekday = getIsoWeekday(todayStr); // 1 = Monday

  // Per-gang Discord Roster Board update every 3 hours WIB: 00:00, 03:00, 06:00, 09:00, 12:00, 15:00, 18:00, 21:00
  if (isDiscordRosterScheduleHourWib(hh) && mm >= 0 && mm <= 4) {
    const slotLabel = `${String(hh).padStart(2, '0')}:00`;
    const key = `roster-3h:${todayStr}:${slotLabel}`;
    if (!completedScheduleKeys.has(key)) {
      completedScheduleKeys.add(key);
      await enqueueAllGangRosterBoards({
        updateInPlace: true,
        category: 'DAILY_REPORT',
        periodLabel: `Update Terjadwal (${slotLabel} WIB)`,
      });
    }
  }

  // Daily rollup & report at 02:05 WIB (right after the 19:00–02:00 WIB attendance shift closes)
  if (hh === 2 && mm >= 5 && mm <= 10) {
    const yesterday = addCalendarDays(todayStr, -1);
    const key = `daily:${yesterday}`;
    if (!completedScheduleKeys.has(key)) {
      completedScheduleKeys.add(key);
      const servers = await prisma.server.findMany({ where: { status: 'ACTIVE' } });
      for (const srv of servers) {
        const gangs = await prisma.gang.findMany({ where: { serverId: srv.id, isArchived: false } });
        for (const g of gangs) {
          await recomputeDailyAttendanceForGang(srv.id, g.id, yesterday);
        }
        const summaryRows = await prisma.attendanceSummary.findMany({
          where: { serverId: srv.id, periodType: 'DAILY' },
          orderBy: { periodStart: 'desc' },
          take: gangs.length,
          include: { gang: true },
        });
        await dispatchDiscordNotification({
          serverId: srv.id,
          category: 'DAILY_REPORT',
          title: `Laporan Absensi Harian (${yesterday} · 19:00–02:00 WIB)`,
          payload: {
            period: `${yesterday} (19:00–02:00 WIB)`,
            gangs: summaryRows.map((s) => ({
              gangLabel: s.gang?.label ?? 'Global',
              present: s.presentMembers,
              total: s.registeredMembers,
              playtime: formatDuration(Number(s.totalPlaytimeSec)),
              rate: `${s.attendanceRate}%`,
            })),
          },
        });
        const inactive = await computeInactivityList({ serverId: srv.id });
        const criticals = inactive.filter((i) => i.tier === 'INACTIVE' || i.tier === 'CRITICAL');
        if (criticals.length > 0) {
          await dispatchDiscordNotification({
            serverId: srv.id,
            category: 'INACTIVE_ALERT',
            title: `Peringatan Anggota Tidak Aktif (${criticals.length} anggota)`,
            payload: {
              count: criticals.length,
              members: criticals.slice(0, 15),
            },
          });
        }
      }
    }
  }

  // Weekly rollup & report Monday 02:15 WIB (after Sunday's 19:00–02:00 WIB shift completes)
  if (weekday === 1 && hh === 2 && mm >= 15 && mm <= 20) {
    const lastWeekAnchor = addCalendarDays(todayStr, -1);
    const key = `weekly:${lastWeekAnchor}`;
    if (!completedScheduleKeys.has(key)) {
      completedScheduleKeys.add(key);
      const servers = await prisma.server.findMany({ where: { status: 'ACTIVE' } });
      for (const srv of servers) {
        await recomputePeriodRollups(srv.id, 'WEEKLY', lastWeekAnchor);
        await dispatchDiscordNotification({
          serverId: srv.id,
          category: 'WEEKLY_REPORT',
          title: `Laporan Mingguan Otomatis (Akhir ${lastWeekAnchor} WIB)`,
          payload: { anchorDate: lastWeekAnchor },
        });
      }
    }
  }

  // Monthly rollup & report Day 1 at 02:30 WIB (after last day's 19:00–02:00 WIB shift completes)
  if (dd === 1 && hh === 2 && mm >= 30 && mm <= 35) {
    const lastMonthAnchor = addCalendarDays(todayStr, -1);
    const key = `monthly:${lastMonthAnchor}`;
    if (!completedScheduleKeys.has(key)) {
      completedScheduleKeys.add(key);
      const servers = await prisma.server.findMany({ where: { status: 'ACTIVE' } });
      for (const srv of servers) {
        await recomputePeriodRollups(srv.id, 'MONTHLY', lastMonthAnchor);
        await dispatchDiscordNotification({
          serverId: srv.id,
          category: 'MONTHLY_REPORT',
          title: `Laporan Bulanan Otomatis (${lastMonthAnchor.slice(0, 7)} WIB)`,
          payload: { month: lastMonthAnchor.slice(0, 7) },
        });
      }
    }
  }

  // Export cleanup at 03:00 WIB
  if (hh === 3 && mm >= 0 && mm <= 5) {
    const key = `cleanup:${todayStr}`;
    if (!completedScheduleKeys.has(key)) {
      completedScheduleKeys.add(key);
      const expired = await prisma.reportJob.findMany({
        where: { expiresAt: { lt: new Date() }, filePath: { not: null } },
      });
      for (const job of expired) {
        if (job.filePath && existsSync(job.filePath)) {
          try {
            unlinkSync(job.filePath);
          } catch {
            // ignore cleanup errors
          }
        }
        await prisma.reportJob.update({
          where: { id: job.id },
          data: { filePath: null },
        });
      }
    }
  }
}

export function startScheduler(log: { error: (obj: unknown, msg?: string) => void; info: (msg: string) => void }) {
  stopScheduler();
  log.info(
    '[GAS Scheduler] Started timers (60s sweep/cron, 3h Discord gang board at 00/03/06/09/12/15/18/21 WIB, attendance window 19:00–02:00 WIB)'
  );

  // Sync legacy default 2400m -> 72000m (1200h) and 19:00-02:00 window metadata non-fatally
  void syncLegacyDefaultTargets().catch(() => {});
  void checkScheduledWibJobs().catch((err) => log.error({ err }, 'initial WIB scheduled check failed'));

  intervals = [
    setInterval(() => {
      sweepStaleSessions().catch((err) => log.error({ err }, 'stale-session sweep failed'));
      checkBridgeHealth().catch((err) => log.error({ err }, 'bridge health sweep failed'));
      checkScheduledWibJobs().catch((err) => log.error({ err }, 'WIB scheduled check failed'));
    }, 60_000),
    setInterval(() => {
      flushLoginLogoutDigests().catch((err) => log.error({ err }, 'digest flush failed'));
    }, 300_000),
  ];
}

export function stopScheduler() {
  for (const timer of intervals) clearInterval(timer);
  intervals = [];
}
