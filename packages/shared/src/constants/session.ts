// packages/shared/src/constants/session.ts

export const SESSION_STATUSES = ['ACTIVE', 'CLOSED', 'INTERRUPTED', 'RECOVERED', 'INVALID'] as const;
export type SessionStatus = (typeof SESSION_STATUSES)[number];

export const SESSION_EVENT_TYPES = [
  'SESSION_START',
  'HEARTBEAT',
  'CHECKPOINT',
  'GANG_SWITCH',
  'GRADE_CHANGE',
  'SESSION_CLOSE',
  'RECOVERY_CLOSE',
  'ADMIN_INVALIDATE',
] as const;
export type SessionEventType = (typeof SESSION_EVENT_TYPES)[number];

export const ATTENDANCE_STATUSES = ['PRESENT', 'PARTIAL', 'ABSENT', 'EXEMPT'] as const;
export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number];

export const INACTIVITY_TIERS = ['NORMAL', 'WARNING', 'INACTIVE', 'CRITICAL'] as const;
export type InactivityTier = (typeof INACTIVITY_TIERS)[number];

export const NOTIFICATION_CATEGORIES = [
  'PLAYER_LOGIN',
  'PLAYER_LOGOUT',
  'GANG_CHANGE',
  'GANG_MEMBER_ADDED',
  'GANG_MEMBER_REMOVED',
  'DAILY_REPORT',
  'WEEKLY_REPORT',
  'MONTHLY_REPORT',
  'INACTIVE_ALERT',
  'BRIDGE_OFFLINE',
  'BRIDGE_RECONNECTED',
  'API_ERROR',
] as const;
export type NotificationCategory = (typeof NOTIFICATION_CATEGORIES)[number];

export const IDENTIFIER_TYPES = [
  'STEAM_HEX',
  'LICENSE',
  'LICENSE2',
  'DISCORD_ID',
  'FIVEM_ID',
  'CITIZEN_ID',
] as const;
export type IdentifierType = (typeof IDENTIFIER_TYPES)[number];

export const EXEMPTION_STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'REVOKED'] as const;
export type ExemptionStatus = (typeof EXEMPTION_STATUSES)[number];

export const REPORT_TYPES = [
  'GANG_DAILY',
  'GANG_WEEKLY',
  'GANG_MONTHLY',
  'MEMBER',
  'GLOBAL',
  'INACTIVE',
  'RANKING',
] as const;
export type ReportType = (typeof REPORT_TYPES)[number];

export const REPORT_FORMATS = ['PDF', 'XLSX', 'CSV'] as const;
export type ReportFormat = (typeof REPORT_FORMATS)[number];
