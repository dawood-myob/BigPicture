import { HttpError } from './errors.js';

/** In-memory sliding-window limiter. Sufficient for a single API instance. */
export class RateLimiter {
  private readonly hits = new Map<string, number[]>();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  /** Throws a 429 when `key` exceeded its allowance in the window. */
  consume(key: string): void {
    const t = this.now();
    const recent = (this.hits.get(key) ?? []).filter((h) => t - h < this.windowMs);
    if (recent.length >= this.limit) {
      this.hits.set(key, recent);
      throw new HttpError(429, 'rate_limited', 'Too many AI requests; try again in a minute');
    }
    recent.push(t);
    this.hits.set(key, recent);
  }
}
