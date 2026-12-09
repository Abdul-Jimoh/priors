import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { deployerRecord, SERVICE_MIN_SIGNED_FOR_OTHERS, type RecordDeps } from '@/lib/record';
import { RULES } from '@/lib/fates/classify';
import type { MarketHistory } from '@/lib/fates/market';
import type { Creation } from '@/lib/solana/creations';
import type { WalkResult } from '@/lib/solana/walker';

const WALLET = 'AqqyVxcy26YKrgi8xNzytxJ5ritCyVgpgpDgyD2A16Pg';
const OTHER = 'HuAiV7DT7TDWvRekmi8YxMetbeyEpogzBu51SaWr1BjW';

// Real recorded market histories, keyed by mint, with the real launch time and recording time. These tests judge them
// at the latest of their recording times, so a fixture recorded later (GOAT, 2026-12-07) is left out: it would age them.
const LATER = new Set(['recovered']);
const FIX = Object.fromEntries(
  readdirSync('test/fixtures/fates').filter((f) => !LATER.has(f.split('-')[0])).map((f) => {
    const j = JSON.parse(readFileSync(`test/fixtures/fates/${f}`, 'utf8'));
    return [f.split('-')[0], j as { mint: string; createdAt: number; recordedAt: number; history: MarketHistory }];
  }),
);
const NOW = Math.max(...Object.values(FIX).map((j) => j.recordedAt));

function creation(mint: string, blockTime: number, over: Partial<Creation> = {}): Creation {
  return { mint, creator: WALLET, signer: WALLET, launchpad: 'pump.fun', instruction: 'create_v2', signature: `sig-${mint.slice(0, 6)}`, blockTime, feePayer: WALLET, ...over };
}

function deps(creations: Creation[], opts: { untracked?: Set<string> } = {}): RecordDeps & { marketCalls: string[] } {
  const marketCalls: string[] = [];
  const byMint = new Map(Object.values(FIX).map((j) => [j.mint, j.history]));
  const walk: WalkResult = { wallet: WALLET, creations, alongside: [], transactions: 1234, complete: true, readSince: 1, oldest: 1, newest: NOW, newestSignatures: [] };
  return {
    marketCalls,
    walk: async () => walk,
    listed: async (mints) => ({ listed: new Set(mints.filter((m) => byMint.has(m) && !opts.untracked?.has(m))), sources: [] }),
    market: async (mint) => {
      marketCalls.push(mint);
      return byMint.get(mint)!;
    },
    now: () => NOW,
  };
}

const real = (k: string) => creation(FIX[k].mint, FIX[k].createdAt);

