// apps/api/src/modules/attendance/attendance.engine.ts
// Core Attendance & Playtime Calculation Engine (UTC storage, Asia/Jakarta WIB calendar)

import { prisma, type AttendanceStatus, type Prisma } from '@gas/db';
import {
  addCalendarDays,
  calculateAttendanceRate,
  DEFAULT_ATTENDANCE_WINDOW_END_HOUR,
  DEFAULT_ATTENDANCE_WINDOW_START_HOUR,
  DEFAULT_MONTHLY_GANG_TARGET_HOURS,
  DEFAULT_MONTHLY_GANG_TARGET_MINUTES,
  enumerateDateRange,
  formatSqlDate,
  getAffectedAttendanceDates,
  getAttendanceWindowBoundsUtc,
  getIsoWeekday,
  getWibMonthRange,
  getWibWeekRange,
  parseSqlDate,
  splitSessionByWibDate,
  toWibDateString,
  type InactivityTier,
} from '@gas/shared';
import { calcSegmentOverlapSec } from '../playtime/playtime-reset.service.js';

export interface EffectiveRule {
  minDailyMinutes: number;
  weeklyTargetMinutes: number;
  monthlyTargetMinutes: number;
  requiredDaysPerWeek: number;
  activeWeekdays: number[];
  inactivityWarningDays: number;
  inactivityInactiveDays: number;
  inactivityCriticalDays: number;
  attendanceWindowStartHour: number;
  attendanceWindowEndHour: number;
}

const DEFAULT_RULE: EffectiveRule = {
  minDailyMinutes: 30,
  weeklyTargetMinutes: 600,
  monthlyTargetMinutes: DEFAULT_MONTHLY_GANG_TARGET_MINUTES, // 1200 jam = 72000 menit per gang
  requiredDaysPerWeek: 5,
  activeWeekdays: [1, 2, 3, 4, 5, 6, 7],
  inactivityWarningDays: 3,
  inactivityInactiveDays: 7,
  inactivityCriticalDays: 14,
  attendanceWindowStartHour: DEFAULT_ATTENDANCE_WINDOW_START_HOUR, // 19:00 WIB
  attendanceWindowEndHour: DEFAULT_ATTENDANCE_WINDOW_END_HOUR,     // 02:00 WIB
};

export async function resolveAttendanceWindowConfig(): Promise<{
  startHour: number;
  endHour: number;
}> {
  try {
    const setting = await prisma.systemSetting.findUnique({
      where: { key: 'attendance.defaults' },
    });
    const obj = setting?.valueJson as Record<string, unknown> | undefined;
    const startHour =
      typeof obj?.attendanceWindowStartHour === 'number' &&
      Number.isInteger(obj.attendanceWindowStartHour) &&
      obj.attendanceWindowStartHour >= 0 &&
      obj.attendanceWindowStartHour <= 23
        ? obj.attendanceWindowStartHour
        : DEFAULT_ATTENDANCE_WINDOW_START_HOUR;
    const endHour =
      typeof obj?.attendanceWindowEndHour === 'number' &&
      Number.isInteger(obj.attendanceWindowEndHour) &&
      obj.attendanceWindowEndHour >= 0 &&
      obj.attendanceWindowEndHour <= 23
        ? obj.attendanceWindowEndHour
        : DEFAULT_ATTENDANCE_WINDOW_END_HOUR;
    return { startHour, endHour };
  } catch {
    return {
      startHour: DEFAULT_ATTENDANCE_WINDOW_START_HOUR,
      endHour: DEFAULT_ATTENDANCE_WINDOW_END_HOUR,
    };
  }
}

