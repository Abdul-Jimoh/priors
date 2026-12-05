// Record real market histories (CoinGecko) plus launch times (Helius) as fate-classifier fixtures.
// Usage: npx tsx scripts/record-fates.ts <label>:<mint> [...]
import { writeFileSync } from 'node:fs';
import { createClient } from '@libsql/client';
import { SqlCache } from '../src/lib/cache';
import { CoinGecko } from '../src/lib/coingecko';
import { marketHistory } from '../src/lib/fates/market';
import { SolanaRpc } from '../src/lib/solana/rpc';

try { process.loadEnvFile('.env.local'); } catch {}
const cg = new CoinGecko({ cache: new SqlCache(createClient({ url: ':memory:' })) });
const rpc = new SolanaRpc();

for (const arg of process.argv.slice(2)) {
  const [label, mint] = arg.split(':');
  const first = await rpc.call<{ data: { blockTime: number }[] }>('getTransactionsForAddress', [mint, { limit: 1, sortOrder: 'asc' }]);
  const createdAt = first.data[0]?.blockTime ?? null;
  const history = await marketHistory(cg, mint, undefined, { launchedAt: createdAt });
  const file = `test/fixtures/fates/${label}-${mint.slice(0, 8)}.json`;
  writeFileSync(file, JSON.stringify({ label, mint, createdAt, recordedAt: history.fetchedAt, history }, null, 1) + '\n');
  const p = history.pools[0];
  console.log(file, 'pools', history.pools.length, p ? `${p.dex} minute=${p.minute.length} hour=${p.hour.length} liq=${p.liquidityEvents?.length ?? 'n/a'}` : 'untracked');
}
