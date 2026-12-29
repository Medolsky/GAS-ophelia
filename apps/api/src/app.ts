// apps/api/src/app.ts

import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import { ZodError } from 'zod';
import { prisma } from '@gas/db';
import { env } from './config/env.js';
import { AppError } from './lib/errors.js';
import { authRoutes } from './modules/auth/auth.routes.js';
import { bridgeRoutes } from './modules/bridge/bridge.routes.js';
import { dashboardRoutes } from './modules/dashboard/dashboard.routes.js';
import { gangsRoutes } from './modules/gangs/gangs.routes.js';
import { playersRoutes } from './modules/players/players.routes.js';
import { attendanceRoutes } from './modules/attendance/attendance.routes.js';
import { sessionsRoutes } from './modules/sessions/sessions.routes.js';
import { reportsRoutes } from './modules/reports/reports.routes.js';
import { discordRoutes } from './modules/discord/discord.routes.js';
import { adminRoutes } from './modules/admin/admin.routes.js';
import { publicRoutes } from './modules/public/public.routes.js';
import { playtimeResetRoutes } from './modules/playtime/playtime-reset.routes.js';

export function buildApp() {
  const app = Fastify({
    logger: {
      level: env.NODE_ENV === 'test' ? 'silent' : 'info',
      redact: [
        'req.headers.authorization',
        'req.headers.cookie',
        'req.headers["x-gas-signature"]',
        'req.headers["x-gas-bot-token"]',
      ],
    },
    trustProxy: true,
  });

  // Preserve raw JSON body string for HMAC-SHA256 verification on /bridge/*
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (req, body, done) => {
    const raw = typeof body === 'string' ? body : '';
    req.rawBodyString = raw;
    if (!raw) {
      done(null, {});
      return;
    }
    try {
      done(null, JSON.parse(raw));
    } catch (err) {
      done(err as Error, undefined);
    }
  });

  const allowedOrigins = env.WEB_PUBLIC_URL.split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);

  app.register(cors, {
    origin: [...allowedOrigins, 'http://localhost:3000', 'http://127.0.0.1:3000'],
    credentials: true,
  });

  app.register(cookie);

  app.register(rateLimit, {
    max: 300,
    timeWindow: '1 minute',
  });

  // Health probes
  app.get('/health/live', async () => ({ status: 'ok', uptimeSec: Math.floor(process.uptime()) }));
  app.get('/health/ready', async (_req, reply) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      return { status: 'ready', database: 'connected' };
    } catch {
      return reply.status(503).send({ status: 'degraded', database: 'disconnected' });
    }
  });

  // Register versioned API routes under /api/v1
  app.register(
    async (v1) => {
      await v1.register(authRoutes);
      await v1.register(bridgeRoutes);
      await v1.register(dashboardRoutes);
      await v1.register(gangsRoutes);
      await v1.register(playersRoutes);
      await v1.register(attendanceRoutes);
      await v1.register(sessionsRoutes);
      await v1.register(reportsRoutes);
      await v1.register(discordRoutes);
      await v1.register(adminRoutes);
      await v1.register(publicRoutes);
      await v1.register(playtimeResetRoutes);
    },
    { prefix: '/api/v1' }
  );

  // Global error handler returning standard envelope
  app.setErrorHandler((err, request, reply) => {
    if (err instanceof AppError) {
      return reply.status(err.statusCode).send({
        success: false,
        error: {
          code: err.code,
          message: err.message,
          details: err.details,
          requestId: request.id,
        },
      });
    }

    if (err instanceof ZodError) {
      return reply.status(400).send({
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Payload atau parameter request tidak valid.',
          details: err.flatten(),
          requestId: request.id,
        },
      });
    }

    const errName = (err as { name?: string })?.name ?? '';
    const errCode = (err as { code?: string })?.code ?? '';
    if (
      errName === 'PrismaClientInitializationError' ||
      errCode === 'P1001' ||
      errCode === 'P1002'
    ) {
      request.log.error({ err }, 'Database connection unavailable');
      return reply.status(503).send({
        success: false,
        error: {
          code: 'DATABASE_UNAVAILABLE',
          message:
            'Database MySQL (127.0.0.1:3306) belum terhubung. Pastikan MySQL di XAMPP / Laragon sudah dijalankan.',
          requestId: request.id,
        },
      });
    }

    request.log.error({ err }, 'Unhandled API error');
    return reply.status(500).send({
      success: false,
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Terjadi kesalahan internal pada server.',
        requestId: request.id,
      },
    });
  });

  return app;
}
