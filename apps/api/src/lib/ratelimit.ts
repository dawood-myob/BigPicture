import { HttpError } from './errors.js';

/** In-memory sliding-window limiter. Sufficient for a single API instance. */
export class RateLimiter {
  private readonly hits = new Map<string, number[]>();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly now: () => number = Date.now,
    private readonly message = 'Too many AI requests; try again in a minute',
  ) {}

  /** Throws a 429 when `key` exceeded its allowance in the window. */
  consume(key: string): void {
    const t = this.now();
    if (this.hits.size > 5000) this.prune(t);
    const recent = (this.hits.get(key) ?? []).filter((h) => t - h < this.windowMs);
    if (recent.length >= this.limit) {
      this.hits.set(key, recent);
      throw new HttpError(429, 'rate_limited', this.message);
    }
    recent.push(t);
    this.hits.set(key, recent);
  }

  private prune(t: number): void {
    for (const [key, times] of this.hits) {
      if (times.every((h) => t - h >= this.windowMs)) this.hits.delete(key);
    }
  }
}
