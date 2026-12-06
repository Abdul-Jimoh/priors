import { describe, expect, it, vi } from 'vitest';
import { randomBytes } from 'node:crypto';
import { base58Encode } from '@/lib/solana/base58';
import { createClient } from '@libsql/client';
import { SqlCache, type Cache } from '@/lib/cache';
import { RateLimiter } from '@/lib/limiter';
import { CoinGecko, NATIVE_SOL } from '@/lib/coingecko';
import { InvalidAddressError } from '@/lib/solana/address';

const KEY = 'CG-test-key-not-real';
// Real mainnet addresses from test/fixtures (format matters: the client validates them).
const MINT = '9DwSUSVJ6DLgqMnLV3XPb1A2STcwKisSVqUtA1Aspump';
const MINT2 = 'GA2uKmzDd4J5d32T6aMJiEYA1ZzB1m996yd8qb78uiH7';
const POOL = '4wTV1YmiEkRvAtNtsSGPtUrqRYQMe5SKy2uB4Jjaxnjf';
const WALLET = 'De7ZaDfEmFtWk8gjVivLeNmR9r7HgaqxiP8hfYwBWF8q';

function randomAddresses(n: number): string[] {
  return Array.from({ length: n }, () => base58Encode(randomBytes(32)));
}

type Reply = { status: number; body?: unknown } | 'network-error';

