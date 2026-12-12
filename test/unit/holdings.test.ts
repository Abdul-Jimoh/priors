import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { holdings, holdingsResponse, MAJOR_TOKENS, MAX_LISTED, MAX_PRICED, type HoldingsDeps, type Market, type TokenBalance } from '@/lib/holdings';
import { InvalidAddressError } from '@/lib/solana/address';

// Real wallets recorded by scripts/record-holdings.ts: their token balances (Helius) and CoinGecko's markets for the
// tokens it asked about (`asked`). GOAT's deployer receives many airdropped tokens (recorded 2026-12-10 under the
// 600-token cap, so all 463 of its tokens were asked about); AqqyVx… is a serial launcher (recorded 2026-12-08).
type Recorded = { wallet: string; maxPriced: number; balances: TokenBalance[]; asked: string[]; markets: Record<string, Market> };
const load = (prefix: string): Recorded => {
  const f = readdirSync('test/fixtures/holdings').find((x) => x.startsWith(prefix))!;
  return JSON.parse(readFileSync(`test/fixtures/holdings/${f}`, 'utf8'));
};
/** Replays a recording; asking CoinGecko about a token the recording never asked about is an error, not "unlisted". */
const replay = (j: Recorded): HoldingsDeps => ({
  balances: async () => j.balances,
  markets: async (mints) => {
    const unknown = mints.filter((m) => !j.asked.includes(m));
    if (unknown.length) throw new Error(`not recorded: ${unknown.length} tokens never asked about`);
    return { byMint: new Map(mints.filter((m) => m in j.markets).map((m) => [m, j.markets[m]])), sources: [] };
  },
});
/** The part of a recording whose markets are known: the tokens it asked CoinGecko about. */
const askedOnly = (j: Recorded): Recorded => ({ ...j, balances: j.balances.filter((b) => j.asked.includes(b.mint)) });

describe('holdings of real wallets', () => {
  it('orders by what its markets could pay, so an airdropped token priced in the millions on an empty market sinks', async () => {
    // Every token it was asked about, with its recorded market (see the note at the top).
    const j = askedOnly(load('airdropped-'));
    const r = await holdings(replay(j), j.wallet);
    const all = await holdings(replay(j), j.wallet, { max: 1000 });
    const inflated = all.tokens.filter((t) => (t.valueUsd ?? 0) > 1_000_000 && (t.reserveUsd ?? 0) < 1);
    expect(inflated.length).toBeGreaterThan(0);
    for (const t of inflated) expect(r.tokens.map((x) => x.mint)).not.toContain(t.mint);
    // Ordered by liquidUsd, which never exceeds the value or the markets' reserves.
    const liquid = r.tokens.map((t) => t.liquidUsd ?? -1);
    expect(liquid).toEqual([...liquid].sort((a, b) => b - a));
    for (const t of all.tokens) if (t.liquidUsd !== null) expect(t.liquidUsd).toBeLessThanOrEqual(Math.min(t.valueUsd!, t.reserveUsd ?? Infinity));
    expect(r.tokens).toHaveLength(20);
    expect(r.held).toBe(new Set(j.balances.filter((b) => b.amount > 0).map((b) => b.mint)).size);
    expect(r.more).toBe(r.held - 20);
  });

  it("a launcher's wallet: every token it holds is listed with its CoinGecko name", async () => {
    const j = load('launcher-');
    const r = await holdings(replay(j), j.wallet, { max: 5 });
    expect(r.tokens).toHaveLength(5);
    for (const t of r.tokens) expect(t.listed && t.symbol !== null).toBe(true);
  });
});

