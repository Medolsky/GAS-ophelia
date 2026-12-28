// apps/bot/src/commands/leader.ts
// 6 Gang Leader Slash Commands (PRD §8.4)

import { SlashCommandBuilder } from 'discord.js';
import { formatDuration, formatWibDateTime } from '@gas/shared';
import { gasApiRequest } from '../client/api-client.js';
import { baseEmbed, COLORS, errorEmbed } from '../embeds/formatters.js';
import type { BotCommand } from './general.js';

export const leaderCommands: BotCommand[] = [
  // 6. /gas-members
  {
    data: new SlashCommandBuilder()
      .setName('gas-members')
      .setDescription('Melihat daftar anggota gang dan status online/offline')
      .addStringOption((opt) =>
        opt.setName('gang').setDescription('Internal gang key (opsional untuk Admin)')
      ),
    async execute(interaction) {
      await interaction.deferReply();
      try {
        const gangKey = interaction.options.getString('gang') ?? '';
        const q = gangKey ? `?gangKey=${encodeURIComponent(gangKey)}` : '';
        const members = await gasApiRequest<
          Array<{
            citizenId: string;
            characterName: string;
            gangLabel: string;
            gradeName: string;
            isOnline: boolean;
            todayPlaytimeSec: number;
            weekPlaytimeSec: number;
            totalPlaytimeSec: number;
          }>
        >(`/discord/bot/gang-members${q}`, { discordUserId: interaction.user.id });

        const lines = members
          .slice(0, 35)
          .map(
            (m, i) =>
              `\`${String(i + 1).padStart(2, '0')}.\` [${m.isOnline ? 'ON' : 'OFF'}] **${m.characterName}** · ${m.gangLabel} (${m.gradeName}) — Hari \`${formatDuration(m.todayPlaytimeSec)}\` · Minggu \`${formatDuration(m.weekPlaytimeSec)}\` · Total \`${formatDuration(m.totalPlaytimeSec)}\``
          );

        const extra =
          members.length > 35 ? `\n*... dan ${members.length - 35} anggota lainnya di Web Dashboard.*` : '';

        const embed = baseEmbed(`Daftar Pemegang Gang & Playtime (${members.length})`).setDescription(
          lines.length > 0 ? `${lines.join('\n')}${extra}` : 'Belum ada anggota terdeteksi.'
        );
        await interaction.editReply({ embeds: [embed] });
      } catch (err) {
        await interaction.editReply({ embeds: [errorEmbed(err)] });
      }
    },
  },

  // 7. /gas-attendance
  {
    data: new SlashCommandBuilder()
      .setName('gas-attendance')
      .setDescription('Melihat ringkasan absensi gang berdasarkan periode WIB')
      .addStringOption((opt) =>
        opt
          .setName('period')
          .setDescription('Periode laporan')
          .addChoices(
            { name: 'Daily (Hari Ini)', value: 'daily' },
            { name: 'Weekly (Minggu Ini)', value: 'weekly' },
            { name: 'Monthly (Bulan Ini)', value: 'monthly' }
          )
      )
      .addStringOption((opt) => opt.setName('gang').setDescription('Internal gang key (opsional)')),
    async execute(interaction) {
      await interaction.deferReply();
      try {
        const period = interaction.options.getString('period') ?? 'daily';
        const gang = interaction.options.getString('gang') ?? '';
        const q = `?period=${period}${gang ? `&gangKey=${encodeURIComponent(gang)}` : ''}`;
        const data = await gasApiRequest<{
          period: string;
          range: { startDate: string; endDate: string };
          summary: {
            present: number;
            absent: number;
            exempt: number;
            totalPlaytimeSec: number;
            attendanceRate: number;
          };
        }>(`/discord/report${q}`, { discordUserId: interaction.user.id });

        const embed = baseEmbed(
          `Absensi Gang (${data.period.toUpperCase()} · ${data.range.startDate} s.d. ${data.range.endDate})`,
          COLORS.EMERALD
        ).addFields(
          { name: 'Hadir', value: String(data.summary.present), inline: true },
          { name: 'Tidak Hadir', value: String(data.summary.absent), inline: true },
          { name: 'Izin (Exempt)', value: String(data.summary.exempt), inline: true },
          { name: 'Total Playtime', value: formatDuration(data.summary.totalPlaytimeSec), inline: true },
          { name: 'Attendance Rate', value: `${data.summary.attendanceRate}%`, inline: true }
        );

        await interaction.editReply({ embeds: [embed] });
      } catch (err) {
        await interaction.editReply({ embeds: [errorEmbed(err)] });
      }
    },
  },

  // 8. /gas-ranking
  {
    data: new SlashCommandBuilder()
      .setName('gas-ranking')
      .setDescription('Melihat top 10 ranking anggota dalam periode WIB terisolasi')
      .addStringOption((opt) =>
        opt
          .setName('period')
          .setDescription('Periode ranking')
          .addChoices(
            { name: 'Daily', value: 'daily' },
            { name: 'Weekly', value: 'weekly' },
            { name: 'Monthly', value: 'monthly' }
          )
      )
      .addStringOption((opt) =>
        opt
          .setName('metric')
          .setDescription('Dasar pengurutan')
          .addChoices(
            { name: 'Total Playtime', value: 'total_playtime' },
            { name: 'Attendance Rate', value: 'attendance_rate' },
            { name: 'Attendance Days', value: 'attendance_days' },
            { name: 'Consistency', value: 'consistency' }
          )
      )
      .addStringOption((opt) => opt.setName('gang').setDescription('Internal gang key (opsional)')),
    async execute(interaction) {
      await interaction.deferReply();
      try {
        const period = interaction.options.getString('period') ?? 'weekly';
        const metric = interaction.options.getString('metric') ?? 'total_playtime';
        const gang = interaction.options.getString('gang') ?? '';
        const q = `?period=${period}&metric=${metric}${gang ? `&gangKey=${encodeURIComponent(gang)}` : ''}`;

        const data = await gasApiRequest<{
          range: { startDate: string; endDate: string };
          entries: Array<{
            rank: number;
            characterName: string;
            gangLabel: string;
            totalPlaytimeSec: number;
            attendanceRate: number;
            presentDays: number;
          }>;
        }>(`/discord/bot/ranking${q}`, { discordUserId: interaction.user.id });

        const lines = data.entries.map(
          (e) =>
            `**#${e.rank}** ${e.characterName} (${e.gangLabel}) — **${formatDuration(e.totalPlaytimeSec)}** · ${e.presentDays}h · ${e.attendanceRate}%`
        );

        const embed = baseEmbed(
          `Ranking Anggota (${data.range.startDate} s.d. ${data.range.endDate})`
        ).setDescription(lines.join('\n') || 'Belum ada data ranking untuk periode ini.');

        await interaction.editReply({ embeds: [embed] });
      } catch (err) {
        await interaction.editReply({ embeds: [errorEmbed(err)] });
      }
    },
  },

  // 9. /gas-inactive
  {
    data: new SlashCommandBuilder()
      .setName('gas-inactive')
      .setDescription('Melihat daftar anggota tidak aktif (Warning / Inactive / Critical)')
      .addStringOption((opt) =>
        opt
          .setName('tier')
          .setDescription('Filter tingkat inaktivitas')
          .addChoices(
            { name: 'Warning', value: 'WARNING' },
            { name: 'Inactive', value: 'INACTIVE' },
            { name: 'Critical', value: 'CRITICAL' }
          )
      )
      .addStringOption((opt) => opt.setName('gang').setDescription('Internal gang key (opsional)')),
    async execute(interaction) {
      await interaction.deferReply();
      try {
        const tier = interaction.options.getString('tier') ?? '';
        const gang = interaction.options.getString('gang') ?? '';
        const params = new URLSearchParams();
        if (tier) params.set('tier', tier);
        if (gang) params.set('gangKey', gang);
        const qs = params.toString() ? `?${params.toString()}` : '';

        const list = await gasApiRequest<
          Array<{
            tier: string;
            characterName: string;
            gangLabel: string;
            inactiveDays: number;
            lastActiveDate: string;
            hasActiveExemption: boolean;
          }>
        >(`/discord/bot/inactive${qs}`, { discordUserId: interaction.user.id });

        const lines = list.map(
          (x) =>
            `• **[${x.tier}]** ${x.characterName} (${x.gangLabel}) — **${x.inactiveDays} hari** (terakhir: ${x.lastActiveDate})${
              x.hasActiveExemption ? ' · *Ada Izin*' : ''
            }`
        );

        const embed = baseEmbed(
          `Anggota Tidak Aktif (${list.length})`,
          list.length > 0 ? COLORS.AMBER : COLORS.EMERALD
        ).setDescription(lines.join('\n') || 'Seluruh anggota aktif sesuai batas ambang.');

        await interaction.editReply({ embeds: [embed] });
      } catch (err) {
        await interaction.editReply({ embeds: [errorEmbed(err)] });
      }
    },
  },

  // 10. /gas-report
  {
    data: new SlashCommandBuilder()
      .setName('gas-report')
      .setDescription('Membuat ringkasan laporan resmi gang untuk periode WIB')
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
      )
      .addStringOption((opt) => opt.setName('gang').setDescription('Internal gang key (opsional)')),
    async execute(interaction) {
      await interaction.deferReply();
      try {
        const period = interaction.options.getString('period', true);
        const gang = interaction.options.getString('gang') ?? '';
        const q = `?period=${period}${gang ? `&gangKey=${encodeURIComponent(gang)}` : ''}`;

        const data = await gasApiRequest<{
          range: { startDate: string; endDate: string };
          summary: {
            present: number;
            absent: number;
            exempt: number;
            totalPlaytimeSec: number;
            attendanceRate: number;
          };
          topMembers: Array<{ rank: number; characterName: string; totalPlaytimeSec: number; attendanceRate: number }>;
        }>(`/discord/report${q}`, { discordUserId: interaction.user.id });

        const topLines = data.topMembers.map(
          (m) => `#${m.rank} **${m.characterName}** — ${formatDuration(m.totalPlaytimeSec)} (${m.attendanceRate}%)`
        );

        const embed = baseEmbed(
          `Laporan Resmi Gang · ${period.toUpperCase()} (${data.range.startDate} s.d. ${data.range.endDate})`,
          COLORS.COBALT
        ).addFields(
          { name: 'Total Playtime', value: formatDuration(data.summary.totalPlaytimeSec), inline: true },
          { name: 'Attendance Rate', value: `${data.summary.attendanceRate}%`, inline: true },
          {
            name: 'Hadir / Absen / Izin',
            value: `${data.summary.present} / ${data.summary.absent} / ${data.summary.exempt}`,
            inline: true,
          },
          { name: 'Top 5 Anggota', value: topLines.join('\n') || 'Belum ada data.' }
        );

        await interaction.editReply({ embeds: [embed] });
      } catch (err) {
        await interaction.editReply({ embeds: [errorEmbed(err)] });
      }
    },
  },

  // 11. /gas-member
  {
    data: new SlashCommandBuilder()
      .setName('gas-member')
      .setDescription('Melihat profil anggota yang berada dalam cakupan gang Anda')
      .addStringOption((opt) =>
        opt.setName('query').setDescription('Nama karakter atau Citizen ID').setRequired(true)
      ),
    async execute(interaction) {
      await interaction.deferReply({ ephemeral: true });
      try {
        const query = interaction.options.getString('query', true);
        const data = await gasApiRequest<{
          citizenId: string;
          characterName: string;
          gangLabel: string;
          gradeName: string;
          isOnline: boolean;
          lastSeenAt: string;
          totalPlaytimeSec: number;
          totalSessions: number;
        }>(`/discord/bot/member-lookup?query=${encodeURIComponent(query)}`, {
          discordUserId: interaction.user.id,
        });

        const embed = baseEmbed(`Profil Anggota — ${data.characterName}`).addFields(
          { name: 'Citizen ID', value: `\`${data.citizenId}\``, inline: true },
          { name: 'Gang & Pangkat', value: `${data.gangLabel} (${data.gradeName})`, inline: true },
          { name: 'Status', value: data.isOnline ? 'Online' : 'Offline', inline: true },
          { name: 'Total Playtime', value: formatDuration(data.totalPlaytimeSec), inline: true },
          { name: 'Total Sesi', value: String(data.totalSessions), inline: true },
          { name: 'Terakhir Terlihat', value: formatWibDateTime(data.lastSeenAt), inline: true }
        );

        await interaction.editReply({ embeds: [embed] });
      } catch (err) {
        await interaction.editReply({ embeds: [errorEmbed(err)] });
      }
    },
  },
];
