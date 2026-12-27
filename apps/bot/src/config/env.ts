// apps/bot/src/config/env.ts

import { resolve } from 'node:path';
import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config({ path: resolve(process.cwd(), '../../.env') });
dotenv.config();

const botEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'staging', 'production', 'test']).default('development'),
  INTERNAL_API_URL: z.string().url().default('http://127.0.0.1:4000/api/v1'),
  BOT_INTERNAL_SECRET: z
    .string()
    .min(16)
    .default('gas_dev_bot_internal_secret_change_me_in_production_abcdef123456'),
  DISCORD_BOT_TOKEN: z.string().default(''),
  DISCORD_CLIENT_ID: z.string().default(''),
  DISCORD_GUILD_ID: z.string().default(''),
  DISCORD_WEBHOOK_URL: z.string().default(''),
  WEB_PUBLIC_URL: z.string().default('http://localhost:3000'),
  BOT_POLL_INTERVAL_MS: z.coerce.number().int().min(2000).max(60000).default(5000),
});

export const botEnv = botEnvSchema.parse(process.env);
