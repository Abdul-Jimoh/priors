import { cg } from './cg.ts';

const ping = await cg('/ping');
console.log('ping', ping.status, ping.body);

const fresh = await cg('/onchain/networks/solana/new_pools?include=base_token,dex');
console.log('new_pools', fresh.status, 'count', fresh.body?.data?.length);
const pools = (fresh.body?.data ?? []).slice(0, 8);
for (const p of pools) {
  const mint = p.relationships.base_token.data.id.replace('solana_', '');
  const dex = p.relationships.dex.data.id;
  const info = await cg(`/onchain/networks/solana/tokens/${mint}/info`);
  const a = info.body?.data?.attributes ?? {};
  console.log(JSON.stringify({
    created: p.attributes.pool_created_at, dex, mint, status: info.status,
    developer_address: a.developer_address ?? null,
    developer_holding_percentage: a.developer_holding_percentage ?? null,
    mint_authority: a.mint_authority ?? null, freeze_authority: a.freeze_authority ?? null,
  }));
}
const sample = pools[0] && await cg(`/onchain/networks/solana/tokens/${pools[0].relationships.base_token.data.id.replace('solana_','')}/info`);
console.log('info attribute keys:', Object.keys(sample?.body?.data?.attributes ?? {}).join(', '));
