// apps/api/src/modules/playtime/playtime-reset.service.ts
// Password-protected playtime reset watermarks (Weekly, Monthly, All Time) with exact UTC segment clipping

import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { hashPassword, prisma, verifyPassword, type Prisma } from '@gas/db';
import {
  endOfWibDayUtc,
  getWibMonthRange,
  getWibWeekRange,
  startOfWibDayUtc,
  type PlaytimeResetPeriod,
} from '@gas/shared';
import { env } from '../../config/env.js';
import { recordAuditLog } from '../../lib/audit-logger.js';
import { AppError } from '../../lib/errors.js';
import { sseBus } from '../../lib/sse-bus.js';

export const PLAYTIME_RESET_WATERMARKS_KEY = 'playtime.reset_watermarks';
export const PLAYTIME_RESET_PASSWORD_KEY = 'playtime.reset_password';
export const DEFAULT_PLAYTIME_RESET_PASSWORD = 'OpheliaReset123!';

const MAX_FAILED_RESET_ATTEMPTS = 5;
const RESET_LOCKOUT_MS = 15 * 60_000;
const MAX_HISTORY_ENTRIES = 50;

export interface ResetWatermarkBucket {
  weeklyResetAt: string | null;
  monthlyResetAt: string | null;
  allTimeResetAt: string | null;
}

export interface PlaytimeResetHistoryItem {
  id: string;
  period: PlaytimeResetPeriod;
  gangId: string | null;
  gangKey: string | null;
  gangLabel: string;
  resetAt: string;
  actorName: string;
  actorType: 'USER' | 'PUBLIC_PASSWORD';
  reason: string | null;
}

export interface PlaytimeResetState {
  global: ResetWatermarkBucket;
  byGang: Record<string, ResetWatermarkBucket>;
  history: PlaytimeResetHistoryItem[];
}

export interface ActiveResetsSummary {
  weeklyResetAt: string | null;
  monthlyResetAt: string | null;
  allTimeResetAt: string | null;
}

export interface PlaytimeCutoffs {
  todayStartUtc: Date;
  todayEndUtc: Date;
  weekStartUtc: Date;
  weekEndUtc: Date;
  monthStartUtc: Date;
  monthEndUtc: Date;
  allTimeStartUtc: Date | null;
  activeResets: ActiveResetsSummary;
}

interface StoredPasswordSetting {
  passwordHash: string;
  updatedAt: string;
  isCustom?: boolean;
}

interface FailedAttemptEntry {
  count: number;
  lockedUntilMs: number | null;
  lastAttemptMs: number;
}

const failedResetAttemptsByIp = new Map<string, FailedAttemptEntry>();

function emptyBucket(): ResetWatermarkBucket {
  return {
    weeklyResetAt: null,
    monthlyResetAt: null,
    allTimeResetAt: null,
  };
}

export function emptyResetState(): PlaytimeResetState {
  return {
    global: emptyBucket(),
    byGang: {},
    history: [],
  };
}

