// apps/api/src/lib/crypto.ts

import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { SignJWT, jwtVerify } from 'jose';
import * as OTPAuth from 'otpauth';
import { env } from '../config/env.js';

const encKeyBuf = Buffer.from(env.APP_ENCRYPTION_KEY.slice(0, 64), 'hex');
const accessSecretBytes = new TextEncoder().encode(env.JWT_ACCESS_SECRET);

export function sha256Hex(input: string | Buffer): string {
  return createHash('sha256').update(input).digest('hex');
}

export function randomToken(byteLen = 32): string {
  return randomBytes(byteLen).toString('hex');
}

export function encryptAesGcm(plaintext: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encKeyBuf, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptAesGcm(ciphertext: string): string {
  const [ivHex, tagHex, encHex] = ciphertext.split(':');
  if (!ivHex || !tagHex || !encHex) throw new Error('Invalid encrypted payload');
  const decipher = createDecipheriv('aes-256-gcm', encKeyBuf, Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  const plain = Buffer.concat([decipher.update(Buffer.from(encHex, 'hex')), decipher.final()]);
  return plain.toString('utf8');
}

export function computeBridgeCanonicalString(params: {
  method: string;
  pathWithQuery: string;
  timestamp: string;
  nonce: string;
  rawBody: string;
}): string {
  const bodyHash = sha256Hex(params.rawBody);
  return `${params.method.toUpperCase()}\n${params.pathWithQuery}\n${params.timestamp}\n${params.nonce}\n${bodyHash}`;
}

export function computeBridgeHmacSignature(secret: string, canonical: string): string {
  return createHmac('sha256', secret).update(canonical).digest('hex');
}

export function verifyHexSignature(expectedHex: string, providedHex: string): boolean {
  if (!expectedHex || !providedHex || expectedHex.length !== providedHex.length) return false;
  try {
    return timingSafeEqual(Buffer.from(expectedHex, 'hex'), Buffer.from(providedHex, 'hex'));
  } catch {
    return false;
  }
}

export interface AccessTokenPayload {
  sub: string;
  username: string;
  sid: string;
}

export async function signAccessToken(payload: AccessTokenPayload): Promise<string> {
  return new SignJWT({ username: payload.username, sid: payload.sid })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(payload.sub)
    .setIssuedAt()
    .setExpirationTime('15m')
    .sign(accessSecretBytes);
}

export async function verifyAccessToken(token: string): Promise<AccessTokenPayload> {
  const { payload } = await jwtVerify(token, accessSecretBytes);
  return {
    sub: String(payload.sub),
    username: String(payload.username ?? ''),
    sid: String(payload.sid ?? ''),
  };
}

export function generateTotpSecret(username: string): { secretBase32: string; otpauthUrl: string } {
  const secret = new OTPAuth.Secret({ size: 20 });
  const totp = new OTPAuth.TOTP({
    issuer: 'GAS Dashboard',
    label: username,
    algorithm: 'SHA1',
    digits: 6,
    period: 30,
    secret,
  });
  return { secretBase32: secret.base32, otpauthUrl: totp.toString() };
}

export function verifyTotpCode(secretBase32: string, code: string): boolean {
  const totp = new OTPAuth.TOTP({
    issuer: 'GAS Dashboard',
    algorithm: 'SHA1',
    digits: 6,
    period: 30,
    secret: OTPAuth.Secret.fromBase32(secretBase32),
  });
  const delta = totp.validate({ token: code, window: 1 });
  return delta !== null;
}
