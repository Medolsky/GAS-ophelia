// apps/bot/src/workers/outbox-poller.ts
// Polls apps/api notification outbox and dispatches formatted embeds to per-gang Discord channels

import type { Client, EmbedBuilder, Message, TextBasedChannel } from 'discord.js';
import { formatDuration, formatWibDateTime } from '@gas/shared';
import { gasApiRequest } from '../client/api-client.js';
import { botEnv } from '../config/env.js';
import { baseEmbed, COLORS } from '../embeds/formatters.js';

interface OutboxItem {
  id: string;
  gangId?: string | null;
  category: string;
  discordChannelId: string;
  mentionRoleId: string | null;
  title: string;
  payloadJson: Record<string, unknown>;
}

interface RosterMemberPayload {
  characterName: string;
  citizenId: string;
  gradeName: string;
  isOnline: boolean;
  todayPlaytimeSec: number;
  weekPlaytimeSec: number;
  monthPlaytimeSec?: number;
  totalPlaytimeSec: number;
}

function parseHexColor(hex: unknown): number {
  if (typeof hex === 'string' && /^#[0-9a-fA-F]{6}$/.test(hex)) {
    return parseInt(hex.slice(1), 16);
  }
  return COLORS.COBALT;
}

function formatPlaytimeCell(sec: number): string {
  if (!sec || sec <= 0) return '0m';
  return formatDuration(sec);
}

function fitText(text: string, width: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= width) return clean.padEnd(width, ' ');
  return `${clean.slice(0, width - 1)}…`;
}

function buildAlignedTable(rows: RosterMemberPayload[], startIndex: number): string {
  const COL_NO = 2;
  const COL_NAME = 20;
  const COL_MONTH = 8;
  const COL_TOTAL = 8;

  const header = `${'No'.padEnd(COL_NO)}  ${'Nama'.padEnd(COL_NAME)}  ${'Bulan'.padStart(COL_MONTH)}  ${'All Time'.padStart(COL_TOTAL)}`;
  const divider = '─'.repeat(header.length);
  const body = rows.map((m, idx) => {
    const no = String(startIndex + idx + 1).padStart(COL_NO, '0');
    const name = fitText(m.characterName, COL_NAME);
    const month = formatPlaytimeCell(m.monthPlaytimeSec ?? m.todayPlaytimeSec).padStart(COL_MONTH, ' ');
    const total = formatPlaytimeCell(m.totalPlaytimeSec).padStart(COL_TOTAL, ' ');
    return `${no}  ${name}  ${month}  ${total}`;
  });

  return ['```text', header, divider, ...body, '```'].join('\n');
}

function buildGangRosterEmbeds(item: OutboxItem): EmbedBuilder[] {
  const p = item.payloadJson;
  const color = parseHexColor(p.colorHex);
  const members = Array.isArray(p.members) ? (p.members as RosterMemberPayload[]) : [];
  const onlineCount = typeof p.onlineCount === 'number' ? p.onlineCount : 0;
  const totalMembers = typeof p.totalMembers === 'number' ? p.totalMembers : members.length;
  const totalMonth = typeof p.totalMonthPlaytimeSec === 'number' ? p.totalMonthPlaytimeSec : 0;
  const monthlyTargetHours = typeof p.monthlyTargetHours === 'number' ? p.monthlyTargetHours : 1200;
  const monthlyProgressPct = typeof p.monthlyProgressPct === 'number' ? p.monthlyProgressPct : 0;
  const totalAll = typeof p.totalAllTimePlaytimeSec === 'number' ? p.totalAllTimePlaytimeSec : 0;
  const periodLabel = typeof p.periodLabel === 'string' ? p.periodLabel : 'Live Roster & Playtime';
  const attendanceWindowLabel =
    typeof p.attendanceWindowLabel === 'string' ? p.attendanceWindowLabel : '19:00 – 02:00 WIB';
  const scheduleLabel =
    typeof p.scheduleLabel === 'string'
      ? p.scheduleLabel
      : 'Tiap 3 jam (00, 03, 06, 09, 12, 15, 18, 21 WIB)';

  const summaryHeader = [
    `**${periodLabel}**`,
    `Anggota: **${totalMembers}** (${onlineCount} Online)  ·  All Time: **${formatPlaytimeCell(totalAll)}**`,
    `Bulan Ini: **${formatPlaytimeCell(totalMonth)} / ${monthlyTargetHours.toLocaleString('id-ID')}j** (${monthlyProgressPct}%)`,
    `Absensi: **${attendanceWindowLabel}**  ·  Update: ${scheduleLabel}`,
  ].join('\n');

  if (members.length === 0) {
    return [
      baseEmbed(item.title, color).setDescription(
        `${summaryHeader}\n\nBelum ada pemegang kunci gang terdeteksi di server FiveM.`
      ),
    ];
  }

  // Keep total combined embed characters safely under Discord's 6,000-character message limit
  const MAX_DISPLAY = 60;
  const shown = members.slice(0, MAX_DISPLAY);
  const hiddenCount = members.length - shown.length;

  const embeds: EmbedBuilder[] = [];
  const CHUNK_SIZE = 30;
  for (let i = 0; i < shown.length; i += CHUNK_SIZE) {
    const chunk = shown.slice(i, i + CHUNK_SIZE);
    const isFirst = i === 0;
    const isLast = i + CHUNK_SIZE >= shown.length;
    const title = isFirst
      ? item.title
      : `${item.title} (Lanjutan ${Math.floor(i / CHUNK_SIZE) + 1})`;
    const tableBlock = buildAlignedTable(chunk, i);
    const extraNote =
      isLast && hiddenCount > 0
        ? `\n*... dan ${hiddenCount} anggota lainnya (lihat lengkap di Web Dashboard).*`
        : '';
    const body = isFirst
      ? `${summaryHeader}\n${tableBlock}${extraNote}`
      : `${tableBlock}${extraNote}`;
    embeds.push(baseEmbed(title, color).setDescription(body.slice(0, 4000)));
  }

  return embeds;
}