function parseIsoOrNull(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function normalizeBucket(raw: unknown): ResetWatermarkBucket {
  if (!raw || typeof raw !== 'object') return emptyBucket();
  const obj = raw as Record<string, unknown>;
  return {
    weeklyResetAt: parseIsoOrNull(obj.weeklyResetAt),
    monthlyResetAt: parseIsoOrNull(obj.monthlyResetAt),
    allTimeResetAt: parseIsoOrNull(obj.allTimeResetAt),
  };
}

function normalizeState(raw: unknown): PlaytimeResetState {
  if (!raw || typeof raw !== 'object') return emptyResetState();
  const obj = raw as Record<string, unknown>;

  const byGang: Record<string, ResetWatermarkBucket> = {};
  if (obj.byGang && typeof obj.byGang === 'object') {
    for (const [gangId, bucket] of Object.entries(obj.byGang as Record<string, unknown>)) {
      byGang[gangId] = normalizeBucket(bucket);
    }
  }

  const history: PlaytimeResetHistoryItem[] = [];
  if (Array.isArray(obj.history)) {
    for (const item of obj.history) {
      if (!item || typeof item !== 'object') continue;
      const h = item as Record<string, unknown>;
      const period = h.period;
      const resetAt = parseIsoOrNull(h.resetAt);
      if (
        (period === 'weekly' || period === 'monthly' || period === 'all_time') &&
        resetAt
      ) {
        history.push({
          id: typeof h.id === 'string' ? h.id : randomUUID(),
          period,
          gangId: typeof h.gangId === 'string' ? h.gangId : null,
          gangKey: typeof h.gangKey === 'string' ? h.gangKey : null,
          gangLabel: typeof h.gangLabel === 'string' ? h.gangLabel : 'Semua Gang',
          resetAt,
          actorName: typeof h.actorName === 'string' ? h.actorName : 'Password Reset Web',
          actorType: h.actorType === 'USER' ? 'USER' : 'PUBLIC_PASSWORD',
          reason: typeof h.reason === 'string' ? h.reason : null,
        });
      }
    }
  }

  return {
    global: normalizeBucket(obj.global),
    byGang,
    history: history.slice(0, MAX_HISTORY_ENTRIES),
  };
}

function maxTimestampMs(...values: Array<string | number | null | undefined>): number | null {
  let maxVal: number | null = null;
  for (const v of values) {
    if (v === null || v === undefined) continue;
    const ms = typeof v === 'number' ? v : new Date(v).getTime();
    if (Number.isNaN(ms)) continue;
    if (maxVal === null || ms > maxVal) {
      maxVal = ms;
    }
  }
  return maxVal;
}

/**
 * Pure cutoff resolver for a specific gang (or global when gangId is null) on a WIB calendar date.
 * - `weekly` reset zeroes weekly playtime from `weeklyResetAt` onward (Monthly & All Time remain intact).
 * - `monthly` reset zeroes monthly playtime from `monthlyResetAt` onward (All Time remains intact).
 * - `all_time` reset zeroes Today, Weekly, Monthly, and All Time from `allTimeResetAt` onward.
 */
export function resolvePlaytimeCutoffs(
  state: PlaytimeResetState,
  todayWib: string,
  gangId?: string | null
): PlaytimeCutoffs {
  const globalBucket = state.global;
  const gangBucket = gangId ? state.byGang[gangId] : undefined;

  const weekRange = getWibWeekRange(todayWib);
  const monthRange = getWibMonthRange(todayWib);

  const calTodayStartMs = startOfWibDayUtc(todayWib).getTime();
  const calTodayEndMs = endOfWibDayUtc(todayWib).getTime();
  const calWeekStartMs = startOfWibDayUtc(weekRange.startDate).getTime();
  const calWeekEndMs = endOfWibDayUtc(weekRange.endDate).getTime();
  const calMonthStartMs = startOfWibDayUtc(monthRange.startDate).getTime();
  const calMonthEndMs = endOfWibDayUtc(monthRange.endDate).getTime();

  const allTimeMs = maxTimestampMs(globalBucket.allTimeResetAt, gangBucket?.allTimeResetAt);
  const weeklyResetMs = maxTimestampMs(
    globalBucket.weeklyResetAt,
    gangBucket?.weeklyResetAt,
    allTimeMs
  );
  const monthlyResetMs = maxTimestampMs(
    globalBucket.monthlyResetAt,
    gangBucket?.monthlyResetAt,
    allTimeMs
  );

  const todayStartMs = Math.max(calTodayStartMs, allTimeMs ?? 0);
  const weekStartMs = Math.max(calWeekStartMs, weeklyResetMs ?? 0);
  const monthStartMs = Math.max(calMonthStartMs, monthlyResetMs ?? 0);

  return {
    todayStartUtc: new Date(todayStartMs),
    todayEndUtc: new Date(calTodayEndMs),
    weekStartUtc: new Date(weekStartMs),
    weekEndUtc: new Date(calWeekEndMs),
    monthStartUtc: new Date(monthStartMs),
    monthEndUtc: new Date(calMonthEndMs),
    allTimeStartUtc: allTimeMs !== null ? new Date(allTimeMs) : null,
    activeResets: {
      weeklyResetAt:
        weeklyResetMs !== null && weeklyResetMs > calWeekStartMs
          ? new Date(weeklyResetMs).toISOString()
          : null,
      monthlyResetAt:
        monthlyResetMs !== null && monthlyResetMs > calMonthStartMs
          ? new Date(monthlyResetMs).toISOString()
          : null,
      allTimeResetAt: allTimeMs !== null ? new Date(allTimeMs).toISOString() : null,
    },
  };
}

/**
 * Computes exact playable seconds of a SessionDailySegment inside [windowStartUtc, windowEndUtc].
 * Safely handles active sessions spanning across a reset timestamp with zero bridge heartbeat conflicts.
 */
export function calcSegmentOverlapSec(
  seg: { segmentStartAt: Date; segmentEndAt: Date; durationSec: number },
  windowStartUtc: Date | null,
  windowEndUtc?: Date | null
): number {
  if (seg.durationSec <= 0) return 0;
  const segStartMs = seg.segmentStartAt.getTime();
  const segEndMs = seg.segmentEndAt.getTime();
  if (segEndMs <= segStartMs) return 0;

  const effStartMs = windowStartUtc ? Math.max(segStartMs, windowStartUtc.getTime()) : segStartMs;
  const effEndMs = windowEndUtc ? Math.min(segEndMs, windowEndUtc.getTime()) : segEndMs;
  if (effEndMs <= effStartMs) return 0;

  if (effStartMs === segStartMs && effEndMs === segEndMs) {
    return seg.durationSec;
  }

  return Math.min(seg.durationSec, Math.max(0, Math.floor((effEndMs - effStartMs) / 1000)));
}

export async function getPlaytimeResetState(): Promise<PlaytimeResetState> {
  const row = await prisma.systemSetting.findUnique({
    where: { key: PLAYTIME_RESET_WATERMARKS_KEY },
  });
  return normalizeState(row?.valueJson);
}

function constantTimeStringMatch(provided: string, expected: string): boolean {
  const a = createHash('sha256').update(provided).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

export async function getPlaytimeResetPasswordStatus(): Promise<{
  source: 'database' | 'env' | 'default';
  updatedAt: string | null;
  isDefault: boolean;
}> {
  const row = await prisma.systemSetting.findUnique({
    where: { key: PLAYTIME_RESET_PASSWORD_KEY },
  });
  const parsed = row?.valueJson as Partial<StoredPasswordSetting> | undefined;
  if (parsed && typeof parsed.passwordHash === 'string' && parsed.passwordHash.startsWith('scrypt:')) {
    return {
      source: 'database',
      updatedAt: parseIsoOrNull(parsed.updatedAt) ?? row?.updatedAt.toISOString() ?? null,
      isDefault: false,
    };
  }
  if (env.PLAYTIME_RESET_PASSWORD && env.PLAYTIME_RESET_PASSWORD.trim().length > 0) {
    return {
      source: 'env',
      updatedAt: null,
      isDefault: env.PLAYTIME_RESET_PASSWORD === DEFAULT_PLAYTIME_RESET_PASSWORD,
    };
  }
  return {
    source: 'default',
    updatedAt: null,
    isDefault: true,
  };
}

export async function verifyPlaytimeResetPassword(providedPassword: string): Promise<boolean> {
  const row = await prisma.systemSetting.findUnique({
    where: { key: PLAYTIME_RESET_PASSWORD_KEY },
  });
  const parsed = row?.valueJson as Partial<StoredPasswordSetting> | undefined;
  if (parsed && typeof parsed.passwordHash === 'string' && parsed.passwordHash.startsWith('scrypt:')) {
    return verifyPassword(providedPassword, parsed.passwordHash);
  }
  const fallback =
    env.PLAYTIME_RESET_PASSWORD && env.PLAYTIME_RESET_PASSWORD.trim().length > 0
      ? env.PLAYTIME_RESET_PASSWORD
      : DEFAULT_PLAYTIME_RESET_PASSWORD;
  return constantTimeStringMatch(providedPassword, fallback);
}

export async function setPlaytimeResetPassword(params: {
  newPassword: string;
  actorUserId: string;
  ipAddress?: string;
}) {
  const passwordHash = await hashPassword(params.newPassword);
  const nowIso = new Date().toISOString();
  const payload: StoredPasswordSetting = {
    passwordHash,
    updatedAt: nowIso,
    isCustom: true,
  };

  await prisma.systemSetting.upsert({
    where: { key: PLAYTIME_RESET_PASSWORD_KEY },
    update: {
      valueJson: payload as unknown as Prisma.InputJsonValue,
      description: 'Hash scrypt password untuk proteksi fitur Reset Playtime (Perminggu, Perbulan, All Time).',
      updatedBy: params.actorUserId,
    },
    create: {
      key: PLAYTIME_RESET_PASSWORD_KEY,
      valueJson: payload as unknown as Prisma.InputJsonValue,
      description: 'Hash scrypt password untuk proteksi fitur Reset Playtime (Perminggu, Perbulan, All Time).',
      updatedBy: params.actorUserId,
    },
  });

  await recordAuditLog({
    actorUserId: params.actorUserId,
    action: 'PLAYTIME_RESET_PASSWORD_UPDATE',
    targetType: 'SystemSetting',
    targetId: PLAYTIME_RESET_PASSWORD_KEY,
    newValue: { updatedAt: nowIso },
    ipAddress: params.ipAddress,
  });

  return { updatedAt: nowIso, source: 'database' as const, isDefault: false };
}

export function assertResetIpNotLocked(ip: string) {
  const now = Date.now();
  const entry = failedResetAttemptsByIp.get(ip);
  if (!entry) return;
  if (entry.lockedUntilMs && entry.lockedUntilMs > now) {
    const waitMin = Math.max(1, Math.ceil((entry.lockedUntilMs - now) / 60_000));
    throw new AppError(
      429,
      'RESET_PASSWORD_LOCKED',
      `Terlalu banyak percobaan password salah. Coba lagi dalam ${waitMin} menit.`
    );
  }
  if (now - entry.lastAttemptMs > RESET_LOCKOUT_MS) {
    failedResetAttemptsByIp.delete(ip);
  }
}

function recordFailedResetAttempt(ip: string): { remaining: number; locked: boolean } {
  const now = Date.now();
  const prev = failedResetAttemptsByIp.get(ip);
  const baseCount =
    prev && now - prev.lastAttemptMs <= RESET_LOCKOUT_MS ? prev.count : 0;
  const nextCount = baseCount + 1;
  const locked = nextCount >= MAX_FAILED_RESET_ATTEMPTS;

  failedResetAttemptsByIp.set(ip, {
    count: nextCount,
    lockedUntilMs: locked ? now + RESET_LOCKOUT_MS : null,
    lastAttemptMs: now,
  });

  return { remaining: Math.max(0, MAX_FAILED_RESET_ATTEMPTS - nextCount), locked };
}

function clearFailedResetAttempts(ip: string) {
  failedResetAttemptsByIp.delete(ip);
}

export function getPeriodDisplayLabel(period: PlaytimeResetPeriod): string {
  switch (period) {
    case 'weekly':
      return 'Perminggu (Weekly)';
    case 'monthly':
      return 'Perbulan (Monthly)';
    case 'all_time':
      return 'All Time (Semua Waktu)';
  }
}

export async function executePlaytimeReset(params: {
  period: PlaytimeResetPeriod;
  password: string;
  gangId?: string;
  gangKey?: string;
  reason?: string;
  ipAddress: string;
  actorUser?: { id: string; displayName: string } | null;
}) {
  assertResetIpNotLocked(params.ipAddress);

  const valid = await verifyPlaytimeResetPassword(params.password);
  if (!valid) {
    const attempt = recordFailedResetAttempt(params.ipAddress);
    await recordAuditLog({
      actorUserId: params.actorUser?.id ?? null,
      actorType: params.actorUser ? 'USER' : 'PUBLIC_PASSWORD',
      action: 'PLAYTIME_RESET_DENIED',
      targetType: 'Playtime',
      targetId: params.gangId ?? params.gangKey ?? 'ALL_GANGS',
      newValue: {
        period: params.period,
        locked: attempt.locked,
      },
      ipAddress: params.ipAddress,
    });

    if (attempt.locked) {
      throw new AppError(
        429,
        'RESET_PASSWORD_LOCKED',
        'Password reset playtime salah 5 kali. Akses reset dari IP ini dikunci sementara 15 menit.'
      );
    }

    throw new AppError(
      401,
      'INVALID_RESET_PASSWORD',
      `Password reset playtime salah. Sisa percobaan: ${attempt.remaining}x.`
    );
  }

  clearFailedResetAttempts(params.ipAddress);

  // Resolve optional target gang
  let targetGang: { id: string; gangKey: string; label: string } | null = null;
  if (params.gangId) {
    const g = await prisma.gang.findUnique({
      where: { id: params.gangId },
      select: { id: true, gangKey: true, label: true, isArchived: true },
    });
    if (!g || g.isArchived) {
      throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Gang target tidak ditemukan atau sudah diarsipkan.');
    }
    targetGang = { id: g.id, gangKey: g.gangKey, label: g.label };
  } else if (params.gangKey && params.gangKey.trim() !== '') {
    const normalizedKey = params.gangKey.trim().toLowerCase();
    const g = await prisma.gang.findFirst({
      where: { gangKey: normalizedKey, isArchived: false },
      select: { id: true, gangKey: true, label: true },
    });
    if (!g) {
      throw new AppError(404, 'RESOURCE_NOT_FOUND', `Gang "${params.gangKey}" tidak ditemukan.`);
    }
    targetGang = g;
  }

  const now = new Date();
  const nowIso = now.toISOString();
  const state = await getPlaytimeResetState();
  const prevSnapshot = targetGang
    ? { ...(state.byGang[targetGang.id] ?? emptyBucket()) }
    : { ...state.global };

  const bucket = targetGang
    ? (state.byGang[targetGang.id] ?? emptyBucket())
    : state.global;

  if (params.period === 'weekly') {
    bucket.weeklyResetAt = nowIso;
  } else if (params.period === 'monthly') {
    bucket.monthlyResetAt = nowIso;
  } else {
    bucket.allTimeResetAt = nowIso;
    bucket.monthlyResetAt = nowIso;
    bucket.weeklyResetAt = nowIso;
  }

  if (targetGang) {
    state.byGang[targetGang.id] = bucket;
  } else {
    state.global = bucket;
  }

  const historyItem: PlaytimeResetHistoryItem = {
    id: randomUUID(),
    period: params.period,
    gangId: targetGang?.id ?? null,
    gangKey: targetGang?.gangKey ?? null,
    gangLabel: targetGang?.label ?? 'Semua Gang',
    resetAt: nowIso,
    actorName: params.actorUser?.displayName ?? 'Web Reset (Password)',
    actorType: params.actorUser ? 'USER' : 'PUBLIC_PASSWORD',
    reason: params.reason?.trim() || null,
  };

  state.history = [historyItem, ...state.history].slice(0, MAX_HISTORY_ENTRIES);

  await prisma.systemSetting.upsert({
    where: { key: PLAYTIME_RESET_WATERMARKS_KEY },
    update: {
      valueJson: state as unknown as Prisma.InputJsonValue,
      description: 'Batas waktu reset playtime (Perminggu, Perbulan, All Time) global & per gang.',
      updatedBy: params.actorUser?.id ?? null,
    },
    create: {
      key: PLAYTIME_RESET_WATERMARKS_KEY,
      valueJson: state as unknown as Prisma.InputJsonValue,
      description: 'Batas waktu reset playtime (Perminggu, Perbulan, All Time) global & per gang.',
      updatedBy: params.actorUser?.id ?? null,
    },
  });

  await recordAuditLog({
    actorUserId: params.actorUser?.id ?? null,
    actorType: params.actorUser ? 'USER' : 'PUBLIC_PASSWORD',
    action: 'PLAYTIME_RESET',
    targetType: 'Playtime',
    targetId: targetGang?.id ?? 'ALL_GANGS',
    previousValue: prevSnapshot,
    newValue: {
      period: params.period,
      periodLabel: getPeriodDisplayLabel(params.period),
      gangId: targetGang?.id ?? null,
      gangKey: targetGang?.gangKey ?? null,
      gangLabel: targetGang?.label ?? 'Semua Gang',
      resetAt: nowIso,
    },
    reason: historyItem.reason,
    ipAddress: params.ipAddress,
  });

  sseBus.publish({
    event: 'playtime.reset',
    gangId: targetGang?.id,
    timestamp: nowIso,
    payload: {
      period: params.period,
      gangId: targetGang?.id ?? null,
      gangLabel: targetGang?.label ?? 'Semua Gang',
      resetAt: nowIso,
    },
  });

  return {
    resetAt: nowIso,
    period: params.period,
    periodLabel: getPeriodDisplayLabel(params.period),
    gangId: targetGang?.id ?? null,
    gangKey: targetGang?.gangKey ?? null,
    gangLabel: targetGang?.label ?? 'Semua Gang',
    historyItem,
  };
}
