// apps/api/src/lib/audit-logger.ts

import { prisma, type Prisma } from '@gas/db';

const SENSITIVE_KEYS = new Set([
  'password',
  'passwordHash',
  'password_hash',
  'secret',
  'secretEnc',
  'secret_enc',
  'totpSecretEnc',
  'totp_secret_enc',
  'apiKey',
]);

function redactObject(value: unknown): unknown {
  if (!value || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(redactObject);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    out[k] = SENSITIVE_KEYS.has(k) ? '[REDACTED]' : redactObject(v);
  }
  return out;
}

export async function recordAuditLog(params: {
  actorUserId?: string | null;
  actorType?: 'USER' | 'SYSTEM' | 'BRIDGE' | 'DISCORD_BOT' | 'PUBLIC_PASSWORD';
  action: string;
  targetType: string;
  targetId: string;
  previousValue?: unknown;
  newValue?: unknown;
  reason?: string | null;
  ipAddress?: string | null;
}) {
  await prisma.auditLog.create({
    data: {
      actorUserId: params.actorUserId ?? null,
      actorType: params.actorType ?? 'USER',
      action: params.action,
      targetType: params.targetType,
      targetId: params.targetId,
      previousValue:
        params.previousValue !== undefined
          ? (redactObject(params.previousValue) as Prisma.InputJsonValue)
          : undefined,
      newValue:
        params.newValue !== undefined
          ? (redactObject(params.newValue) as Prisma.InputJsonValue)
          : undefined,
      reason: params.reason ?? null,
      ipAddress: params.ipAddress ?? null,
    },
  });
}
