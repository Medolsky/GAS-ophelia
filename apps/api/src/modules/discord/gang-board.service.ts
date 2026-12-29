// apps/api/src/modules/discord/gang-board.service.ts
// Builds and dispatches ONE unified Name + Playtime Roster Board per gang to that gang's own Discord channel

import { prisma, type NotificationCategory, type Prisma } from '@gas/db';
import {
  DEFAULT_MONTHLY_GANG_TARGET_HOURS,
  formatAttendanceWindowLabel,
  toWibDateString,
} from '@gas/shared';
import { resolveEffectiveRule } from '../attendance/attendance.engine.js';
import {
  calcSegmentOverlapSec,
  getPlaytimeResetState,
  resolvePlaytimeCutoffs,
} from '../playtime/playtime-reset.service.js';

export interface GangRosterMemberItem {
  playerId: string;
  citizenId: string;
  characterName: string;
  gradeName: string;
  gradeLevel: number;
  isOnline: boolean;
  todayPlaytimeSec: number;
  weekPlaytimeSec: number;
  monthPlaytimeSec: number;
  totalPlaytimeSec: number;
  lastSeenAt: string;
}

export interface GangRosterBoardPayload {
  boardType: 'GANG_ROSTER_BOARD';
  gangId: string;
  gangKey: string;
  gangLabel: string;
  colorHex: string | null;
  discordRoleId: string | null;
  existingMessageId: string | null;
  updateInPlace: boolean;
  periodLabel: string;
  todayWib: string;
  onlineCount: number;
  totalMembers: number;
  totalTodayPlaytimeSec: number;
  totalWeekPlaytimeSec: number;
  totalMonthPlaytimeSec: number;
  monthlyTargetHours: number;
  monthlyProgressPct: number;
  attendanceWindowLabel: string;
  scheduleLabel: string;
  totalAllTimePlaytimeSec: number;
  members: GangRosterMemberItem[];
}

export async function buildGangRosterBoardPayload(
  gangId: string,
  options: { updateInPlace?: boolean; periodLabel?: string } = {}
): Promise<GangRosterBoardPayload | null> {
  const gang = await prisma.gang.findUnique({ where: { id: gangId } });
  if (!gang || gang.isArchived) return null;

  const todayWib = toWibDateString(new Date());

  const [memberships, allSegments, resetState, effectiveRule] = await Promise.all([
    prisma.gangMembership.findMany({
      where: { gangId: gang.id, isCurrent: true },
      include: { player: true },
    }),
    prisma.sessionDailySegment.findMany({
      where: { gangId: gang.id },
      select: { playerId: true, segmentStartAt: true, segmentEndAt: true, durationSec: true },
    }),
    getPlaytimeResetState(),
    resolveEffectiveRule(gang.serverId, gang.id),
  ]);

  const cutoffs = resolvePlaytimeCutoffs(resetState, todayWib, gang.id);

  const aggByPlayer = new Map<
    string,
    { todaySec: number; weekSec: number; monthSec: number; totalSec: number }
  >();

  for (const seg of allSegments) {
    let bucket = aggByPlayer.get(seg.playerId);
    if (!bucket) {
      bucket = { todaySec: 0, weekSec: 0, monthSec: 0, totalSec: 0 };
      aggByPlayer.set(seg.playerId, bucket);
    }
    bucket.todaySec += calcSegmentOverlapSec(seg, cutoffs.todayStartUtc, cutoffs.todayEndUtc);
    bucket.weekSec += calcSegmentOverlapSec(seg, cutoffs.weekStartUtc, cutoffs.weekEndUtc);
    bucket.monthSec += calcSegmentOverlapSec(seg, cutoffs.monthStartUtc, cutoffs.monthEndUtc);
    bucket.totalSec += calcSegmentOverlapSec(seg, cutoffs.allTimeStartUtc, null);
  }

  const members: GangRosterMemberItem[] = memberships
    .map((m) => {
      const stats = aggByPlayer.get(m.playerId) ?? {
        todaySec: 0,
        weekSec: 0,
        monthSec: 0,
        totalSec: 0,
      };
      return {
        playerId: m.playerId,
        citizenId: m.player.citizenId,
        characterName: m.player.characterName,
        gradeName: m.gradeName,
        gradeLevel: m.gradeLevel,
        isOnline: m.player.isOnline,
        todayPlaytimeSec: stats.todaySec,
        weekPlaytimeSec: stats.weekSec,
        monthPlaytimeSec: stats.monthSec,
        totalPlaytimeSec: stats.totalSec,
        lastSeenAt: m.player.lastSeenAt.toISOString(),
      };
    })
    .sort((a, b) => {
      if (a.isOnline !== b.isOnline) return a.isOnline ? -1 : 1;
      if (b.totalPlaytimeSec !== a.totalPlaytimeSec) return b.totalPlaytimeSec - a.totalPlaytimeSec;
      if (b.todayPlaytimeSec !== a.todayPlaytimeSec) return b.todayPlaytimeSec - a.todayPlaytimeSec;
      return a.characterName.localeCompare(b.characterName);
    });

  const totalMonthPlaytimeSec = members.reduce((s, m) => s + m.monthPlaytimeSec, 0);
  const monthlyTargetSec = Math.max(
    3600,
    (effectiveRule.monthlyTargetMinutes || DEFAULT_MONTHLY_GANG_TARGET_HOURS * 60) * 60
  );
  const monthlyTargetHours = Math.round((monthlyTargetSec / 3600) * 10) / 10;
  const monthlyProgressPct = Math.min(
    999,
    Math.round((totalMonthPlaytimeSec / monthlyTargetSec) * 1000) / 10
  );

  return {
    boardType: 'GANG_ROSTER_BOARD',
    gangId: gang.id,
    gangKey: gang.gangKey,
    gangLabel: gang.label,
    colorHex: gang.colorHex,
    discordRoleId: gang.discordRoleId,
    existingMessageId: gang.discordRosterMessageId,
    updateInPlace: options.updateInPlace ?? true,
    periodLabel: options.periodLabel ?? 'Live Roster & Playtime',
    todayWib,
    onlineCount: members.filter((m) => m.isOnline).length,
    totalMembers: members.length,
    totalTodayPlaytimeSec: members.reduce((s, m) => s + m.todayPlaytimeSec, 0),
    totalWeekPlaytimeSec: members.reduce((s, m) => s + m.weekPlaytimeSec, 0),
    totalMonthPlaytimeSec,
    monthlyTargetHours,
    monthlyProgressPct,
    attendanceWindowLabel: formatAttendanceWindowLabel(
      effectiveRule.attendanceWindowStartHour,
      effectiveRule.attendanceWindowEndHour
    ),
    scheduleLabel: 'Tiap 3 jam (00, 03, 06, 09, 12, 15, 18, 21 WIB)',
    totalAllTimePlaytimeSec: members.reduce((s, m) => s + m.totalPlaytimeSec, 0),
    members,
  };
}