function setup(opts: { replies?: Reply[]; cache?: Cache; capacity?: number; cacheReadTimeoutMs?: number } = {}) {
  const calls: { url: URL; headers: Headers }[] = [];
  const replies = [...(opts.replies ?? [])];
  let acquired = 0;
  const fakeFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    calls.push({ url, headers: new Headers(init?.headers) });
    const r = replies.shift() ?? { status: 200 };
    if (r === 'network-error') throw new TypeError('fetch failed');
    return new Response(JSON.stringify(r.body ?? { data: { echo: url.pathname }, meta: { next_cursor: null } }), {
      status: r.status,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;
  const limiter = new RateLimiter({ capacity: 1000, perWindow: 1000, windowMs: 1 });
  const acquire = limiter.acquire.bind(limiter);
  limiter.acquire = () => { acquired++; return acquire(); };
  const cg = new CoinGecko({
    apiKey: KEY,
    cache: opts.cache ?? new SqlCache(createClient({ url: ':memory:' })),
    limiter,
    fetch: fakeFetch,
    sleep: async () => {},
    // Generous, so a busy test machine never turns a cache hit into a miss; the stalled-cache test sets its own.
    cacheReadTimeoutMs: opts.cacheReadTimeoutMs ?? 60_000,
  });
  return { cg, calls, acquired: () => acquired };
}

/** The request the SDK actually sent, as path + sorted query, comparable to Source.endpoint. */
function sent(u: URL) {
  const q = [...u.searchParams.entries()].sort(([a], [b]) => a.localeCompare(b));
  const qs = q.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');
  return decodeURIComponent(u.pathname).replace(/^\/api\/v3/, '') + (qs ? `?${qs}` : '');
}

describe('CoinGecko client', () => {
  it('records as its source exactly the request the SDK sent, without the key', async () => {
    const { cg, calls } = setup();
    const results = [
      await cg.tokenInfo(MINT),
      await cg.tokenPools(MINT),
      await cg.poolOhlcv(POOL, 'hour', { limit: 500, aggregate: 4 }),
      await cg.walletTransfers(WALLET, { direction: 'in', token: NATIVE_SOL }),
      await cg.newPools(2),
      ...(await cg.tokensMulti([MINT2, MINT])),
      await cg.poolLiquidityEvents(POOL, { kind: 'remove', perPage: 50 }),
    ];
    expect(calls).toHaveLength(results.length);
    results.forEach((r, i) => {
      expect(calls[i].url.host).toBe('pro-api.coingecko.com');
      expect(r.source.endpoint).toBe(sent(calls[i].url));
      expect(JSON.stringify(r.source)).not.toContain(KEY);
      expect(calls[i].url.href).not.toContain(KEY);
    });
    expect(calls[0].headers.get('x-cg-pro-api-key')).toBe(KEY);
    expect(calls[4].url.pathname).toBe('/api/v3/onchain/networks/solana/new_pools');
  });

  it('asks for inactive pools when looking up past tokens', async () => {
    const { cg, calls } = setup();
    await cg.tokenPools(MINT);
    await cg.tokensMulti([MINT, MINT2]);
    for (const c of calls) expect(c.url.searchParams.get('include_inactive_source')).toBe('true');
  });

  it('serves a repeat lookup from the cache and says so', async () => {
    const { cg, calls } = setup();
    const a = await cg.tokenInfo(MINT);
    const b = await cg.tokenInfo(MINT);
    expect(calls).toHaveLength(1);
    expect(a.source.cached).toBe(false);
    expect(b.source.cached).toBe(true);
    expect(b.data).toEqual(a.data);
    expect(b.source.fetchedAt).toBe(a.source.fetchedAt);
  });

  it('shares one upstream call between identical requests in flight', async () => {
    const { cg, calls } = setup();
    const r = await Promise.all([cg.tokenInfo(MINT), cg.tokenInfo(MINT), cg.tokenInfo(MINT)]);
    expect(calls).toHaveLength(1);
    expect(r[1].data).toEqual(r[0].data);
  });

  it('splits multi-token lookups into calls of at most 30 distinct addresses, whatever the input order', async () => {
    const { cg, calls } = setup();
    const mints = randomAddresses(65);
    const r = await cg.tokensMulti([...mints, ...mints.slice(0, 5)]);
    const sizes = calls.map((c) => decodeURIComponent(c.url.pathname.split('/multi/')[1]).split(',').length);
    expect(sizes).toEqual([30, 30, 5]);
    const sentMints = calls.flatMap((c) => decodeURIComponent(c.url.pathname.split('/multi/')[1]).split(','));
    expect(new Set(sentMints)).toEqual(new Set(mints));
    expect(r).toHaveLength(3);
    await cg.tokensMulti([...mints].reverse());
    expect(calls).toHaveLength(3); // same set in any order: all cache hits
  });

  it('rejects anything that is not a Solana address before calling out', async () => {
    const { cg, calls } = setup();
    await expect(cg.tokenInfo('a/b?x=1')).rejects.toBeInstanceOf(InvalidAddressError);
    await expect(cg.tokenPools('')).rejects.toBeInstanceOf(InvalidAddressError);
    await expect(cg.walletTransfers('0xabc')).rejects.toBeInstanceOf(InvalidAddressError);
    await expect(cg.poolOhlcv('../../x', 'hour')).rejects.toBeInstanceOf(InvalidAddressError);
    await expect(cg.tokensMulti([MINT, 'nope'])).rejects.toBeInstanceOf(InvalidAddressError);
    await expect(cg.walletTransfers(WALLET, { token: 'base&x=1' })).rejects.toBeInstanceOf(InvalidAddressError);
    await expect(cg.poolLiquidityEvents('not-a-pool')).rejects.toBeInstanceOf(InvalidAddressError);
    expect(calls).toHaveLength(0);
  });

  it('rejects options outside what the API accepts, before calling out', async () => {
    const { cg, calls } = setup();
    const bad: Promise<unknown>[] = [
      cg.poolOhlcv(POOL, 'hour/../../x' as never),
      cg.poolOhlcv(POOL, 'hour', { aggregate: Number.NaN }),
      cg.poolOhlcv(POOL, 'hour', { limit: -5 }),
      cg.poolOhlcv(POOL, 'hour', { limit: 1001 }),
      cg.poolOhlcv(POOL, 'hour', { token: 'base&x=1' as never }),
      cg.walletTransfers(WALLET, { direction: 'sideways' as never }),
      cg.walletTransfers(WALLET, { perPage: 1e9 }),
      cg.walletTransfers(WALLET, { cursor: 'a b&d=e?#' }),
      cg.walletTransfers(WALLET, { from: '2026-01-01' }),
      cg.walletTransfers(WALLET, { from: 'yesterday', to: 'today' }),
      cg.newPools(0),
      cg.poolLiquidityEvents(POOL, { kind: 'withdraw' as never }),
      cg.poolLiquidityEvents(POOL, { perPage: 51 }),
      cg.poolOhlcv(POOL, 'hour', { beforeTimestamp: 1e21 }),
      cg.poolOhlcv(POOL, 'hour', { beforeTimestamp: 1_700_000_000_000 }), // milliseconds, not seconds
      cg.walletTransfers(WALLET, { from: '2026-13-01', to: '2026-12-31' }),
      cg.walletTransfers(WALLET, { from: '2026-02-30', to: '2026-03-01' }),
      cg.walletTransfers(WALLET, { from: '2026-12-01T99:99', to: '2026-12-02' }),
      cg.tokenInfo(MINT).then(() => cg.tokenPools(MINT, Number.NaN)),
      cg.tokenPools(MINT, -1),
    ];
    for (const p of bad) await expect(p).rejects.toBeInstanceOf(RangeError);
    expect(calls).toHaveLength(1); // only the valid tokenInfo call went out
  });

  it('accepts well-formed options', async () => {
    const { cg, calls } = setup();
    await cg.poolOhlcv(POOL, 'minute', { beforeTimestamp: 1_796_460_000, aggregate: 15, limit: 1000, token: 'quote' });
    await cg.walletTransfers(WALLET, { from: '2026-11-30', to: '2026-12-05T13:45', direction: 'out', perPage: 300 });
    await cg.walletTransfers(WALLET, { from: '1796000000', to: '1796460000' });
    expect(calls).toHaveLength(3);
  });

  it('treats a cache read that never answers as a miss', async () => {
    vi.useFakeTimers();
    try {
      const stalled: Cache = { get: () => new Promise(() => {}), set: async () => {} };
      const { cg, calls } = setup({ cache: stalled, cacheReadTimeoutMs: 2_000 });
      const p = cg.tokenInfo(MINT);
      await vi.advanceTimersByTimeAsync(2_500);
      const r = await p;
      expect(r.source.cached).toBe(false);
      expect(calls).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('retries 429, 5xx and dropped connections, taking a limiter token for every attempt', async () => {
    const { cg, calls, acquired } = setup({ replies: [{ status: 429 }, { status: 503 }, 'network-error', { status: 200 }] });
    const r = await cg.tokenInfo(MINT);
    expect(r.source.cached).toBe(false);
    expect(calls).toHaveLength(4);
    expect(acquired()).toBe(4);
  });

  it('does not retry a 404, and caches nothing after a failure', async () => {
    const { cg, calls } = setup({ replies: [{ status: 404, body: { error: 'not found' } }, { status: 200 }] });
    await expect(cg.tokenInfo(MINT)).rejects.toThrow();
    expect(calls).toHaveLength(1);
    const again = await cg.tokenInfo(MINT);
    expect(again.source.cached).toBe(false);
    expect(calls).toHaveLength(2);
  });

  it('gives up after its attempts run out', async () => {
    const { cg, calls } = setup({ replies: [{ status: 500 }, { status: 500 }, { status: 500 }, { status: 500 }, { status: 200 }] });
    await expect(cg.tokenInfo(MINT)).rejects.toThrow();
    expect(calls).toHaveLength(4);
  });

  it('still answers when the cache is broken', async () => {
    const broken: Cache = { get: async () => { throw new Error('db down'); }, set: async () => { throw new Error('db down'); } };
    const { cg, calls } = setup({ cache: broken });
    const r = await cg.tokenInfo(MINT);
    expect(r.data).toBeTruthy();
    expect(calls).toHaveLength(1);
  });

  it('refuses to start without a key', () => {
    const prev = process.env.COINGECKO_API_KEY;
    delete process.env.COINGECKO_API_KEY;
    try {
      expect(() => new CoinGecko({ cache: new SqlCache(createClient({ url: ':memory:' })) })).toThrow(/COINGECKO_API_KEY/);
    } finally {
      if (prev !== undefined) process.env.COINGECKO_API_KEY = prev;
    }
  });
});
