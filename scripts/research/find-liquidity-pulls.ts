// Find real pools where liquidity was removed, to ground the "liquidity pulled" rule in real cases.
import { cg } from '../verify/cg.ts';
const dexes = ['pumpswap', 'raydium', 'meteora-damm-v2', 'raydium-cpmm', 'meteora'];
const found: any[] = [];
for (const dex of dexes) {
  const mf = await cg(`/onchain/pools/megafilter?networks=solana&dexes=${dex}&pool_created_hour_min=48&pool_created_hour_max=720&sort=h24_volume_usd_asc&include=base_token&page=1`);
  const pools = mf.body?.data ?? [];
  let tracked = 0, withRemoves = 0;
  for (const p of pools.slice(0, 25)) {
    const addr = p.attributes.address;
    const le = await cg(`/onchain/networks/solana/pools/${addr}/liquidity_events?per_page=50`);
    if (le.status !== 200) continue;
    tracked++;
    const ev = le.body.data ?? [];
    const val = (e: any) => +e.attributes.base_token_amount * +e.attributes.base_token_price_in_usd + +e.attributes.quote_token_amount * +e.attributes.quote_token_price_in_usd;
    const add = ev.filter((e: any) => e.attributes.kind === 'add').reduce((s: number, e: any) => s + val(e), 0);
    const rem = ev.filter((e: any) => e.attributes.kind === 'remove').reduce((s: number, e: any) => s + val(e), 0);
    if (rem > 0) {
      withRemoves++;
      found.push({ dex, pool: addr, created: p.attributes.pool_created_at, reserveNow: +p.attributes.reserve_in_usd, events: ev.length, addUsd: Math.round(add), removeUsd: Math.round(rem),
        removers: [...new Set(ev.filter((e: any) => e.attributes.kind === 'remove').map((e: any) => e.attributes.tx_from_address.slice(0, 8)))].join(','),
        adders: [...new Set(ev.filter((e: any) => e.attributes.kind === 'add').map((e: any) => e.attributes.tx_from_address.slice(0, 8)))].join(',') });
    }
  }
  console.log(dex, 'megafilter', mf.status, pools.length, 'tracked', tracked, 'withRemoves', withRemoves);
}
console.table(found);