export async function enqueueGangRosterBoard(
  gangId: string,
  options: {
    updateInPlace?: boolean;
    category?: NotificationCategory;
    titlePrefix?: string;
    periodLabel?: string;
  } = {}
): Promise<{ queued: boolean; reason?: string; outboxId?: string; channelId?: string }> {
  const gang = await prisma.gang.findUnique({ where: { id: gangId } });
  if (!gang || gang.isArchived) {
    return { queued: false, reason: 'GANG_NOT_FOUND' };
  }
  if (!gang.discordChannelId || gang.discordChannelId.trim() === '') {
    return { queued: false, reason: 'NO_DISCORD_CHANNEL' };
  }

  const payload = await buildGangRosterBoardPayload(gangId, {
    updateInPlace: options.updateInPlace ?? true,
    periodLabel: options.periodLabel,
  });
  if (!payload) return { queued: false, reason: 'EMPTY_PAYLOAD' };

  const title = options.titlePrefix ? `${options.titlePrefix} — ${gang.label}` : gang.label;
  const category: NotificationCategory = options.category ?? 'DAILY_REPORT';

  // Coalesce pending live-board updates for the same gang so outbox never piles up
  if (payload.updateInPlace) {
    const pending = await prisma.notificationOutbox.findFirst({
      where: {
        gangId: gang.id,
        status: 'PENDING',
        discordChannelId: gang.discordChannelId,
      },
      orderBy: { createdAt: 'desc' },
    });

    if (pending) {
      const updated = await prisma.notificationOutbox.update({
        where: { id: pending.id },
        data: {
          title,
          payloadJson: payload as unknown as Prisma.InputJsonValue,
        },
      });
      return { queued: true, outboxId: updated.id, channelId: gang.discordChannelId };
    }
  }

  const created = await prisma.notificationOutbox.create({
    data: {
      serverId: gang.serverId,
      gangId: gang.id,
      category,
      discordChannelId: gang.discordChannelId,
      mentionRoleId: null, // Never spam-ping everyone on routine roster board updates
      title,
      payloadJson: payload as unknown as Prisma.InputJsonValue,
      status: 'PENDING',
    },
  });

  return { queued: true, outboxId: created.id, channelId: gang.discordChannelId };
}

export async function enqueueAllGangRosterBoards(options: {
  serverId?: string;
  updateInPlace?: boolean;
  category?: NotificationCategory;
  titlePrefix?: string;
  periodLabel?: string;
} = {}) {
  const gangs = await prisma.gang.findMany({
    where: {
      isArchived: false,
      monitoringEnabled: true,
      discordChannelId: { not: null },
      ...(options.serverId ? { serverId: options.serverId } : {}),
    },
    select: { id: true, label: true, discordChannelId: true },
  });

  let queuedCount = 0;
  for (const g of gangs) {
    if (!g.discordChannelId?.trim()) continue;
    const res = await enqueueGangRosterBoard(g.id, options);
    if (res.queued) queuedCount += 1;
  }

  return { totalEligible: gangs.length, queuedCount };
}
