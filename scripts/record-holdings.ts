// Record what "check what I hold" sees for a wallet: its token balances (Helius) and CoinGecko's markets for them.
// Usage: npx tsx scripts/record-holdings.ts <label>:<wallet> [...]
// Writes test/fixtures/holdings/<label>-<wallet8>.json.
import { mkdirSync, writeFileSync } from 'node:fs';
import { createClient } from '@libsql/client';
import { SqlCache } from '../src/lib/cache';
import { CoinGecko } from '../src/lib/coingecko';
import { holdings, holdingsDeps, MAX_PRICED, type Market } from '../src/lib/holdings';
import { SolanaRpc } from '../src/lib/solana/rpc';

try { process.loadEnvFile('.env.local'); } catch {}
const d = holdingsDeps(new SolanaRpc(), new CoinGecko({ cache: new SqlCache(createClient({ url: ':memory:' })) }));
mkdirSync('test/fixtures/holdings', { recursive: true });

for (const arg of process.argv.slice(2)) {
  const [label, wallet] = arg.split(':');
  const balances = await d.balances(wallet);
  let markets: Record<string, Market> = {};
  let asked: string[] = [];
  const r = await holdings(
    {
      balances: async () => balances,
      markets: async (mints) => {
        asked = mints;
        const m = await d.markets(mints);
        markets = Object.fromEntries(m.byMint);
        return m;
      },
    },
    wallet,
  );
  const file = `test/fixtures/holdings/${label}-${wallet.slice(0, 8)}.json`;
  writeFileSync(file, JSON.stringify({ wallet, recordedAt: Math.floor(Date.now() / 1000), maxPriced: MAX_PRICED, balances, asked, markets }, null, 1) + '\n');
  console.log(file, `accounts ${balances.length}, held ${r.held}, listed ${Object.keys(markets).length}, top:`, r.tokens.slice(0, 5).map((t) => `${t.symbol ?? t.mint.slice(0, 6)} $${t.valueUsd?.toFixed(2) ?? '?'}`).join(', '));
}
