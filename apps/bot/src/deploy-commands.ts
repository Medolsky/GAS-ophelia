// apps/bot/src/deploy-commands.ts

import { REST, Routes } from 'discord.js';
import { ALL_COMMANDS } from './commands/index.js';
import { botEnv } from './config/env.js';

async function main() {
  if (!botEnv.DISCORD_BOT_TOKEN || !botEnv.DISCORD_CLIENT_ID) {
    console.error('[GAS Bot] DISCORD_BOT_TOKEN dan DISCORD_CLIENT_ID wajib diisi di .env sebelum deploy commands.');
    process.exit(1);
  }

  const rest = new REST({ version: '10' }).setToken(botEnv.DISCORD_BOT_TOKEN);
  const body = ALL_COMMANDS.map((c) => c.data.toJSON());

  if (botEnv.DISCORD_GUILD_ID) {
    await rest.put(
      Routes.applicationGuildCommands(botEnv.DISCORD_CLIENT_ID, botEnv.DISCORD_GUILD_ID),
      { body }
    );
    console.log(`[GAS Bot] Berhasil mendaftarkan ${body.length} slash commands ke Guild ${botEnv.DISCORD_GUILD_ID}.`);
  } else {
    await rest.put(Routes.applicationCommands(botEnv.DISCORD_CLIENT_ID), { body });
    console.log(`[GAS Bot] Berhasil mendaftarkan ${body.length} slash commands secara global.`);
  }
}

main().catch((err) => {
  console.error('[GAS Bot] Gagal deploy slash commands:', err);
  process.exit(1);
});
