// apps/bot/src/index.ts

import { Client, Events, GatewayIntentBits, REST, Routes } from 'discord.js';
import { ALL_COMMANDS, COMMAND_MAP } from './commands/index.js';
import { botEnv } from './config/env.js';
import { errorEmbed } from './embeds/formatters.js';
import { startOutboxPoller } from './workers/outbox-poller.js';

async function syncGuildCommands(guildId: string) {
  if (!botEnv.DISCORD_CLIENT_ID || !botEnv.DISCORD_BOT_TOKEN) return;
  try {
    const rest = new REST({ version: '10' }).setToken(botEnv.DISCORD_BOT_TOKEN);
    await rest.put(Routes.applicationGuildCommands(botEnv.DISCORD_CLIENT_ID, guildId), {
      body: ALL_COMMANDS.map((c) => c.data.toJSON()),
    });
    console.log(`[GAS Bot] Auto-synced ${ALL_COMMANDS.length} slash commands to Guild ${guildId}`);
  } catch (err) {
    console.error(`[GAS Bot] Failed guild command sync for ${guildId}:`, err);
  }
}

async function main() {
  if (!botEnv.DISCORD_BOT_TOKEN) {
    console.error('[GAS Bot] DISCORD_BOT_TOKEN belum diisi di .env. Isi token bot lalu jalankan ulang.');
    process.exit(1);
  }

  const client = new Client({
    intents: [GatewayIntentBits.Guilds],
  });

  let poller: NodeJS.Timeout | null = null;

  client.once(Events.ClientReady, (readyClient) => {
    console.log(
      `[GAS Bot] Logged in as ${readyClient.user.tag} | Loaded ${ALL_COMMANDS.length} slash commands | Guilds: ${readyClient.guilds.cache.size} | API: ${botEnv.INTERNAL_API_URL}`
    );
    for (const guild of readyClient.guilds.cache.values()) {
      void syncGuildCommands(guild.id);
    }
    poller = startOutboxPoller(client);
  });

  client.on(Events.GuildCreate, (guild) => {
    console.log(`[GAS Bot] Joined guild "${guild.name}" (${guild.id}). Syncing slash commands...`);
    void syncGuildCommands(guild.id);
  });

  client.on(Events.InteractionCreate, async (interaction) => {
    if (!interaction.isChatInputCommand()) return;
    const command = COMMAND_MAP.get(interaction.commandName);
    if (!command) return;

    try {
      await command.execute(interaction);
    } catch (err) {
      const embed = errorEmbed(err);
      if (interaction.replied || interaction.deferred) {
        await interaction.followUp({ embeds: [embed], ephemeral: true }).catch(() => {});
      } else {
        await interaction.reply({ embeds: [embed], ephemeral: true }).catch(() => {});
      }
    }
  });

  const shutdown = async () => {
    if (poller) clearInterval(poller);
    await client.destroy();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  await client.login(botEnv.DISCORD_BOT_TOKEN);
}

main().catch((err) => {
  console.error('[GAS Bot] Fatal startup error:', err);
  process.exit(1);
});