describe('deployerRecord on real tokens', () => {
  it('counts fates and writes a plain summary from them', async () => {
    const r = await deployerRecord(deps(['collapse', 'old', 'flat', 'old2', 'flat2', 'new'].map(real)), WALLET);
    expect(r.created).toBe(6);
    expect(r.judged).toBe(6);
    expect(r.fates).toMatchObject({ 'collapsed-within-a-day': 2, 'never-took-off': 2, faded: 1, 'too-new': 1 });
    expect(r.summary).toMatch(/^This wallet launched 6 tokens\. 1 was launched in the last day, too soon to judge\. Of the older ones, 2 fell 90% within 24 hours, 2 never took off, 1 faded\./);
    expect(r.summary).toMatch(/Half stopped being actively traded within/);
    expect(r.likelyService).toBe(false);
  });

  it('the time to stop trading counts only tokens that stopped', async () => {
    const r = await deployerRecord(deps(['trading', 'trading2', 'gt'].map(real)), WALLET);
    expect(r.fates['still-trading']).toBe(3);
    expect(r.medianActiveSeconds).toBeNull();
    expect(r.summary).not.toMatch(/stopped/);
    const mixed = await deployerRecord(deps(['trading', 'collapse', 'old'].map(real)), WALLET);
    expect(mixed.summary).toMatch(/Of those no longer actively traded, half stopped within .+ of launch\./);
  });

  // One token launched 30 days ago: $5,000 traded in the hour after its launch hour, then only stray trades of $0.50.
  const strays = (strayAt: number[]) => {
    const mint = 'Stray111111111111111111111111111111111111111'.slice(0, 44);
    const T = NOW - 30 * 86_400;
    const start = T - (T % 3600);
    const candle = (t: number, v: number) => ({ t, open: 1, high: 1, low: 0.01, close: 0.01, volumeUsd: v });
    const history: MarketHistory = {
      mint, tracked: true, sources: [], fetchedAt: NOW,
      pools: [{ address: 'P', dex: 'pumpswap', side: 'base', launchCurve: false, createdAt: T, reserveUsd: 0, volume24hUsd: 0,
        minute: [], hour: [candle(start + 3600, 5_000), ...strayAt.map((t) => candle(t - (t % 3600), 0.5))], liquidityEvents: [] }],
    };
    const d: RecordDeps = { ...deps([]), walk: async () => ({ wallet: WALLET, creations: [creation(mint, T)], alongside: [], transactions: 1, complete: true, readSince: 1, oldest: 1, newest: NOW, newestSignatures: [] }),
      listed: async (m) => ({ listed: new Set(m), sources: [] }), market: async () => history };
    return { d, T, start };
  };

  it('stray trades worth cents after a token died do not count as trading: it stopped when real trading did', async () => {
    const { d, T, start } = strays([NOW - 20 * 86_400, NOW - 3 * 86_400]);
    const r = await deployerRecord(d, WALLET);
    expect(r.launches[0].fate!.facts.lastTradeAt).toBe(NOW - 3 * 86_400 - ((NOW - 3 * 86_400) % 3600));
    expect(r.stopped).toBe(1);
    expect(r.medianActiveSeconds).toBe(start + 3600 + 60 - T);
    expect(r.medianActiveSeconds).toBeGreaterThan(0);
    expect(r.summary).toMatch(/The one no longer actively traded stopped .+ after launch\./);
    expect(r.summary).not.toMatch(/[Hh]alf/);
  });

  it('a stray trade today still leaves the token stopped, and $10 in a candle counts as active', async () => {
    expect((await deployerRecord(strays([NOW - 3_600]).d, WALLET)).stopped).toBe(1);
    expect(RULES.activeMinCandleUsd).toBe(10);
  });

  it('a token 90% below its peak that still trades $1,000+ a day is "far below its peak", not faded', async () => {
    const mint = 'Peak1111111111111111111111111111111111111111'.slice(0, 44);
    const T = NOW - 30 * 86_400;
    const candle = (t: number, close: number, v: number) => ({ t, open: 1, high: 1, low: close, close, volumeUsd: v });
    const history: MarketHistory = {
      mint, tracked: true, sources: [], fetchedAt: NOW,
      pools: [{ address: 'P', dex: 'pumpswap', side: 'base', launchCurve: false, createdAt: T, reserveUsd: 500_000, volume24hUsd: 690_000,
        minute: [], hour: [candle(T - (T % 3600) + 7 * 86_400, 1, 50_000), candle(NOW - 7_200, 0.05, 30_000)], liquidityEvents: [] }],
    };
    const d: RecordDeps = { ...deps([]), walk: async () => ({ wallet: WALLET, creations: [creation(mint, T)], alongside: [], transactions: 1, complete: true, readSince: 1, oldest: 1, newest: NOW, newestSignatures: [] }),
      listed: async (m) => ({ listed: new Set(m), sources: [] }), market: async () => history };
    const r = await deployerRecord(d, WALLET);
    expect(r.fates).toMatchObject({ 'far-below-peak': 1, faded: 0 });
    expect(r.summary).toMatch(/1 trades far below its peak/);
    expect(r.launches[0].fate?.headline).toBe('Far below its peak');
  });

  it("carries each launch's CoinGecko picture and name, and none for a token CoinGecko did not describe", async () => {
    const a = 'Face1111111111111111111111111111111111111111'.slice(0, 44);
    const b = 'Face2222222222222222222222222222222222222222'.slice(0, 44);
    const face = { name: 'Face One', symbol: 'F1', imageUrl: 'https://x.example/f1.png' };
    const d: RecordDeps = {
      ...deps([]),
      walk: async () => ({ wallet: WALLET, creations: [creation(a, NOW - 3600), creation(b, NOW - 7200)], alongside: [], transactions: 2, complete: true, readSince: 1, oldest: 1, newest: NOW, newestSignatures: [] }),
      listed: async (m) => ({ listed: new Set(m), faces: new Map([[a, face]]), sources: [] }),
    };
    const r = await deployerRecord(d, WALLET);
    expect(r.launches.find((l) => l.mint === a)?.face).toEqual(face);
    expect(r.launches.find((l) => l.mint === b)?.face).toBeNull();
  });

  it('a faded token that still traded recently has not stopped trading', async () => {
    const mint = 'Fade1111111111111111111111111111111111111111'.slice(0, 44);
    const T = NOW - 30 * 86_400;
    const candle = (t: number, close: number, v: number) => ({ t, open: 1, high: 1, low: close, close, volumeUsd: v });
    const history: MarketHistory = {
      mint, tracked: true, sources: [], fetchedAt: NOW,
      pools: [{ address: 'P', dex: 'pumpswap', side: 'base', launchCurve: false, createdAt: T, reserveUsd: 5_000, volume24hUsd: 500,
        minute: [], hour: [candle(T - (T % 3600), 1, 5_000), candle(NOW - 7_200, 0.5, 500)], liquidityEvents: [] }],
    };
    const d: RecordDeps = { ...deps([]), walk: async () => ({ wallet: WALLET, creations: [creation(mint, T)], alongside: [], transactions: 1, complete: true, readSince: 1, oldest: 1, newest: NOW, newestSignatures: [] }),
      listed: async (m) => ({ listed: new Set(m), sources: [] }), market: async () => history };
    const r = await deployerRecord(d, WALLET);
    expect(r.fates.faded).toBe(1);
    expect(r.stopped).toBe(0);
    expect(r.summary).not.toMatch(/stopped/);
  });

  it('a new launcher with nothing before gets an even-handed sentence', async () => {
    const r = await deployerRecord(deps([]), WALLET);
    expect(r.summary).toBe('No other launches found from this wallet. A new launcher is neither a good nor a bad sign on its own.');
  });

  it('does not load market history for tokens CoinGecko never listed', async () => {
    const d = deps([real('collapse'), creation('Unlisted1111111111111111111111111111111111', NOW - 86_400 * 3)]);
    const r = await deployerRecord(d, WALLET);
    expect(d.marketCalls).toEqual([FIX.collapse.mint]);
    expect(r.fates['not-tracked']).toBe(1);
    expect(r.summary).toMatch(/1 has no trading data on CoinGecko/);
  });

  it('leaves out plain mints CoinGecko never listed (scratch and test tokens)', async () => {
    const scratch = creation('Scratch11111111111111111111111111111111111', NOW - 86_400, { launchpad: 'spl-token', instruction: 'initializeMint2' });
    const r = await deployerRecord(deps([real('collapse'), scratch]), WALLET);
    expect(r.launches.map((l) => l.mint)).toEqual([FIX.collapse.mint]);
  });

  it('judges only the newest launches when there are more than the cap, and says so', async () => {
    const list = ['collapse', 'old', 'flat', 'old2', 'flat2'].map(real);
    const r = await deployerRecord(deps(list), WALLET, { maxJudged: 3 });
    expect(r.judged).toBe(3);
    expect(r.launches.filter((l) => l.fate === null)).toHaveLength(2);
    const newest3 = [...list].sort((a, b) => b.blockTime! - a.blockTime!).slice(0, 3).map((c) => c.mint);
    expect(r.launches.filter((l) => l.fate).map((l) => l.mint)).toEqual(newest3);
    expect(r.summary).toMatch(/Of the 3 most recent,/);
  });

  it('does not spend the judging budget on launches from the last day', async () => {
    const fresh = Array.from({ length: 5 }, (_, i) => creation(`Fresh${i}111111111111111111111111111111111111`.slice(0, 44), NOW - 600 * (i + 1)));
    const older = ['collapse', 'old', 'flat'].map(real);
    const d = deps([...fresh, ...older]);
    const r = await deployerRecord(d, WALLET, { maxJudged: 2 });
    expect(r.fates['too-new']).toBe(5);
    expect(r.judged).toBe(7);
    expect(d.marketCalls).toHaveLength(2);
    expect(r.summary).toMatch(/^This wallet launched 8 tokens\. 5 were launched in the last day, too soon to judge\. Of the 2 most recent from before that,/);
  });

  it('a wallet whose launches are all from the last day says so', async () => {
    const d = deps([creation('Fresh11111111111111111111111111111111111111', NOW - 60)]);
    const r = await deployerRecord(d, WALLET);
    expect(d.marketCalls).toEqual([]);
    expect(r.summary).toBe('This wallet launched 1 token. It was launched in the last day, too soon to judge.');
  });
});

