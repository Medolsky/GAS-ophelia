// apps/api/src/plugins/bridge-auth.ts

import type { FastifyReply, FastifyRequest } from 'fastify';
import { prisma, type Server } from '@gas/db';
import {
  computeBridgeCanonicalString,
  computeBridgeHmacSignature,
  decryptAesGcm,
  verifyHexSignature,
} from '../lib/crypto.js';
import { AppError } from '../lib/errors.js';
import { nonceStore } from '../lib/nonce-store.js';

declare module 'fastify' {
  interface FastifyRequest {
    bridgeServer?: Server;
    bridgeVersion?: string;
    rawBodyString?: string;
  }
}

const MAX_DRIFT_SECONDS = 300;

export async function requireBridgeAuth(request: FastifyRequest, _reply: FastifyReply) {
  const keyId = String(request.headers['x-gas-key-id'] ?? '').trim();
  const timestampStr = String(request.headers['x-gas-timestamp'] ?? '').trim();
  const nonce = String(request.headers['x-gas-nonce'] ?? '').trim();
  const signature = String(request.headers['x-gas-signature'] ?? '').trim().toLowerCase();
  const bridgeVersion = String(request.headers['x-gas-bridge-version'] ?? '1.0.0').trim();

  if (!keyId || !timestampStr || !nonce || !signature) {
    throw new AppError(401, 'BRIDGE_INVALID_SIGNATURE', 'Header autentikasi bridge tidak lengkap.');
  }

  const ts = Number(timestampStr);
  const nowSec = Math.floor(Date.now() / 1000);
  if (!Number.isFinite(ts) || Math.abs(nowSec - ts) > MAX_DRIFT_SECONDS) {
    throw new AppError(401, 'BRIDGE_REPLAY_DETECTED', 'Timestamp request di luar jendela toleransi (±300 detik).');
  }

  if (nonce.length < 12) {
    throw new AppError(401, 'BRIDGE_INVALID_SIGNATURE', 'Nonce tidak memenuhi panjang minimum.');
  }

  const apiKey = await prisma.serverApiKey.findUnique({
    where: { keyId },
    include: { server: true },
  });

  if (!apiKey || !apiKey.isActive || apiKey.revokedAt) {
    throw new AppError(401, 'BRIDGE_INVALID_SIGNATURE', 'API key bridge tidak aktif atau telah dicabut.');
  }

  if (apiKey.expiresAt && apiKey.expiresAt.getTime() <= Date.now()) {
    throw new AppError(401, 'BRIDGE_INVALID_SIGNATURE', 'API key bridge telah melewati masa rotasi.');
  }

  const rawBody = request.rawBodyString ?? '';
  const canonical = computeBridgeCanonicalString({
    method: request.method,
    pathWithQuery: request.url,
    timestamp: timestampStr,
    nonce,
    rawBody,
  });

  const secret = decryptAesGcm(apiKey.secretEnc);
  const expectedSig = computeBridgeHmacSignature(secret, canonical);

  if (!verifyHexSignature(expectedSig, signature)) {
    throw new AppError(401, 'BRIDGE_INVALID_SIGNATURE', 'HMAC-SHA256 signature tidak valid.');
  }

  const fresh = nonceStore.consume(`${keyId}:${nonce}`);
  if (!fresh) {
    throw new AppError(401, 'BRIDGE_REPLAY_DETECTED', 'Nonce telah digunakan sebelumnya (replay terdeteksi).');
  }

  await prisma.serverApiKey.update({
    where: { id: apiKey.id },
    data: { lastUsedAt: new Date() },
  });

  request.bridgeServer = apiKey.server;
  request.bridgeVersion = bridgeVersion;
}
