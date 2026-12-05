// Re-fetch each recorded transaction fixture from mainnet and confirm it matches the committed copy.
import { readdirSync, readFileSync } from 'node:fs';
import { rpc } from './rpc.ts';
const dir = 'test/fixtures/tx';
// RPC providers order JSON keys differently, so compare a key-sorted form of the whole transaction.
const canon = (v: any): any => Array.isArray(v) ? v.map(canon) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])])) : v;
let bad = 0;
for (const f of readdirSync(dir).filter((x) => x.endsWith('.json'))) {
  const { signature, tx } = JSON.parse(readFileSync(`${dir}/${f}`, 'utf8'));
  const live: any = await rpc('getTransaction', [signature, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 1 }]);
  const same = !!live && JSON.stringify(canon(live)) === JSON.stringify(canon(tx));
  if (!same) bad++;
  console.log(same ? 'MATCH' : 'DIFFERS', f, signature.slice(0, 16), 'slot', live?.slot);
}
process.exit(bad ? 1 : 0);
