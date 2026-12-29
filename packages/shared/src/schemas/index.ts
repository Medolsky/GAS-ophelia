// packages/shared/src/schemas/index.ts

import { z } from 'zod';
import {
  ATTENDANCE_STATUSES,
  EXEMPTION_STATUSES,
  NOTIFICATION_CATEGORIES,
  REPORT_FORMATS,
  REPORT_TYPES,
  SESSION_EVENT_TYPES,
  SESSION_STATUSES,
} from '../constants/session.js';
import { ROLE_CODES } from '../constants/rbac.js';

export const dateStringSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Format tanggal harus YYYY-MM-DD');

export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

// Auth Schemas
export const loginSchema = z.object({
  identifier: z.string().min(2).max(255), // username or email
  password: z.string().min(6).max(200),
  totpCode: z.string().length(6).regex(/^\d{6}$/).optional(),
});

export const forgotPasswordSchema = z.object({
  email: z.string().email(),
});

export const resetPasswordSchema = z.object({
  token: z.string().min(16),
  newPassword: z.string().min(8).max(200),
});

export const verify2faSchema = z.object({
  totpCode: z.string().length(6).regex(/^\d{6}$/),
});

export const disable2faSchema = z.object({
  password: z.string().min(6),
  totpCode: z.string().length(6).regex(/^\d{6}$/),
});

// Bridge Schemas
export const bridgeCharacterSchema = z.object({
  citizenId: z.string().min(1).max(64),
  firstName: z.string().max(75).nullable().optional(),
  lastName: z.string().max(75).nullable().optional(),
  characterName: z.string().min(1).max(150),
});

export const bridgeIdentifiersSchema = z.object({
  steamHex: z.string().max(128).nullable().optional(),
  license: z.string().max(128).nullable().optional(),
  license2: z.string().max(128).nullable().optional(),
  discordId: z.string().max(128).nullable().optional(),
  fivemId: z.string().max(128).nullable().optional(),
});

export const bridgeGangPayloadSchema = z.object({
  name: z.string().min(1).max(64),
  label: z.string().min(1).max(120),
  gradeName: z.string().max(80).default('Member'),
  gradeLevel: z.number().int().min(0).default(0),
});

export const bridgeRegisterSchema = z.object({
  serverSlug: z.string().min(1).max(64),
  bridgeVersion: z.string().min(1).max(32),
  qboxVersion: z.string().max(32).nullable().optional(),
  onlinePlayerCount: z.number().int().min(0).default(0),
});

export const bridgeGangsSyncSchema = z.object({
  serverSlug: z.string().min(1).max(64),
  gangs: z.array(
    z.object({
      gangKey: z.string().min(1).max(64),
      label: z.string().min(1).max(120),
      grades: z
        .array(
          z.object({
            level: z.number().int().min(0),
            name: z.string().min(1).max(80),
            isBoss: z.boolean().default(false),
          })
        )
        .default([]),
    })
  ),
});

export const bridgeRosterSyncSchema = z.object({
  serverSlug: z.string().min(1).max(64),
  reconcileGangKey: z.string().min(1).max(64).optional(),
  members: z
    .array(
      z.object({
        citizenId: z.string().min(1).max(64),
        characterName: z.string().min(1).max(150),
        firstName: z.string().max(75).nullable().optional(),
        lastName: z.string().max(75).nullable().optional(),
        primaryLicense: z.string().max(128).nullable().optional(),
        gangKey: z.string().min(1).max(64),
        gangLabel: z.string().min(1).max(120).optional(),
        gradeLevel: z.number().int().min(0).default(0),
        gradeName: z.string().max(80).default('Member'),
      })
    )
    .max(250),
});

export const bridgeSessionStartSchema = z.object({
  idempotencyKey: z.string().min(4).max(128),
  sessionId: z.string().uuid(),
  serverSlug: z.string().min(1).max(64),
  eventAt: z.string().datetime(),
  bridgeVersion: z.string().max(32).default('1.0.0'),
  character: bridgeCharacterSchema,
  identifiers: bridgeIdentifiersSchema.default({}),
  gang: bridgeGangPayloadSchema,
});

export const bridgeSessionCloseSchema = z.object({
  idempotencyKey: z.string().min(4).max(128),
  sessionId: z.string().uuid(),
  serverSlug: z.string().min(1).max(64),
  eventAt: z.string().datetime(),
  closeReason: z.string().max(64).default('PLAYER_DROPPED'),
  sequenceNo: z.number().int().min(0).optional(),
});

export const bridgeHeartbeatSchema = z.object({
  serverSlug: z.string().min(1).max(64),
  bridgeVersion: z.string().max(32).default('1.0.0'),
  queueDepth: z.number().int().min(0).default(0),
  sentAt: z.string().datetime(),
  sessions: z.array(
    z.object({
      sessionId: z.string().uuid(),
      citizenId: z.string().min(1).max(64),
      gangKey: z.string().min(1).max(64),
      sequenceNo: z.number().int().min(0),
      timestamp: z.string().datetime(),
    })
  ),
});

export const bridgeCheckpointSchema = z.object({
  idempotencyKey: z.string().min(4).max(128),
  sessionId: z.string().uuid(),
  serverSlug: z.string().min(1).max(64),
  eventAt: z.string().datetime(),
  sequenceNo: z.number().int().min(0),
});

export const bridgeEventItemSchema = z.object({
  idempotencyKey: z.string().min(4).max(128),
  eventType: z.enum(SESSION_EVENT_TYPES),
  sessionId: z.string().uuid().optional(),
  newSessionId: z.string().uuid().optional(),
  eventAt: z.string().datetime(),
  sequenceNo: z.number().int().min(0).optional(),
  character: bridgeCharacterSchema.optional(),
  identifiers: bridgeIdentifiersSchema.optional(),
  gang: bridgeGangPayloadSchema.optional(),
  previousGangKey: z.string().max(64).nullable().optional(),
  closeReason: z.string().max(64).optional(),
});

