// apps/bot/src/client/api-client.ts
// Strict API-only HTTP client — Discord Bot NEVER queries the database directly

import { botEnv } from '../config/env.js';

export class BotApiError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export async function gasApiRequest<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST';
    discordUserId?: string;
    body?: unknown;
  } = {}
): Promise<T> {
  const headers: Record<string, string> = {
    'X-GAS-Bot-Token': botEnv.BOT_INTERNAL_SECRET,
  };
  if (options.discordUserId) {
    headers['X-GAS-Discord-User-Id'] = options.discordUserId;
  }
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(`${botEnv.INTERNAL_API_URL}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const json = (await res.json().catch(() => null)) as {
    success?: boolean;
    data?: T;
    error?: { code?: string; message?: string };
  } | null;

  if (!res.ok || !json?.success) {
    throw new BotApiError(
      res.status,
      json?.error?.code ?? 'API_ERROR',
      json?.error?.message ?? `Backend API mengembalikan status ${res.status}.`
    );
  }

  return json.data as T;
}