function buildNotificationEmbeds(item: OutboxItem): EmbedBuilder[] {
  const p = item.payloadJson;
  if (p.boardType === 'GANG_ROSTER_BOARD') {
    return buildGangRosterEmbeds(item);
  }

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
    return [embed];
  }

  if (item.category === 'DAILY_REPORT' && Array.isArray(p.gangs)) {
    const lines = (
      p.gangs as Array<{ gangLabel: string; present: number; total: number; playtime: string; rate: string }>
    ).map((g) => `• **${g.gangLabel}** — Hadir ${g.present}/${g.total} (${g.rate}) · Playtime: ${g.playtime}`);
    embed.setDescription(lines.join('\n') || 'Belum ada aktivitas pada periode ini.');
    return [embed];
  }

  if (item.category === 'INACTIVE_ALERT' && Array.isArray(p.members)) {
    const lines = (
      p.members as Array<{ tier: string; characterName: string; gangLabel: string; inactiveDays: number }>
    ).map((m) => `• **[${m.tier}]** ${m.characterName} (${m.gangLabel}) — ${m.inactiveDays} hari pasif`);
    embed.setDescription(lines.join('\n'));
    return [embed];
  }

  const fields = Object.entries(p)
    .slice(0, 8)
    .map(([k, v]) => ({
      name: k,
      value: k === 'durationSec' && typeof v === 'number' ? formatDuration(v) : String(v ?? '—'),
      inline: true,
    }));

  if (fields.length > 0) embed.addFields(fields);
  return [embed];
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
          const embeds = buildNotificationEmbeds(item);
          const isGangScoped = Boolean(item.gangId);
          const updateInPlace =
            item.payloadJson?.boardType === 'GANG_ROSTER_BOARD' &&
            item.payloadJson?.updateInPlace === true;
          const existingMessageId =
            typeof item.payloadJson?.existingMessageId === 'string'
              ? item.payloadJson.existingMessageId
              : null;

          let delivered = false;
          let discordMessageId: string | undefined;

          try {
            const channel = await client.channels.fetch(item.discordChannelId);
            if (channel && channel.isTextBased() && 'send' in channel) {
              const textChannel = channel as TextBasedChannel & {
                send: (opts: { content?: string; embeds: EmbedBuilder[] }) => Promise<Message>;
                messages: { fetch: (id: string) => Promise<Message> };
              };

              if (updateInPlace && existingMessageId) {
                try {
                  const existingMsg = await textChannel.messages.fetch(existingMessageId);
                  await existingMsg.edit({ content, embeds });
                  discordMessageId = existingMsg.id;
                  delivered = true;
                } catch {
                  // Previous board message deleted or inaccessible — post a fresh board message
                }
              }

              if (!delivered) {
                const sent = await textChannel.send({ content, embeds });
                discordMessageId = sent.id;
                delivered = true;
              }
            }
          } catch (channelErr) {
            if (isGangScoped) {
              throw new Error(
                `Gagal mengirim ke room gang ${item.discordChannelId}: ${
                  channelErr instanceof Error ? channelErr.message : 'Channel tidak dapat diakses bot'
                }`
              );
            }
          }

          // Strict per-gang isolation: NEVER fall back to global webhook for gang-scoped messages
          if (!delivered && !isGangScoped && botEnv.DISCORD_WEBHOOK_URL) {
            const whRes = await fetch(botEnv.DISCORD_WEBHOOK_URL, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ content, embeds: embeds.map((e) => e.toJSON()) }),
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
            body: { success: true, ...(discordMessageId ? { discordMessageId } : {}) },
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
