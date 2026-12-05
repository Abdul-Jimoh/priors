/**
 * Token bucket. CoinGecko's Analyst plan allows 500 requests a minute and Helius free allows
 * 10 a second; each upstream gets its own bucket set a little under its limit.
 * The bucket is per process: on serverless, each instance has its own, which is why the
 * cache in front of it matters more than the bucket.
 */
export interface LimiterOptions {
  /** Most requests that may go out back to back. */
  capacity: number;
  /** Requests allowed per window. */
  perWindow: number;
  windowMs: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

export class RateLimiter {
  private tokens: number;
  private last: number;
  private readonly ratePerMs: number;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private queue: Promise<void> = Promise.resolve();

  constructor(private readonly opts: LimiterOptions) {
    if (opts.capacity < 1 || opts.perWindow < 1 || opts.windowMs <= 0) throw new Error('invalid limiter options');
    this.now = opts.now ?? Date.now;
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.tokens = opts.capacity;
    this.last = this.now();
    this.ratePerMs = opts.perWindow / opts.windowMs;
  }

  private refill() {
    const t = this.now();
    this.tokens = Math.min(this.opts.capacity, this.tokens + (t - this.last) * this.ratePerMs);
    this.last = t;
  }

  /** Resolves when one request may be sent. Callers are served in arrival order. */
  acquire(): Promise<void> {
    const turn = this.queue.then(async () => {
      this.refill();
      while (this.tokens < 1) {
        await this.sleep(Math.ceil((1 - this.tokens) / this.ratePerMs));
        this.refill();
      }
      this.tokens -= 1;
    });
    this.queue = turn.catch(() => {});
    return turn;
  }
}
