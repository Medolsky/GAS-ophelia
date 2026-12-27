// packages/shared/src/utils/wib.ts
// Asia/Jakarta (WIB) fixed UTC+7 calendar mathematics

export const WIB_TIMEZONE = 'Asia/Jakarta';
export const WIB_OFFSET_HOURS = 7;
export const WIB_OFFSET_MS = WIB_OFFSET_HOURS * 60 * 60 * 1000;

export interface DailySegment {
  attendanceDate: string; // YYYY-MM-DD in Asia/Jakarta
  segmentStartAt: Date;   // UTC
  segmentEndAt: Date;     // UTC
  durationSec: number;
}

/**
 * Formats a UTC Date into an Asia/Jakarta YYYY-MM-DD calendar date string.
 */
export function toWibDateString(utcDate: Date): string {
  const shifted = new Date(utcDate.getTime() + WIB_OFFSET_MS);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Parses a YYYY-MM-DD WIB calendar date string to a UTC Date representing 00:00:00.000 WIB.
 */
export function startOfWibDayUtc(dateStr: string): Date {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d, 0, 0, 0, 0) - WIB_OFFSET_MS);
}

/**
 * Parses a YYYY-MM-DD WIB calendar date string to a UTC Date representing 23:59:59.999 WIB.
 */
export function endOfWibDayUtc(dateStr: string): Date {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d, 23, 59, 59, 999) - WIB_OFFSET_MS);
}

/**
 * Converts a YYYY-MM-DD calendar date string into a midnight UTC Date object
 * suitable for storing into a SQL DATE column without shifting days.
 */
export function parseSqlDate(dateStr: string): Date {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d, 0, 0, 0, 0));
}

export function formatSqlDate(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Adds N calendar days to a YYYY-MM-DD string.
 */
export function addCalendarDays(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const next = new Date(Date.UTC(y, m - 1, d + days, 0, 0, 0, 0));
  return formatSqlDate(next);
}

/**
 * Returns ISO weekday (1 = Monday ... 7 = Sunday) for a YYYY-MM-DD date string.
 */
export function getIsoWeekday(dateStr: string): number {
  const [y, m, d] = dateStr.split('-').map(Number);
  const day = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return day === 0 ? 7 : day;
}

/**
 * Lists all YYYY-MM-DD strings inclusively from startDate to endDate.
 */
export function enumerateDateRange(startDate: string, endDate: string): string[] {
  const dates: string[] = [];
  let cursor = startDate;
  while (cursor <= endDate) {
    dates.push(cursor);
    cursor = addCalendarDays(cursor, 1);
  }
  return dates;
}

/**
 * Returns the Monday..Sunday WIB bounds for the week containing dateStr.
 */
export function getWibWeekRange(dateStr: string): { startDate: string; endDate: string } {
  const weekday = getIsoWeekday(dateStr); // 1=Mon..7=Sun
  const startDate = addCalendarDays(dateStr, -(weekday - 1));
  const endDate = addCalendarDays(startDate, 6);
  return { startDate, endDate };
}

/**
 * Returns the 1st..last day WIB bounds for YYYY-MM (or any YYYY-MM-DD date inside that month).
 */
export function getWibMonthRange(monthOrDateStr: string): { startDate: string; endDate: string } {
  const parts = monthOrDateStr.split('-').map(Number);
  const y = parts[0];
  const m = parts[1];
  const startDate = `${y}-${String(m).padStart(2, '0')}-01`;
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const endDate = `${y}-${String(m).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
  return { startDate, endDate };
}

/**
 * Splits a UTC interval [loginAtUtc, endAtUtc] across Asia/Jakarta midnight boundaries.
 */
export function splitSessionByWibDate(loginAtUtc: Date, endAtUtc: Date): DailySegment[] {
  if (endAtUtc.getTime() <= loginAtUtc.getTime()) return [];

  const segments: DailySegment[] = [];
  let cursorMs = loginAtUtc.getTime();
  const endMs = endAtUtc.getTime();

  while (cursorMs < endMs) {
    const wibMs = cursorMs + WIB_OFFSET_MS;
    const wibDate = new Date(wibMs);
    const yyyy = wibDate.getUTCFullYear();
    const mm = String(wibDate.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(wibDate.getUTCDate()).padStart(2, '0');
    const attendanceDate = `${yyyy}-${mm}-${dd}`;

    const nextWibMidnightMs = Date.UTC(
      wibDate.getUTCFullYear(),
      wibDate.getUTCMonth(),
      wibDate.getUTCDate() + 1,
      0,
      0,
      0,
      0
    );
    const nextUtcBoundaryMs = nextWibMidnightMs - WIB_OFFSET_MS;
    const sliceEndMs = Math.min(endMs, nextUtcBoundaryMs);
    const durationSec = Math.max(0, Math.floor((sliceEndMs - cursorMs) / 1000));

    segments.push({
      attendanceDate,
      segmentStartAt: new Date(cursorMs),
      segmentEndAt: new Date(sliceEndMs),
      durationSec,
    });

    cursorMs = sliceEndMs;
  }

  return segments;
}

/**
 * Formats seconds into human-readable Indonesian/compact duration (e.g., "2j 15m" or "45m").
 */
export function formatDuration(totalSec: number): string {
  const safe = Math.max(0, Math.floor(totalSec));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  if (hours > 0) {
    return `${hours}j ${minutes}m`;
  }
  const seconds = safe % 60;
  if (minutes > 0) {
    return `${minutes}m`;
  }
  return `${seconds}d`;
}

/**
 * Formats a UTC Date into WIB readable string: "27 Des 2026, 14:30 WIB".
 */
export function formatWibDateTime(date: Date | string | null | undefined): string {
  if (!date) return '—';
  const d = typeof date === 'string' ? new Date(date) : date;
  if (Number.isNaN(d.getTime())) return '—';
  const shifted = new Date(d.getTime() + WIB_OFFSET_MS);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
  const day = String(shifted.getUTCDate()).padStart(2, '0');
  const month = months[shifted.getUTCMonth()];
  const year = shifted.getUTCFullYear();
  const hh = String(shifted.getUTCHours()).padStart(2, '0');
  const mm = String(shifted.getUTCMinutes()).padStart(2, '0');
  return `${day} ${month} ${year}, ${hh}:${mm} WIB`;
}

/**
 * Calculates attendance rate taking approved exempt days out of denominator.
 */
export function calculateAttendanceRate(
  presentDays: number,
  scheduledRequiredDays: number,
  exemptDays: number
): number {
  const effectiveRequired = Math.max(0, scheduledRequiredDays - exemptDays);
  if (effectiveRequired === 0) return 100;
  const raw = (presentDays / effectiveRequired) * 100;
  return Math.min(100, Math.round(raw * 100) / 100);
}
