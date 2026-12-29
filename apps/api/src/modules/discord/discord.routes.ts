// apps/api/src/modules/discord/discord.routes.ts
// Discord OAuth2 Linking, Notification Settings, and Bot Internal API (powering all 17 commands)

import type { FastifyInstance } from 'fastify';
import { prisma } from '@gas/db';
import {
  calculateAttendanceRate,
  formatSqlDate,
  getWibMonthRange,
  getWibWeekRange,
  parseSqlDate,
  PERMISSIONS,
  ROLE_CODES,
  toWibDateString,
  upsertNotificationSettingSchema,
  type InactivityTier,
} from '@gas/shared';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { recordAuditLog } from '../../lib/audit-logger.js';
import { randomToken, sha256Hex } from '../../lib/crypto.js';
import { AppError, ok } from '../../lib/errors.js';
import {
  assertGangScope,
  requireAnyPermission,
  requireAuth,
} from '../../plugins/auth-context.js';
import {
  requireBotServiceAuth,
  requireLinkedDiscordUser,
} from '../../plugins/bot-auth.js';
import {
  computeInactivityList,
  computeMemberRanking,
} from '../attendance/attendance.engine.js';
import {
  calcSegmentOverlapSec,
  getPlaytimeResetState,
  resolvePlaytimeCutoffs,
  type PlaytimeCutoffs,
} from '../playtime/playtime-reset.service.js';

