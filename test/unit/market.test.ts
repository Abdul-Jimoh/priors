import { describe, expect, it } from 'vitest';
import { createClient } from '@libsql/client';
import { SqlCache } from '@/lib/cache';
import { CoinGecko } from '@/lib/coingecko';
import { RateLimiter } from '@/lib/limiter';
import { choosePools, marketHistory } from '@/lib/fates/market';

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
  return { cg: client(fakeFetch), calls };
}

function client(fetch: typeof globalThis.fetch) {
  return new CoinGecko({
    apiKey: 'CG-test',
    cache: new SqlCache(createClient({ url: ':memory:' })),
    limiter: new RateLimiter({ capacity: 1000, perWindow: 1000, windowMs: 1 }),
    fetch,
    sleep: async () => {},
  });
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
    // The launch-curve pool comes first: it holds the token's first day of trading.
    expect(h.pools.map((p) => p.address)).toEqual([CURVE, SWAP]);
    expect(h.pools.map((p) => p.launchCurve)).toEqual([true, false]);
    expect(h.pools[1].liquidityEvents).toEqual([{ t: Date.parse('2026-12-01T00:00:00Z') / 1000, kind: 'remove', usd: 1234.5, from: 'W', tx: 'H' }]);
    expect(h.pools[0].liquidityEvents).toBeNull();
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

  it("finds the token's launch-curve pool on a later page, and anchors its minutes on the launch, not the graduation", async () => {
    const launchedAt = Date.parse('2026-10-27T10:00:00Z') / 1000;
    // Page 1: one own pool among 19 where the token is only the quote; page 2: its launch-curve pool.
    const busy = [pool(SWAP, 'pumpswap', MINT, OTHER), ...Array.from({ length: 19 }, () => pool(QUOTE_SIDE, 'pumpswap', OTHER, MINT))];
    const pages: Record<string, unknown> = { '1': { data: busy }, '2': { data: [pool(CURVE, 'pump-fun', MINT, OTHER)] } };
    const seen: URL[] = [];
    const fake = (async (input: RequestInfo | URL) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      seen.push(url);
      const body = url.pathname.endsWith(`/tokens/${MINT}/pools`)
        ? pages[url.searchParams.get('page') ?? '1']
        : url.pathname.endsWith('/liquidity_events')
          ? { data: [] }
          : { data: { attributes: { ohlcv_list: [] } } };
      return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    }) as typeof fetch;
    const cg2 = client(fake);
    const h = await marketHistory(cg2, MINT, 1_800_000_000, { launchedAt });
    expect(h.pools.map((p) => p.address)).toEqual([CURVE, SWAP]);
    const curveMinute = seen.find((u) => u.pathname.endsWith(`${CURVE}/ohlcv/minute`))!;
    expect(Number(curveMinute.searchParams.get('before_timestamp'))).toBe(launchedAt + 60_000);
    expect(seen.filter((u) => u.pathname.endsWith(`/tokens/${MINT}/pools`))).toHaveLength(2);
  });

  it('reads liquidity removals page by page with the cursor CoinGecko returns', async () => {
    const ev = (tx: string) => ({ id: tx, attributes: { kind: 'remove', block_timestamp: '2026-12-01T00:00:00Z', tx_from_address: 'W', tx_hash: tx, volume_in_usd: '10' } });
    const seen: URL[] = [];
    const fake = (async (input: RequestInfo | URL) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      seen.push(url);
      const body = url.pathname.endsWith(`/tokens/${MINT}/pools`)
        ? { data: [pool(SWAP, 'pumpswap', MINT, OTHER)] }
        : url.pathname.endsWith('/liquidity_events')
          ? url.searchParams.get('cursor') === 'next1'
            ? { data: [ev('B')], meta: { next_cursor: null } }
            : { data: [ev('A')], meta: { next_cursor: 'next1' } }
          : { data: { attributes: { ohlcv_list: [] } } };
      return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    }) as typeof fetch;
    const h = await marketHistory(client(fake), MINT, 1_800_000_000);
    expect(h.pools[0].liquidityEvents!.map((e) => e.tx)).toEqual(['A', 'B']);
    const le = seen.filter((u) => u.pathname.endsWith('/liquidity_events'));
    expect(le).toHaveLength(2);
    for (const u of le) expect(u.searchParams.get('kind')).toBe('remove');
  });

  it('always keeps the earliest-created pool, even when it is not among the busiest', () => {
    const at = (address: string, created: string) => ({ ...pool(address, 'meteora', MINT, OTHER), attributes: { ...pool(address, 'meteora', MINT, OTHER).attributes, pool_created_at: created } });
    const own = [at('A', '2026-11-13T00:00:00Z'), at('B', '2026-10-30T00:00:00Z'), at('C', '2026-10-29T00:00:00Z'), at('D', '2026-10-21T00:00:00Z')];
    expect(choosePools(own).map((p) => p.attributes.address)).toEqual(['D', 'A', 'B']);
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