export async function syncLegacyDefaultTargets() {
  try {
    // Upgrade untouched legacy seeded DEFAULT rule (2400m -> 72000m = 1200 jam/bulan per gang)
    await prisma.attendanceRule.updateMany({
      where: {
        scopeKey: 'DEFAULT',
        monthlyTargetMinutes: 2400,
      },
      data: {
        monthlyTargetMinutes: DEFAULT_MONTHLY_GANG_TARGET_MINUTES,
      },
    });

    const setting = await prisma.systemSetting.findUnique({
      where: { key: 'attendance.defaults' },
    });
    const current = (setting?.valueJson as Record<string, unknown> | undefined) ?? {};
    const needsUpdate =
      !setting ||
      current.monthlyTargetMinutes === 2400 ||
      current.attendanceWindowStartHour === undefined ||
      current.attendanceWindowEndHour === undefined ||
      current.discordRosterScheduleHoursWib === undefined;

    if (needsUpdate) {
      const nextVal = {
        ...current,
        minDailyMinutes: typeof current.minDailyMinutes === 'number' ? current.minDailyMinutes : 30,
        weeklyTargetMinutes:
          typeof current.weeklyTargetMinutes === 'number' ? current.weeklyTargetMinutes : 600,
        monthlyTargetMinutes:
          !current.monthlyTargetMinutes || current.monthlyTargetMinutes === 2400
            ? DEFAULT_MONTHLY_GANG_TARGET_MINUTES
            : current.monthlyTargetMinutes,
        monthlyGangTargetHours:
          typeof current.monthlyGangTargetHours === 'number'
            ? current.monthlyGangTargetHours
            : DEFAULT_MONTHLY_GANG_TARGET_HOURS,
        requiredDaysPerWeek:
          typeof current.requiredDaysPerWeek === 'number' ? current.requiredDaysPerWeek : 5,
        attendanceWindowStartHour:
          typeof current.attendanceWindowStartHour === 'number'
            ? current.attendanceWindowStartHour
            : DEFAULT_ATTENDANCE_WINDOW_START_HOUR,
        attendanceWindowEndHour:
          typeof current.attendanceWindowEndHour === 'number'
            ? current.attendanceWindowEndHour
            : DEFAULT_ATTENDANCE_WINDOW_END_HOUR,
        discordRosterScheduleHoursWib: Array.isArray(current.discordRosterScheduleHoursWib)
          ? current.discordRosterScheduleHoursWib
          : [0, 3, 6, 9, 12, 15, 18, 21],
      };

      await prisma.systemSetting.upsert({
        where: { key: 'attendance.defaults' },
        update: {
          valueJson: nextVal as Prisma.InputJsonValue,
          description:
            'Target absensi default seluruh gang (AVG 1.200 jam/bulan, jam absensi 19:00–02:00 WIB, update Discord setiap 3 jam).',
        },
        create: {
          key: 'attendance.defaults',
          valueJson: nextVal as Prisma.InputJsonValue,
          description:
            'Target absensi default seluruh gang (AVG 1.200 jam/bulan, jam absensi 19:00–02:00 WIB, update Discord setiap 3 jam).',
        },
      });
    }
  } catch {
    // Non-fatal if DB is not reachable yet during startup
  }
}

export async function resolveEffectiveRule(serverId: string, gangId: string): Promise<EffectiveRule> {
  const [gangRule, serverRule, windowCfg] = await Promise.all([
    prisma.attendanceRule.findFirst({ where: { serverId, gangId } }),
    prisma.attendanceRule.findFirst({ where: { serverId, scopeKey: 'DEFAULT' } }),
    resolveAttendanceWindowConfig(),
  ]);

  const src = gangRule ?? serverRule;
  if (!src) {
    return {
      ...DEFAULT_RULE,
      attendanceWindowStartHour: windowCfg.startHour,
      attendanceWindowEndHour: windowCfg.endHour,
    };
  }

  const weekdays = Array.isArray(src.activeWeekdays)
    ? (src.activeWeekdays as number[]).filter((n) => Number.isInteger(n) && n >= 1 && n <= 7)
    : DEFAULT_RULE.activeWeekdays;

  return {
    minDailyMinutes: src.minDailyMinutes,
    weeklyTargetMinutes: src.weeklyTargetMinutes,
    monthlyTargetMinutes: src.monthlyTargetMinutes,
    requiredDaysPerWeek: src.requiredDaysPerWeek,
    activeWeekdays: weekdays.length > 0 ? weekdays : DEFAULT_RULE.activeWeekdays,
    inactivityWarningDays: src.inactivityWarningDays,
    inactivityInactiveDays: src.inactivityInactiveDays,
    inactivityCriticalDays: src.inactivityCriticalDays,
    attendanceWindowStartHour: windowCfg.startHour,
    attendanceWindowEndHour: windowCfg.endHour,
  };
}

/**
 * Splits a finalized or recovered session across Asia/Jakarta calendar midnights
 * and upserts session_daily_segments deterministically.
 */