describe('edge cases', () => {
  it('a launch with no block time is judged, dated by its earliest pool, not left too new forever', async () => {
    const d = deps([{ ...real('collapse'), blockTime: null }]);
    const r = await deployerRecord(d, WALLET);
    expect(d.marketCalls).toEqual([FIX.collapse.mint]);
    expect(r.launches[0].fate?.fate).not.toBe('too-new');
  });

  it('refuses options that would judge nothing without saying so', async () => {
    await expect(deployerRecord(deps([]), WALLET, { concurrency: 0 })).rejects.toThrow(RangeError);
    await expect(deployerRecord(deps([]), WALLET, { maxJudged: -1 })).rejects.toThrow(RangeError);
    await expect(deployerRecord(deps([]), WALLET, { maxJudged: 1.5 })).rejects.toThrow(RangeError);
  });
});

describe('roles', () => {
  it('counts launches signed for other wallets apart from its own', async () => {
    const forOther = { ...real('old'), creator: OTHER };
    const r = await deployerRecord(deps([real('collapse'), forOther]), WALLET);
    expect(r.created).toBe(1);
    expect(r.signedForOthers).toBe(1);
    expect(r.launches.find((l) => l.mint === FIX.old.mint)?.role).toBe('signed-for-another-wallet');
    expect(r.summary).toMatch(/launched 1 token and signed 1 launch for other wallets/);
  });

  it('a wallet that mostly signs for others is described as a likely launch service', async () => {
    const keys = ['collapse', 'old', 'flat', 'old2', 'flat2', 'new'];
    const list = keys.map((k, i) => (i < SERVICE_MIN_SIGNED_FOR_OTHERS ? { ...real(k), creator: OTHER } : real(k)));
    const r = await deployerRecord(deps(list), WALLET);
    expect(r.likelyService).toBe(true);
    expect(r.summary).toMatch(/^This wallet signed 5 launches for other wallets .* looks like a launch service/);

    // A service's history is the likeliest to be cut short; its counts then say how much was read.
    const d = deps(list);
    const walk = await d.walk(WALLET);
    d.walk = async () => ({ ...walk, complete: false, transactions: 10_000 });
    const partial = await deployerRecord(d, WALLET);
    expect(partial.summary).toMatch(/^In the latest 10,000 transactions we read, this wallet signed 5 launches for other wallets/);
  });

  it('ignores creations the wallet had no part in', async () => {
    const stranger = { ...real('old'), creator: OTHER, signer: OTHER, feePayer: OTHER };
    const r = await deployerRecord(deps([real('collapse'), stranger]), WALLET);
    expect(r.launches.map((l) => l.mint)).toEqual([FIX.collapse.mint]);
  });

  it('does not count launches that only name it as creator: anyone can, and they are mentioned instead', async () => {
    const named = { ...real('old'), creator: WALLET, signer: OTHER, feePayer: OTHER };
    const paid = { ...real('flat'), creator: WALLET, signer: OTHER, feePayer: WALLET };
    const r = await deployerRecord(deps([real('collapse'), named, paid]), WALLET);
    expect(r.launches.map((l) => l.mint).sort()).toEqual([FIX.collapse.mint, FIX.flat.mint].sort());
    expect(r.created).toBe(2);
    expect(r.namedByOthers).toBe(1);
    expect(r.summary).toMatch(/One more launch by other wallets named this one as creator without its signature; it is not counted, since anyone can name any wallet\.$/);
  });
});

