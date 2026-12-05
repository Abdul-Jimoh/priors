import { describe, expect, it } from 'vitest';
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

type Reply = { status: number; body?: unknown } | 'network-error';

function setup(opts: { replies?: Reply[]; cache?: Cache; capacity?: number } = {}) {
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
    // 65 distinct valid addresses, derived from real ones by rotating characters, plus duplicates.
    const base = [MINT, MINT2, POOL, WALLET];
    const mints = new Set<string>();
    for (let i = 0; mints.size < 65; i++) {
      const b = base[i % 4];
      const k = Math.floor(i / 4) % b.length;
      const cand = b.slice(k) + b.slice(0, k);
      if (/^[1-9A-HJ-NP-Za-km-z]+$/.test(cand)) mints.add(cand);
    }
    const list = [...mints].filter((m) => m.length >= 32);
    const { isSolanaAddress } = await import('@/lib/solana/address');
    const valid = list.filter(isSolanaAddress);
    const r = await cg.tokensMulti([...valid, ...valid.slice(0, 5)]);
    const sizes = calls.map((c) => decodeURIComponent(c.url.pathname.split('/multi/')[1]).split(',').length);
    expect(sizes.every((n) => n <= 30)).toBe(true);
    expect(sizes.reduce((a, b) => a + b, 0)).toBe(valid.length);
    expect(r).toHaveLength(Math.ceil(valid.length / 30));
    const before = calls.length;
    await cg.tokensMulti([...valid].reverse());
    expect(calls.length).toBe(before); // same set, any order: all cache hits
  });

  it('rejects anything that is not a Solana address before calling out', async () => {
    const { cg, calls } = setup();
    await expect(cg.tokenInfo('a/b?x=1')).rejects.toBeInstanceOf(InvalidAddressError);
    await expect(cg.tokenPools('')).rejects.toBeInstanceOf(InvalidAddressError);
    await expect(cg.walletTransfers('0xabc')).rejects.toBeInstanceOf(InvalidAddressError);
    await expect(cg.poolOhlcv('../../x', 'hour')).rejects.toBeInstanceOf(InvalidAddressError);
    await expect(cg.tokensMulti([MINT, 'nope'])).rejects.toBeInstanceOf(InvalidAddressError);
    expect(calls).toHaveLength(0);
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
