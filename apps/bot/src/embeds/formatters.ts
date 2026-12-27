// apps/bot/src/embeds/formatters.ts

import { EmbedBuilder } from 'discord.js';
import { formatWibDateTime } from '@gas/shared';
import { botEnv } from '../config/env.js';
import { BotApiError } from '../client/api-client.js';

export const COLORS = {
  COBALT: 0xdc2626, // Ophelia Crimson primary brand color
  EMERALD: 0x10b981,
  AMBER: 0xf59e0b,
  ROSE: 0xb91c1c,
  SLATE: 0x52525b,
} as const;

export function baseEmbed(title: string, color: number = COLORS.COBALT): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(color)
    .setTitle(title)
    .setFooter({ text: `OPHELIA ROLEPLAY · GAS Monitor · ${formatWibDateTime(new Date())}` });
}

export function errorEmbed(err: unknown): EmbedBuilder {
  if (err instanceof BotApiError) {
    const eb = baseEmbed(
      err.code === 'DISCORD_NOT_LINKED' ? 'Akun Discord Belum Terhubung' : 'Permintaan Ditolak',
      err.code === 'DISCORD_NOT_LINKED' ? COLORS.AMBER : COLORS.ROSE
    ).setDescription(err.message);

    if (err.code === 'DISCORD_NOT_LINKED') {
      eb.addFields({
        name: 'Cara Menghubungkan',
        value: `Login ke ${botEnv.WEB_PUBLIC_URL}/discord lalu klik **Hubungkan Akun Discord (OAuth2)**.`,
      });
    }
    return eb;
  }

  return baseEmbed('Kesalahan Layanan', COLORS.ROSE).setDescription(
    err instanceof Error ? err.message : 'Gagal menghubungi server Backend GAS.'
  );
}
