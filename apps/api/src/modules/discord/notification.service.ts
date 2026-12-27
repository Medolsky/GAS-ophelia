// apps/api/src/modules/discord/notification.service.ts
// Routes notifications to notification_outbox with anti-spam digest batching for login/logout

import { prisma, type NotificationCategory, type Prisma } from '@gas/db';

interface DigestItem {
  category: 'PLAYER_LOGIN' | 'PLAYER_LOGOUT';
  characterName: string;
  gangLabel: string;
  timestamp: string;
}

const digestBuffers = new Map<
  string,
  {
    serverId: string;
    channelId: string;
    mentionRoleId: string | null;
    category: 'PLAYER_LOGIN' | 'PLAYER_LOGOUT';
    items: DigestItem[];
  }
>();

export async function dispatchDiscordNotification(params: {
  serverId: string;
  gangId?: string | null;
  category: NotificationCategory;
  title: string;
  payload: Record<string, unknown>;
}) {
  const scopeKeys = params.gangId ? [params.gangId, 'GLOBAL'] : ['GLOBAL'];
  const settings = await prisma.notificationSetting.findMany({
    where: {
      serverId: params.serverId,
      scopeKey: { in: scopeKeys },
      category: params.category,
      isEnabled: true,
    },
  });

  for (const setting of settings) {
    if (
      (params.category === 'PLAYER_LOGIN' || params.category === 'PLAYER_LOGOUT') &&
      setting.batchIntervalSec > 0
    ) {
      const key = `${setting.serverId}:${setting.discordChannelId}:${params.category}`;
      let buf = digestBuffers.get(key);
      if (!buf) {
        buf = {
          serverId: setting.serverId,
          channelId: setting.discordChannelId,
          mentionRoleId: setting.mentionRoleId,
          category: params.category,
          items: [],
        };
        digestBuffers.set(key, buf);
      }
      buf.items.push({
        category: params.category,
        characterName: String(params.payload.characterName ?? 'Unknown'),
        gangLabel: String(params.payload.gangLabel ?? '-'),
        timestamp: String(params.payload.timestamp ?? new Date().toISOString()),
      });
      continue;
    }

    await prisma.notificationOutbox.create({
      data: {
        serverId: setting.serverId,
        category: params.category,
        discordChannelId: setting.discordChannelId,
        mentionRoleId: setting.mentionRoleId,
        title: params.title,
        payloadJson: params.payload as Prisma.InputJsonValue,
        status: 'PENDING',
      },
    });
  }
}

export async function flushLoginLogoutDigests() {
  for (const [key, buf] of digestBuffers.entries()) {
    if (buf.items.length === 0) {
      digestBuffers.delete(key);
      continue;
    }
    const items = buf.items.splice(0, buf.items.length);
    digestBuffers.delete(key);

    await prisma.notificationOutbox.create({
      data: {
        serverId: buf.serverId,
        category: buf.category,
        discordChannelId: buf.channelId,
        mentionRoleId: buf.mentionRoleId,
        title:
          buf.category === 'PLAYER_LOGIN'
            ? `Ringkasan Login Anggota (${items.length})`
            : `Ringkasan Logout Anggota (${items.length})`,
        payloadJson: {
          digest: true,
          count: items.length,
          items,
        } as unknown as Prisma.InputJsonValue,
        status: 'PENDING',
      },
    });
  }
}
