// apps/bot/src/commands/index.ts

import { adminCommands } from './admin.js';
import { generalCommands, type BotCommand } from './general.js';
import { leaderCommands } from './leader.js';

export const ALL_COMMANDS: BotCommand[] = [
  ...generalCommands,
  ...leaderCommands,
  ...adminCommands,
];

export const COMMAND_MAP = new Map<string, BotCommand>(
  ALL_COMMANDS.map((cmd) => [cmd.data.name, cmd])
);