export async function syncSessionDailySegments(
  tx: Prisma.TransactionClient,
  session: {
    id: string;
    serverId: string;
    playerId: string;
    gangId: string;
    loginAt: Date;
    logoutAt: Date | null;
    lastHeartbeatAt: Date;
    status: string;
  }
): Promise<string[]> {
  await tx.sessionDailySegment.deleteMany({ where: { sessionId: session.id } });

  if (session.status === 'INVALID') {
    return [];
  }

  const endAt = session.logoutAt ?? session.lastHeartbeatAt;
  const segments = splitSessionByWibDate(session.loginAt, endAt);
  const touchedDates: string[] = [];

  for (const seg of segments) {
    touchedDates.push(seg.attendanceDate);
    await tx.sessionDailySegment.create({
      data: {
        sessionId: session.id,
        serverId: session.serverId,
        playerId: session.playerId,
        gangId: session.gangId,
        attendanceDate: parseSqlDate(seg.attendanceDate),
        segmentStartAt: seg.segmentStartAt,
        segmentEndAt: seg.segmentEndAt,
        durationSec: seg.durationSec,
      },
    });
  }

  return touchedDates;
}

/**
 * Deterministically recomputes attendance_daily for one (serverId, gangId, dateStr)
 * strictly within the configured attendance window (default 19:00 WIB – 02:00 WIB next day)
 * from raw session_daily_segments + active gang_memberships + approved exemptions.
 */
export async function recomputeDailyAttendanceForGang(
  serverId: string,
  gangId: string,
  dateStr: string
) {
  const sqlDate = parseSqlDate(dateStr);
  const rule = await resolveEffectiveRule(serverId, gangId);
  const minRequiredSec = rule.minDailyMinutes * 60;
  const windowBounds = getAttendanceWindowBoundsUtc(
    dateStr,
    rule.attendanceWindowStartHour,
    rule.attendanceWindowEndHour
  );

  // Query segments across dateStr (and dateStr + 1 when attendance window crosses midnight, e.g. 19:00–02:00 WIB)
  const candidateDates = windowBounds.crossesMidnight
    ? [sqlDate, parseSqlDate(addCalendarDays(dateStr, 1))]
    : [sqlDate];

  const segments = await prisma.sessionDailySegment.findMany({
    where: {
      serverId,
      gangId,
      attendanceDate: { in: candidateDates },
      session: { status: { not: 'INVALID' } },
    },
  });

  // Active members of this gang during this shift window
  const memberships = await prisma.gangMembership.findMany({
    where: {
      serverId,
      gangId,
      joinedAt: { lt: windowBounds.endUtc },
      OR: [{ leftAt: null }, { leftAt: { gte: windowBounds.startUtc } }],
    },
    select: { playerId: true },
  });

  // Approved exemptions covering this date
  const exemptions = await prisma.attendanceExemption.findMany({
    where: {
      serverId,
      gangId,
      status: 'APPROVED',
      startDate: { lte: sqlDate },
      endDate: { gte: sqlDate },
    },
  });
  const exemptionByPlayer = new Map(exemptions.map((ex) => [ex.playerId, ex.id]));

  const aggByPlayer = new Map<
    string,
    { totalSec: number; sessionIds: Set<string>; firstLogin: Date | null; lastSeen: Date | null }
  >();

  for (const m of memberships) {
    aggByPlayer.set(m.playerId, {
      totalSec: 0,
      sessionIds: new Set(),
      firstLogin: null,
      lastSeen: null,
    });
  }

  for (const seg of segments) {
    const overlapSec = calcSegmentOverlapSec(seg, windowBounds.startUtc, windowBounds.endUtc);
    if (overlapSec <= 0) continue;

    let bucket = aggByPlayer.get(seg.playerId);
    if (!bucket) {
      bucket = { totalSec: 0, sessionIds: new Set(), firstLogin: null, lastSeen: null };
      aggByPlayer.set(seg.playerId, bucket);
    }
    bucket.totalSec += overlapSec;
    bucket.sessionIds.add(seg.sessionId);

    const clippedStart =
      seg.segmentStartAt > windowBounds.startUtc ? seg.segmentStartAt : windowBounds.startUtc;
    const clippedEnd =
      seg.segmentEndAt < windowBounds.endUtc ? seg.segmentEndAt : windowBounds.endUtc;

    if (!bucket.firstLogin || clippedStart < bucket.firstLogin) {
      bucket.firstLogin = clippedStart;
    }
    if (!bucket.lastSeen || clippedEnd > bucket.lastSeen) {
      bucket.lastSeen = clippedEnd;
    }
  }

  let presentCount = 0;
  let absentCount = 0;
  let exemptCount = 0;
  let totalPlaytimeSec = 0;
  let totalSessions = 0;

  for (const [playerId, stats] of aggByPlayer.entries()) {
    const exemptionId = exemptionByPlayer.get(playerId) ?? null;
    let status: AttendanceStatus;
    if (exemptionId) {
      status = 'EXEMPT';
      exemptCount += 1;
    } else if (stats.totalSec >= minRequiredSec) {
      status = 'PRESENT';
      presentCount += 1;
    } else if (stats.totalSec > 0) {
      status = 'PARTIAL';
      absentCount += 1;
    } else {
      status = 'ABSENT';
      absentCount += 1;
    }

    totalPlaytimeSec += stats.totalSec;
    totalSessions += stats.sessionIds.size;

    await prisma.attendanceDaily.upsert({
      where: {
        playerId_gangId_attendanceDate: {
          playerId,
          gangId,
          attendanceDate: sqlDate,
        },
      },
      update: {
        totalPlaytimeSec: stats.totalSec,
        sessionCount: stats.sessionIds.size,
        minRequiredSec,
        status,
        exemptionId,
        firstLoginAt: stats.firstLogin,
        lastSeenAt: stats.lastSeen,
        computedAt: new Date(),
      },
      create: {
        serverId,
        playerId,
        gangId,
        attendanceDate: sqlDate,
        totalPlaytimeSec: stats.totalSec,
        sessionCount: stats.sessionIds.size,
        minRequiredSec,
        status,
        exemptionId,
        firstLoginAt: stats.firstLogin,
        lastSeenAt: stats.lastSeen,
      },
    });
  }

  const registeredMembers = aggByPlayer.size;
  const attendanceRate = calculateAttendanceRate(presentCount, registeredMembers, exemptCount);
  const avgPlaytimeSec = registeredMembers > 0 ? Math.floor(totalPlaytimeSec / registeredMembers) : 0;

  await prisma.attendanceSummary.upsert({
    where: {
      serverId_scopeKey_periodType_periodStart: {
        serverId,
        scopeKey: gangId,
        periodType: 'DAILY',
        periodStart: sqlDate,
      },
    },
    update: {
      periodEnd: sqlDate,
      registeredMembers,
      presentMembers: presentCount,
      absentMembers: absentCount,
      exemptMembers: exemptCount,
      totalPlaytimeSec: BigInt(totalPlaytimeSec),
      avgPlaytimeSec,
      attendanceRate,
      totalSessions,
      metricsJson: { minRequiredSec },
      computedAt: new Date(),
    },
    create: {
      serverId,
      gangId,
      scopeKey: gangId,
      periodType: 'DAILY',
      periodStart: sqlDate,
      periodEnd: sqlDate,
      registeredMembers,
      presentMembers: presentCount,
      absentMembers: absentCount,
      exemptMembers: exemptCount,
      totalPlaytimeSec: BigInt(totalPlaytimeSec),
      avgPlaytimeSec,
      attendanceRate,
      totalSessions,
      metricsJson: { minRequiredSec },
    },
  });
}

