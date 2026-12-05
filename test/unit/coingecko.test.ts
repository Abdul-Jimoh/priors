import { describe, expect, it } from 'vitest';
import { createClient } from '@libsql/client';
import { SqlCache } from '@/lib/cache';
import { RateLimiter } from '@/lib/limiter';
import { CoinGecko, NATIVE_SOL } from '@/lib/coingecko';

const KEY = 'CG-test-key-not-real';

function setup() {
  const calls: { url: URL; headers: Headers }[] = [];
  const fakeFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    calls.push({ url, headers: new Headers(init?.headers) });
    return new Response(JSON.stringify({ data: { echo: url.pathname }, meta: { next_cursor: null } }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;
  const cg = new CoinGecko({
    apiKey: KEY,
    cache: new SqlCache(createClient({ url: ':memory:' })),
    limiter: new RateLimiter({ capacity: 1000, perWindow: 1000, windowMs: 1 }),
    fetch: fakeFetch,
  });
  return { cg, calls };
}

/** The request the SDK actually sent, as path + sorted query, comparable to Source.endpoint. */
function sent(u: URL) {
  const q = [...u.searchParams.entries()].sort(([a], [b]) => a.localeCompare(b));
  const qs = q.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');
  return u.pathname.replace(/^\/api\/v3/, '') + (qs ? `?${qs}` : '');
}

describe('CoinGecko client', () => {
  it('records as its source exactly the request the SDK sent, without the key', async () => {
    const { cg, calls } = setup();
    const results = [
      await cg.tokenInfo('Mint111'),
      await cg.tokenPools('Mint111'),
      await cg.poolOhlcv('Pool111', 'hour', { limit: 500 }),
      await cg.walletTransfers('Wal111', { direction: 'in', token: NATIVE_SOL }),
      await cg.newPools(2),
    ];
    expect(calls).toHaveLength(results.length);
    results.forEach((r, i) => {
      expect(calls[i].url.host).toBe('pro-api.coingecko.com');
      expect(r.source.endpoint).toBe(sent(calls[i].url));
      expect(JSON.stringify(r.source)).not.toContain(KEY);
    });
    expect(calls[0].headers.get('x-cg-pro-api-key')).toBe(KEY);
    expect(calls[4].url.pathname).toBe('/api/v3/onchain/networks/solana/new_pools');
  });

  it('asks for inactive pools when looking up past tokens', async () => {
    const { cg, calls } = setup();
    await cg.tokenPools('Mint111');
    await cg.tokensMulti(['A', 'B']);
    for (const c of calls) expect(c.url.searchParams.get('include_inactive_source')).toBe('true');
  });

  it('serves a repeat lookup from the cache and says so', async () => {
    const { cg, calls } = setup();
    const a = await cg.tokenInfo('Mint111');
    const b = await cg.tokenInfo('Mint111');
    expect(calls).toHaveLength(1);
    expect(a.source.cached).toBe(false);
    expect(b.source.cached).toBe(true);
    expect(b.data).toEqual(a.data);
    expect(b.source.fetchedAt).toBe(a.source.fetchedAt);
  });

  it('splits multi-token lookups into calls of at most 30 addresses', async () => {
    const { cg, calls } = setup();
    const mints = Array.from({ length: 65 }, (_, i) => `M${i}`);
    const r = await cg.tokensMulti(mints);
    expect(r).toHaveLength(3);
    const sentMints = calls.flatMap((c) => decodeURIComponent(c.url.pathname.split('/multi/')[1]).split(','));
    expect(calls.map((c) => decodeURIComponent(c.url.pathname.split('/multi/')[1]).split(',').length)).toEqual([30, 30, 5]);
    expect(new Set(sentMints)).toEqual(new Set(mints));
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
