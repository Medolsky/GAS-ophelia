// apps/bot/src/commands/general.ts
// 5 General Slash Commands (PRD §8.3)

import {
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
} from 'discord.js';
import { formatDuration, formatWibDateTime } from '@gas/shared';
import { gasApiRequest } from '../client/api-client.js';
import { baseEmbed, COLORS, errorEmbed } from '../embeds/formatters.js';

export interface BotCommand {
  data: { name: string; toJSON(): unknown };
  execute(interaction: ChatInputCommandInteraction): Promise<void>;
}

export const generalCommands: BotCommand[] = [
  // 1. /gas-status
  {
    data: new SlashCommandBuilder()
      .setName('gas-status')
      .setDescription('Menampilkan ringkasan status server FiveM dan monitoring gang'),
    async execute(interaction) {
      await interaction.deferReply();
      try {
        const data = await gasApiRequest<{
          todayWib: string;
          totalMonitoredGangs: number;
          totalRegisteredMembers: number;
          onlineMembers: number;
          servers: Array<{
            name: string;
            slug: string;
            bridgeStatus: string;
            bridgeVersion: string;
            lastHeartbeatAt: string | null;
          }>;
        }>('/discord/bot/status');

        const embed = baseEmbed('Status Gang Attendance System', COLORS.COBALT).addFields(
          { name: 'Kalender WIB', value: data.todayWib, inline: true },
          { name: 'Gang Dipantau', value: String(data.totalMonitoredGangs), inline: true },
          {
            name: 'Anggota Online / Total',
            value: `${data.onlineMembers} / ${data.totalRegisteredMembers}`,
            inline: true,
          }
        );

        const serverLines = data.servers.map(
          (s) =>
            `• **${s.name}** (\`${s.slug}\`) — Bridge: **${s.bridgeStatus}** (v${s.bridgeVersion}) · HB: ${formatWibDateTime(s.lastHeartbeatAt)}`
        );
        embed.addFields({
          name: 'Koneksi Bridge Server',
          value: serverLines.join('\n') || 'Belum ada server terdaftar.',
        });

        await interaction.editReply({ embeds: [embed] });
      } catch (err) {
        await interaction.editReply({ embeds: [errorEmbed(err)] });
      }
    },
  },

  // 2. /gas-gangs
  {
    data: new SlashCommandBuilder()
      .setName('gas-gangs')
      .setDescription('Menampilkan daftar gang yang terdaftar dalam monitoring GAS'),
    async execute(interaction) {
      await interaction.deferReply();
      try {
        const gangs = await gasApiRequest<
          Array<{
            gangKey: string;
            label: string;
            monitoringEnabled: boolean;
            memberCount: number;
            onlineCount: number;
          }>
        >('/discord/bot/gangs', { discordUserId: interaction.user.id });

        const lines = gangs.map(
          (g) =>
            `• **${g.label}** (\`${g.gangKey}\`) — Online: **${g.onlineCount}/${g.memberCount}** · ${
              g.monitoringEnabled ? 'Aktif' : 'Paused'
            }`
        );

        const embed = baseEmbed(`Daftar Gang Terdaftar (${gangs.length})`).setDescription(
          lines.join('\n') || 'Belum ada gang yang didaftarkan.'
        );
        await interaction.editReply({ embeds: [embed] });
      } catch (err) {
        await interaction.editReply({ embeds: [errorEmbed(err)] });
      }
    },
  },

  // 3. /gas-my-attendance
  {
    data: new SlashCommandBuilder()
      .setName('gas-my-attendance')
      .setDescription('Menampilkan ringkasan absensi pribadi Anda (WIB)'),
    async execute(interaction) {
      await interaction.deferReply({ ephemeral: true });
      try {
        const data = await gasApiRequest<{
          characterName: string;
          citizenId: string;
          gangLabel: string;
          gradeName: string;
          todayStatus: string;
          monthlyAttendance: {
            presentDays: number;
            exemptDays: number;
            totalDays: number;
            attendanceRate: number;
          };
        }>('/discord/member', { discordUserId: interaction.user.id });

        const embed = baseEmbed(`Absensi Pribadi — ${data.characterName}`, COLORS.EMERALD).addFields(
          { name: 'Gang & Pangkat', value: `${data.gangLabel} (${data.gradeName})`, inline: true },
          { name: 'Status Hari Ini', value: data.todayStatus, inline: true },
          {
            name: 'Kehadiran Bulan Ini',
            value: `${data.monthlyAttendance.presentDays} hadir · ${data.monthlyAttendance.exemptDays} izin · Rate **${data.monthlyAttendance.attendanceRate}%**`,
          }
        );

        await interaction.editReply({ embeds: [embed] });
      } catch (err) {
        await interaction.editReply({ embeds: [errorEmbed(err)] });
      }
    },
  },

  // 4. /gas-my-playtime
  {
    data: new SlashCommandBuilder()
      .setName('gas-my-playtime')
      .setDescription('Menampilkan total playtime harian, mingguan, dan bulanan pribadi Anda'),
    async execute(interaction) {
      await interaction.deferReply({ ephemeral: true });
      try {
        const data = await gasApiRequest<{
          characterName: string;
          gangLabel: string;
          isOnline: boolean;
          playtime: { todaySec: number; weekSec: number; monthSec: number };
        }>('/discord/member', { discordUserId: interaction.user.id });

        const embed = baseEmbed(`Playtime Pribadi — ${data.characterName}`, COLORS.COBALT).addFields(
          { name: 'Hari Ini (WIB)', value: formatDuration(data.playtime.todaySec), inline: true },
          { name: 'Minggu Ini', value: formatDuration(data.playtime.weekSec), inline: true },
          { name: 'Bulan Ini', value: formatDuration(data.playtime.monthSec), inline: true },
          { name: 'Gang Aktif', value: `${data.gangLabel} · ${data.isOnline ? 'Online' : 'Offline'}` }
        );

        await interaction.editReply({ embeds: [embed] });
      } catch (err) {
        await interaction.editReply({ embeds: [errorEmbed(err)] });
      }
    },
  },

  // 5. /gas-my-history
  {
    data: new SlashCommandBuilder()
      .setName('gas-my-history')
      .setDescription('Menampilkan riwayat sesi bermain terakhir Anda')
      .addIntegerOption((opt) =>
        opt.setName('limit').setDescription('Jumlah sesi (1-10)').setMinValue(1).setMaxValue(10)
      ),
    async execute(interaction) {
      await interaction.deferReply({ ephemeral: true });
      try {
        const limit = interaction.options.getInteger('limit') ?? 5;
        const data = await gasApiRequest<{
          characterName: string;
          recentSessions: Array<{
            gangLabel: string;
            gradeName: string;
            loginAt: string;
            durationSec: number;
            status: string;
          }>;
        }>('/discord/member', { discordUserId: interaction.user.id });

        const rows = data.recentSessions
          .slice(0, limit)
          .map(
            (s) =>
              `• **${s.gangLabel}** (${s.gradeName}) — ${formatDuration(s.durationSec)} · \`${s.status}\` · ${formatWibDateTime(s.loginAt)}`
          );

        const embed = baseEmbed(`Riwayat Sesi — ${data.characterName}`).setDescription(
          rows.join('\n') || 'Belum ada riwayat sesi tercatat.'
        );
        await interaction.editReply({ embeds: [embed] });
      } catch (err) {
        await interaction.editReply({ embeds: [errorEmbed(err)] });
      }
    },
  },
];
