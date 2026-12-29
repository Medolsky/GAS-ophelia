// packages/shared/src/utils/wib.test.ts

import { describe, expect, it } from 'vitest';
import {
  calculateAttendanceRate,
  DEFAULT_MONTHLY_GANG_TARGET_MINUTES,
  DISCORD_ROSTER_SCHEDULE_HOURS_WIB,
  formatAttendanceWindowLabel,
  formatDuration,
  getActiveAttendanceDateWib,
  getAffectedAttendanceDates,
  getAttendanceWindowBoundsUtc,
  getNextDiscordRosterSlotWib,
  getWibMonthRange,
  getWibWeekRange,
  isWithinAttendanceWindowWib,
  splitSessionByWibDate,
  toWibDateString,
} from './wib.js';

describe('WIB calendar & midnight-split engine', () => {
  it('converts UTC timestamp to Asia/Jakarta calendar date accurately', () => {
    // 2026-12-15 16:59:59 UTC == 2026-12-15 23:59:59 WIB
    expect(toWibDateString(new Date('2026-12-15T16:59:59.000Z'))).toBe('2026-12-15');
    // 2026-12-15 17:00:00 UTC == 2026-12-16 00:00:00 WIB
    expect(toWibDateString(new Date('2026-12-15T17:00:00.000Z'))).toBe('2026-12-16');
  });

  it('splits a session crossing WIB midnight into two exact daily buckets', () => {
    // 23:00 WIB on Dec 15 -> 01:30 WIB on Dec 16
    const loginUtc = new Date('2026-12-15T16:00:00.000Z');
    const logoutUtc = new Date('2026-12-15T18:30:00.000Z');
    const segments = splitSessionByWibDate(loginUtc, logoutUtc);

    expect(segments).toHaveLength(2);
    expect(segments[0].attendanceDate).toBe('2026-12-15');
    expect(segments[0].durationSec).toBe(3600);
    expect(segments[1].attendanceDate).toBe('2026-12-16');
    expect(segments[1].durationSec).toBe(5400);
  });

  it('computes Monday-Sunday WIB weekly range and month bounds', () => {
    // 2026-12-16 is Wednesday
    expect(getWibWeekRange('2026-12-16')).toEqual({
      startDate: '2026-12-14',
      endDate: '2026-12-20',
    });
    expect(getWibMonthRange('2026-02')).toEqual({
      startDate: '2026-02-01',
      endDate: '2026-02-28',
    });
  });

  it('calculates attendance rate with exempt days subtracted from denominator', () => {
    // 5 required days, 2 exempt => 3 effective required; 3 present => 100%
    expect(calculateAttendanceRate(3, 5, 2)).toBe(100);
    // 5 required days, 0 exempt; 3 present => 60%
    expect(calculateAttendanceRate(3, 5, 0)).toBe(60);
    // All days exempt => 100%
    expect(calculateAttendanceRate(0, 5, 5)).toBe(100);
  });

  it('formats playtime durations cleanly', () => {
    expect(formatDuration(7200)).toBe('2j 0m');
    expect(formatDuration(5400)).toBe('1j 30m');
    expect(formatDuration(1800)).toBe('30m');
  });

  it('computes 19:00–02:00 WIB overnight attendance window bounds accurately', () => {
    const bounds = getAttendanceWindowBoundsUtc('2026-12-28');
    expect(bounds.crossesMidnight).toBe(true);
    // 2026-12-28 19:00 WIB == 2026-12-28 12:00 UTC
    expect(bounds.startUtc.toISOString()).toBe('2026-12-28T12:00:00.000Z');
    // 2026-12-29 02:00 WIB == 2026-12-28 19:00 UTC
    expect(bounds.endUtc.toISOString()).toBe('2026-12-28T19:00:00.000Z');
    // Exact 7-hour shift window
    expect((bounds.endUtc.getTime() - bounds.startUtc.getTime()) / 3600_000).toBe(7);
    expect(formatAttendanceWindowLabel()).toBe('19:00 – 02:00 WIB');
  });

  it('resolves active attendance shift date and window membership across midnight', () => {
    // Dec 28 18:59 WIB (11:59 UTC) -> outside window
    expect(isWithinAttendanceWindowWib(new Date('2026-12-28T11:59:00.000Z'))).toBe(false);
    // Dec 28 19:00 WIB (12:00 UTC) -> inside window, shift date Dec 28
    expect(isWithinAttendanceWindowWib(new Date('2026-12-28T12:00:00.000Z'))).toBe(true);
    expect(getActiveAttendanceDateWib(new Date('2026-12-28T12:00:00.000Z'))).toBe('2026-12-28');
    // Dec 29 01:30 WIB (Dec 28 18:30 UTC) -> still inside Dec 28 overnight shift!
    expect(isWithinAttendanceWindowWib(new Date('2026-12-28T18:30:00.000Z'))).toBe(true);
    expect(getActiveAttendanceDateWib(new Date('2026-12-28T18:30:00.000Z'))).toBe('2026-12-28');
    // Dec 29 02:00 WIB (Dec 28 19:00 UTC) -> window closed, active date moves to Dec 29
    expect(isWithinAttendanceWindowWib(new Date('2026-12-28T19:00:00.000Z'))).toBe(false);
    expect(getActiveAttendanceDateWib(new Date('2026-12-28T19:00:00.000Z'))).toBe('2026-12-29');
    expect(getAffectedAttendanceDates('2026-12-29')).toEqual(['2026-12-28', '2026-12-29']);
  });

  it('schedules Discord roster updates every 3 hours at 00, 03, 06, 09, 12, 15, 18, 21 WIB', () => {
    expect(DISCORD_ROSTER_SCHEDULE_HOURS_WIB).toEqual([0, 3, 6, 9, 12, 15, 18, 21]);
    expect(DEFAULT_MONTHLY_GANG_TARGET_MINUTES).toBe(72000);
    // 2026-12-28 20:15 WIB (13:15 UTC) -> next slot is 21:00 WIB (14:00 UTC)
    const next1 = getNextDiscordRosterSlotWib(new Date('2026-12-28T13:15:00.000Z'));
    expect(next1.hourWib).toBe(21);
    expect(next1.label).toBe('21:00 WIB');
    expect(next1.isoUtc).toBe('2026-12-28T14:00:00.000Z');
    // 2026-12-28 22:30 WIB (15:30 UTC) -> next slot wraps to 00:00 WIB (17:00 UTC)
    const next2 = getNextDiscordRosterSlotWib(new Date('2026-12-28T15:30:00.000Z'));
    expect(next2.hourWib).toBe(0);
    expect(next2.label).toBe('00:00 WIB');
    expect(next2.isoUtc).toBe('2026-12-28T17:00:00.000Z');
  });
});
