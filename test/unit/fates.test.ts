import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { RULES, classifyFate, facts, fmtDuration, fmtUsd, type Fate } from '@/lib/fates/classify';
import type { Candle, MarketHistory, PoolHistory } from '@/lib/fates/market';

const dir = 'test/fixtures/fates';
const fixture = (prefix: string) => {
  const f = readdirSync(dir).find((x) => x.startsWith(prefix))!;
  return JSON.parse(readFileSync(`${dir}/${f}`, 'utf8')) as { mint: string; createdAt: number; recordedAt: number; history: MarketHistory };
};

describe('fates of real tokens (CoinGecko data recorded 2026-12-05 by scripts/record-fates.ts)', () => {
  const cases: [string, Fate, RegExp?][] = [
    ['collapse-vKDcbgu3', 'collapsed-within-a-day', /within 1 minute/],
    ['old-GDrYcrry', 'collapsed-within-a-day'],
    ['flat-CZdTizLN', 'never-took-off', /\$802/],
    ['old2-5WC8gjK6', 'never-took-off'],
    ['flat2-EWFHfy5k', 'faded'],
    ['new-2YemzLNP', 'too-new'],
    ['graduated-9vxvQnC4', 'too-new'],
    ['graduated2-r4vBT3kr', 'too-new'],
    ['trading-9Pq7aLAb', 'still-trading'],
    ['trading2-7SL2VnfY', 'still-trading'],
    ['gt-usdc-GThUuvC3', 'still-trading'],
    // Recorded with page-2 pool lookup: its own launch-curve pool was not on CoinGecko's first page.
    ['curvepage2-9Pq7aLAb', 'still-trading'],
    // GOAT (recorded 2026-12-07): fell 90% in its first 2 hours, was back above that high an hour later, and went far higher.
    // Still heavily traded but 90%+ below its peak: "far below its peak", not "faded".
    ['recovered-CzLSujWB', 'far-below-peak', /below its peak, though \$[\d.,]+[kM]? traded in the last 24 hours\. It fell 90% within 2 hours of launch, then traded above its earlier high 3 hours after launch/],
  ];
  for (const [prefix, fate, text] of cases) {
    it(`${prefix} -> ${fate}`, () => {
      const j = fixture(prefix);
      const r = classifyFate(j.history, j.createdAt, j.recordedAt);
      expect(r.fate).toBe(fate);
      if (text) expect(`${r.headline} ${r.because}`).toMatch(text);
    });
  }

  it("uses only the token's own markets: a pool where it is only the quote side is left out", () => {
    const j = fixture('trading-9Pq7aLAb');
    expect(j.history.pools.every((p) => p.side === 'base')).toBe(true);
  });

  it("says when CoinGecko's data does not reach a token's first day, instead of implying nothing happened then", () => {
    // NIO launched 2026-10-14; the earliest pool recorded for it opened 2026-10-21.
    const j = fixture('trading2-7SL2VnfY');
    const r = classifyFate(j.history, j.createdAt, j.recordedAt);
    expect(r.facts.launchCovered).toBe(false);
    expect(r.because).toMatch(/starts 7 days after launch, so its first day can't be checked/);
    const collapse = fixture('collapse-vKDcbgu3');
    expect(facts(collapse.history, collapse.createdAt, collapse.recordedAt).launchCovered).toBe(true);
  });

  it('a busy token recorded after paging keeps its own launch-curve pool and covers its first day', () => {
    const j = fixture('curvepage2-9Pq7aLAb');
    expect(j.history.pools[0]).toMatchObject({ dex: 'pump-fun', side: 'base', launchCurve: true });
    expect(j.history.sources.some((s) => s.endpoint.includes('/pools?') && s.endpoint.includes('page=2'))).toBe(true);
    expect(facts(j.history, j.createdAt, j.recordedAt).launchCovered).toBe(true);
  });

  it('says the first day cannot be checked when no pool has an opening date either', () => {
    const j = fixture('trading2-7SL2VnfY');
    const undated = { ...j.history, pools: j.history.pools.map((p) => ({ ...p, createdAt: null })) };
    const r = classifyFate(undated, j.createdAt, j.recordedAt);
    expect(r.facts.launchCovered).toBe(false);
    expect(r.because).toMatch(/doesn't say when its markets opened, so its first day can't be checked/);
  });

  it('a graduated token is recognised by its open-market pool', () => {
    const j = fixture('graduated-9vxvQnC4');
    expect(facts(j.history, j.createdAt, j.recordedAt).graduated).toBe(true);
    expect(facts(fixture('flat-CZdTizLN').history, 0, 0).graduated).toBe(false);
  });
});

// One real removal: Meteora DAMM v2 pool Fmo4K2Kd… (GT/USDC), tx PmNB54Ls…, 2026-12-01T06:51:55Z,
// $211,139.75 removed by 8cw9oajD…, pool reserve afterwards $0.0004 (CoinGecko liquidity_events, 2026-12-05).
const REMOVER = '8cw9oajDbjKCB5wvAiiz4Q43N9TePFtUJjfECjKYdMRp';
function drainedPool(extra: Partial<PoolHistory> = {}): PoolHistory {
  const created = Date.parse('2026-11-25T06:54:02Z') / 1000;
  const c = (t: number, p: number, v: number): Candle => ({ t, open: p, high: p, low: p, close: p, volumeUsd: v });
  return {
    address: 'Fmo4K2KdFUsiYbdqf4Ms3KsTKRo2sUrwRNja2r62BSPa',
    dex: 'meteora-damm-v2',
    side: 'base',
    launchCurve: false,
    createdAt: created,
    reserveUsd: 0.000404898938935341,
    volume24hUsd: 0,
    minute: [c(created, 7.2, 5_000)],
    hour: [c(created - (created % 3600), 7.2, 5_000), c(created + 86_400 * 6, 7.24, 900)],
    liquidityEvents: [
      {
        t: Date.parse('2026-12-01T06:51:55Z') / 1000,
        kind: 'remove',
        usd: 211_139.75,
        from: REMOVER,
        tx: 'PmNB54Ls1dNW5ES8EA7SX1DnAHx1Sqpb8Taxan3ydxWsuDoYS7nGUL76Dxp1fCnoPFZrpvEqbad1hCFsa5AHK8W',
      },
    ],
    ...extra,
  };
}

describe('liquidity pulled', () => {
  const now = Date.parse('2026-12-05T16:00:00Z') / 1000;
  const created = Date.parse('2026-11-25T06:54:02Z') / 1000;
  const history = (pools: PoolHistory[]): MarketHistory => ({ mint: 'GThUuvC3NMqgJbu5PKCa1NnrPFSPwQehRjt656p4JTub', tracked: true, pools, sources: [], fetchedAt: now });

  it('names the wallet that removed it when the pools are left nearly empty', () => {
    const r = classifyFate(history([drainedPool()]), created, now);
    expect(r.fate).toBe('liquidity-pulled');
    expect(r.facts.largestRemover).toMatchObject({ wallet: REMOVER, tx: expect.stringMatching(/^PmNB54Ls/) });
    expect(r.because).toMatch(/\$211\.1k/);
    expect(r.because).toMatch(/8cw9…dMRp/);
  });

  it('is not called pulled while the token still has liquidity elsewhere', () => {
    const elsewhere = { ...drainedPool(), address: 'Other', reserveUsd: 50_000, liquidityEvents: null };
    expect(classifyFate(history([drainedPool(), elsewhere]), created, now).fate).not.toBe('liquidity-pulled');
  });

  it("shows the remover's largest single removal as the evidence, not its first", () => {
    const pool = drainedPool({
      liquidityEvents: [
        { t: now - 300, kind: 'remove', usd: 5_000, from: REMOVER, tx: 'small-first' },
        { t: now - 200, kind: 'remove', usd: 200_000, from: REMOVER, tx: 'largest' },
        { t: now - 100, kind: 'remove', usd: 6_000, from: REMOVER, tx: 'small-last' },
      ],
    });
    const r = classifyFate(history([pool]), created, now);
    expect(r.facts.largestRemover).toEqual({ wallet: REMOVER, usd: 211_000, tx: 'largest', at: now - 200 });
  });

  it('small removals are ordinary trading, not a pull', () => {
    const small = drainedPool({ liquidityEvents: [{ t: now - 100, kind: 'remove', usd: 999, from: REMOVER, tx: 'x' }] });
    expect(classifyFate(history([small]), created, now).fate).not.toBe('liquidity-pulled');
  });

  it('the real GT token is not called pulled: its main pools still hold liquidity', () => {
    const j = fixture('gt-usdc-GThUuvC3');
    expect(classifyFate(j.history, j.createdAt, j.recordedAt).fate).not.toBe('liquidity-pulled');
  });
});

describe('when a fall happened', () => {
  const T = 1_700_000_040; // launch, 40 s into a minute
  const c = (t: number, high: number, close: number): Candle => ({ t, open: high, high, low: close, close, volumeUsd: 10_000 });
  const h = (minute: Candle[], hour: Candle[]): MarketHistory => ({
    mint: 'M', tracked: true, fetchedAt: 0, sources: [],
    pools: [{ address: 'P', dex: 'pump-fun', side: 'base', launchCurve: true, createdAt: T, reserveUsd: 0, volume24hUsd: 0, minute, hour, liquidityEvents: null }],
  });

  it("is dated by the end of the candle whose close shows it: a candle's close is its price at its end", () => {
    const start = T - 40 + 59 * 60; // the minute starting 58m20s after launch
    const f = facts(h([c(T - 40, 1, 1), c(start, 1, 0.05)], []), T, T + 3 * 86_400);
    expect(f.fellBelowFractionAt).toBe(start + 60);
    expect(classifyFate(h([c(T - 40, 1, 1), c(start, 1, 0.05)], []), T, T + 3 * 86_400).headline).toBe('Price fell 90% within 59 minutes');
  });

  it('a token that fell 90% early but later closed above the high it fell from is not called collapsed, and the fall is still told', () => {
    const fell = T - 40 + 60 * 60; // closes at 5% of its first high an hour in
    const back = T - 40 + 5 * 86_400; // closes at twice that high five days later
    const r = classifyFate(h([c(T - 40, 1, 1), c(fell, 1, 0.05)], [c(back, 2.5, 2), c(back + 3600, 2, 2)]), T, T + 7 * 86_400);
    expect(r.facts.fellBelowFractionAt).toBe(fell + 60);
    expect(r.facts.recoveredAt).toBe(back + 3600);
    expect(r.fate).not.toBe('collapsed-within-a-day');
    expect(r.because).toMatch(/It fell 90% within 1 hour of launch, then traded above its earlier high 5 days after launch\./);

    // Climbing back to just under the old high is not a recovery.
    const near = classifyFate(h([c(T - 40, 1, 1), c(fell, 1, 0.05)], [c(back, 1, 0.99)]), T, T + 7 * 86_400);
    expect(near.facts.recoveredAt).toBeNull();
    expect(near.fate).toBe('collapsed-within-a-day');
  });

  it('a stray trade above the old high is not a recovery: the candle must be actively traded', async () => {
    const fell = T - 40 + 60 * 60;
    const back = T - 40 + 5 * 86_400;
    const stray: Candle = { t: back, open: 2, high: 2.5, low: 2, close: 2, volumeUsd: RULES.activeMinCandleUsd - 0.01 };
    const r = classifyFate(h([c(T - 40, 1, 1), c(fell, 1, 0.05)], [stray]), T, T + 7 * 86_400);
    expect(r.facts.recoveredAt).toBeNull();
    expect(r.fate).toBe('collapsed-within-a-day');
    const real = classifyFate(h([c(T - 40, 1, 1), c(fell, 1, 0.05)], [{ ...stray, volumeUsd: RULES.activeMinCandleUsd }]), T, T + 7 * 86_400);
    expect(real.facts.recoveredAt).toBe(back + 3600);
  });

  it('a stray trade at a wild price does not set the peak, so it cannot make a fall', () => {
    // Steady at 1, with one candle worth cents printing 50 in the first minutes.
    const spike: Candle = { t: T - 40 + 120, open: 1, high: 50, low: 1, close: 1, volumeUsd: RULES.activeMinCandleUsd - 0.01 };
    const steady = [c(T - 40, 1, 1), spike, c(T - 40 + 3600, 1, 1)];
    const r = classifyFate(h(steady, []), T, T + 3 * 86_400);
    expect(r.facts.peakPriceUsd).toBe(1);
    expect(r.facts.fellBelowFractionAt).toBeNull();
    expect(r.fate).not.toBe('collapsed-within-a-day');
    // The same spike, actively traded, is a real peak, and the fall from it counts.
    const real = classifyFate(h([c(T - 40, 1, 1), { ...spike, volumeUsd: RULES.activeMinCandleUsd }, c(T - 40 + 3600, 1, 1)], []), T, T + 3 * 86_400);
    expect(real.facts.peakPriceUsd).toBe(50);
    expect(real.fate).toBe('collapsed-within-a-day');

    // Nor can a stray trade at a near-zero price make the fall.
    const dip: Candle = { t: T - 40 + 120, open: 1, high: 1, low: 0.01, close: 0.01, volumeUsd: RULES.activeMinCandleUsd - 0.01 };
    const noFall = classifyFate(h([c(T - 40, 1, 1), dip, c(T - 40 + 3600, 1, 1)], []), T, T + 3 * 86_400);
    expect(noFall.facts.fellBelowFractionAt).toBeNull();
    expect(noFall.fate).not.toBe('collapsed-within-a-day');
  });

  it('a small token that fell and recovered but never took off still has its fall told', () => {
    const k = (t: number, high: number, close: number, v: number): Candle => ({ t, open: high, high, low: close, close, volumeUsd: v });
    const minute = [k(T - 40, 1, 1, 50), k(T - 40 + 3600, 1, 0.05, 50), k(T - 40 + 7200, 2, 2, 50)];
    const hour = [k(T - 40, 1, 0.05, 100), k(T - 40 + 7200, 2, 2, 100)];
    const r = classifyFate(h(minute, hour), T, T + 7 * 86_400);
    expect(r.fate).toBe('never-took-off');
    expect(r.because).toMatch(/It fell 90% within 1 hour of launch, then traded above its earlier high 2 hours after launch\.$/);
  });

  it('an hour candle that ends after the first 24 hours is not counted as a fall within a day', () => {
    const hourStart = T - 40 + 24 * 3600 - 1800; // starts inside the first day, ends after it
    const r = classifyFate(h([], [c(T - 40, 1, 1), c(hourStart, 1, 0.05)]), T, T + 3 * 86_400);
    expect(r.facts.fellBelowFractionAt).toBe(hourStart + 3600);
    expect(r.fate).not.toBe('collapsed-within-a-day');
  });
});

const candle = fc.record({
  t: fc.integer({ min: 1_700_000_000, max: 1_700_200_000 }),
  price: fc.double({ min: 1e-12, max: 1e3, noNaN: true }),
  spread: fc.double({ min: 1, max: 5, noNaN: true }),
  v: fc.double({ min: 0, max: 1e6, noNaN: true }),
}).map(({ t, price, spread, v }): Candle => ({ t, open: price, high: price * spread, low: price / spread, close: price, volumeUsd: v }));

const pool = fc.record({
  launchCurve: fc.boolean(),
  reserveUsd: fc.double({ min: 0, max: 1e6, noNaN: true }),
  volume24hUsd: fc.double({ min: 0, max: 1e6, noNaN: true }),
  minute: fc.array(candle, { maxLength: 15 }),
  hour: fc.array(candle, { maxLength: 15 }),
  removed: fc.option(fc.double({ min: 0, max: 1e6, noNaN: true }), { nil: null }),
}).map(({ launchCurve, reserveUsd, volume24hUsd, minute, hour, removed }): PoolHistory => ({
  address: 'P', dex: launchCurve ? 'pump-fun' : 'pumpswap', side: 'base', launchCurve, createdAt: 1_700_000_000, reserveUsd, volume24hUsd, minute, hour,
  liquidityEvents: removed === null ? null : [{ t: 1_700_000_100, kind: 'remove', usd: removed, from: 'W', tx: 'T' }],
}));

const market = fc.record({ tracked: fc.boolean(), pools: fc.array(pool, { minLength: 1, maxLength: 3 }) })
  .map(({ tracked, pools }): MarketHistory => ({ mint: 'M', tracked, pools: tracked ? pools : [], sources: [], fetchedAt: 0 }));

describe('fate rules hold for any market history', () => {
  it('apply in their stated order, each with its stated threshold', () => {
    fc.assert(
      fc.property(market, fc.integer({ min: 0, max: 200_000 }), (h, age) => {
        const createdAt = 1_700_000_000;
        const now = createdAt + age;
        const r = classifyFate(h, createdAt, now);
        const f = r.facts;
        expect(r.fate === 'not-tracked').toBe(!h.tracked);
        if (!h.tracked) return;
        expect(r.fate === 'too-new').toBe(age < RULES.tooNewSeconds);
        if (age < RULES.tooNewSeconds) return;
        const pulled = !!f.largestRemover && f.liquidityRemovedUsd >= RULES.pulledMinUsd && f.reserveUsd < f.liquidityRemovedUsd * RULES.pulledRemainingFraction;
        expect(r.fate === 'liquidity-pulled').toBe(pulled);
        if (pulled) return;
        const collapsed = f.fellBelowFractionAt !== null && f.fellBelowFractionAt - createdAt <= RULES.collapseWithinSeconds && f.recoveredAt === null;
        if (f.recoveredAt !== null) expect(f.recoveredAt).toBeGreaterThan(f.fellBelowFractionAt!);
        expect(r.fate === 'collapsed-within-a-day').toBe(collapsed);
        if (collapsed) return;
        const never = !f.graduated && f.volumeComplete && f.lifetimeVolumeUsd < RULES.neverTookOffMaxVolumeUsd;
        expect(r.fate === 'never-took-off').toBe(never);
        if (never) return;
        const active = f.volume24hUsd >= RULES.stillTradingMinVolume24hUsd;
        const trading = active && (f.dropFromPeak === null || f.dropFromPeak < 1 - RULES.collapseFraction);
        expect(r.fate).toBe(trading ? 'still-trading' : active ? 'far-below-peak' : 'faded');
      }),
      { numRuns: 500 },
    );
  });

  it('keep facts in range and never accuse anyone', () => {
    fc.assert(
      fc.property(market, fc.integer({ min: 0, max: 200_000 }), (h, age) => {
        const r = classifyFate(h, 1_700_000_000, 1_700_000_000 + age);
        if (r.facts.dropFromPeak !== null) {
          expect(r.facts.dropFromPeak).toBeGreaterThanOrEqual(0);
          expect(r.facts.dropFromPeak).toBeLessThanOrEqual(1);
        }
        expect(`${r.headline} ${r.because}`).not.toMatch(/scam|rug|fraud|thief|criminal/i);
        expect(r.headline.length).toBeGreaterThan(0);
      }),
      { numRuns: 300 },
    );
  });
});

describe('formatting', () => {
  it('reads naturally', () => {
    expect(fmtUsd(802)).toBe('$802');
    expect(fmtUsd(1_000)).toBe('$1,000');
    expect(fmtUsd(211_139.75)).toBe('$211.1k');
    expect(fmtUsd(1_400_000)).toBe('$1.4M');
    expect(fmtDuration(59)).toBe('59 seconds');
    expect(fmtDuration(60)).toBe('1 minute');
    expect(fmtDuration(3 * 3600)).toBe('3 hours');
    expect(fmtDuration(24 * 3600)).toBe('24 hours');
    expect(fmtDuration(23 * 86_400)).toBe('23 days');
  });
});

describe('what a trading token is said to be', () => {
  const T = 1_790_000_000;
  const NOW = T + 30 * 86_400;
  const candle = (t: number, close: number) => ({ t, open: close, high: close, low: close, close, volumeUsd: 2_000 });
  const history = (hour: ReturnType<typeof candle>[]): MarketHistory => ({
    mint: 'M', tracked: true, sources: [], fetchedAt: NOW,
    pools: [{ address: 'P', dex: 'pumpswap', side: 'base', launchCurve: false, createdAt: T, reserveUsd: 50_000, volume24hUsd: 5_000, minute: [], hour, liquidityEvents: [] }],
  });

  it('claims no drop when CoinGecko has no price history: it is still trading', () => {
    const r = classifyFate(history([]), T, NOW);
    expect(r.facts.dropFromPeak).toBeNull();
    expect(r.fate).toBe('still-trading');
    expect(r.because).not.toMatch(/below its peak/);
  });

  it('never rounds an 89.6% drop up to the 90% line', () => {
    const r = classifyFate(history([candle(T + 3_600 * 24 * 2, 1), candle(NOW - 3_600, 0.104)]), T, NOW);
    expect(r.facts.dropFromPeak).toBeCloseTo(0.896, 3);
    expect(r.fate).toBe('still-trading');
    expect(r.because).toMatch(/89% below its peak/);
  });
});
