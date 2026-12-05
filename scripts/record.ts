// Print a wallet's (or a token's deployer's) record from live data.
// Usage: npx tsx scripts/record.ts <wallet | token mint>
import { APIError } from '@coingecko/coingecko-typescript';
import { openCache } from '../src/lib/cache';
import { CoinGecko } from '../src/lib/coingecko';
import { marketHistory } from '../src/lib/fates/market';
import { deployerRecord } from '../src/lib/record';
import { creationHistory } from '../src/lib/solana/history';
import { SolanaRpc } from '../src/lib/solana/rpc';

try { process.loadEnvFile('.env.local'); } catch {}
const arg = process.argv[2];
if (!arg) throw new Error('usage: npx tsx scripts/record.ts <wallet | token mint>');
const cache = openCache();
const cg = new CoinGecko({ cache });
const rpc = new SolanaRpc();

// A token mint resolves to its deployer through CoinGecko. Only "not found" means the address is a wallet;
// any other failure stops here, so an outage never quietly turns a token into a wallet.
let wallet = arg;
const info = await cg.tokenInfo(arg).catch((e) => {
  if (e instanceof APIError && e.status === 404) return null;
  throw e;
});
const dev = info?.data.data?.attributes?.developer_address;
if (dev) { console.log(`token ${arg} -> deployer ${dev} (CoinGecko developer_address)`); wallet = dev; }

const t0 = Date.now();
const r = await deployerRecord(
  {
    walk: (w) => creationHistory(rpc, cache, w, { onProgress: (p) => process.stderr.write(`\r  read ${p.transactions} transactions, ${p.creations} launches`) }),
    listed: async (mints) => {
      const pages = await cg.tokensMulti(mints, 3_600_000);
      return { listed: new Set(pages.flatMap((p) => (p.data.data ?? []).map((d) => String(d.attributes?.address)))), sources: pages.map((p) => p.source) };
    },
    market: (m, launchedAt) => marketHistory(cg, m, undefined, { launchedAt }),
  },
  wallet,
);
process.stderr.write('\n');
console.log(`\n${r.summary}\n`);
console.log(`scan: ${r.scan.transactions} transactions, complete=${r.scan.complete}; launches ${r.launches.length} (created ${r.created}, signed for others ${r.signedForOthers}); judged ${r.judged}; ${((Date.now() - t0) / 1000).toFixed(1)}s; ${r.sources.length} CoinGecko calls`);

for (const l of r.launches.slice(0, 12)) console.log(`  ${new Date((l.blockTime ?? 0) * 1000).toISOString().slice(0, 16)} ${l.mint.slice(0, 8)} ${l.role.padEnd(26)} ${l.fate ? `${l.fate.headline}: ${l.fate.because}` : 'not judged'}`);
