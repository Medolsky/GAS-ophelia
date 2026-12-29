// apps/bot/src/commands/admin.ts
// 6 Admin Slash Commands (PRD §8.5)

import { SlashCommandBuilder } from 'discord.js';
import { formatDuration, formatWibDateTime } from '@gas/shared';
import { gasApiRequest } from '../client/api-client.js';
import { baseEmbed, COLORS, errorEmbed } from '../embeds/formatters.js';
import type { BotCommand } from './general.js';

export const adminCommands: BotCommand[] = [
  // 12. /gas-admin-overview
  {
    data: new SlashCommandBuilder()
      .setName('gas-admin-overview')
      .setDescription('[Admin] Melihat ringkasan aktivitas seluruh gang di kota'),
    async execute(interaction) {
      await interaction.deferReply();
      try {
        const data = await gasApiRequest<{
          todayWib: string;
          totalGangs: number;
          totalMembers: number;
          onlineMembers: number;
          weeklyTotalPlaytimeSec: number;
          todayAttendanceRate: number;
          mostActiveGang: { label: string; weeklyPlaytimeSec: number } | null;
          leastActiveGang: { label: string; weeklyPlaytimeSec: number } | null;
          gangs: Array<{ label: string; online: number; members: number; weeklyPlaytimeSec: number }>;
        }>('/discord/bot/admin-overview', { discordUserId: interaction.user.id });

        const gangLines = data.gangs.map(
          (g) => `• **${g.label}** — Online ${g.online}/${g.members} · ${formatDuration(g.weeklyPlaytimeSec)}`
        );

        const embed = baseEmbed(`City-Wide Overview (${data.todayWib} WIB)`, COLORS.COBALT).addFields(
          { name: 'Total Gang', value: String(data.totalGangs), inline: true },
          { name: 'Online / Anggota', value: `${data.onlineMembers} / ${data.totalMembers}`, inline: true },
          { name: 'Rate Hari Ini', value: `${data.todayAttendanceRate}%`, inline: true },
          { name: 'Playtime Minggu Ini', value: formatDuration(data.weeklyTotalPlaytimeSec), inline: true },
          {
            name: 'Paling Aktif',
            value: data.mostActiveGang ? `${data.mostActiveGang.label} (${formatDuration(data.mostActiveGang.weeklyPlaytimeSec)})` : '—',
            inline: true,
          },
          {
            name: 'Paling Pasif',
            value: data.leastActiveGang ? `${data.leastActiveGang.label} (${formatDuration(data.leastActiveGang.weeklyPlaytimeSec)})` : '—',
            inline: true,
          },
          { name: 'Ringkasan Gang', value: gangLines.join('\n') || 'Belum ada gang.' }
        );

        await interaction.editReply({ embeds: [embed] });
      } catch (err) {
        await interaction.editReply({ embeds: [errorEmbed(err)] });
      }
    },
  },

  // 13. /gas-admin-player
  {
    data: new SlashCommandBuilder()
      .setName('gas-admin-player')
      .setDescription('[Admin] Melihat detail lengkap karakter termasuk identifier sensitif')
      .addStringOption((opt) =>
        opt.setName('query').setDescription('Citizen ID, nama karakter, atau license').setRequired(true)
      ),
    async execute(interaction) {
      await interaction.deferReply({ ephemeral: true });
      try {
        const query = interaction.options.getString('query', true);
        const data = await gasApiRequest<{
          citizenId: string;
          characterName: string;
          currentGang: string;
          gradeName: string;
          isOnline: boolean;
          lastSeenAt: string;
          totalPlaytimeSec: number;
          identifiers: Record<string, string | null>;
          recentGangs: string[];
        }>(`/discord/bot/admin-player?query=${encodeURIComponent(query)}`, {
          discordUserId: interaction.user.id,
        });

        const idLines = Object.entries(data.identifiers)
          .filter(([, v]) => Boolean(v))
          .map(([k, v]) => `\`${k}\`: \`${v}\``);

        const embed = baseEmbed(`[Admin] Detail Player — ${data.characterName}`).addFields(
          { name: 'Citizen ID', value: `\`${data.citizenId}\``, inline: true },
          { name: 'Gang Aktif', value: `${data.currentGang} (${data.gradeName})`, inline: true },
          { name: 'Status', value: data.isOnline ? 'Online' : 'Offline', inline: true },
          { name: 'Total Playtime', value: formatDuration(data.totalPlaytimeSec), inline: true },
          { name: 'Last Seen', value: formatWibDateTime(data.lastSeenAt), inline: true },
          { name: 'Histori Gang', value: data.recentGangs.join(', ') || '—' },
          { name: 'Identifiers (PII Restricted)', value: idLines.join('\n') || 'Tidak tersedia' }
        );

        await interaction.editReply({ embeds: [embed] });
      } catch (err) {
        await interaction.editReply({ embeds: [errorEmbed(err)] });
      }
    },
  },

  // 14. /gas-admin-gang
  {
    data: new SlashCommandBuilder()
      .setName('gas-admin-gang')
      .setDescription('[Admin] Melihat detail performa dan target konfigurasi satu gang')
      .addStringOption((opt) =>
        opt.setName('gang_key').setDescription('Internal gang key (mis. ballas)').setRequired(true)
      ),
    async execute(interaction) {
      await interaction.deferReply();
      try {
        const gangKey = interaction.options.getString('gang_key', true);
        const data = await gasApiRequest<{
          gangKey: string;
          label: string;
          monitoringEnabled: boolean;
          isArchived: boolean;
          memberCount: number;
          onlineCount: number;
          weeklyPlaytimeSec: number;
          minDailyMinutes: number;
          weeklyTargetMinutes: number;
          monthlyTargetMinutes?: number;
        }>(`/discord/bot/admin-gang?gangKey=${encodeURIComponent(gangKey)}`, {
          discordUserId: interaction.user.id,
        });

        const monthlyHours = Math.round(((data.monthlyTargetMinutes ?? 72000) / 60) * 10) / 10;
        const embed = baseEmbed(`[Admin] Gang Detail — ${data.label}`).addFields(
          { name: 'Internal Key', value: `\`${data.gangKey}\``, inline: true },
          {
            name: 'Status',
            value: data.isArchived ? 'Archived' : data.monitoringEnabled ? 'Monitored' : 'Paused',
            inline: true,
          },
          { name: 'Online / Total', value: `${data.onlineCount} / ${data.memberCount}`, inline: true },
          { name: 'Playtime Minggu Ini', value: formatDuration(data.weeklyPlaytimeSec), inline: true },
          {
            name: 'Target & Absensi Gang',
            value: `Min hadir: ${data.minDailyMinutes}m (19:00–02:00 WIB) · Mingguan: ${Math.round(data.weeklyTargetMinutes / 60)}j · Bulanan: ${monthlyHours.toLocaleString('id-ID')}j`,
          }
        );

        await interaction.editReply({ embeds: [embed] });
      } catch (err) {
        await interaction.editReply({ embeds: [errorEmbed(err)] });
      }
    },
  },

  // 15. /gas-admin-report
  {
    data: new SlashCommandBuilder()
      .setName('gas-admin-report')
      .setDescription('[Admin] Membuat laporan agregat seluruh gang di kota')
      .addStringOption((opt) =>
        opt
          .setName('period')
          .setDescription('Periode laporan')
          .setRequired(true)
          .addChoices(
            { name: 'Daily', value: 'daily' },
            { name: 'Weekly', value: 'weekly' },
            { name: 'Monthly', value: 'monthly' }
          )
      ),
    async execute(interaction) {
      await interaction.deferReply();
      try {
        const period = interaction.options.getString('period', true);
        const data = await gasApiRequest<{
          range: { startDate: string; endDate: string };
          summary: {
            present: number;
            absent: number;
            exempt: number;
            totalPlaytimeSec: number;
            attendanceRate: number;
          };
          topMembers: Array<{ rank: number; characterName: string; gangLabel: string; totalPlaytimeSec: number }>;
        }>(`/discord/report?scope=global&period=${period}`, {
          discordUserId: interaction.user.id,
        });

        const top = data.topMembers.map(
          (m) => `#${m.rank} **${m.characterName}** (${m.gangLabel}) — ${formatDuration(m.totalPlaytimeSec)}`
        );

        const embed = baseEmbed(
          `[Admin] Laporan Global · ${period.toUpperCase()} (${data.range.startDate} s.d. ${data.range.endDate})`
        ).addFields(
          { name: 'Total Playtime Kota', value: formatDuration(data.summary.totalPlaytimeSec), inline: true },
          { name: 'Attendance Rate', value: `${data.summary.attendanceRate}%`, inline: true },
          {
            name: 'Hadir / Absen / Izin',
            value: `${data.summary.present} / ${data.summary.absent} / ${data.summary.exempt}`,
            inline: true,
          },
          { name: 'Top 5 Kota', value: top.join('\n') || 'Belum ada data.' }
        );

        await interaction.editReply({ embeds: [embed] });
      } catch (err) {
        await interaction.editReply({ embeds: [errorEmbed(err)] });
      }
    },
  },

  // 16. /gas-admin-sync
  {
    data: new SlashCommandBuilder()
      .setName('gas-admin-sync')
      .setDescription('[Admin] Meminta sinkronisasi ulang konfigurasi ke seluruh FiveM Bridge aktif'),
    async execute(interaction) {
      await interaction.deferReply({ ephemeral: true });
      try {
        const data = await gasApiRequest<{ syncedServers: number; triggeredAt: string }>(
          '/discord/bot/sync',
          { method: 'POST', discordUserId: interaction.user.id }
        );

        const embed = baseEmbed('Sinkronisasi Bridge Diminta', COLORS.EMERALD).setDescription(
          `Versi konfigurasi dinaikkan pada **${data.syncedServers}** server aktif. FiveM \`gas_bridge\` akan menarik konfigurasi terbaru pada siklus heartbeat berikutnya.`
        );
        await interaction.editReply({ embeds: [embed] });
      } catch (err) {
        await interaction.editReply({ embeds: [errorEmbed(err)] });
      }
    },
  },

  // 17. /gas-admin-health
  {
    data: new SlashCommandBuilder()
      .setName('gas-admin-health')
      .setDescription('[Admin] Memeriksa kesehatan Backend API, Database, dan FiveM Bridge'),
    async execute(interaction) {
      await interaction.deferReply({ ephemeral: true });
      try {
        const data = await gasApiRequest<{
          apiStatus: string;
          databaseStatus: string;
          activeSessions: number;
          pendingNotifications: number;
          uptimeSec: number;
          bridges: Array<{
            serverName: string;
            serverSlug: string;
            status: string;
            version: string;
            queueDepth: number;
            lastHeartbeatAt: string | null;
          }>;
        }>('/discord/bot/health', { discordUserId: interaction.user.id });

        const bridgeLines = data.bridges.map(
          (b) =>
            `• **${b.serverName}** (\`${b.serverSlug}\`) — **${b.status}** · v${b.version} · Queue: ${b.queueDepth} · HB: ${formatWibDateTime(b.lastHeartbeatAt)}`
        );

        const embed = baseEmbed('System & Bridge Health', COLORS.EMERALD).addFields(
          { name: 'API / DB', value: `${data.apiStatus} / ${data.databaseStatus}`, inline: true },
          { name: 'Sesi Aktif', value: String(data.activeSessions), inline: true },
          { name: 'Uptime API', value: formatDuration(data.uptimeSec), inline: true },
          { name: 'Antrean Notifikasi', value: String(data.pendingNotifications), inline: true },
          { name: 'Status FiveM Bridge', value: bridgeLines.join('\n') || 'Belum ada bridge terhubung.' }
        );

        await interaction.editReply({ embeds: [embed] });
      } catch (err) {
        await interaction.editReply({ embeds: [errorEmbed(err)] });
      }
    },
  },
];
