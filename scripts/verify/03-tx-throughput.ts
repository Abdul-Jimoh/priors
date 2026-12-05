import { rpc } from './rpc.ts';
const dev = process.argv[2] ?? 'AqqyVxcy26YKrgi8xNzytxJ5ritCyVgpgpDgyD2A16Pg';
const sigs: any[] = await rpc('getSignaturesForAddress', [dev, { limit: 300 }]);
for (const conc of [1, 4, 10]) {
  const batch = sigs.splice(0, 100).map((s) => s.signature);
  const t0 = Date.now(); let n429 = 0; let i = 0; let ok = 0;
  await Promise.all(Array.from({ length: conc }, async () => {
    while (i < batch.length) { const s = batch[i++];
      try { const tx = await rpc('getTransaction', [s, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 1 }]); if (tx) ok++; } catch (e: any) { n429++; if (n429 === 1) console.error(String(e.message).replace(/api-key=[^"& ]+/g, "REDACTED").slice(0, 200)); } }
  }));
  const ms = Date.now() - t0;
  console.log(JSON.stringify({ conc, n: batch.length, ok, errors: n429, ms, perSec: +(ok / (ms / 1000)).toFixed(2) }));
}
