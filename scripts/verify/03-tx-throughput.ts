import { rpc } from './rpc.ts';
const dev = process.argv[2] ?? 'AqqyVxcy26YKrgi8xNzytxJ5ritCyVgpgpDgyD2A16Pg';
const sigs: any[] = await rpc('getSignaturesForAddress', [dev, { limit: 100 }]);
for (const conc of [1, 4, 10]) {
  const batch = sigs.splice(0, 30).map((s) => s.signature);
  const t0 = Date.now(); let n429 = 0; let i = 0; let ok = 0;
  await Promise.all(Array.from({ length: conc }, async () => {
    while (i < batch.length) { const s = batch[i++];
      try { const tx = await rpc('getTransaction', [s, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 0 }]); if (tx) ok++; } catch (e) { n429++; } }
  }));
  const ms = Date.now() - t0;
  console.log(JSON.stringify({ conc, n: batch.length, ok, errors: n429, ms, perSec: +(ok / (ms / 1000)).toFixed(2) }));
}