describe('holdings rules', () => {
  const W = 'AqqyVxcy26YKrgi8xNzytxJ5ritCyVgpgpDgyD2A16Pg';
  const mint = (i: number) => `M${String(i).padStart(43, '0')}`;
  const deps = (balances: TokenBalance[], markets: Record<string, Market> = {}): HoldingsDeps & { asked: string[][] } => {
    const asked: string[][] = [];
    return {
      asked,
      balances: async () => balances,
      markets: async (mints) => {
        asked.push(mints);
        return { byMint: new Map(mints.filter((m) => m in markets).map((m) => [m, markets[m]])), sources: [] };
      },
    };
  };
  const market = (priceUsd: number | null, reserveUsd: number | null = null): Market => ({ name: 'N', symbol: 'S', priceUsd, reserveUsd });

  it('adds up a token held in several accounts and leaves out empty accounts', async () => {
    const r = await holdings(deps([{ mint: mint(1), amount: 2 }, { mint: mint(1), amount: 3 }, { mint: mint(2), amount: 0 }], { [mint(1)]: market(1) }), W);
    expect(r.tokens.map((t) => [t.mint, t.amount, t.valueUsd])).toEqual([[mint(1), 5, 5]]);
    expect(r.held).toBe(1);
  });

  it('marks wrapped SOL and the main stablecoins as major: shown, not checked', async () => {
    const usdc = Object.keys(MAJOR_TOKENS).find((k) => MAJOR_TOKENS[k] === 'USDC')!;
    const r = await holdings(deps([{ mint: usdc, amount: 10 }, { mint: mint(1), amount: 1 }], { [usdc]: market(1, 1e9), [mint(1)]: market(1, 1e9) }), W);
    expect(r.tokens.find((t) => t.mint === usdc)?.major).toBe(true);
    expect(r.tokens.find((t) => t.mint === mint(1))?.major).toBe(false);
  });

  it('prices at most MAX_PRICED tokens, the largest balances first, and counts the rest', async () => {
    const balances = Array.from({ length: MAX_PRICED + 50 }, (_, i) => ({ mint: mint(i), amount: i + 1 }));
    const d = deps(balances);
    const r = await holdings(d, W, { max: 10 });
    expect(d.asked).toHaveLength(1);
    expect(d.asked[0]).toHaveLength(MAX_PRICED);
    expect(d.asked[0][0]).toBe(mint(MAX_PRICED + 49));
    expect(r.held).toBe(MAX_PRICED + 50);
    expect(r.more).toBe(MAX_PRICED + 40);
    expect(r.unpriced).toBe(50);
    // Nothing priced: ordered by amount.
    expect(r.tokens[0].mint).toBe(mint(MAX_PRICED + 49));
  });

  it('past the cap, still prices wrapped SOL and the stablecoins however small the amount', async () => {
    const majors = Object.keys(MAJOR_TOKENS);
    const balances = [...Array.from({ length: MAX_PRICED }, (_, i) => ({ mint: mint(i), amount: 1e9 + i })), ...majors.map((m) => ({ mint: m, amount: 0.5 }))];
    const d = deps(balances, Object.fromEntries(majors.map((m) => [m, market(200, 1e9)])));
    const r = await holdings(d, W, { max: majors.length });
    for (const m of majors) expect(d.asked[0]).toContain(m);
    expect(r.tokens.map((t) => t.mint).sort()).toEqual([...majors].sort());
    expect(r.unpriced).toBe(majors.length);
  });

  it('asks CoinGecko about every token of a real wallet holding hundreds of airdrops', async () => {
    // GOAT's deployer held 463 distinct tokens on 2026-12-10 (test/fixtures/holdings/airdropped-…).
    const j = load('airdropped-');
    const held = new Set(j.balances.filter((b) => b.amount > 0).map((b) => b.mint));
    const d = deps(j.balances);
    const r = await holdings(d, j.wallet);
    expect(new Set(d.asked.flat())).toEqual(held);
    expect(r.unpriced).toBe(0);
  });

  it('puts priced tokens before unpriced ones', async () => {
    const r = await holdings(deps([{ mint: mint(1), amount: 1e9 }, { mint: mint(2), amount: 1 }], { [mint(2)]: market(0.5) }), W);
    expect(r.tokens.map((t) => t.mint)).toEqual([mint(2), mint(1)]);
    expect(r.tokens[1]).toMatchObject({ listed: false, valueUsd: null, liquidUsd: null });
  });

  it('refuses a non-Solana wallet before reading anything, and a bad max', async () => {
    const d = deps([]);
    await expect(holdings(d, '0xabc')).rejects.toBeInstanceOf(InvalidAddressError);
    await expect(holdings(d, W, { max: 0 })).rejects.toBeInstanceOf(RangeError);
    expect(d.asked).toEqual([]);
  });
});

describe('holdingsResponse', () => {
  const W = 'AqqyVxcy26YKrgi8xNzytxJ5ritCyVgpgpDgyD2A16Pg';

  it('answers 400 for something that is not a Solana address, without building any client', async () => {
    let built = 0;
    const res = await holdingsResponse(() => { built++; return replay(load('launcher-')); }, '0xabc');
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/not a Solana wallet/);
    expect(built).toBe(0);
  });

  it("answers with the wallet's holdings as JSON, never cached", async () => {
    const j = load('launcher-');
    const res = await holdingsResponse(() => replay(j), j.wallet);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual(JSON.parse(JSON.stringify(await holdings(replay(j), j.wallet))));
  });

  it('lists up to the asked number of tokens, at most MAX_LISTED, and 20 for nonsense', async () => {
    const j = load('launcher-');
    const n = async (max: number) => ((await (await holdingsResponse(() => replay(j), j.wallet, () => {}, max)).json()) as { tokens: unknown[] }).tokens.length;
    expect(await n(5)).toBe(5);
    expect(await n(NaN)).toBe(20);
    expect(await n(1e9)).toBe(Math.min(MAX_LISTED, 77));
  });

  it('answers 502 in plain words when a source fails, and logs the error with the key blanked', async () => {
    const logs: string[] = [];
    const failing: HoldingsDeps = {
      balances: async () => { throw new Error('fetch failed: https://rpc.example.com/?api-key=secret0123456789'); },
      markets: async () => ({ byMint: new Map(), sources: [] }),
    };
    const res = await holdingsResponse(() => failing, W, (m) => logs.push(m));
    expect(res.status).toBe(502);
    const body = JSON.stringify(await res.json());
    expect(body).toMatch(/could not be read right now/);
    expect(body).not.toContain('secret0123456789');
    expect(logs).toHaveLength(1);
    expect(logs[0]).toContain('fetch failed');
    expect(logs[0]).not.toContain('secret0123456789');
  });
});
