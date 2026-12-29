// apps/api/src/config/env.ts

import { resolve } from 'node:path';
import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config({ path: resolve(process.cwd(), '../../.env') });
dotenv.config();

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'staging', 'production', 'test']).default('development'),
  DATABASE_URL: z.string().min(1).default('mysql://root:@127.0.0.1:3306/gas_attendance'),
  REDIS_URL: z.string().optional().default(''),
  API_HOST: z.string().default('0.0.0.0'),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  API_PUBLIC_URL: z.string().default('http://localhost:4000/api/v1'),
  WEB_PUBLIC_URL: z.string().default('http://localhost:3000'),
  COOKIE_SECURE: z
    .string()
    .optional()
    .transform((v) => v === 'true'),
  JWT_ACCESS_SECRET: z
    .string()
    .min(32)
    .default('gas_dev_access_secret_change_me_to_64_hex_chars_0123456789abcdef'),
  JWT_REFRESH_SECRET: z
    .string()
    .min(32)
    .default('gas_dev_refresh_secret_change_me_to_64_hex_chars_fedcba9876543210'),
  APP_ENCRYPTION_KEY: z
    .string()
    .min(64)
    .default('0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'),
  BOT_INTERNAL_SECRET: z
    .string()
    .min(16)
    .default('gas_dev_bot_internal_secret_change_me_in_production_abcdef123456'),
  EXPORT_STORAGE_DIR: z.string().default('./exports'),
  PLAYTIME_RESET_PASSWORD: z.string().optional().default(''),
  DISCORD_CLIENT_ID: z.string().optional().default(''),
  DISCORD_CLIENT_SECRET: z.string().optional().default(''),
  DISCORD_OAUTH_REDIRECT_URI: z
    .string()
    .optional()
    .default('http://localhost:4000/api/v1/discord/link/callback'),
});

export const env = envSchema.parse(process.env);
