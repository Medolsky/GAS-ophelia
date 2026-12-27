// packages/shared/src/utils/wib.test.ts

import { describe, expect, it } from 'vitest';
import {
  calculateAttendanceRate,
  formatDuration,
  getWibMonthRange,
  getWibWeekRange,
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
});
