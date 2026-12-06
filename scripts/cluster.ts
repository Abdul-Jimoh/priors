// Print the wallets tied to a deployer (by funding and shared launches), from live data.
// Usage: npx tsx scripts/cluster.ts <wallet> [--record <label>]
// --record keeps every answer the cluster was given in test/fixtures/links/cluster/<label>-<wallet8>.json,
// so the tests can replay a real run.
import { mkdirSync, writeFileSync } from 'node:fs';
import { openCache } from '../src/lib/cache';
import { CoinGecko } from '../src/lib/coingecko';
import { clusterOf, type ClusterDeps } from '../src/lib/links/cluster';
import { SERVICE_MIN_SIGNED_FOR_OTHERS } from '../src/lib/record';
import { clusterDeps } from '../src/lib/links/deps';
import { roleIn } from '../src/lib/solana/creations';
import { creationHistory } from '../src/lib/solana/history';
import { SolanaRpc } from '../src/lib/solana/rpc';

try { process.loadEnvFile('.env.local'); } catch {}
const [wallet, flag, label] = process.argv.slice(2);
if (!wallet) throw new Error('usage: npx tsx scripts/cluster.ts <wallet> [--record <label>]');
const cache = openCache();
const cg = new CoinGecko({ cache });
const rpc = new SolanaRpc();
const now = Math.floor(Date.now() / 1000);

const live = clusterDeps(rpc, cg);
const calls: Record<string, unknown> = {};
const rec = <A extends unknown[], R>(name: string, fn: (...a: A) => Promise<R>) => async (...a: A): Promise<R> => {
  const r = await fn(...a);
  calls[`${name}:${a.join(':')}`] = r;
  return r;
};
const deps: ClusterDeps = {
  funding: rec('funding', live.funding),
  hub: rec('hub', live.hub),
  paid: rec('paid', live.paid),
  launches: rec('launches', live.launches),
  now: () => now,
};

const t0 = Date.now();
const walk = await creationHistory(rpc, cache, wallet);
const own = walk.creations.filter((c) => roleIn(c, wallet) === 'created').length;
const forOthers = walk.creations.filter((c) => roleIn(c, wallet) === 'signed-for-another-wallet').length;
const likelyService = forOthers >= SERVICE_MIN_SIGNED_FOR_OTHERS && forOthers > own;
const c = await clusterOf(deps, wallet, walk, { likelyService });
console.log(`\n${c.summary}\n`);
for (const l of c.links) console.log(`  ${l.relation.padEnd(22)} ${l.wallet} launches=${l.launches}${l.launchesComplete ? '' : '+'} via=${l.via?.slice(0, 8) ?? '-'} tx=${l.evidence.tx.slice(0, 16)}… ${l.evidence.sol ?? ''}`);
for (const s of c.stops) console.log(`  stop ${s.wallet}: ${s.reason}`);
console.log(`siblings checked ${c.siblingsChecked}, unchecked ${c.siblingsUnchecked}; ${((Date.now() - t0) / 1000).toFixed(1)}s`);

if (flag === '--record' && label) {
  mkdirSync('test/fixtures/links/cluster', { recursive: true });
  const file = `test/fixtures/links/cluster/${label}-${wallet.slice(0, 8)}.json`;
  writeFileSync(file, JSON.stringify({ wallet, recordedAt: now, likelyService, creations: walk.creations, alongside: walk.alongside, calls, result: c }, null, 1) + '\n');
  console.log('wrote', file);
}
