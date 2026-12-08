// Record what the deployer lookup sees for a token (its first transactions from Helius, CoinGecko's developer_address),
// and the name and symbol CoinGecko gives it, so a fixture says which token it is.
// Usage: npx tsx scripts/record-deployer.ts <label>:<mint> [...]
import { mkdirSync, writeFileSync } from 'node:fs';
import { createClient } from '@libsql/client';
import { SqlCache } from '../src/lib/cache';
import { CoinGecko } from '../src/lib/coingecko';
import { deployerDeps, resolveDeployer } from '../src/lib/deployer';
import { SolanaRpc } from '../src/lib/solana/rpc';

try { process.loadEnvFile('.env.local'); } catch {}
const cg = new CoinGecko({ cache: new SqlCache(createClient({ url: ':memory:' })) });
const d = deployerDeps(new SolanaRpc(), cg);
mkdirSync('test/fixtures/deployer', { recursive: true });

for (const arg of process.argv.slice(2)) {
  const [label, mint] = arg.split(':');
  const firstTxs = await d.firstTxs(mint);
  const cgDev = await d.cgDeveloper(mint);
  const info = await cg.tokenInfo(mint).catch(() => null);
  const attrs = info?.data.data?.attributes as { name?: string; symbol?: string } | undefined;
  const result = await resolveDeployer({ firstTxs: async () => firstTxs, cgDeveloper: async () => cgDev }, mint);
  const file = `test/fixtures/deployer/${label}-${mint.slice(0, 8)}.json`;
  writeFileSync(file, JSON.stringify({ mint, recordedAt: Math.floor(Date.now() / 1000), firstTxs, cgDeveloper: cgDev.developer, cgSource: cgDev.source, cgName: attrs?.name ?? null, cgSymbol: attrs?.symbol ?? null }, null, 1) + '\n');
  console.log(file, { name: attrs?.name, symbol: attrs?.symbol, wallet: result.wallet, agrees: result.agrees, note: result.note });
}
