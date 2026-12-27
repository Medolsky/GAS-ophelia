// apps/bot/src/workers/outbox-poller.ts
// Polls apps/api notification outbox and dispatches formatted embeds to Discord channels

import type { Client, TextBasedChannel } from 'discord.js';
import { formatDuration, formatWibDateTime } from '@gas/shared';
import { gasApiRequest } from '../client/api-client.js';
import { botEnv } from '../config/env.js';
import { baseEmbed, COLORS } from '../embeds/formatters.js';

interface OutboxItem {
  id: string;
  category: string;
  discordChannelId: string;
  mentionRoleId: string | null;
  title: string;
  payloadJson: Record<string, unknown>;
}

function buildNotificationEmbed(item: OutboxItem) {
  const p = item.payloadJson;
  let color: number = COLORS.COBALT;

  if (item.category === 'BRIDGE_OFFLINE' || item.category === 'API_ERROR') color = COLORS.ROSE;
  else if (item.category === 'BRIDGE_RECONNECTED' || item.category === 'PLAYER_LOGIN') color = COLORS.EMERALD;
  else if (item.category === 'INACTIVE_ALERT' || item.category === 'GANG_CHANGE') color = COLORS.AMBER;

  const embed = baseEmbed(item.title, color);

  if (p.digest && Array.isArray(p.items)) {
    const lines = (p.items as Array<{ characterName: string; gangLabel: string; timestamp: string }>)
      .slice(0, 25)
      .map((x) => `• **${x.characterName}** (${x.gangLabel}) — ${formatWibDateTime(x.timestamp)}`);
    embed.setDescription(lines.join('\n') || 'Tidak ada item.');
    return embed;
  }

  if (item.category === 'DAILY_REPORT' && Array.isArray(p.gangs)) {
    const lines = (
      p.gangs as Array<{ gangLabel: string; present: number; total: number; playtime: string; rate: string }>
    ).map((g) => `• **${g.gangLabel}** — Hadir ${g.present}/${g.total} (${g.rate}) · Playtime: ${g.playtime}`);
    embed.setDescription(lines.join('\n') || 'Belum ada aktivitas pada periode ini.');
    return embed;
  }

  if (item.category === 'INACTIVE_ALERT' && Array.isArray(p.members)) {
    const lines = (
      p.members as Array<{ tier: string; characterName: string; gangLabel: string; inactiveDays: number }>
    ).map((m) => `• **[${m.tier}]** ${m.characterName} (${m.gangLabel}) — ${m.inactiveDays} hari pasif`);
    embed.setDescription(lines.join('\n'));
    return embed;
  }

  const fields = Object.entries(p)
    .slice(0, 8)
    .map(([k, v]) => ({
      name: k,
      value: k === 'durationSec' && typeof v === 'number' ? formatDuration(v) : String(v ?? '—'),
      inline: true,
    }));

  if (fields.length > 0) embed.addFields(fields);
  return embed;
}

export function startOutboxPoller(client: Client) {
  let busy = false;

  const tick = async () => {
    if (busy || !client.isReady()) return;
    busy = true;
    try {
      const items = await gasApiRequest<OutboxItem[]>('/discord/bot/outbox');
      for (const item of items) {
        try {
          const content = item.mentionRoleId ? `<@&${item.mentionRoleId}>` : undefined;
          const embed = buildNotificationEmbed(item);
          let delivered = false;
          try {
            const channel = await client.channels.fetch(item.discordChannelId);
            if (channel && channel.isTextBased() && 'send' in channel) {
              await (channel as TextBasedChannel & { send: Function }).send({
                content,
                embeds: [embed],
              });
              delivered = true;
            }
          } catch {
            // Fall back to configured webhook if direct channel send fails
          }
          if (!delivered && botEnv.DISCORD_WEBHOOK_URL) {
            const whRes = await fetch(botEnv.DISCORD_WEBHOOK_URL, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ content, embeds: [embed.toJSON()] }),
            });
            if (!whRes.ok) {
              throw new Error(`Webhook dispatch gagal (HTTP ${whRes.status}).`);
            }
            delivered = true;
          }
          if (!delivered) {
            throw new Error(`Channel ${item.discordChannelId} tidak dapat dikirimi pesan teks.`);
          }
          await gasApiRequest(`/discord/bot/outbox/${item.id}/ack`, {
            method: 'POST',
            body: { success: true },
          });
        } catch (sendErr) {
          await gasApiRequest(`/discord/bot/outbox/${item.id}/ack`, {
            method: 'POST',
            body: {
              success: false,
              error: sendErr instanceof Error ? sendErr.message : 'Send failed',
            },
          }).catch(() => {});
        }
      }
    } catch {
      // Backend temporarily unavailable; next interval will retry
    } finally {
      busy = false;
    }
  };

  return setInterval(tick, botEnv.BOT_POLL_INTERVAL_MS);
}
