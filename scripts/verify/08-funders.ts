// Who funded fresh deployers, and how "hub-like" are those funders?
import { rpc } from './rpc.ts';
import { cg } from './cg.ts';
const full = { transactionDetails: 'full', encoding: 'jsonParsed', maxSupportedTransactionVersion: 1 };
const devs = new Set<string>();
for (let page = 1; page <= 3 && devs.size < 25; page++) {
  const r = await cg(`/onchain/networks/solana/new_pools?include=base_token&page=${page}`);
  for (const p of r.body.data as any[]) {
    const mint = p.relationships.base_token.data.id.replace('solana_', '');
    const d = (await cg(`/onchain/networks/solana/tokens/${mint}/info`)).body?.data?.attributes?.developer_address;
    if (d) devs.add(d); if (devs.size >= 25) break;
  }
}
const funders = new Map<string, string[]>();
for (const dev of devs) {
  const first: any = await rpc('getTransactionsForAddress', [dev, { ...full, limit: 5, sortOrder: 'asc', filters: { status: 'succeeded' } }]);
  let funder: string | undefined, sig: string | undefined, sol = 0;
  for (const t of first.data) {
    for (const ix of t.transaction.message.instructions) if (ix.program === 'system' && ix.parsed?.type === 'transfer' && ix.parsed.info.destination === dev) { funder = ix.parsed.info.source; sol = ix.parsed.info.lamports / 1e9; sig = t.transaction.signatures[0]; break; }
    if (funder) break;
  }
  if (!funder) { console.log(JSON.stringify({ dev, funder: null })); continue; }
  if (!funders.has(funder)) funders.set(funder, []); funders.get(funder)!.push(dev);
  console.log(JSON.stringify({ dev, funder, sol, sig: sig!.slice(0, 16) }));
}
console.log('--- funder profiles');
for (const [f, ds] of funders) {
  const sigs: any = await rpc('getTransactionsForAddress', [f, { limit: 1000 }]);
  const n = sigs.data.length; const span = n ? sigs.data[0].blockTime - sigs.data.at(-1).blockTime : 0;
  const recent: any = await rpc('getTransactionsForAddress', [f, { ...full, limit: 100, filters: { status: 'succeeded' } }]);
  const outs = new Set<string>();
  for (const t of recent.data) for (const ix of t.transaction.message.instructions) if (ix.program === 'system' && ix.parsed?.type === 'transfer' && ix.parsed.info.source === f) outs.add(ix.parsed.info.destination);
  console.log(JSON.stringify({ funder: f, fundedDevsInSample: ds.length, sigsSeen: n, spanHoursForThose: +(span / 3600).toFixed(2), txPerHour: span ? Math.round(n / (span / 3600)) : null, distinctRecipientsInLast100: outs.size }));
}
