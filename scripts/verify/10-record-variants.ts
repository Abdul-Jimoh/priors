// Find and record real transactions for creation-instruction variants we have no fixture for,
// by scanning each launchpad program's own history (Helius getTransactionsForAddress, filtered by time).
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import { rpc } from './rpc.ts';
const disc = (n: string) => createHash('sha256').update('global:' + n).digest().subarray(0, 8).toString('hex');
const A = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const b58hex = (s: string) => { let n = 0n; for (const c of s) n = n * 58n + BigInt(A.indexOf(c)); let h = n.toString(16); if (h.length % 2) h = '0' + h; let z = ''; for (const c of s) { if (c === '1') z += '00'; else break; } return z + h; };
const targets = [
  { file: 'pump-fun-create', program: '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P', ix: 'create', dates: ['2025-06-01', '2025-09-01', '2026-03-01', '2026-11-01'] },
  { file: 'meteora-dbc-spl', program: 'dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN', ix: 'initialize_virtual_pool_with_spl_token', dates: ['2026-11-20', '2026-06-01', '2025-08-01'] },
  { file: 'raydium-launchlab-initialize', program: 'LanMV9sAd7wArD4vJFi2qDdfnVhFxYSUg6eADduJ3uj', ix: 'initialize', dates: ['2025-06-01', '2025-09-01', '2026-03-01', '2026-11-01'] },
  { file: 'raydium-launchlab-token2022', program: 'LanMV9sAd7wArD4vJFi2qDdfnVhFxYSUg6eADduJ3uj', ix: 'initialize_with_token_2022', dates: ['2026-11-20', '2026-06-01', '2025-10-01'] },
];
const have = readdirSync('test/fixtures/tx');
for (const t of targets) {
  if (have.some((f) => f.startsWith(`create-${t.file}-`))) { console.log(t.file, 'already recorded'); continue; }
  const want = disc(t.ix); let found = false;
  for (const d of t.dates) {
    const gte = Date.parse(d) / 1000;
    let token: string | undefined;
    for (let page = 0; page < 5 && !found; page++) {
      const r: any = await rpc('getTransactionsForAddress', [t.program, { transactionDetails: 'full', encoding: 'jsonParsed', maxSupportedTransactionVersion: 1, limit: 100, sortOrder: 'asc', paginationToken: token, filters: { status: 'succeeded', blockTime: { gte, lt: gte + 86400 } } }]);
      for (const tx of r.data) {
        const ix = tx.transaction.message.instructions.find((i: any) => i.programId === t.program && i.data && b58hex(i.data).startsWith(want));
        if (!ix) continue;
        const sig = tx.transaction.signatures[0];
        // Re-fetch with plain getTransaction so the fixture has the same shape as the others.
        const full: any = await rpc('getTransaction', [sig, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 1 }]);
        const out = `test/fixtures/tx/create-${t.file}-${sig.slice(0, 8)}.json`;
        writeFileSync(out, JSON.stringify({ dex: t.file, instruction: t.ix, signature: sig, tx: full }, null, 1));
        console.log(t.file, d, '->', out, 'accounts:', ix.accounts.length);
        found = true; break;
      }
      token = r.paginationToken; if (!token) break;
    }
    if (found) break;
    console.log(t.file, 'none on', d);
  }
}