export const bridgeEventsBatchSchema = z.object({
  serverSlug: z.string().min(1).max(64),
  bridgeVersion: z.string().max(32).default('1.0.0'),
  events: z.array(bridgeEventItemSchema).min(1).max(100),
});

export const bridgeReconcileSchema = z.object({
  serverSlug: z.string().min(1).max(64),
  bridgeVersion: z.string().max(32).default('1.0.0'),
  reconciledAt: z.string().datetime(),
  previousCheckpoints: z
    .array(
      z.object({
        sessionId: z.string().uuid(),
        lastCheckpointAt: z.string().datetime(),
      })
    )
    .default([]),
  onlinePlayers: z
    .array(
      z.object({
        sessionId: z.string().uuid(),
        character: bridgeCharacterSchema,
        identifiers: bridgeIdentifiersSchema.default({}),
        gang: bridgeGangPayloadSchema,
      })
    )
    .default([]),
});

// Gang Schemas
export const createGangSchema = z.object({
  serverId: z.string().uuid().optional(),
  gangKey: z.string().min(1).max(64).regex(/^[a-z0-9_-]+$/i, 'Gang key hanya huruf, angka, - atau _'),
  label: z.string().min(1).max(120),
  colorHex: z.string().regex(/^#[0-9A-Fa-f]{6}$/).nullable().optional(),
  monitoringEnabled: z.boolean().default(true),
  discordRoleId: z.string().max(32).nullable().optional(),
  discordChannelId: z.string().max(32).nullable().optional(),
});

export const updateGangSchema = createGangSchema.partial().omit({ serverId: true });

export const updateGangRulesSchema = z.object({
  minDailyMinutes: z.number().int().min(1).max(1440),
  weeklyTargetMinutes: z.number().int().min(10).max(200000),
  monthlyTargetMinutes: z.number().int().min(30).max(600000),
  requiredDaysPerWeek: z.number().int().min(1).max(7),
  activeWeekdays: z.array(z.number().int().min(1).max(7)).min(1).max(7),
  inactivityWarningDays: z.number().int().min(1).max(60),
  inactivityInactiveDays: z.number().int().min(2).max(90),
  inactivityCriticalDays: z.number().int().min(3).max(180),
});

// Exemption Schemas
export const createExemptionSchema = z.object({
  playerId: z.string().uuid(),
  gangId: z.string().uuid(),
  startDate: dateStringSchema,
  endDate: dateStringSchema,
  reason: z.string().min(3).max(1000),
});

export const reviewExemptionSchema = z.object({
  status: z.enum(['APPROVED', 'REJECTED', 'REVOKED']),
  reviewNote: z.string().max(500).optional(),
});

// Reports Schemas
export const createReportJobSchema = z.object({
  reportType: z.enum(REPORT_TYPES),
  format: z.enum(REPORT_FORMATS),
  gangId: z.string().uuid().optional(),
  playerId: z.string().uuid().optional(),
  startDate: dateStringSchema,
  endDate: dateStringSchema,
  status: z.enum(ATTENDANCE_STATUSES).optional(),
});

// Notifications Schemas
export const upsertNotificationSettingSchema = z.object({
  serverId: z.string().uuid().optional(),
  gangId: z.string().uuid().nullable().optional(),
  category: z.enum(NOTIFICATION_CATEGORIES),
  discordChannelId: z.string().min(16).max(32),
  isEnabled: z.boolean().default(true),
  batchIntervalSec: z.number().int().min(0).max(3600).default(0),
  mentionRoleId: z.string().max(32).nullable().optional(),
});

// User & Server Schemas
export const createUserSchema = z.object({
  username: z.string().min(3).max(64).regex(/^[a-zA-Z0-9._-]+$/),
  email: z.string().email(),
  displayName: z.string().min(2).max(120),
  password: z.string().min(8).max(200),
  roleCode: z.enum([
    ROLE_CODES.SUPER_ADMIN,
    ROLE_CODES.ADMIN,
    ROLE_CODES.FACTION_MANAGEMENT,
    ROLE_CODES.GANG_LEADER,
    ROLE_CODES.GANG_CO_LEADER,
    ROLE_CODES.MEMBER,
  ]),
  gangId: z.string().uuid().nullable().optional(),
  linkedPlayerId: z.string().uuid().nullable().optional(),
});

export const createServerSchema = z.object({
  serverSlug: z.string().min(2).max(64).regex(/^[a-z0-9-]+$/),
  name: z.string().min(2).max(120),
  framework: z.string().default('qbox'),
  heartbeatIntervalSec: z.number().int().min(15).max(300).default(60),
});

export const invalidateSessionSchema = z.object({
  reason: z.string().min(3).max(500),
});

export const PLAYTIME_RESET_PERIODS = ['weekly', 'monthly', 'all_time'] as const;
export type PlaytimeResetPeriod = (typeof PLAYTIME_RESET_PERIODS)[number];

export const playtimeResetSchema = z.object({
  period: z.enum(PLAYTIME_RESET_PERIODS),
  password: z.string().min(1, 'Password wajib diisi.').max(200),
  gangKey: z.string().trim().max(64).optional(),
  gangId: z.string().uuid().optional(),
  reason: z.string().trim().max(300).optional(),
});

export const updatePlaytimeResetPasswordSchema = z.object({
  newPassword: z.string().min(6, 'Password reset minimal 6 karakter.').max(200),
});

export type SessionStatusFilter = (typeof SESSION_STATUSES)[number];
export type ExemptionStatusFilter = (typeof EXEMPTION_STATUSES)[number];
