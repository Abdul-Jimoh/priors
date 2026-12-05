// Compare walk strategies for getTransactionsForAddress (full, succeeded only).
import { rpc } from './rpc.ts';
const dev = process.argv[2] ?? 'AqqyVxcy26YKrgi8xNzytxJ5ritCyVgpgpDgyD2A16Pg';
const base = { transactionDetails: 'full', encoding: 'jsonParsed', maxSupportedTransactionVersion: 1 };
async function walk(limit: number, filters: any = {}) {
  let token: string | undefined, n = 0, pages = 0;
  for (;;) { const r: any = await rpc('getTransactionsForAddress', [dev, { ...base, limit, paginationToken: token, filters: { status: 'succeeded', ...filters } }]);
    n += r.data.length; pages++; token = r.paginationToken; if (!token || !r.data.length) break; }
  return { n, pages };
}
for (const limit of [100, 1000]) {
  const t0 = Date.now(); try { const r = await walk(limit); console.log(JSON.stringify({ strategy: `sequential limit=${limit}`, ...r, ms: Date.now() - t0 })); }
  catch (e: any) { console.log(`limit=${limit} error`, String(e.message).replace(/api-key=[^"& ]+/g, 'api-key=REDACTED').slice(0, 200)); }
}
// Parallel time slices: bounds from cheap signature-mode calls
const newest: any = await rpc('getTransactionsForAddress', [dev, { limit: 1, sortOrder: 'desc' }]);
const oldest: any = await rpc('getTransactionsForAddress', [dev, { limit: 1, sortOrder: 'asc' }]);
const lo = oldest.data[0].blockTime, hi = newest.data[0].blockTime + 1;
for (const k of [4, 8]) {
  const step = Math.ceil((hi - lo) / k); const t0 = Date.now();
  const parts = await Promise.all(Array.from({ length: k }, (_, i) => walk(100, { blockTime: { gte: lo + i * step, lt: Math.min(hi, lo + (i + 1) * step) } })));
  console.log(JSON.stringify({ strategy: `parallel ${k} slices limit=100`, n: parts.reduce((s, p) => s + p.n, 0), pages: parts.reduce((s, p) => s + p.pages, 0), ms: Date.now() - t0 }));
}