export async function recomputeAttendanceRange(
  serverId: string,
  gangId: string,
  startDateStr: string,
  endDateStr: string
) {
  const dates = enumerateDateRange(startDateStr, endDateStr);
  for (const d of dates) {
    await recomputeDailyAttendanceForGang(serverId, gangId, d);
  }
}

/**
 * Expands touched calendar dates to include the previous shift date when an overnight
 * attendance window (19:00–02:00 WIB) is active, then recomputes each unique shift date once.
 */
export async function recomputeAttendanceForTouchedDates(
  serverId: string,
  gangId: string,
  touchedCalendarDates: string[]
) {
  if (touchedCalendarDates.length === 0) return;
  const { startHour, endHour } = await resolveAttendanceWindowConfig();
  const uniqueDates = new Set<string>();
  for (const d of touchedCalendarDates) {
    for (const shiftDate of getAffectedAttendanceDates(d, startHour, endHour)) {
      uniqueDates.add(shiftDate);
    }
  }
  for (const d of uniqueDates) {
    await recomputeDailyAttendanceForGang(serverId, gangId, d);
  }
}

export async function recomputePeriodRollups(
  serverId: string,
  periodType: 'WEEKLY' | 'MONTHLY',
  anchorDateStr: string
) {
  const bounds =
    periodType === 'WEEKLY' ? getWibWeekRange(anchorDateStr) : getWibMonthRange(anchorDateStr);
  const startSql = parseSqlDate(bounds.startDate);
  const endSql = parseSqlDate(bounds.endDate);

  const gangs = await prisma.gang.findMany({
    where: { serverId, isArchived: false },
    select: { id: true },
  });

  let globalRegistered = 0;
  let globalPresent = 0;
  let globalAbsent = 0;
  let globalExempt = 0;
  let globalPlaytime = 0;
  let globalSessions = 0;

  for (const g of gangs) {
    const rows = await prisma.attendanceDaily.findMany({
      where: {
        serverId,
        gangId: g.id,
        attendanceDate: { gte: startSql, lte: endSql },
      },
    });

    const players = new Set(rows.map((r) => r.playerId));
    const presentDays = rows.filter((r) => r.status === 'PRESENT').length;
    const exemptDays = rows.filter((r) => r.status === 'EXEMPT').length;
    const absentDays = rows.filter((r) => r.status === 'ABSENT' || r.status === 'PARTIAL').length;
    const totalSec = rows.reduce((acc, r) => acc + r.totalPlaytimeSec, 0);
    const totalSess = rows.reduce((acc, r) => acc + r.sessionCount, 0);
    const rate = calculateAttendanceRate(presentDays, rows.length, exemptDays);
    const avgSec = players.size > 0 ? Math.floor(totalSec / players.size) : 0;

    globalRegistered += players.size;
    globalPresent += presentDays;
    globalAbsent += absentDays;
    globalExempt += exemptDays;
    globalPlaytime += totalSec;
    globalSessions += totalSess;

    await prisma.attendanceSummary.upsert({
      where: {
        serverId_scopeKey_periodType_periodStart: {
          serverId,
          scopeKey: g.id,
          periodType,
          periodStart: startSql,
        },
      },
      update: {
        periodEnd: endSql,
        registeredMembers: players.size,
        presentMembers: presentDays,
        absentMembers: absentDays,
        exemptMembers: exemptDays,
        totalPlaytimeSec: BigInt(totalSec),
        avgPlaytimeSec: avgSec,
        attendanceRate: rate,
        totalSessions: totalSess,
        metricsJson: { daysEvaluated: rows.length },
        computedAt: new Date(),
      },
      create: {
        serverId,
        gangId: g.id,
        scopeKey: g.id,
        periodType,
        periodStart: startSql,
        periodEnd: endSql,
        registeredMembers: players.size,
        presentMembers: presentDays,
        absentMembers: absentDays,
        exemptMembers: exemptDays,
        totalPlaytimeSec: BigInt(totalSec),
        avgPlaytimeSec: avgSec,
        attendanceRate: rate,
        totalSessions: totalSess,
        metricsJson: { daysEvaluated: rows.length },
      },
    });
  }

  const globalRate = calculateAttendanceRate(
    globalPresent,
    globalPresent + globalAbsent + globalExempt,
    globalExempt
  );
  await prisma.attendanceSummary.upsert({
    where: {
      serverId_scopeKey_periodType_periodStart: {
        serverId,
        scopeKey: 'GLOBAL',
        periodType,
        periodStart: startSql,
      },
    },
    update: {
      periodEnd: endSql,
      registeredMembers: globalRegistered,
      presentMembers: globalPresent,
      absentMembers: globalAbsent,
      exemptMembers: globalExempt,
      totalPlaytimeSec: BigInt(globalPlaytime),
      avgPlaytimeSec: globalRegistered > 0 ? Math.floor(globalPlaytime / globalRegistered) : 0,
      attendanceRate: globalRate,
      totalSessions: globalSessions,
      metricsJson: { gangCount: gangs.length },
      computedAt: new Date(),
    },
    create: {
      serverId,
      gangId: null,
      scopeKey: 'GLOBAL',
      periodType,
      periodStart: startSql,
      periodEnd: endSql,
      registeredMembers: globalRegistered,
      presentMembers: globalPresent,
      absentMembers: globalAbsent,
      exemptMembers: globalExempt,
      totalPlaytimeSec: BigInt(globalPlaytime),
      avgPlaytimeSec: globalRegistered > 0 ? Math.floor(globalPlaytime / globalRegistered) : 0,
      attendanceRate: globalRate,
      totalSessions: globalSessions,
      metricsJson: { gangCount: gangs.length },
    },
  });
}

