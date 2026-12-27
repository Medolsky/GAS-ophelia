// apps/api/src/lib/crypto.test.ts

import { describe, expect, it } from 'vitest';
import {
  computeBridgeCanonicalString,
  computeBridgeHmacSignature,
  decryptAesGcm,
  encryptAesGcm,
  verifyHexSignature,
} from './crypto.js';
import { nonceStore } from './nonce-store.js';

describe('Bridge HMAC-SHA256, AES-GCM & replay nonce protection', () => {
  it('computes and verifies deterministic bridge signatures', () => {
    const secret = '9f8e7d6c5b4a32109f8e7d6c5b4a3210';
    const canonical = computeBridgeCanonicalString({
      method: 'POST',
      pathWithQuery: '/api/v1/bridge/heartbeat',
      timestamp: '1766800000',
      nonce: 'nonce-abc-1234567890',
      rawBody: '{"serverSlug":"main-city"}',
    });

    const sig = computeBridgeHmacSignature(secret, canonical);
    expect(verifyHexSignature(sig, sig)).toBe(true);
    expect(verifyHexSignature(sig, sig.replace(/^./, sig[0] === 'a' ? 'b' : 'a'))).toBe(false);
  });

  it('encrypts and decrypts secrets symmetrically with AES-256-GCM', () => {
    const original = 'my_super_secret_totp_or_bridge_key';
    const enc = encryptAesGcm(original);
    expect(enc).not.toContain(original);
    expect(decryptAesGcm(enc)).toBe(original);
  });

  it('rejects replayed nonces within TTL window', () => {
    const key = `test-key:${Date.now()}`;
    expect(nonceStore.consume(key)).toBe(true);
    expect(nonceStore.consume(key)).toBe(false);
  });
});