export async function discordRoutes(app: FastifyInstance) {
  // =========================================================================
  // WEB DASHBOARD DISCORD INTEGRATION ENDPOINTS
  // =========================================================================

  app.get('/discord/status', { preHandler: [requireAnyPermission(PERMISSIONS.DISCORD_READ)] }, async (request) => {
    const user = request.authUser!;
    const [myLink, linkedCount, notifCount, pendingOutbox] = await Promise.all([
      prisma.discordAccount.findUnique({ where: { userId: user.id } }),
      prisma.discordAccount.count(),
      prisma.notificationSetting.count({ where: { isEnabled: true } }),
      prisma.notificationOutbox.count({ where: { status: 'PENDING' } }),
    ]);

    return ok({
      oauthConfigured: Boolean(env.DISCORD_CLIENT_ID && env.DISCORD_CLIENT_SECRET),
      linkedAccountCount: linkedCount,
      activeNotificationChannels: notifCount,
      pendingOutboxCount: pendingOutbox,
      myAccount: myLink
        ? {
            discordUserId: myLink.discordUserId,
            discordUsername: myLink.discordUsername,
            verifiedVia: myLink.verifiedVia,
            linkedAt: myLink.linkedAt,
          }
        : null,
    });
  });

  app.post('/discord/link/initiate', { preHandler: [requireAuth] }, async (request) => {
    if (!env.DISCORD_CLIENT_ID) {
      throw new AppError(
        400,
        'DISCORD_NOT_CONFIGURED',
        'DISCORD_CLIENT_ID dan DISCORD_CLIENT_SECRET belum diisi di file .env.'
      );
    }

    const rawState = randomToken(24);
    await prisma.discordLinkToken.create({
      data: {
        userId: request.authUser!.id,
        stateTokenHash: sha256Hex(rawState),
        expiresAt: new Date(Date.now() + 10 * 60_000),
      },
    });

    const authorizeUrl = new URL('https://discord.com/api/oauth2/authorize');
    authorizeUrl.searchParams.set('client_id', env.DISCORD_CLIENT_ID);
    authorizeUrl.searchParams.set('redirect_uri', env.DISCORD_OAUTH_REDIRECT_URI);
    authorizeUrl.searchParams.set('response_type', 'code');
    authorizeUrl.searchParams.set('scope', 'identify');
    authorizeUrl.searchParams.set('state', rawState);

    return ok({ authorizeUrl: authorizeUrl.toString() });
  });

  app.get('/discord/link/callback', async (request, reply) => {
    const q = request.query as { code?: string; state?: string; error?: string };
    const redirectBase = `${env.WEB_PUBLIC_URL}/discord/link`;

    if (q.error || !q.code || !q.state) {
      return reply.redirect(`${redirectBase}?status=error&reason=cancelled`);
    }

    const tokenRow = await prisma.discordLinkToken.findUnique({
      where: { stateTokenHash: sha256Hex(q.state) },
    });

    if (!tokenRow || tokenRow.usedAt || tokenRow.expiresAt.getTime() <= Date.now()) {
      return reply.redirect(`${redirectBase}?status=error&reason=invalid_state`);
    }

    try {
      const form = new URLSearchParams({
        client_id: env.DISCORD_CLIENT_ID,
        client_secret: env.DISCORD_CLIENT_SECRET,
        grant_type: 'authorization_code',
        code: q.code,
        redirect_uri: env.DISCORD_OAUTH_REDIRECT_URI,
      });

      const tokenRes = await fetch('https://discord.com/api/oauth2/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form.toString(),
      });
      if (!tokenRes.ok) {
        return reply.redirect(`${redirectBase}?status=error&reason=oauth_exchange_failed`);
      }

      const tokenData = (await tokenRes.json()) as { access_token: string };
      const meRes = await fetch('https://discord.com/api/users/@me', {
        headers: { Authorization: `Bearer ${tokenData.access_token}` },
      });
      if (!meRes.ok) {
        return reply.redirect(`${redirectBase}?status=error&reason=discord_profile_failed`);
      }

      const discordUser = (await meRes.json()) as {
        id: string;
        username: string;
        global_name?: string | null;
        avatar?: string | null;
      };

      await prisma.$transaction([
        prisma.discordLinkToken.update({
          where: { id: tokenRow.id },
          data: { usedAt: new Date() },
        }),
        prisma.discordAccount.upsert({
          where: { userId: tokenRow.userId },
          update: {
            discordUserId: discordUser.id,
            discordUsername: discordUser.global_name || discordUser.username,
            discordAvatarHash: discordUser.avatar ?? null,
            verifiedVia: 'OAUTH2',
          },
          create: {
            userId: tokenRow.userId,
            discordUserId: discordUser.id,
            discordUsername: discordUser.global_name || discordUser.username,
            discordAvatarHash: discordUser.avatar ?? null,
            verifiedVia: 'OAUTH2',
          },
        }),
      ]);

      await recordAuditLog({
        actorUserId: tokenRow.userId,
        action: 'DISCORD_ACCOUNT_LINKED',
        targetType: 'DiscordAccount',
        targetId: discordUser.id,
        newValue: { discordUsername: discordUser.username },
        ipAddress: request.ip,
      });

      return reply.redirect(`${redirectBase}?status=success`);
    } catch {
      return reply.redirect(`${redirectBase}?status=error&reason=unexpected`);
    }
  });

  app.delete('/discord/link', { preHandler: [requireAuth] }, async (request) => {
    await prisma.discordAccount.deleteMany({ where: { userId: request.authUser!.id } });
    await recordAuditLog({
      actorUserId: request.authUser!.id,
      action: 'DISCORD_ACCOUNT_UNLINKED',
      targetType: 'User',
      targetId: request.authUser!.id,
      ipAddress: request.ip,
    });
    return ok({ unlinked: true });
  });

  app.get('/discord/notifications', { preHandler: [requireAnyPermission(PERMISSIONS.DISCORD_READ)] }, async () => {
    const settings = await prisma.notificationSetting.findMany({
      include: {
        gang: { select: { id: true, label: true, gangKey: true } },
        server: { select: { id: true, name: true, serverSlug: true } },
      },
      orderBy: [{ category: 'asc' }],
    });
    return ok(settings);
  });

  app.put(
    '/discord/notifications',
    { preHandler: [requireAnyPermission(PERMISSIONS.DISCORD_MANAGE)] },
    async (request) => {
      const body = upsertNotificationSettingSchema.parse(request.body);
      const server = body.serverId
        ? await prisma.server.findUnique({ where: { id: body.serverId } })
        : await prisma.server.findFirst({ where: { status: 'ACTIVE' } });
      if (!server) throw new AppError(400, 'SERVER_NOT_FOUND', 'Belum ada server aktif.');

      const scopeKey = body.gangId ?? 'GLOBAL';
      const saved = await prisma.notificationSetting.upsert({
        where: {
          serverId_scopeKey_category: {
            serverId: server.id,
            scopeKey,
            category: body.category,
          },
        },
        update: {
          discordChannelId: body.discordChannelId,
          isEnabled: body.isEnabled,
          batchIntervalSec: body.batchIntervalSec,
          mentionRoleId: body.mentionRoleId ?? null,
        },
        create: {
          serverId: server.id,
          gangId: body.gangId ?? null,
          scopeKey,
          category: body.category,
          discordChannelId: body.discordChannelId,
          isEnabled: body.isEnabled,
          batchIntervalSec: body.batchIntervalSec,
          mentionRoleId: body.mentionRoleId ?? null,
        },
      });

      await recordAuditLog({
        actorUserId: request.authUser!.id,
        action: 'DISCORD_NOTIFICATION_UPDATE',
        targetType: 'NotificationSetting',
        targetId: saved.id,
        newValue: saved,
        ipAddress: request.ip,
      });

      return ok(saved);
    }
  );

  // =========================================================================
  // DISCORD BOT INTERNAL API (ALL 17 SLASH COMMANDS + OUTBOX DISPATCH)
  // =========================================================================

  // Public guild status (/gas-status)
  app.get('/discord/bot/status', { preHandler: [requireBotServiceAuth] }, async () => {
    const [servers, gangsCount, membersCount, onlineCount] = await Promise.all([
      prisma.server.findMany({
        where: { status: 'ACTIVE' },
        include: { bridgeInstance: true },
      }),
      prisma.gang.count({ where: { isArchived: false, monitoringEnabled: true } }),
      prisma.player.count({ where: { currentGangId: { not: null } } }),
      prisma.player.count({ where: { currentGangId: { not: null }, isOnline: true } }),
    ]);

    return ok({
      todayWib: toWibDateString(new Date()),
      totalMonitoredGangs: gangsCount,
      totalRegisteredMembers: membersCount,
      onlineMembers: onlineCount,
      servers: servers.map((s) => ({
        name: s.name,
        slug: s.serverSlug,
        bridgeStatus: s.bridgeInstance?.status ?? 'OFFLINE',
        bridgeVersion: s.bridgeInstance?.bridgeVersion ?? '-',
        lastHeartbeatAt: s.bridgeInstance?.lastHeartbeatAt ?? null,
        onlinePlayerCount: s.bridgeInstance?.onlinePlayerCount ?? 0,
      })),
    });
  });

  // /gas-gangs
  app.get('/discord/bot/gangs', { preHandler: [requireLinkedDiscordUser] }, async () => {
    const gangs = await prisma.gang.findMany({
      where: { isArchived: false },
      include: {
        _count: { select: { currentMembers: true } },
        currentMembers: { where: { isOnline: true }, select: { id: true } },
      },
      orderBy: { label: 'asc' },
    });
    return ok(
      gangs.map((g) => ({
        gangKey: g.gangKey,
        label: g.label,
        monitoringEnabled: g.monitoringEnabled,
        memberCount: g._count.currentMembers,
        onlineCount: g.currentMembers.length,
      }))
    );
  });

  // /gas-my-attendance, /gas-my-playtime, /gas-my-history
  app.get('/discord/member', { preHandler: [requireLinkedDiscordUser] }, async (request) => {
    const user = request.authUser!;
    if (!user.linkedPlayerId) {
      throw new AppError(
        404,
        'PLAYER_NOT_BOUND',
        'Akun web Anda belum dihubungkan ke karakter FiveM oleh admin/leader.'
      );
    }

    const player = await prisma.player.findUnique({
      where: { id: user.linkedPlayerId },
      include: { currentGang: true },
    });
    if (!player) throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Data karakter tidak ditemukan.');

    const todayStr = toWibDateString(new Date());
    const month = getWibMonthRange(todayStr);

    const [playerSegments, monthDaily, recentSessions, resetState] = await Promise.all([
      prisma.sessionDailySegment.findMany({
        where: { playerId: player.id },
        select: { gangId: true, segmentStartAt: true, segmentEndAt: true, durationSec: true },
      }),
      prisma.attendanceDaily.findMany({
        where: {
          playerId: player.id,
          attendanceDate: { gte: parseSqlDate(month.startDate), lte: parseSqlDate(month.endDate) },
        },
      }),
      prisma.session.findMany({
        where: { playerId: player.id },
        include: { gang: { select: { label: true } } },
        orderBy: { loginAt: 'desc' },
        take: 10,
      }),
      getPlaytimeResetState(),
    ]);

    let todaySec = 0;
    let weekSec = 0;
    let monthSec = 0;
    for (const seg of playerSegments) {
      const c = resolvePlaytimeCutoffs(resetState, todayStr, seg.gangId);
      todaySec += calcSegmentOverlapSec(seg, c.todayStartUtc, c.todayEndUtc);
      weekSec += calcSegmentOverlapSec(seg, c.weekStartUtc, c.weekEndUtc);
      monthSec += calcSegmentOverlapSec(seg, c.monthStartUtc, c.monthEndUtc);
    }

    const todayRow = monthDaily.find((d) => formatSqlDate(d.attendanceDate) === todayStr);
    const presentDays = monthDaily.filter((d) => d.status === 'PRESENT').length;
    const exemptDays = monthDaily.filter((d) => d.status === 'EXEMPT').length;

    return ok({
      characterName: player.characterName,
      citizenId: player.citizenId,
      gangLabel: player.currentGang?.label ?? 'Tidak ada',
      gradeName: player.currentGradeName ?? '-',
      isOnline: player.isOnline,
      todayStatus: todayRow?.status ?? 'ABSENT',
      playtime: {
        todaySec,
        weekSec,
        monthSec,
      },
      monthlyAttendance: {
        presentDays,
        exemptDays,
        totalDays: monthDaily.length,
        attendanceRate:
          monthDaily.length > 0 ? calculateAttendanceRate(presentDays, monthDaily.length, exemptDays) : 0,
      },
      recentSessions: recentSessions.map((s) => ({
        gangLabel: s.gang.label,
        gradeName: s.gradeName,
        loginAt: s.loginAt,
        logoutAt: s.logoutAt,
        durationSec: s.durationSec,
        status: s.status,
      })),
    });
  });

  // Helper to resolve target gang for Leader/Admin bot commands
  async function resolveBotGangIds(user: NonNullable<typeof app.authUserDummy>, gangKey?: string) {
    if (gangKey) {
      const gang = await prisma.gang.findFirst({ where: { gangKey: gangKey.toLowerCase(), isArchived: false } });
      if (!gang) throw new AppError(404, 'RESOURCE_NOT_FOUND', `Gang "${gangKey}" tidak ditemukan.`);
      assertGangScope(user, gang.id);
      return [gang.id];
    }
    if (user.scope.type === 'GLOBAL') return undefined;
    if (user.scope.type === 'GANGS') return user.scope.gangIds;
    throw new AppError(403, 'FORBIDDEN_PERMISSION', 'Perintah ini khusus Gang Leader atau Admin.');
  }

  // /gas-members
  app.get('/discord/bot/gang-members', { preHandler: [requireLinkedDiscordUser] }, async (request) => {
    const user = request.authUser!;
    if (!user.permissions.has(PERMISSIONS.MEMBERS_READ_OWN_GANG) && !user.permissions.has(PERMISSIONS.MEMBERS_READ_ALL)) {
      throw new AppError(403, 'FORBIDDEN_PERMISSION', 'Akses ditolak. Khusus Co-Leader / Leader / Admin.');
    }
    const q = request.query as { gangKey?: string };
    const gangIds = await resolveBotGangIds(user, q.gangKey);
    const members = await prisma.player.findMany({
      where: gangIds ? { currentGangId: { in: gangIds } } : { currentGangId: { not: null } },
      include: { currentGang: { select: { label: true, gangKey: true } } },
      orderBy: [{ isOnline: 'desc' }, { currentGradeLevel: 'desc' }],
      take: 100,
    });

    const todayStr = toWibDateString(new Date());

    const playerIds = members.map((m) => m.id);
    const [segments, resetState] = await Promise.all([
      playerIds.length > 0
        ? prisma.sessionDailySegment.findMany({
            where: { playerId: { in: playerIds } },
            select: { playerId: true, gangId: true, segmentStartAt: true, segmentEndAt: true, durationSec: true },
          })
        : Promise.resolve([]),
      getPlaytimeResetState(),
    ]);

    const cutoffsByGang = new Map<string, PlaytimeCutoffs>();
    const getCutoffs = (gangId: string) => {
      let c = cutoffsByGang.get(gangId);
      if (!c) {
        c = resolvePlaytimeCutoffs(resetState, todayStr, gangId);
        cutoffsByGang.set(gangId, c);
      }
      return c;
    };

    const agg = new Map<string, { todaySec: number; weekSec: number; totalSec: number }>();
    for (const seg of segments) {
      const c = getCutoffs(seg.gangId);
      let bucket = agg.get(seg.playerId);
      if (!bucket) {
        bucket = { todaySec: 0, weekSec: 0, totalSec: 0 };
        agg.set(seg.playerId, bucket);
      }
      bucket.todaySec += calcSegmentOverlapSec(seg, c.todayStartUtc, c.todayEndUtc);
      bucket.weekSec += calcSegmentOverlapSec(seg, c.weekStartUtc, c.weekEndUtc);
      bucket.totalSec += calcSegmentOverlapSec(seg, c.allTimeStartUtc, null);
    }

    return ok(
      members.map((m) => {
        const stats = agg.get(m.id) ?? { todaySec: 0, weekSec: 0, totalSec: 0 };
        return {
          citizenId: m.citizenId,
          characterName: m.characterName,
          gangLabel: m.currentGang?.label ?? '-',
          gradeName: m.currentGradeName ?? 'Member',
          isOnline: m.isOnline,
          lastSeenAt: m.lastSeenAt,
          todayPlaytimeSec: stats.todaySec,
          weekPlaytimeSec: stats.weekSec,
          totalPlaytimeSec: stats.totalSec,
        };
      })
    );
  });

  // /gas-attendance, /gas-report, /gas-admin-report
  app.get('/discord/report', { preHandler: [requireLinkedDiscordUser] }, async (request) => {
    const user = request.authUser!;
    const q = request.query as { period?: 'daily' | 'weekly' | 'monthly'; gangKey?: string; scope?: string };
    const period = q.period ?? 'daily';
    const todayStr = toWibDateString(new Date());
    const range =
      period === 'daily'
        ? { startDate: todayStr, endDate: todayStr }
        : period === 'weekly'
          ? getWibWeekRange(todayStr)
          : getWibMonthRange(todayStr);

    if (q.scope === 'global' && !user.permissions.has(PERMISSIONS.REPORTS_EXPORT_GLOBAL)) {
      throw new AppError(403, 'FORBIDDEN_PERMISSION', 'Laporan global khusus Admin / Faction Management.');
    }

    const gangIds = q.scope === 'global' ? undefined : await resolveBotGangIds(user, q.gangKey);

    const rows = await prisma.attendanceDaily.findMany({
      where: {
        attendanceDate: { gte: parseSqlDate(range.startDate), lte: parseSqlDate(range.endDate) },
        ...(gangIds ? { gangId: { in: gangIds } } : {}),
      },
      include: { gang: { select: { id: true, label: true } }, player: { select: { characterName: true } } },
    });

    const present = rows.filter((r) => r.status === 'PRESENT').length;
    const exempt = rows.filter((r) => r.status === 'EXEMPT').length;
    const absent = rows.filter((r) => r.status === 'ABSENT' || r.status === 'PARTIAL').length;
    const totalSec = rows.reduce((s, r) => s + r.totalPlaytimeSec, 0);
    const ranking = await computeMemberRanking({
      startDate: range.startDate,
      endDate: range.endDate,
      gangIds,
      metric: 'total_playtime',
      limit: 5,
    });

    return ok({
      period,
      range,
      summary: {
        totalRecords: rows.length,
        present,
        absent,
        exempt,
        totalPlaytimeSec: totalSec,
        attendanceRate: rows.length > 0 ? calculateAttendanceRate(present, rows.length, exempt) : 0,
      },
      topMembers: ranking,
    });
  });

  // /gas-ranking
  app.get('/discord/bot/ranking', { preHandler: [requireLinkedDiscordUser] }, async (request) => {
    const user = request.authUser!;
    const q = request.query as {
      period?: 'daily' | 'weekly' | 'monthly';
      metric?: 'total_playtime' | 'attendance_rate' | 'attendance_days' | 'consistency';
      gangKey?: string;
    };
    const todayStr = toWibDateString(new Date());
    const period = q.period ?? 'weekly';
    const range =
      period === 'daily'
        ? { startDate: todayStr, endDate: todayStr }
        : period === 'weekly'
          ? getWibWeekRange(todayStr)
          : getWibMonthRange(todayStr);

    const gangIds =
      user.scope.type === 'GLOBAL'
        ? await resolveBotGangIds(user, q.gangKey)
        : user.scope.gangIds;

    const entries = await computeMemberRanking({
      startDate: range.startDate,
      endDate: range.endDate,
      gangIds,
      metric: q.metric ?? 'total_playtime',
      limit: 10,
    });
    return ok({ period, range, metric: q.metric ?? 'total_playtime', entries });
  });

  // /gas-inactive
  app.get('/discord/bot/inactive', { preHandler: [requireLinkedDiscordUser] }, async (request) => {
    const user = request.authUser!;
    const q = request.query as { gangKey?: string; tier?: InactivityTier };
    const gangIds = await resolveBotGangIds(user, q.gangKey);
    const list = await computeInactivityList({ gangIds, tierFilter: q.tier });
    return ok(list.filter((i) => (q.tier ? true : i.tier !== 'NORMAL')).slice(0, 20));
  });

  // /gas-member (Leader lookup inside own gang, no PII)
  app.get('/discord/bot/member-lookup', { preHandler: [requireLinkedDiscordUser] }, async (request) => {
    const user = request.authUser!;
    const { query } = z.object({ query: z.string().min(1) }).parse(request.query);
    const gangIds = user.scope.type === 'GLOBAL' ? undefined : user.scope.gangIds;

    const player = await prisma.player.findFirst({
      where: {
        ...(gangIds ? { currentGangId: { in: gangIds } } : {}),
        OR: [{ citizenId: query }, { characterName: { contains: query } }],
      },
      include: { currentGang: { select: { label: true } }, _count: { select: { sessions: true } } },
    });

    if (!player) throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Anggota tidak ditemukan dalam cakupan gang Anda.');

    const [segs, resetState] = await Promise.all([
      prisma.sessionDailySegment.findMany({
        where: { playerId: player.id },
        select: { gangId: true, segmentStartAt: true, segmentEndAt: true, durationSec: true },
      }),
      getPlaytimeResetState(),
    ]);
    const todayStr = toWibDateString(new Date());
    const totalPlaytimeSec = segs.reduce((acc, seg) => {
      const c = resolvePlaytimeCutoffs(resetState, todayStr, seg.gangId);
      return acc + calcSegmentOverlapSec(seg, c.allTimeStartUtc, null);
    }, 0);

    return ok({
      citizenId: player.citizenId,
      characterName: player.characterName,
      gangLabel: player.currentGang?.label ?? '-',
      gradeName: player.currentGradeName ?? '-',
      isOnline: player.isOnline,
      firstSeenAt: player.firstSeenAt,
      lastSeenAt: player.lastSeenAt,
      totalPlaytimeSec,
      totalSessions: player._count.sessions,
    });
  });

  // /gas-admin-overview
  app.get('/discord/bot/admin-overview', { preHandler: [requireLinkedDiscordUser] }, async (request) => {
    const user = request.authUser!;
    if (!user.permissions.has(PERMISSIONS.DASHBOARD_GLOBAL)) {
      throw new AppError(403, 'FORBIDDEN_PERMISSION', 'Khusus Faction Management / Admin / Super Admin.');
    }

    const todayStr = toWibDateString(new Date());
    const week = getWibWeekRange(todayStr);

    const [gangs, onlineMembers, totalMembers, todayDaily, resetState] = await Promise.all([
      prisma.gang.findMany({
        where: { isArchived: false },
        include: {
          currentMembers: { where: { isOnline: true }, select: { id: true } },
          _count: { select: { currentMembers: true } },
          sessionDailySegments: {
            where: {
              attendanceDate: { gte: parseSqlDate(week.startDate), lte: parseSqlDate(week.endDate) },
            },
            select: { segmentStartAt: true, segmentEndAt: true, durationSec: true },
          },
        },
      }),
      prisma.player.count({ where: { currentGangId: { not: null }, isOnline: true } }),
      prisma.player.count({ where: { currentGangId: { not: null } } }),
      prisma.attendanceDaily.findMany({
        where: { attendanceDate: parseSqlDate(todayStr) },
        select: { status: true },
      }),
      getPlaytimeResetState(),
    ]);

    const sortedGangs = gangs
      .map((g) => {
        const c = resolvePlaytimeCutoffs(resetState, todayStr, g.id);
        return {
          label: g.label,
          gangKey: g.gangKey,
          members: g._count.currentMembers,
          online: g.currentMembers.length,
          weeklyPlaytimeSec: g.sessionDailySegments.reduce(
            (s, x) => s + calcSegmentOverlapSec(x, c.weekStartUtc, c.weekEndUtc),
            0
          ),
        };
      })
      .sort((a, b) => b.weeklyPlaytimeSec - a.weeklyPlaytimeSec);

    const weeklyTotalPlaytimeSec = sortedGangs.reduce((s, g) => s + g.weeklyPlaytimeSec, 0);
    const present = todayDaily.filter((d) => d.status === 'PRESENT').length;
    const exempt = todayDaily.filter((d) => d.status === 'EXEMPT').length;

    return ok({
      todayWib: todayStr,
      totalGangs: gangs.length,
      totalMembers,
      onlineMembers,
      weeklyTotalPlaytimeSec,
      todayAttendanceRate:
        todayDaily.length > 0 ? calculateAttendanceRate(present, todayDaily.length, exempt) : 0,
      mostActiveGang: sortedGangs[0] ?? null,
      leastActiveGang: sortedGangs.length > 1 ? sortedGangs[sortedGangs.length - 1] : null,
      gangs: sortedGangs.slice(0, 10),
    });
  });

  // /gas-admin-player
  app.get('/discord/bot/admin-player', { preHandler: [requireLinkedDiscordUser] }, async (request) => {
    const user = request.authUser!;
    if (!user.roles.some((r) => r.code === ROLE_CODES.SUPER_ADMIN || r.code === ROLE_CODES.ADMIN)) {
      throw new AppError(403, 'FORBIDDEN_PERMISSION', 'Khusus Administrator / Super Admin.');
    }
    const { query } = z.object({ query: z.string().min(1) }).parse(request.query);
    const player = await prisma.player.findFirst({
      where: {
        OR: [
          { citizenId: query },
          { characterName: { contains: query } },
          { primaryLicense: { contains: query } },
        ],
      },
      include: {
        currentGang: { select: { label: true, gangKey: true } },
        identifiers: true,
        memberships: { include: { gang: { select: { label: true } } }, orderBy: { joinedAt: 'desc' }, take: 5 },
      },
    });
    if (!player) throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Player tidak ditemukan.');

    const [segs, resetState] = await Promise.all([
      prisma.sessionDailySegment.findMany({
        where: { playerId: player.id },
        select: { gangId: true, segmentStartAt: true, segmentEndAt: true, durationSec: true },
      }),
      getPlaytimeResetState(),
    ]);
    const todayStr = toWibDateString(new Date());
    const totalPlaytimeSec = segs.reduce((acc, seg) => {
      const c = resolvePlaytimeCutoffs(resetState, todayStr, seg.gangId);
      return acc + calcSegmentOverlapSec(seg, c.allTimeStartUtc, null);
    }, 0);

    return ok({
      citizenId: player.citizenId,
      characterName: player.characterName,
      currentGang: player.currentGang?.label ?? '-',
      gradeName: player.currentGradeName ?? '-',
      isOnline: player.isOnline,
      firstSeenAt: player.firstSeenAt,
      lastSeenAt: player.lastSeenAt,
      totalPlaytimeSec,
      identifiers: Object.fromEntries(player.identifiers.map((i) => [i.identifierType, i.identifierValue])),
      recentGangs: player.memberships.map((m) => `${m.gang.label} (${m.gradeName})`),
    });
  });

  // /gas-admin-gang
  app.get('/discord/bot/admin-gang', { preHandler: [requireLinkedDiscordUser] }, async (request) => {
    const user = request.authUser!;
    if (!user.permissions.has(PERMISSIONS.GANGS_READ_ALL)) {
      throw new AppError(403, 'FORBIDDEN_PERMISSION', 'Khusus Faction Management / Admin.');
    }
    const { gangKey } = z.object({ gangKey: z.string().min(1) }).parse(request.query);
    const gang = await prisma.gang.findFirst({
      where: { gangKey: gangKey.toLowerCase() },
      include: {
        attendanceRule: true,
        _count: { select: { currentMembers: true } },
        currentMembers: { where: { isOnline: true }, select: { id: true } },
      },
    });
    if (!gang) throw new AppError(404, 'RESOURCE_NOT_FOUND', `Gang "${gangKey}" tidak ditemukan.`);

    const todayStr = toWibDateString(new Date());
    const week = getWibWeekRange(todayStr);
    const [weekSegs, resetState] = await Promise.all([
      prisma.sessionDailySegment.findMany({
        where: {
          gangId: gang.id,
          attendanceDate: { gte: parseSqlDate(week.startDate), lte: parseSqlDate(week.endDate) },
        },
        select: { segmentStartAt: true, segmentEndAt: true, durationSec: true },
      }),
      getPlaytimeResetState(),
    ]);
    const cutoffs = resolvePlaytimeCutoffs(resetState, todayStr, gang.id);
    const weeklyPlaytimeSec = weekSegs.reduce(
      (s, x) => s + calcSegmentOverlapSec(x, cutoffs.weekStartUtc, cutoffs.weekEndUtc),
      0
    );

    return ok({
      gangKey: gang.gangKey,
      label: gang.label,
      monitoringEnabled: gang.monitoringEnabled,
      isArchived: gang.isArchived,
      memberCount: gang._count.currentMembers,
      onlineCount: gang.currentMembers.length,
      weeklyPlaytimeSec,
      minDailyMinutes: gang.attendanceRule?.minDailyMinutes ?? 30,
      weeklyTargetMinutes: gang.attendanceRule?.weeklyTargetMinutes ?? 600,
      monthlyTargetMinutes: gang.attendanceRule?.monthlyTargetMinutes ?? 72000,
    });
  });

  // /gas-admin-sync
  app.post('/discord/bot/sync', { preHandler: [requireLinkedDiscordUser] }, async (request) => {
    const user = request.authUser!;
    if (!user.permissions.has(PERMISSIONS.SERVERS_MANAGE)) {
      throw new AppError(403, 'FORBIDDEN_PERMISSION', 'Khusus Administrator / Super Admin.');
    }
    const res = await prisma.server.updateMany({
      where: { status: 'ACTIVE' },
      data: { configVersion: { increment: 1 } },
    });
    await recordAuditLog({
      actorUserId: user.id,
      actorType: 'DISCORD_BOT',
      action: 'BRIDGE_CONFIG_SYNC_REQUEST',
      targetType: 'Server',
      targetId: 'ALL_ACTIVE',
      newValue: { bumpedServers: res.count },
    });
    return ok({ syncedServers: res.count, triggeredAt: new Date().toISOString() });
  });

  // /gas-admin-health
  app.get('/discord/bot/health', { preHandler: [requireLinkedDiscordUser] }, async (request) => {
    const user = request.authUser!;
    if (!user.permissions.has(PERMISSIONS.SERVERS_READ)) {
      throw new AppError(403, 'FORBIDDEN_PERMISSION', 'Khusus Admin.');
    }
    const [bridges, activeSessions, pendingOutbox] = await Promise.all([
      prisma.bridgeInstance.findMany({ include: { server: true } }),
      prisma.session.count({ where: { status: 'ACTIVE' } }),
      prisma.notificationOutbox.count({ where: { status: 'PENDING' } }),
    ]);

    return ok({
      apiStatus: 'HEALTHY',
      databaseStatus: 'CONNECTED',
      activeSessions,
      pendingNotifications: pendingOutbox,
      uptimeSec: Math.floor(process.uptime()),
      bridges: bridges.map((b) => ({
        serverName: b.server.name,
        serverSlug: b.server.serverSlug,
        status: b.status,
        version: b.bridgeVersion,
        queueDepth: b.queueDepth,
        lastHeartbeatAt: b.lastHeartbeatAt,
      })),
    });
  });

  // Bot Outbox Poll & Acknowledge
  app.get('/discord/bot/outbox', { preHandler: [requireBotServiceAuth] }, async () => {
    const items = await prisma.notificationOutbox.findMany({
      where: { status: 'PENDING', attempts: { lt: 5 } },
      orderBy: { createdAt: 'asc' },
      take: 25,
    });
    return ok(items);
  });

  app.post('/discord/bot/outbox/:id/ack', { preHandler: [requireBotServiceAuth] }, async (request) => {
    const { id } = request.params as { id: string };
    const body = z
      .object({
        success: z.boolean(),
        error: z.string().optional(),
        discordMessageId: z.string().max(32).optional(),
      })
      .parse(request.body);

    const updated = await prisma.notificationOutbox.update({
      where: { id },
      data: body.success
        ? { status: 'SENT', sentAt: new Date(), attempts: { increment: 1 } }
        : {
            status: 'FAILED',
            lastError: body.error ?? 'Discord send failed',
            attempts: { increment: 1 },
          },
    });

    if (body.success && body.discordMessageId && updated.gangId) {
      const payload = updated.payloadJson as Record<string, unknown> | null;
      if (payload?.boardType === 'GANG_ROSTER_BOARD' && payload?.updateInPlace === true) {
        await prisma.gang
          .update({
            where: { id: updated.gangId },
            data: { discordRosterMessageId: body.discordMessageId },
          })
          .catch(() => {});
      }
    }

    return ok(updated);
  });
}

// Type helper only
declare module 'fastify' {
  interface FastifyInstance {
    authUserDummy?: import('../../plugins/auth-context.js').AuthUserContext;
  }
}
