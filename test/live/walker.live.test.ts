// Live: walk a real deployer with Helius and cross-check the tokens found against CoinGecko.
// Run with `npm run test:live` (needs SOLANA_RPC_URL and COINGECKO_API_KEY).
import { describe, expect, it } from 'vitest';
import { createClient } from '@libsql/client';
import { SqlCache } from '@/lib/cache';
import { CoinGecko } from '@/lib/coingecko';
import { SolanaRpc } from '@/lib/solana/rpc';
import { walkCreations } from '@/lib/solana/walker';

try { process.loadEnvFile('.env.local'); } catch {}
const live = !!process.env.SOLANA_RPC_URL && !!process.env.COINGECKO_API_KEY;

// On 2026-12-05 this wallet's history held 104 pump.fun create_v2 instructions (scripts/verify/06-full-walk.ts):
// 101 with this wallet as creator, 3 created and paid for by ADXVTeBC… in transactions this wallet also took part in.
const DEPLOYER = 'AqqyVxcy26YKrgi8xNzytxJ5ritCyVgpgpDgyD2A16Pg';

describe.skipIf(!live)('walker live', () => {
  it('finds at least the 101 launches it made by Dec 5, and CoinGecko names this wallet as their developer', async () => {
    const r = await walkCreations(new SolanaRpc(), DEPLOYER, { slices: 6, maxTransactions: 20_000 });
    expect(r.complete).toBe(true);
    expect(r.creations.length).toBeGreaterThanOrEqual(101);
    expect(new Set(r.creations.map((c) => c.mint)).size).toBe(r.creations.length);
    for (const c of r.creations) expect(c.creator).toBe(DEPLOYER);

    const cg = new CoinGecko({ cache: new SqlCache(createClient({ url: ':memory:' })) });
    const sample = r.creations.filter((_, i) => i % Math.ceil(r.creations.length / 8) === 0);
    let known = 0;
    for (const c of sample) {
      const info = await cg.tokenInfo(c.mint).catch(() => null);
      const dev = info?.data.data?.attributes?.developer_address;
      if (dev == null) continue; // CoinGecko may not list every past token
      known++;
      expect(dev).toBe(DEPLOYER);
    }
    expect(known).toBeGreaterThanOrEqual(3);
  }, 300_000);
});
