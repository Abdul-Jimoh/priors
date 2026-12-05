import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { RateLimiter } from '@/lib/limiter';

function fakeClock() {
  let t = 0;
  return { now: () => t, sleep: async (ms: number) => { t += ms; } };
}

describe('RateLimiter', () => {
  it('never lets more requests through than capacity plus what the rate refills', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 1, max: 20 }),
        fc.integer({ min: 1, max: 600 }),
        fc.array(fc.integer({ min: 0, max: 2_000 }), { minLength: 1, maxLength: 60 }),
        async (capacity, perWindow, gaps) => {
          const c = fakeClock();
          const lim = new RateLimiter({ capacity, perWindow, windowMs: 60_000, ...c });
          const times: number[] = [];
          for (const g of gaps) {
            await c.sleep(g);
            await lim.acquire();
            times.push(c.now());
          }
          // For every window [times[i], times[j]], requests j-i+1 <= capacity + rate * span (+1 for rounding up sleeps).
          for (let i = 0; i < times.length; i++)
            for (let j = i; j < times.length; j++) {
              const allowed = capacity + ((times[j] - times[i]) * perWindow) / 60_000 + 1e-9;
              expect(j - i + 1).toBeLessThanOrEqual(Math.floor(allowed) + 0);
            }
        },
      ),
      { numRuns: 200 },
    );
  });

  it('serves callers in arrival order', async () => {
    const c = fakeClock();
    const lim = new RateLimiter({ capacity: 1, perWindow: 60, windowMs: 60_000, ...c });
    const order: number[] = [];
    await Promise.all([0, 1, 2, 3].map((n) => lim.acquire().then(() => order.push(n))));
    expect(order).toEqual([0, 1, 2, 3]);
    expect(c.now()).toBe(3_000);
  });

  it('rejects nonsense options', () => {
    expect(() => new RateLimiter({ capacity: 0, perWindow: 1, windowMs: 1 })).toThrow();
  });
});
