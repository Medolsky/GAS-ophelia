// apps/api/src/lib/nonce-store.ts
// TTL-based replay protection store (in-memory; automatically sweeps expired nonces)

class NonceStore {
  private readonly entries = new Map<string, number>();

  /**
   * Returns true if nonce is fresh and newly recorded; false if already seen (replay).
   */
  consume(key: string, ttlMs = 360_000): boolean {
    const now = Date.now();
    this.sweep(now);
    const existing = this.entries.get(key);
    if (existing && existing > now) {
      return false;
    }
    this.entries.set(key, now + ttlMs);
    return true;
  }

  private sweep(now: number) {
    if (this.entries.size < 2000) return;
    for (const [k, exp] of this.entries) {
      if (exp <= now) this.entries.delete(k);
    }
  }
}

export const nonceStore = new NonceStore();
