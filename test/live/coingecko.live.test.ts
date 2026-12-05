// Live checks against the real CoinGecko API. Run with `npm run test:live` (needs COINGECKO_API_KEY).
import { describe, expect, it } from 'vitest';
import { createClient } from '@libsql/client';
import { SqlCache } from '@/lib/cache';
import { CoinGecko, NATIVE_SOL } from '@/lib/coingecko';

try { process.loadEnvFile('.env.local'); } catch {}
const live = !!process.env.COINGECKO_API_KEY;

describe.skipIf(!live)('CoinGecko live', () => {
  const cg = live ? new CoinGecko({ cache: new SqlCache(createClient({ url: ':memory:' })) }) : (null as never);

  it('finds a deployer for a fresh Solana token, and the deployer\'s first SOL funder', async () => {
    const pools = await cg.newPools(1);
    const mints = (pools.data.data ?? []).map((p) => p.relationships?.base_token?.data?.id?.replace('solana_', '')).filter(Boolean) as string[];
    let dev: string | undefined;
    for (const m of mints.slice(0, 10)) {
      dev = (await cg.tokenInfo(m)).data.data?.attributes?.developer_address ?? undefined;
      if (dev) break;
    }
    expect(dev).toBeTruthy();
    const t = await cg.walletTransfers(dev!, { direction: 'in', token: NATIVE_SOL });
    expect(Array.isArray(t.data.data)).toBe(true);
  }, 60_000);

  it('returns pools and launch-hour candles for a token that died weeks ago', async () => {
    // Pool from the Phase 1 sample (created 2026-10-30, $0 volume on 2026-12-05).
    const mf = await fetch(
      'https://pro-api.coingecko.com/api/v3/onchain/pools/megafilter?networks=solana&pool_created_hour_min=336&pool_created_hour_max=1344&sort=h24_volume_usd_asc&include=base_token',
      { headers: { 'x-cg-pro-api-key': process.env.COINGECKO_API_KEY! } },
    ).then((r) => r.json());
    const pool = mf.data[0];
    const mint = pool.relationships.base_token.data.id.replace('solana_', '');
    const pools = await cg.tokenPools(mint);
    expect((pools.data.data ?? []).length).toBeGreaterThan(0);
    const oh = await cg.poolOhlcv(pool.attributes.address, 'hour');
    const candles = oh.data.data?.attributes?.ohlcv_list ?? [];
    expect(candles.length).toBeGreaterThan(0);
    const firstCandle = Math.min(...candles.map((c) => c[0]));
    const created = Date.parse(pool.attributes.pool_created_at) / 1000;
    expect(firstCandle - created).toBeLessThan(24 * 3600);
  }, 60_000);

  it('pages through a busy wallet\'s transfers with the cursor CoinGecko returns', async () => {
    // iGdF… funded deployers in the Phase 1 sample and has thousands of transfers.
    const wallet = 'iGdFcQoyR2MwbXMHQskhmNsqddZ6rinsipHc4TNSdwu';
    const first = await cg.walletTransfers(wallet, { perPage: 50 });
    const cursor = first.data.meta?.next_cursor;
    expect(cursor).toBeTruthy();
    const second = await cg.walletTransfers(wallet, { perPage: 50, cursor: cursor! });
    const ids = new Set(first.data.data.map((d) => d.id));
    expect(second.data.data.some((d) => !ids.has(d.id))).toBe(true);
  }, 60_000);
});
