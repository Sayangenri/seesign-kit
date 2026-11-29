/** A small token bucket per key (usually the client IP). In memory, per instance. */
export class RateLimiter {
  private readonly buckets = new Map<string, { tokens: number; at: number }>();

  constructor(
    private readonly capacity: number,
    private readonly periodMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  /** Takes one token; false when the key has none left. */
  take(key: string): boolean {
    const t = this.now();
    const b = this.refill(key, t);
    if (b.tokens < 1) return false;
    b.tokens -= 1;
    return true;
  }

  /** Seconds until the key has a token again. */
  retryAfter(key: string): number {
    const b = this.refill(key, this.now());
    return b.tokens >= 1 ? 0 : Math.ceil(((1 - b.tokens) * this.periodMs) / this.capacity / 1000);
  }

  private refill(key: string, t: number) {
    let b = this.buckets.get(key);
    if (!b) {
      if (this.buckets.size > 10_000) this.prune(t);
      b = { tokens: this.capacity, at: t };
      this.buckets.set(key, b);
      return b;
    }
    b.tokens = Math.min(this.capacity, b.tokens + ((t - b.at) * this.capacity) / this.periodMs);
    b.at = t;
    return b;
  }

  private prune(t: number) {
    for (const [k, b] of this.buckets) if (t - b.at > this.periodMs) this.buckets.delete(k);
  }
}
