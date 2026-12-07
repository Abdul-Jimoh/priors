// Run the production deployer -> funder -> hub -> cluster code on fresh deployers from CoinGecko's new pools,
// to re-measure the hub rule on a new sample and see what clusters look like in the wild.
// Usage: npx tsx scripts/research/cluster-sample.ts [deployers=40]
import { writeFileSync } from 'node:fs';
import { openCache } from '../../src/lib/cache';
import { CoinGecko } from '../../src/lib/coingecko';
import { deployerDeps, resolveDeployer } from '../../src/lib/deployer';
import { clusterOf, type ClusterDeps } from '../../src/lib/links/cluster';
import { clusterDeps } from '../../src/lib/links/deps';
import type { HubProfile } from '../../src/lib/links/hub';
import { SERVICE_MIN_SIGNED_FOR_OTHERS } from '../../src/lib/record';
import { roleIn } from '../../src/lib/solana/creations';
import { SolanaRpc } from '../../src/lib/solana/rpc';
import { walkCreations } from '../../src/lib/solana/walker';

try {
  process.loadEnvFile('.env.local');
} catch {}
const N = Number(process.argv[2] ?? 40);
const cache = openCache();
const cg = new CoinGecko({ cache });
const rpc = new SolanaRpc();
const dd = deployerDeps(rpc, cg);
const live = clusterDeps(rpc, cg);

// Keep every hub profile the cluster looks at.
const profiles: HubProfile[] = [];
const deps: ClusterDeps = {
  ...live,
  hub: async (w) => {
    const p = await live.hub(w);
    profiles.push(p);
    return p;
  },
};

const mints: string[] = [];
for (let page = 1; page <= 10 && mints.length < N * 2; page++) {
  const r = await cg.newPools(page);
  for (const p of r.data.data ?? []) {
    const id = p.relationships?.base_token?.data?.id;
    if (id?.startsWith('solana_')) mints.push(id.slice(7));
  }
}

const rows: Record<string, unknown>[] = [];
const seen = new Set<string>();
for (const mint of mints) {
  if (rows.length >= N) break;
  const who = await resolveDeployer(dd, mint).catch(() => null);
  if (!who?.wallet || seen.has(who.wallet)) continue;
  seen.add(who.wallet);
  const t0 = Date.now();
  try {
    // A bounded walk keeps the sample affordable; the product reads the whole history.
    const walk = await walkCreations(rpc, who.wallet, {
      maxTransactions: 2000,
    });
    const own = walk.creations.filter((c) => roleIn(c, who.wallet!) === 'created').length;
    const forOthers = walk.creations.length - own;
    const likelyService = forOthers >= SERVICE_MIN_SIGNED_FOR_OTHERS && forOthers > own;
    const c = await clusterOf(deps, who.wallet, walk, { likelyService });
    const row = {
      mint,
      deployer: who.wallet,
      cgAgrees: who.agrees,
      launches: own,
      walkComplete: walk.complete,
      links: c.links.map((l) => ({
        relation: l.relation,
        wallet: l.wallet,
        launches: l.launches,
        complete: l.launchesComplete,
      })),
      stops: c.stops.map((s) => ({ kind: s.kind, wallet: s.wallet })),
      payoutFunders: c.payoutFunders,
      siblingsChecked: c.siblingsChecked,
      seconds: (Date.now() - t0) / 1000,
      summary: c.summary,
    };
    rows.push(row);
    console.log(
      JSON.stringify({
        dep: who.wallet.slice(0, 8),
        launches: own,
        links: row.links.map((l) => `${l.relation}:${l.launches}`),
        stops: row.stops.map((s) => s.kind),
        payout: c.payoutFunders.length,
        s: row.seconds,
      }),
    );
  } catch (e) {
    rows.push({
      mint,
      deployer: who.wallet,
      error: String((e as Error)?.message ?? e).slice(0, 200),
    });
    console.log(
      JSON.stringify({
        dep: who.wallet.slice(0, 8),
        error: String((e as Error)?.message ?? e).slice(0, 120),
      }),
    );
  }
}

const today = new Date().toISOString().slice(0, 10);
const out = `test/fixtures/funders/cluster-sample-${today}.json`;
writeFileSync(
  out,
  JSON.stringify(
    {
      measured: new Date().toISOString(),
      source: 'scripts/research/cluster-sample.ts',
      requestedDeployers: N,
      deployers: rows.length,
      // Rows whose check failed (an RPC error); they are kept, with the error, and count towards `deployers`.
      errors: rows.filter((r) => 'error' in r).length,
      hubProfiles: profiles,
      rows,
    },
    null,
    1,
  ) + '\n',
);
console.log('wrote', out);
