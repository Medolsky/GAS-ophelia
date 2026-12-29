// apps/api/src/modules/playtime/playtime-reset.service.test.ts

import { describe, expect, it } from 'vitest';
import {
  calcSegmentOverlapSec,
  emptyResetState,
  resolvePlaytimeCutoffs,
  type PlaytimeResetState,
} from './playtime-reset.service.js';

describe('playtime-reset watermark math', () => {
  const todayWib = '2026-12-30'; // Wednesday in WIB

  // Segment 1: Previous month (Nov 20, 2026 10:00–12:00 WIB -> 03:00–05:00 UTC) = 2h
  const segNov = {
    segmentStartAt: new Date('2026-11-20T03:00:00.000Z'),
    segmentEndAt: new Date('2026-11-20T05:00:00.000Z'),
    durationSec: 7200,
  };

  // Segment 2: Earlier this month, prior week (Dec 10, 2026 10:00–13:00 WIB -> 03:00–06:00 UTC) = 3h
  const segDecEarlier = {
    segmentStartAt: new Date('2026-12-10T03:00:00.000Z'),
    segmentEndAt: new Date('2026-12-10T06:00:00.000Z'),
    durationSec: 10800,
  };

  // Segment 3: Earlier this week (Mon Dec 28, 2026 14:00–15:00 WIB -> 07:00–08:00 UTC) = 1h
  const segThisWeek = {
    segmentStartAt: new Date('2026-12-28T07:00:00.000Z'),
    segmentEndAt: new Date('2026-12-28T08:00:00.000Z'),
    durationSec: 3600,
  };

  // Segment 4: Today spanning across reset (Dec 30, 2026 20:00–22:00 WIB -> 13:00–15:00 UTC) = 2h
  const segTodaySpanning = {
    segmentStartAt: new Date('2026-12-30T13:00:00.000Z'),
    segmentEndAt: new Date('2026-12-30T15:00:00.000Z'),
    durationSec: 7200,
  };

  const allSegs = [segNov, segDecEarlier, segThisWeek, segTodaySpanning];

  function sumWithState(state: PlaytimeResetState, gangId?: string) {
    const c = resolvePlaytimeCutoffs(state, todayWib, gangId);
    return {
      todaySec: allSegs.reduce((s, x) => s + calcSegmentOverlapSec(x, c.todayStartUtc, c.todayEndUtc), 0),
      weekSec: allSegs.reduce((s, x) => s + calcSegmentOverlapSec(x, c.weekStartUtc, c.weekEndUtc), 0),
      monthSec: allSegs.reduce((s, x) => s + calcSegmentOverlapSec(x, c.monthStartUtc, c.monthEndUtc), 0),
      totalSec: allSegs.reduce((s, x) => s + calcSegmentOverlapSec(x, c.allTimeStartUtc, null), 0),
      activeResets: c.activeResets,
    };
  }

  it('aggregates full playtime when no reset watermark is active', () => {
    const res = sumWithState(emptyResetState());
    expect(res.todaySec).toBe(7200);       // 2h
    expect(res.weekSec).toBe(10800);       // 1h + 2h = 3h
    expect(res.monthSec).toBe(21600);      // 3h + 1h + 2h = 6h
    expect(res.totalSec).toBe(28800);      // 2h + 3h + 1h + 2h = 8h
    expect(res.activeResets).toEqual({
      weeklyResetAt: null,
      monthlyResetAt: null,
      allTimeResetAt: null,
    });
  });

  it('resets ONLY weekly playtime (and clips mid-session accurately) without wiping monthly or all-time', () => {
    const state = emptyResetState();
    // Reset at Dec 30 21:00 WIB (14:00 UTC) — halfway through segTodaySpanning!
    state.global.weeklyResetAt = '2026-12-30T14:00:00.000Z';

    const res = sumWithState(state);
    expect(res.todaySec).toBe(7200);       // Today untouched
    expect(res.weekSec).toBe(3600);        // Only 21:00–22:00 WIB (1h) post-reset
    expect(res.monthSec).toBe(21600);      // Monthly untouched (6h)
    expect(res.totalSec).toBe(28800);      // All Time untouched (8h)
    expect(res.activeResets.weeklyResetAt).toBe('2026-12-30T14:00:00.000Z');
    expect(res.activeResets.monthlyResetAt).toBeNull();
    expect(res.activeResets.allTimeResetAt).toBeNull();
  });

  it('resets ONLY monthly playtime without wiping all-time', () => {
    const state = emptyResetState();
    // Reset monthly at Dec 30 22:00 WIB (15:00 UTC)
    state.global.monthlyResetAt = '2026-12-30T15:00:00.000Z';

    const res = sumWithState(state);
    expect(res.monthSec).toBe(0);
    expect(res.totalSec).toBe(28800);      // All Time still 8h
    expect(res.activeResets.monthlyResetAt).toBe('2026-12-30T15:00:00.000Z');
    expect(res.activeResets.allTimeResetAt).toBeNull();
  });

  it('resets all-time and cascades floor to today, weekly, and monthly', () => {
    const state = emptyResetState();
    state.global.allTimeResetAt = '2026-12-30T14:30:00.000Z'; // 21:30 WIB -> 30m left in segTodaySpanning

    const res = sumWithState(state);
    expect(res.todaySec).toBe(1800);
    expect(res.weekSec).toBe(1800);
    expect(res.monthSec).toBe(1800);
    expect(res.totalSec).toBe(1800);
    expect(res.activeResets.allTimeResetAt).toBe('2026-12-30T14:30:00.000Z');
  });

  it('isolates per-gang reset watermarks from other gangs', () => {
    const state = emptyResetState();
    state.byGang['gang-a'] = {
      weeklyResetAt: '2026-12-30T15:00:00.000Z',
      monthlyResetAt: null,
      allTimeResetAt: null,
    };

    const resGangA = sumWithState(state, 'gang-a');
    const resGangB = sumWithState(state, 'gang-b');

    expect(resGangA.weekSec).toBe(0);
    expect(resGangB.weekSec).toBe(10800);
  });

  it('ignores older weekly watermark once a new calendar week starts', () => {
    const state = emptyResetState();
    state.global.weeklyResetAt = '2026-12-20T15:00:00.000Z'; // Previous week

    const res = sumWithState(state);
    expect(res.weekSec).toBe(10800);
    expect(res.activeResets.weeklyResetAt).toBeNull();
  });
});
