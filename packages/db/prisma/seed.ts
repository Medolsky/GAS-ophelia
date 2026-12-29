// packages/db/prisma/seed.ts

import { resolve } from 'node:path';
import dotenv from 'dotenv';
import { createCipheriv, createHash, randomBytes } from 'node:crypto';
import { PrismaClient } from '@prisma/client';

dotenv.config({ path: resolve(process.cwd(), '../../.env') });
dotenv.config();
import {
  DEFAULT_ROLE_PERMISSIONS,
  PERMISSION_CATALOG,
  ROLE_CODES,
  ROLE_DEFINITIONS,
} from '@gas/shared';
import { hashPassword } from '../src/password.js';

const prisma = new PrismaClient();

function encryptSecret(plain: string): string {
  const rawKey =
    process.env.APP_ENCRYPTION_KEY ??
    '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  const key = Buffer.from(rawKey.slice(0, 64), 'hex');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

async function main() {
  console.log('[GAS Seed] Seeding roles & permissions...');

  // 1. Permissions
  const permissionMap = new Map<string, string>();
  for (const perm of PERMISSION_CATALOG) {
    const row = await prisma.permission.upsert({
      where: { code: perm.code },
      update: { module: perm.module, description: perm.description },
      create: { code: perm.code, module: perm.module, description: perm.description },
    });
    permissionMap.set(perm.code, row.id);
  }

  // 2. Roles & RolePermissions
  const roleMap = new Map<string, string>();
  for (const roleDef of ROLE_DEFINITIONS) {
    const role = await prisma.role.upsert({
      where: { code: roleDef.code },
      update: { name: roleDef.name, hierarchyLevel: roleDef.hierarchyLevel },
      create: {
        code: roleDef.code,
        name: roleDef.name,
        hierarchyLevel: roleDef.hierarchyLevel,
        isSystem: true,
      },
    });
    roleMap.set(roleDef.code, role.id);

    const permCodes = DEFAULT_ROLE_PERMISSIONS[roleDef.code];
    for (const permCode of permCodes) {
      const permissionId = permissionMap.get(permCode);
      if (!permissionId) continue;
      await prisma.rolePermission.upsert({
        where: { roleId_permissionId: { roleId: role.id, permissionId } },
        update: {},
        create: { roleId: role.id, permissionId },
      });
    }
  }

  // 3. Default Super Admin account
  const adminPasswordHash = await hashPassword(process.env.SEED_ADMIN_PASSWORD ?? 'AdminGas123!');
  const superAdmin = await prisma.user.upsert({
    where: { username: 'superadmin' },
    update: {},
    create: {
      username: 'superadmin',
      email: 'admin@gas.local',
      passwordHash: adminPasswordHash,
      displayName: 'Server Owner',
      status: 'ACTIVE',
    },
  });

  const superAdminRoleId = roleMap.get(ROLE_CODES.SUPER_ADMIN)!;
  const existingAdminRole = await prisma.userRole.findFirst({
    where: { userId: superAdmin.id, roleId: superAdminRoleId, gangId: null },
  });
  if (!existingAdminRole) {
    await prisma.userRole.create({
      data: {
        userId: superAdmin.id,
        roleId: superAdminRoleId,
        gangId: null,
        assignedBy: superAdmin.id,
      },
    });
  }

  // 4. Default FiveM Server & API Key
  const server = await prisma.server.upsert({
    where: { serverSlug: 'main-city' },
    update: {},
    create: {
      serverSlug: 'main-city',
      name: 'Main City Roleplay',
      framework: 'qbox',
      status: 'ACTIVE',
      configVersion: 1,
      heartbeatIntervalSec: 60,
    },
  });

  const existingKey = await prisma.serverApiKey.findFirst({
    where: { serverId: server.id, isActive: true },
  });

  if (!existingKey) {
    const keyId = randomBytes(6).toString('hex');
    const secret = randomBytes(24).toString('hex');
    const secretHash = createHash('sha256').update(secret).digest('hex');
    await prisma.serverApiKey.create({
      data: {
        serverId: server.id,
        keyId,
        secretHash,
        secretEnc: encryptSecret(secret),
        label: 'Initial Main City Key',
        isActive: true,
      },
    });
    console.log(`[GAS Seed] Generated Bridge API Key (save once): gas_${keyId}.${secret}`);
  }

  // 5. Default Attendance Rule for Server (Target bulanan gang: AVG 1200 jam = 72000 menit)
  await prisma.attendanceRule.upsert({
    where: { serverId_scopeKey: { serverId: server.id, scopeKey: 'DEFAULT' } },
    update: {
      monthlyTargetMinutes: 72000,
    },
    create: {
      serverId: server.id,
      gangId: null,
      scopeKey: 'DEFAULT',
      minDailyMinutes: 30,
      weeklyTargetMinutes: 600,
      monthlyTargetMinutes: 72000,
      requiredDaysPerWeek: 5,
      activeWeekdays: [1, 2, 3, 4, 5, 6, 7],
      inactivityWarningDays: 3,
      inactivityInactiveDays: 7,
      inactivityCriticalDays: 14,
      updatedBy: superAdmin.id,
    },
  });

  // 6. OPHELIA / Qbox Gangs, Grades, & Discord Role / Room Chat Bindings
  const opheliaGangs: Array<{
    gangKey: string;
    label: string;
    colorHex: string;
    discordRoleId: string | null;
    discordChannelId?: string | null;
    grades: Array<{ level: number; name: string; isBoss?: boolean }>;
  }> = [
    {
      gangKey: 'ht',
      label: 'High Table',
      colorHex: '#080d01',
      discordRoleId: '1553258961321595000',
      grades: [
        { level: 0, name: 'Hitman' },
        { level: 1, name: 'Intelligence' },
        { level: 2, name: 'Consigliere' },
        { level: 3, name: 'Business' },
        { level: 4, name: 'Field Operative' },
        { level: 5, name: 'Ajudicator', isBoss: true },
        { level: 6, name: 'Boss', isBoss: true },
      ],
    },
    {
      gangKey: 'oc',
      label: 'Oliver Casper',
      colorHex: '#ff4800',
      discordRoleId: '1532388456959836322',
      grades: [
        { level: 1, name: 'Relation' },
        { level: 2, name: 'Homies' },
        { level: 3, name: 'Shoot Caller' },
        { level: 4, name: 'Under OG', isBoss: true },
        { level: 5, name: 'OG', isBoss: true },
      ],
    },
    {
      gangKey: 'crimson',
      label: 'CRIMSON',
      colorHex: '#ff0000',
      discordRoleId: '1555554460904718427',
      discordChannelId: '1556669075688661082',
      grades: [
        { level: 1, name: 'YOUNG BLOODS' },
        { level: 2, name: 'HOMIES' },
        { level: 3, name: 'HOOD PRESS' },
        { level: 4, name: 'UNDER OG', isBoss: true },
        { level: 5, name: 'OG', isBoss: true },
      ],
    },
    {
      gangKey: 'anf',
      label: 'ANF',
      colorHex: '#ff00c3',
      discordRoleId: '1558106552840495144',
      grades: [
        { level: 0, name: 'Soldados' },
        { level: 1, name: 'Sicarios Elite' },
        { level: 2, name: 'Jefes de Zona' },
        { level: 3, name: 'Generales Del Cartel' },
        { level: 4, name: 'Comandantes', isBoss: true },
        { level: 5, name: 'Jefe Maximo', isBoss: true },
      ],
    },
    {
      gangKey: 'wbp',
      label: 'WBP',
      colorHex: '#7807a5',
      discordRoleId: '1556662518166855730',
      discordChannelId: '1562156330985197650',
      grades: [
        { level: 1, name: 'YB' },
        { level: 2, name: 'SOULDIER' },
        { level: 3, name: 'SHOT CALLER' },
        { level: 4, name: 'UNDER OG', isBoss: true },
        { level: 5, name: 'OG', isBoss: true },
      ],
    },
    {
      gangKey: 'detroit43',
      label: 'Detroit43',
      colorHex: '#8ebedf',
      discordRoleId: '1532387612642246777',
      grades: [
        { level: 0, name: 'Neighbor' },
        { level: 1, name: 'YB' },
        { level: 2, name: 'OYB' },
        { level: 3, name: 'Hood Press', isBoss: true },
        { level: 4, name: 'OG', isBoss: true },
      ],
    },
    {
      gangKey: 'ruthlessmc',
      label: 'RUTHLESS MC',
      colorHex: '#ad9470',
      discordRoleId: '1527307245925437542',
      discordChannelId: '1570327823271596134',
      grades: [
        { level: 1, name: 'Member' },
        { level: 2, name: 'Road Captain' },
        { level: 3, name: 'Sergeant At Arms' },
        { level: 4, name: 'Vice President', isBoss: true },
        { level: 5, name: 'President', isBoss: true },
      ],
    },
    {
      gangKey: 'sindicato',
      label: 'Sindicato De Castaño',
      colorHex: '#a59ae6',
      discordRoleId: '1526441933017190461',
      grades: [
        { level: 1, name: 'Soldado' },
        { level: 2, name: 'CAPOREGIME' },
        { level: 3, name: 'Contadores' },
        { level: 4, name: 'El Estado Mayor', isBoss: true },
        { level: 5, name: 'El Patrón', isBoss: true },
      ],
    },
    {
      gangKey: 'crb',
      label: 'Caferacer Batavia',
      colorHex: '#1abc9c',
      discordRoleId: '1555555425968070776',
      discordChannelId: '1569701063928455168',
      grades: [
        { level: 0, name: 'Prospect' },
        { level: 1, name: 'Originally' },
        { level: 2, name: 'Road Captain' },
        { level: 3, name: 'Secretary', isBoss: true },
        { level: 4, name: 'Sergeant At Arms', isBoss: true },
        { level: 5, name: 'Vice President', isBoss: true },
        { level: 6, name: 'President', isBoss: true },
      ],
    },
    {
      gangKey: 'eliteglobal',
      label: 'ELITE GLOBAL',
      colorHex: '#905a38',
      discordRoleId: '1556662471144509481',
      discordChannelId: '1576147115497885706',
      grades: [
        { level: 0, name: 'Soldato' },
        { level: 1, name: 'Caporegime' },
        { level: 2, name: 'Consigliere' },
        { level: 3, name: 'Sottocapo' },
        { level: 4, name: 'Don', isBoss: true },
      ],
    },
    {
      gangKey: 'vanity',
      label: 'Vanity Gang',
      colorHex: '#3B82F6',
      discordRoleId: null,
      grades: [
        { level: 0, name: 'HANGAROUND' },
        { level: 1, name: 'MEMBER' },
        { level: 2, name: 'Secretary' },
        { level: 3, name: 'Under OG', isBoss: true },
        { level: 4, name: 'OG', isBoss: true },
      ],
    },
    {
      gangKey: 'wtph',
      label: 'Fraksi WTPH',
      colorHex: '#3B82F6',
      discordRoleId: null,
      grades: [
        { level: 0, name: 'Relasi' },
        { level: 1, name: 'Anggota' },
        { level: 2, name: 'Brankas' },
        { level: 3, name: 'Under OG', isBoss: true },
        { level: 4, name: 'OG', isBoss: true },
      ],
    },
    {
      gangKey: 'xyk',
      label: 'XYK Gang',
      colorHex: '#3B82F6',
      discordRoleId: null,
      grades: [
        { level: 0, name: 'HANGAROUND' },
        { level: 1, name: 'MEMBER' },
        { level: 2, name: 'CONSIGLIERE' },
        { level: 3, name: 'HIGH RANK', isBoss: true },
        { level: 4, name: 'BOSS', isBoss: true },
      ],
    },
    {
      gangKey: 'ballas',
      label: 'Ballas',
      colorHex: '#64748b',
      discordRoleId: null,
      grades: [
        { level: 0, name: 'Recruit' },
        { level: 1, name: 'Enforcer' },
        { level: 2, name: 'Shot Caller' },
        { level: 3, name: 'Boss', isBoss: true },
      ],
    },
    {
      gangKey: 'cartel',
      label: 'Cartel',
      colorHex: '#64748b',
      discordRoleId: null,
      grades: [
        { level: 0, name: 'Recruit' },
        { level: 1, name: 'Enforcer' },
        { level: 2, name: 'Shot Caller' },
        { level: 3, name: 'Boss', isBoss: true },
      ],
    },
    {
      gangKey: 'families',
      label: 'Families',
      colorHex: '#64748b',
      discordRoleId: null,
      grades: [
        { level: 0, name: 'Recruit' },
        { level: 1, name: 'Enforcer' },
        { level: 2, name: 'Shot Caller' },
        { level: 3, name: 'Boss', isBoss: true },
      ],
    },
    {
      gangKey: 'lostmc',
      label: 'The Lost MC',
      colorHex: '#64748b',
      discordRoleId: null,
      grades: [
        { level: 0, name: 'Recruit' },
        { level: 1, name: 'Enforcer' },
        { level: 2, name: 'Shot Caller' },
        { level: 3, name: 'Boss', isBoss: true },
      ],
    },
    {
      gangKey: 'triads',
      label: 'Triads',
      colorHex: '#64748b',
      discordRoleId: null,
      grades: [
        { level: 0, name: 'Recruit' },
        { level: 1, name: 'Enforcer' },
        { level: 2, name: 'Shot Caller' },
        { level: 3, name: 'Boss', isBoss: true },
      ],
    },
    {
      gangKey: 'vagos',
      label: 'Vagos',
      colorHex: '#64748b',
      discordRoleId: null,
      grades: [
        { level: 0, name: 'Recruit' },
        { level: 1, name: 'Enforcer' },
        { level: 2, name: 'Shot Caller' },
        { level: 3, name: 'Boss', isBoss: true },
      ],
    },
  ];

  for (const g of opheliaGangs) {
    const gangRow = await prisma.gang.upsert({
      where: { serverId_gangKey: { serverId: server.id, gangKey: g.gangKey } },
      update: {
        label: g.label,
        colorHex: g.colorHex,
        discordRoleId: g.discordRoleId,
        ...(g.discordChannelId ? { discordChannelId: g.discordChannelId } : {}),
      },
      create: {
        serverId: server.id,
        gangKey: g.gangKey,
        label: g.label,
        colorHex: g.colorHex,
        monitoringEnabled: true,
        discordRoleId: g.discordRoleId,
        discordChannelId: g.discordChannelId ?? null,
      },
    });

    for (const gr of g.grades) {
      await prisma.gangGrade.upsert({
        where: { gangId_gradeLevel: { gangId: gangRow.id, gradeLevel: gr.level } },
        update: { gradeName: gr.name, isLeadership: Boolean(gr.isBoss) },
        create: {
          gangId: gangRow.id,
          gradeLevel: gr.level,
          gradeName: gr.name,
          isLeadership: Boolean(gr.isBoss),
        },
      });
    }
  }

  // Global Discord notification defaults (connect/disconnect spam disabled by default; per-gang rooms handle roster boards)
  const defaultDiscordChannelId = '1557251046093492264';
  const defaultNotifCategories = [
    { category: 'PLAYER_LOGIN', isEnabled: false, batchIntervalSec: 300 },
    { category: 'PLAYER_LOGOUT', isEnabled: false, batchIntervalSec: 300 },
    { category: 'GANG_CHANGE', isEnabled: false, batchIntervalSec: 0 },
    { category: 'GANG_MEMBER_ADDED', isEnabled: false, batchIntervalSec: 0 },
    { category: 'DAILY_REPORT', isEnabled: true, batchIntervalSec: 0 },
    { category: 'WEEKLY_REPORT', isEnabled: true, batchIntervalSec: 0 },
    { category: 'MONTHLY_REPORT', isEnabled: true, batchIntervalSec: 0 },
    { category: 'INACTIVE_ALERT', isEnabled: true, batchIntervalSec: 0 },
    { category: 'BRIDGE_OFFLINE', isEnabled: true, batchIntervalSec: 0 },
    { category: 'BRIDGE_RECONNECTED', isEnabled: false, batchIntervalSec: 0 },
  ] as const;

  for (const n of defaultNotifCategories) {
    await prisma.notificationSetting.upsert({
      where: {
        serverId_scopeKey_category: {
          serverId: server.id,
          scopeKey: 'GLOBAL',
          category: n.category,
        },
      },
      update: {
        discordChannelId: defaultDiscordChannelId,
        isEnabled: n.isEnabled,
        batchIntervalSec: n.batchIntervalSec,
      },
      create: {
        serverId: server.id,
        gangId: null,
        scopeKey: 'GLOBAL',
        category: n.category,
        discordChannelId: defaultDiscordChannelId,
        isEnabled: n.isEnabled,
        batchIntervalSec: n.batchIntervalSec,
      },
    });
  }

  await prisma.server.update({
    where: { id: server.id },
    data: { configVersion: { increment: 1 } },
  });

  // 7. Default System Settings
  const defaultSettings: Array<{ key: string; valueJson: unknown; description: string }> = [
    {
      key: 'timezone',
      valueJson: { tz: 'Asia/Jakarta', label: 'WIB (UTC+7)' },
      description: 'Zona waktu operasional untuk perhitungan kalender, dashboard, dan laporan Discord.',
    },
    {
      key: 'attendance.defaults',
      valueJson: {
        minDailyMinutes: 30,
        weeklyTargetMinutes: 600,
        monthlyTargetMinutes: 72000,
        monthlyGangTargetHours: 1200,
        requiredDaysPerWeek: 5,
        attendanceWindowStartHour: 19,
        attendanceWindowEndHour: 2,
        discordRosterScheduleHoursWib: [0, 3, 6, 9, 12, 15, 18, 21],
      },
      description:
        'Target absensi default seluruh gang (AVG 1.200 jam/bulan, jam absensi 19:00–02:00 WIB, update Discord setiap 3 jam).',
    },
    {
      key: 'bridge.defaults',
      valueJson: {
        heartbeatIntervalSec: 60,
        staleSessionMultiplier: 3,
        recoveryGraceSec: 180,
      },
      description: 'Kebijakan heartbeat dan pemulihan sesi untuk FiveM Bridge.',
    },
    {
      key: 'security.lockout',
      valueJson: { maxFailedAttempts: 5, lockoutMinutes: 15 },
      description: 'Batas percobaan login gagal sebelum akun dikunci sementara.',
    },
    {
      key: 'retention.exports',
      valueJson: { exportTtlHours: 24, rawEventRetentionDays: 365 },
      description: 'Kebijakan retensi file export dan histori event.',
    },
  ];

  for (const setting of defaultSettings) {
    await prisma.systemSetting.upsert({
      where: { key: setting.key },
      update: {},
      create: {
        key: setting.key,
        valueJson: setting.valueJson as object,
        description: setting.description,
        updatedBy: superAdmin.id,
      },
    });
  }

  console.log('[GAS Seed] Complete! Default Super Admin: username=superadmin | password=AdminGas123!');
}

main()
  .catch((err) => {
    console.error('[GAS Seed] Error:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
