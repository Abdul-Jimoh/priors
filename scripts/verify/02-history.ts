import { rpc, RPC_URL } from './rpc.ts';
import { cg } from './cg.ts';
console.log('rpc host', new URL(RPC_URL).host);
const fresh = await cg('/onchain/networks/solana/new_pools?include=base_token');
const mints = [...new Set((fresh.body.data as any[]).map((p) => p.relationships.base_token.data.id.replace('solana_', '')))].slice(0, 10);
for (const mint of mints) {
  const dev = (await cg(`/onchain/networks/solana/tokens/${mint}/info`)).body?.data?.attributes?.developer_address;
  if (!dev) { console.log(mint, 'no dev'); continue; }
  const t0 = Date.now(); let before: string | undefined; let total = 0; let pages = 0; let oldest = 0;
  while (pages < 5) {
    const sigs: any[] = await rpc('getSignaturesForAddress', [dev, { limit: 1000, before }]);
    pages++; total += sigs.length; if (!sigs.length) break;
    before = sigs.at(-1).signature; oldest = sigs.at(-1).blockTime;
    if (sigs.length < 1000) break;
  }
  console.log(JSON.stringify({ dev, total, pages, ms: Date.now() - t0, oldest: oldest && new Date(oldest * 1000).toISOString() }));
}