export interface InactivityRecord {
  playerId: string;
  citizenId: string;
  characterName: string;
  gangId: string;
  gangLabel: string;
  gradeName: string;
  isOnline: boolean;
  lastActiveDate: string;
  inactiveDays: number;
  tier: InactivityTier;
  hasActiveExemption: boolean;
  exemptionUntil: string | null;
}

export async function computeInactivityList(params: {
  serverId?: string;
  gangIds?: string[];
  tierFilter?: InactivityTier;
}): Promise<InactivityRecord[]> {
  const todayStr = toWibDateString(new Date());
  const todaySql = parseSqlDate(todayStr);

  const memberships = await prisma.gangMembership.findMany({
    where: {
      isCurrent: true,
      ...(params.serverId ? { serverId: params.serverId } : {}),
      ...(params.gangIds ? { gangId: { in: params.gangIds } } : {}),
      gang: { isArchived: false, monitoringEnabled: true },
    },
    include: {
      player: true,
      gang: true,
    },
  });

  const ruleCache = new Map<string, EffectiveRule>();
  const results: InactivityRecord[] = [];

  for (const m of memberships) {
    const cacheKey = `${m.serverId}:${m.gangId}`;
    let rule = ruleCache.get(cacheKey);
    if (!rule) {
      rule = await resolveEffectiveRule(m.serverId, m.gangId);
      ruleCache.set(cacheKey, rule);
    }

    const lastDaily = await prisma.attendanceDaily.findFirst({
      where: {
        playerId: m.playerId,
        gangId: m.gangId,
        totalPlaytimeSec: { gt: 0 },
      },
      orderBy: { attendanceDate: 'desc' },
    });

    const lastActiveDateStr = lastDaily
      ? formatSqlDate(lastDaily.attendanceDate)
      : toWibDateString(m.joinedAt);

    const exemptions = await prisma.attendanceExemption.findMany({
      where: {
        playerId: m.playerId,
        gangId: m.gangId,
        status: 'APPROVED',
        endDate: { gte: parseSqlDate(lastActiveDateStr) },
      },
    });

    const activeExemption = exemptions.find(
      (ex) => ex.startDate <= todaySql && ex.endDate >= todaySql
    );

    let gapDays = 0;
    if (!m.player.isOnline && lastActiveDateStr < todayStr) {
      let cursor = addCalendarDays(lastActiveDateStr, 1);
      while (cursor <= todayStr) {
        const weekday = getIsoWeekday(cursor);
        const cursorSql = parseSqlDate(cursor);
        const isExemptDay = exemptions.some(
          (ex) => ex.startDate <= cursorSql && ex.endDate >= cursorSql
        );
        if (rule.activeWeekdays.includes(weekday) && !isExemptDay) {
          gapDays += 1;
        }
        cursor = addCalendarDays(cursor, 1);
      }
    }

    let tier: InactivityTier = 'NORMAL';
    if (gapDays >= rule.inactivityCriticalDays) tier = 'CRITICAL';
    else if (gapDays >= rule.inactivityInactiveDays) tier = 'INACTIVE';
    else if (gapDays >= rule.inactivityWarningDays) tier = 'WARNING';

    if (params.tierFilter && tier !== params.tierFilter) continue;

    results.push({
      playerId: m.playerId,
      citizenId: m.player.citizenId,
      characterName: m.player.characterName,
      gangId: m.gangId,
      gangLabel: m.gang.label,
      gradeName: m.gradeName,
      isOnline: m.player.isOnline,
      lastActiveDate: lastActiveDateStr,
      inactiveDays: gapDays,
      tier,
      hasActiveExemption: Boolean(activeExemption),
      exemptionUntil: activeExemption ? formatSqlDate(activeExemption.endDate) : null,
    });
  }

  const tierWeight: Record<InactivityTier, number> = {
    CRITICAL: 4,
    INACTIVE: 3,
    WARNING: 2,
    NORMAL: 1,
  };

  return results.sort((a, b) => {
    if (tierWeight[b.tier] !== tierWeight[a.tier]) return tierWeight[b.tier] - tierWeight[a.tier];
    return b.inactiveDays - a.inactiveDays;
  });
}

