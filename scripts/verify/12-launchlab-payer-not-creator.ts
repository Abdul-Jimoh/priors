// Find and record a Raydium LaunchLab launch where the payer (account 0) is not the creator (account 1).
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { rpc } from './rpc.ts';
const disc = (n: string) => createHash('sha256').update('global:' + n).digest().subarray(0, 8).toString('hex');
const A = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const b58hex = (s: string) => { let n = 0n; for (const c of s) n = n * 58n + BigInt(A.indexOf(c)); let h = n.toString(16); if (h.length % 2) h = '0' + h; return h; };
const LL = 'LanMV9sAd7wArD4vJFi2qDdfnVhFxYSUg6eADduJ3uj';
const want = new Set(['initialize', 'initialize_v2', 'initialize_with_token_2022'].map(disc));
// Newest first, then a few older days.
const windows: ({ gte: number; lt: number } | undefined)[] = [undefined, ...['2025-05-20', '2025-08-01', '2025-11-01', '2026-03-01', '2026-07-01'].map((d) => ({ gte: Date.parse(d) / 1000, lt: Date.parse(d) / 1000 + 86400 }))];
for (const blockTime of windows) {
let token: string | undefined;
for (let page = 0; page < 20; page++) {
  const r: any = await rpc('getTransactionsForAddress', [LL, { transactionDetails: 'full', encoding: 'jsonParsed', maxSupportedTransactionVersion: 1, limit: 100, paginationToken: token, filters: { status: 'succeeded', ...(blockTime ? { blockTime } : {}) } }]);
  for (const t of r.data) {
    const ix = t.transaction.message.instructions.find((i: any) => i.programId === LL && i.data && want.has(b58hex(i.data).slice(0, 16)));
    if (ix && ix.accounts[0] !== ix.accounts[1]) {
      const sig = t.transaction.signatures[0];
      const full: any = await rpc('getTransaction', [sig, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 1 }]);
      const out = `test/fixtures/tx/create-raydium-launchlab-payer-not-creator-${sig.slice(0, 8)}.json`;
      writeFileSync(out, JSON.stringify({ dex: 'raydium-launchlab', note: 'payer (account 0) differs from creator (account 1)', signature: sig, tx: full }, null, 1));
      console.log('recorded', out, 'payer', ix.accounts[0].slice(0, 8), 'creator', ix.accounts[1].slice(0, 8), 'mint', ix.accounts[6]);
      process.exit(0);
    }
  }
  token = r.paginationToken; if (!token) break;
}
console.log('none in window', blockTime ? new Date(blockTime.gte * 1000).toISOString().slice(0, 10) : 'newest');
}
console.log('no LaunchLab launch with payer != creator found in the windows searched');