describe('summary for any record', () => {
  it('adds up, and states facts without accusing anyone', async () => {
    const keys = Object.keys(FIX);
    await fc.assert(
      fc.asyncProperty(
        fc.subarray(keys),
        fc.array(fc.boolean(), { minLength: keys.length, maxLength: keys.length }),
        fc.integer({ min: 1, max: 12 }),
        async (subset, others, maxJudged) => {
          const list = subset.map((k, i) => (others[i] ? { ...real(k), creator: OTHER } : real(k)));
          const r = await deployerRecord(deps(list), WALLET, { maxJudged });
          expect(r.created + r.signedForOthers).toBe(r.launches.length);
          expect(Object.values(r.fates).reduce((a, b) => a + b, 0)).toBe(r.judged);
          const recent = list.filter((c) => NOW - c.blockTime! < RULES.tooNewSeconds).length;
          expect(r.judged).toBe(recent + Math.min(maxJudged, list.length - recent));
          expect(r.fates['too-new']).toBe(recent);
          expect(r.summary).not.toMatch(/scam|rug|fraud|thief|criminal|steal/i);
          expect(r.summary.length).toBeGreaterThan(20);
        },
      ),
      { numRuns: 150 },
    );
  });
});

describe('the checked token', () => {
  it('is judged even when the walk did not reach it, without changing the counts, which stay those of the walk', async () => {
    const d = deps(['collapse', 'flat'].map(real));
    const events: { judged: number; of: number }[] = [];
    const r = await deployerRecord(d, WALLET, { token: real('old'), onProgress: (p) => events.push(p) });
    expect(r.token).toMatchObject({ mint: FIX.old.mint, role: 'created', fate: { fate: 'collapsed-within-a-day' } });
    expect(r.created).toBe(2);
    expect(r.judged).toBe(2);
    expect(r.launches.map((l) => l.mint)).not.toContain(FIX.old.mint);
    expect(events.at(-1)).toEqual({ judged: 3, of: 3 });
  });

  it('is judged when it is older than the judging budget, while its place in the launch list stays unjudged', async () => {
    const d = deps(['collapse', 'flat', 'old'].map(real));
    const oldest = [...['collapse', 'flat', 'old']].sort((a, b) => FIX[a].createdAt - FIX[b].createdAt)[0];
    const r = await deployerRecord(d, WALLET, { token: real(oldest), maxJudged: 2 });
    expect(r.judged).toBe(2);
    expect(r.launches.find((l) => l.mint === FIX[oldest].mint)?.fate).toBeNull();
    expect(r.token?.fate).not.toBeNull();
  });

  it('inside the budget, is the same judgement as its place in the list, with no second market call', async () => {
    const d = deps(['collapse', 'flat'].map(real));
    const r = await deployerRecord(d, WALLET, { token: real('flat') });
    expect(r.token).toEqual(r.launches.find((l) => l.mint === FIX.flat.mint));
    expect(d.marketCalls.filter((m) => m === FIX.flat.mint)).toHaveLength(1);
  });

  it('says "from before that" only after a sentence about the last day', async () => {
    const older = ['collapse', 'old', 'flat', 'old2', 'flat2'];
    const r = await deployerRecord(deps(older.map(real)), WALLET, { maxJudged: 2 });
    expect(r.summary).toMatch(/^This wallet launched 5 tokens\. Of the 2 most recent, /);
    const withNew = await deployerRecord(deps([...older, 'new'].map(real)), WALLET, { maxJudged: 2 });
    expect(withNew.summary).toMatch(/too soon to judge\. Of the 2 most recent from before that, /);
  });

  it('a record from a history that was not read to its start says how much was read', async () => {
    const d = deps(['collapse', 'flat'].map(real));
    const walk = await d.walk(WALLET);
    d.walk = async () => ({ ...walk, complete: false, transactions: 10_300 });
    const r = await deployerRecord(d, WALLET);
    expect(r.summary).toMatch(/^In the latest 10,300 transactions we read, this wallet launched 2 tokens\./);
  });
});
