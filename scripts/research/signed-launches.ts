// Who signs launches. For each deployer wallet given, counts the launches naming it as creator that it neither signed
// nor paid for, and the wallets tied to it as co-launchers under the rule before 2026-12-07 (any wallet in a launch it
// created, signed or only appeared in) and under the current one (coLaunchers: launches it signed or paid for).
// For each sampled token (test/fixtures/funders/cluster-sample-2026-12-07.json), checks whether the creator its launch
// names signed or paid for it: when not, the record follows the signer instead.
// Usage: npx tsx scripts/research/signed-launches.ts <wallet> [...]
// Writes test/fixtures/research/signed-launches-<date>.json.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { openCache } from '../../src/lib/cache';
import { CoinGecko } from '../../src/lib/coingecko';
import { deployerDeps } from '../../src/lib/deployer';
import { coLaunchers } from '../../src/lib/links/cluster';
import { parseCreations, roleIn, type Creation } from '../../src/lib/solana/creations';
import { creationHistory } from '../../src/lib/solana/history';
import { SolanaRpc } from '../../src/lib/solana/rpc';

try { process.loadEnvFile('.env.local'); } catch {}
const wallets = process.argv.slice(2);
const cache = openCache();
const rpc = new SolanaRpc();
const dd = deployerDeps(rpc, new CoinGecko({ cache }));

// The rule before 2026-12-07: its own launches (created or signed) and launches it only appeared in.
function oldRule(walk: { creations: Creation[]; alongside: Creation[] }, w: string): Set<string> {
  const out = new Set<string>();
  for (const c of walk.creations) if (c.creator === w || c.signer === w) for (const x of [c.creator, c.signer]) if (x !== w) out.add(x);
  for (const c of walk.alongside) for (const x of [c.creator, c.signer]) if (x !== w) out.add(x);
  return out;
}

const deployers = [];
for (const w of wallets) {
  const h = await creationHistory(rpc, cache, w);
  const named = h.creations.filter((c) => roleIn(c, w) === 'named-by-another-wallet');
  const created = h.creations.filter((c) => roleIn(c, w) === 'created').length;
  const before = oldRule(h, w);
  const now = coLaunchers(h, w);
  const row = {
    wallet: w,
    transactionsRead: h.transactions,
    complete: h.complete,
    created,
    namedWithoutSigning: named.map((c) => ({ mint: c.mint, signer: c.signer, launchpad: c.launchpad, tx: c.signature })),
    alongside: h.alongside.length,
    alongsideSignedOrPaid: h.alongside.filter((c) => c.signer === w || c.feePayer === w).length,
    coLaunchersBefore: before.size,
    coLaunchersNow: now.size,
  };
  console.log(w.slice(0, 8), `created ${created}, named-only ${named.length}, alongside ${row.alongside} (${row.alongsideSignedOrPaid} signed/paid), co-launchers ${row.coLaunchersBefore} -> ${row.coLaunchersNow}`);
  deployers.push(row);
}

const sample = JSON.parse(readFileSync('test/fixtures/funders/cluster-sample-2026-12-07.json', 'utf8')) as { rows: { mint: string }[] };
const tokens = [];
for (const { mint } of sample.rows) {
  const launch = (await dd.firstTxs(mint)).flatMap((t) => parseCreations(t)).find((c) => c.mint === mint) ?? null;
  const creatorSigned = launch ? launch.signer === launch.creator || launch.feePayer === launch.creator : null;
  tokens.push({ mint, found: !!launch, launchpad: launch?.launchpad ?? null, creatorSigned, creator: launch?.creator ?? null, signer: launch?.signer ?? null });
}
const unsigned = tokens.filter((t) => t.creatorSigned === false).length;
console.log(`sample tokens: ${tokens.length}, creation found ${tokens.filter((t) => t.found).length}, named creator did not sign ${unsigned}`);

const date = new Date().toISOString().slice(0, 10);
mkdirSync('test/fixtures/research', { recursive: true });
const file = `test/fixtures/research/signed-launches-${date}.json`;
const totals = {
  deployers: deployers.length,
  launchesCreatedOrNamed: deployers.reduce((s, d) => s + d.created + d.namedWithoutSigning.length, 0),
  namedWithoutSigning: deployers.reduce((s, d) => s + d.namedWithoutSigning.length, 0),
  sampleTokens: tokens.length,
  sampleNamedCreatorDidNotSign: unsigned,
};
writeFileSync(file, JSON.stringify({ measured: date, source: 'scripts/research/signed-launches.ts', totals, deployers, tokens }, null, 1) + '\n');
console.log(JSON.stringify(totals), '\nwrote', file);
