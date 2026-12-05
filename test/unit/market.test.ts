import { describe, expect, it } from 'vitest';
import { createClient } from '@libsql/client';
import { SqlCache } from '@/lib/cache';
import { CoinGecko } from '@/lib/coingecko';
import { RateLimiter } from '@/lib/limiter';
import { marketHistory } from '@/lib/fates/market';

// Real addresses (format is validated); the responses are shaped like CoinGecko's.
const MINT = '9Pq7aLAbhDG2tTnS22cm6kuysZVcZpLFE368HWuypump';
const OTHER = '9DwSUSVJ6DLgqMnLV3XPb1A2STcwKisSVqUtA1Aspump';
const SWAP = 'HAUVBmNtX8NnLDHuApH4Qeh1qNPVtgNuxq3Ne6pYkZT8';
const CURVE = 'GA2uKmzDd4J5d32T6aMJiEYA1ZzB1m996yd8qb78uiH7';
const QUOTE_SIDE = '4wTV1YmiEkRvAtNtsSGPtUrqRYQMe5SKy2uB4Jjaxnjf';

const pool = (address: string, dex: string, base: string, quote: string) => ({
  id: `solana_${address}`,
  type: 'pool',
  attributes: { address, pool_created_at: '2026-10-27T19:13:28Z', reserve_in_usd: '1000', volume_usd: { h24: '500' } },
  relationships: { base_token: { data: { id: `solana_${base}` } }, quote_token: { data: { id: `solana_${quote}` } }, dex: { data: { id: dex } } },
});

function setup(routes: Record<string, { status: number; body: unknown }>) {
  const calls: URL[] = [];
  const fakeFetch = (async (input: RequestInfo | URL) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    calls.push(url);
    const key = Object.keys(routes).find((k) => url.pathname.endsWith(k));
    const r = key ? routes[key] : { status: 200, body: { data: { attributes: { ohlcv_list: [[1_761_592_800, 1, 2, 0.5, 1.5, 100]] } } } };
    return new Response(JSON.stringify(r.body), { status: r.status, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  const cg = new CoinGecko({
    apiKey: 'CG-test',
    cache: new SqlCache(createClient({ url: ':memory:' })),
    limiter: new RateLimiter({ capacity: 1000, perWindow: 1000, windowMs: 1 }),
    fetch: fakeFetch,
    sleep: async () => {},
  });
  return { cg, calls };
}

describe('marketHistory', () => {
  it("keeps the token's own pools, asks for its side's prices, and only asks liquidity events off the launch curve", async () => {
    const { cg, calls } = setup({
      [`/tokens/${MINT}/pools`]: {
        status: 200,
        body: { data: [pool(SWAP, 'pumpswap', MINT, 'So11111111111111111111111111111111111111112'), pool(QUOTE_SIDE, 'pump-fun', OTHER, MINT), pool(CURVE, 'pump-fun', MINT, 'So11111111111111111111111111111111111111112')] },
      },
      [`/pools/${SWAP}/liquidity_events`]: {
        status: 200,
        body: { data: [{ id: 'e', attributes: { kind: 'remove', block_timestamp: '2026-12-01T00:00:00Z', tx_from_address: 'W', tx_hash: 'H', volume_in_usd: '1234.5' } }] },
      },
    });
    const h = await marketHistory(cg, MINT, 1_800_000_000);
    expect(h.tracked).toBe(true);
    expect(h.pools.map((p) => p.address)).toEqual([SWAP, CURVE]);
    expect(h.pools.map((p) => p.launchCurve)).toEqual([false, true]);
    expect(h.pools[0].liquidityEvents).toEqual([{ t: Date.parse('2026-12-01T00:00:00Z') / 1000, kind: 'remove', usd: 1234.5, from: 'W', tx: 'H' }]);
    expect(h.pools[1].liquidityEvents).toBeNull();
    expect(calls.some((u) => u.pathname.includes(`${CURVE}/liquidity_events`))).toBe(false);
    for (const u of calls.filter((u) => u.pathname.includes('/ohlcv/'))) expect(u.searchParams.get('token')).toBe('base');
    // Minute candles are anchored on the pool's first 1,000 minutes.
    const minute = calls.find((u) => u.pathname.endsWith('/ohlcv/minute'))!;
    expect(Number(minute.searchParams.get('before_timestamp'))).toBe(Date.parse('2026-10-27T19:13:28Z') / 1000 + 60_000);
    expect(h.sources.length).toBeGreaterThanOrEqual(5);
  });

  it("uses quote-side prices when the token only appears as a pool's quote", async () => {
    const { cg, calls } = setup({
      [`/tokens/${MINT}/pools`]: { status: 200, body: { data: [pool(QUOTE_SIDE, 'pumpswap', OTHER, MINT)] } },
      [`/pools/${QUOTE_SIDE}/liquidity_events`]: { status: 200, body: { data: [] } },
    });
    const h = await marketHistory(cg, MINT, 1_800_000_000);
    expect(h.pools.map((p) => p.side)).toEqual(['quote']);
    for (const u of calls.filter((u) => u.pathname.includes('/ohlcv/'))) expect(u.searchParams.get('token')).toBe('quote');
  });

  it('marks a token CoinGecko does not know as untracked', async () => {
    const { cg } = setup({ [`/tokens/${MINT}/pools`]: { status: 404, body: { error: 'not found' } } });
    expect(await marketHistory(cg, MINT)).toMatchObject({ tracked: false, pools: [] });
    const empty = setup({ [`/tokens/${MINT}/pools`]: { status: 200, body: { data: [] } } });
    expect(await marketHistory(empty.cg, MINT)).toMatchObject({ tracked: false, pools: [] });
  });

  it('treats "liquidity not tracked for this DEX" as no data, not an error', async () => {
    const { cg } = setup({
      [`/tokens/${MINT}/pools`]: { status: 200, body: { data: [pool(SWAP, 'raydium', MINT, OTHER)] } },
      [`/pools/${SWAP}/liquidity_events`]: { status: 400, body: { status: { error_message: 'Liquidity events are not tracked for this network or DEX.' } } },
    });
    const h = await marketHistory(cg, MINT);
    expect(h.pools[0].liquidityEvents).toBeNull();
  });

  it('passes real failures through', async () => {
    const { cg } = setup({ [`/tokens/${MINT}/pools`]: { status: 401, body: { error: 'bad key' } } });
    await expect(marketHistory(cg, MINT)).rejects.toThrow();
  });
});
