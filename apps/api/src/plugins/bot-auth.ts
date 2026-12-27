// apps/api/src/plugins/bot-auth.ts

import { timingSafeEqual } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { prisma } from '@gas/db';
import { env } from '../config/env.js';
import { AppError } from '../lib/errors.js';
import { hydrateUserContext } from './auth-context.js';

export async function requireBotServiceAuth(request: FastifyRequest, _reply: FastifyReply) {
  const token = String(request.headers['x-gas-bot-token'] ?? '');
  const expected = env.BOT_INTERNAL_SECRET;
  const a = Buffer.from(token);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    throw new AppError(401, 'BOT_UNAUTHORIZED', 'Service token Discord bot tidak valid.');
  }
}

export async function requireLinkedDiscordUser(request: FastifyRequest, reply: FastifyReply) {
  await requireBotServiceAuth(request, reply);
  const discordUserId = String(request.headers['x-gas-discord-user-id'] ?? '').trim();
  if (!discordUserId) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Header X-GAS-Discord-User-Id wajib diisi.');
  }

  const linked = await prisma.discordAccount.findUnique({
    where: { discordUserId },
  });

  if (!linked || linked.verifiedVia !== 'OAUTH2') {
    throw new AppError(
      403,
      'DISCORD_NOT_LINKED',
      'Akun Discord Anda belum terhubung secara terverifikasi. Silakan login ke Web Dashboard dan hubungkan Discord di menu Discord Integration.'
    );
  }

  const ctx = await hydrateUserContext(linked.userId);
  if (!ctx) {
    throw new AppError(403, 'AUTH_UNAUTHORIZED', 'Akun aplikasi terkait tidak aktif atau terkunci.');
  }

  request.authUser = ctx;
}
