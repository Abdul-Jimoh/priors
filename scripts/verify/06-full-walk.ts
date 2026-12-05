// Walk a deployer's full history with Helius getTransactionsForAddress (full details, 100/page)
// and find creations by program id + Anchor discriminator. Compare with Helius Enhanced type=CREATE.
import { createHash } from 'node:crypto';
import { rpc } from './rpc.ts';
const dev = process.argv[2] ?? 'AqqyVxcy26YKrgi8xNzytxJ5ritCyVgpgpDgyD2A16Pg';
const disc = (n: string) => createHash('sha256').update('global:' + n).digest().subarray(0, 8).toString('hex');
const A = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const b58hex = (s: string) => { let n = 0n; for (const c of s) n = n * 58n + BigInt(A.indexOf(c)); let h = n.toString(16); return (h.length % 2 ? '0' : '') + h; };
const CREATES: Record<string, Record<string, string>> = {
  '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P': { [disc('create')]: 'pump.create', [disc('create_v2')]: 'pump.create_v2' },
  'dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN': { [disc('initialize_virtual_pool_with_spl_token')]: 'dbc.spl', [disc('initialize_virtual_pool_with_token2022')]: 'dbc.t22' },
  'LanMV9sAd7wArD4vJFi2qDdfnVhFxYSUg6eADduJ3uj': { [disc('initialize')]: 'll.init', [disc('initialize_v2')]: 'll.init_v2', [disc('initialize_with_token_2022')]: 'll.t22' },
};
const t0 = Date.now(); let pages = 0, txs = 0, token: string | undefined; const found: Record<string, number> = {}; const examples: Record<string, string> = {};
for (;;) {
  const r: any = await rpc('getTransactionsForAddress', [dev, { transactionDetails: 'full', encoding: 'jsonParsed', maxSupportedTransactionVersion: 1, limit: 100, paginationToken: token }]);
  pages++; txs += r.data.length;
  for (const t of r.data) {
    const ixs = [...t.transaction.message.instructions, ...(t.meta?.innerInstructions ?? []).flatMap((x: any) => x.instructions)];
    for (const ix of ixs) { const m = CREATES[ix.programId]; if (!m || !ix.data) continue;
      const k = m[b58hex(ix.data).slice(0, 16)]; if (k && !t.meta.err) { found[k] = (found[k] ?? 0) + 1; examples[k] ??= t.transaction.signatures[0]; } }
    if (ixs.some((ix: any) => ix.program === 'spl-token' && /initializeMint/.test(ix.parsed?.type ?? ''))) found['spl.initMint(any)'] = (found['spl.initMint(any)'] ?? 0) + 1;
  }
  token = r.paginationToken; if (!token || !r.data.length) break;
}
console.log(JSON.stringify({ dev, pages, txs, ms: Date.now() - t0, found, examples }, null, 1));
