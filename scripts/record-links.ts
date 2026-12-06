// Record real funding and hub data (Helius + CoinGecko) as fixtures for the link tests.
// Transactions are trimmed to what the link code reads (system-program instructions, signatures, times, errors);
// every value kept is as the source returned it.
// Usage: npx tsx scripts/record-links.ts funding:<label>:<wallet> hub:<label>:<wallet> [...]
import { mkdirSync, writeFileSync } from 'node:fs';
import { createClient } from '@libsql/client';
import { SqlCache } from '../src/lib/cache';
import { CoinGecko } from '../src/lib/coingecko';
import { firstFunding, fundingDeps, type FundingDeps } from '../src/lib/links/funding';
import { HUB_RULES, hubDeps } from '../src/lib/links/hub';
import type { ParsedIx, ParsedTx } from '../src/lib/solana/creations';
import { SolanaRpc } from '../src/lib/solana/rpc';

try { process.loadEnvFile('.env.local'); } catch {}
const cg = new CoinGecko({ cache: new SqlCache(createClient({ url: ':memory:' })) });
const rpc = new SolanaRpc();
const SYSTEM = '11111111111111111111111111111111';

const sys = (ixs: ParsedIx[]) => ixs.filter((ix) => ix.programId === SYSTEM);
function trim(t: ParsedTx): ParsedTx {
  return {
    blockTime: t.blockTime,
    meta: t.meta && { err: t.meta.err, innerInstructions: (t.meta.innerInstructions ?? []).map((x) => ({ instructions: sys(x.instructions) })).filter((x) => x.instructions.length) },
    transaction: { signatures: t.transaction.signatures.slice(0, 1), message: { accountKeys: [], instructions: sys(t.transaction.message.instructions) } },
  };
}

const now = Math.floor(Date.now() / 1000);
for (const arg of process.argv.slice(2)) {
  const [kind, label, wallet] = arg.split(':');
  mkdirSync(`test/fixtures/links/${kind}`, { recursive: true });
  const file = `test/fixtures/links/${kind}/${label}-${wallet.slice(0, 8)}.json`;
  if (kind === 'funding') {
    // Run the real lookup and keep every answer it was given, so tests replay exactly these calls.
    const d = fundingDeps(rpc, cg);
    const oldest: ParsedTx[] = [];
    const calls: { from: number; to: number; transfers: unknown[]; source: unknown }[] = [];
    const recording: FundingDeps = {
      oldestTxs: async (w) => { const t = await d.oldestTxs(w); oldest.push(...t); return t; },
      incomingSol: async (w, from, to) => { const r = await d.incomingSol(w, from, to); calls.push({ from, to, ...r }); return r; },
      now: () => now,
    };
    const result = await firstFunding(recording, wallet);
    writeFileSync(file, JSON.stringify({ wallet, recordedAt: now, oldestTxs: oldest.map(trim), incoming: calls, result: result.funding }, null, 1) + '\n');
    console.log(file, 'oldest', oldest.length, 'cg calls', calls.map((c) => c.transfers.length), '->', result.funding && { from: result.funding.from.slice(0, 8), foundBy: result.funding.foundBy });
  } else if (kind === 'hub') {
    const d = hubDeps(rpc);
    const [times, txs] = await Promise.all([d.latestTimes(wallet, HUB_RULES.signatures), d.latestTxs(wallet, HUB_RULES.recentTxs)]);
    writeFileSync(file, JSON.stringify({ wallet, recordedAt: now, times, txs: txs.map(trim) }, null, 1) + '\n');
    console.log(file, 'times', times.length, 'txs', txs.length);
  } else throw new Error(`unknown kind ${kind}`);
}