export interface RankingEntry {
  rank: number;
  playerId: string;
  citizenId: string;
  characterName: string;
  gangId: string;
  gangLabel: string;
  gradeName: string;
  totalPlaytimeSec: number;
  presentDays: number;
  exemptDays: number;
  requiredDays: number;
  attendanceRate: number;
  consistencyScore: number;
  sessionCount: number;
}

export async function computeMemberRanking(params: {
  startDate: string;
  endDate: string;
  gangIds?: string[];
  metric: 'total_playtime' | 'attendance_rate' | 'attendance_days' | 'consistency';
  limit?: number;
}): Promise<RankingEntry[]> {
  const startSql = parseSqlDate(params.startDate);
  const endSql = parseSqlDate(params.endDate);
  const allDates = enumerateDateRange(params.startDate, params.endDate);
  const periodDays = Math.max(1, allDates.length);

  const rows = await prisma.attendanceDaily.findMany({
    where: {
      attendanceDate: { gte: startSql, lte: endSql },
      ...(params.gangIds ? { gangId: { in: params.gangIds } } : {}),
    },
    include: {
      player: true,
      gang: true,
    },
  });

  const byKey = new Map<
    string,
    {
      playerId: string;
      citizenId: string;
      characterName: string;
      gangId: string;
      gangLabel: string;
      gradeName: string;
      totalSec: number;
      presentDays: number;
      exemptDays: number;
      sessionCount: number;
      dailySeconds: number[];
    }
  >();

  for (const r of rows) {
    const key = `${r.playerId}:${r.gangId}`;
    let acc = byKey.get(key);
    if (!acc) {
      acc = {
        playerId: r.playerId,
        citizenId: r.player.citizenId,
        characterName: r.player.characterName,
        gangId: r.gangId,
        gangLabel: r.gang.label,
        gradeName: r.player.currentGradeName ?? 'Member',
        totalSec: 0,
        presentDays: 0,
        exemptDays: 0,
        sessionCount: 0,
        dailySeconds: [],
      };
      byKey.set(key, acc);
    }
    acc.totalSec += r.totalPlaytimeSec;
    acc.sessionCount += r.sessionCount;
    acc.dailySeconds.push(r.totalPlaytimeSec);
    if (r.status === 'PRESENT') acc.presentDays += 1;
    if (r.status === 'EXEMPT') acc.exemptDays += 1;
  }

  const entries: RankingEntry[] = Array.from(byKey.values()).map((acc) => {
    const attendanceRate = calculateAttendanceRate(acc.presentDays, periodDays, acc.exemptDays);
    const targetSec = Math.max(1800, periodDays * 3600);
    const playtimeProgress = Math.min(100, (acc.totalSec / targetSec) * 100);
    const mean = acc.totalSec / periodDays;
    const variance =
      allDates.reduce((sum, _, idx) => {
        const v = acc.dailySeconds[idx] ?? 0;
        return sum + (v - mean) ** 2;
      }, 0) / periodDays;
    const stddev = Math.sqrt(variance);
    const stability = Math.max(0, 100 - (stddev / Math.max(1, mean)) * 50);
    const consistencyScore =
      Math.round((0.5 * attendanceRate + 0.3 * playtimeProgress + 0.2 * stability) * 100) / 100;

    return {
      rank: 0,
      playerId: acc.playerId,
      citizenId: acc.citizenId,
      characterName: acc.characterName,
      gangId: acc.gangId,
      gangLabel: acc.gangLabel,
      gradeName: acc.gradeName,
      totalPlaytimeSec: acc.totalSec,
      presentDays: acc.presentDays,
      exemptDays: acc.exemptDays,
      requiredDays: periodDays,
      attendanceRate,
      consistencyScore,
      sessionCount: acc.sessionCount,
    };
  });

  entries.sort((a, b) => {
    switch (params.metric) {
      case 'attendance_rate':
        return b.attendanceRate - a.attendanceRate || b.totalPlaytimeSec - a.totalPlaytimeSec;
      case 'attendance_days':
        return b.presentDays - a.presentDays || b.totalPlaytimeSec - a.totalPlaytimeSec;
      case 'consistency':
        return b.consistencyScore - a.consistencyScore || b.totalPlaytimeSec - a.totalPlaytimeSec;
      case 'total_playtime':
      default:
        return b.totalPlaytimeSec - a.totalPlaytimeSec;
    }
  });

  const sliced = params.limit ? entries.slice(0, params.limit) : entries;
  sliced.forEach((item, idx) => {
    item.rank = idx + 1;
  });

  return sliced;
}
