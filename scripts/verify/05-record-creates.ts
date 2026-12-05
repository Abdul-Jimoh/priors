// Record the creation transaction of real fresh tokens on each launchpad as test fixtures.
import { writeFileSync } from 'node:fs';
import { rpc } from './rpc.ts';
import { cg } from './cg.ts';
const want = new Set(process.argv.slice(2).length ? process.argv.slice(2) : ['pump-fun', 'meteora-dbc', 'raydium-launchlab']);
const got = new Set<string>();
for (let page = 1; page <= 10 && got.size < want.size; page++) {
  const r = await cg(`/onchain/networks/solana/new_pools?include=base_token,dex&page=${page}`);
  for (const p of r.body.data as any[]) {
    const dex = p.relationships.dex.data.id; if (!want.has(dex) || got.has(dex)) continue;
    const mint = p.relationships.base_token.data.id.replace('solana_', '');
    let before: string | undefined; let oldest: any;
    for (;;) { const s: any[] = await rpc('getSignaturesForAddress', [mint, { limit: 1000, before }]); if (!s.length) break; oldest = s.at(-1); before = oldest.signature; if (s.length < 1000) break; }
    const tx: any = await rpc('getTransaction', [oldest.signature, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 0 }]);
    const progs = tx.transaction.message.instructions.map((i: any) => i.programId);
    const names = (tx.meta.logMessages as string[]).filter((l) => l.includes('Instruction:')).slice(0, 8);
    writeFileSync(`test/fixtures/tx/create-${dex}-${oldest.signature.slice(0, 8)}.json`, JSON.stringify({ mint, dex, signature: oldest.signature, tx }, null, 1));
    console.log(dex, mint, oldest.signature, '\n  programs:', progs.join(' '), '\n  logs:', names.join(' | '));
    got.add(dex);
  }
}
console.log('missing:', [...want].filter((d) => !got.has(d)));
