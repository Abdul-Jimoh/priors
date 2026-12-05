// Do pools/OHLCV/trades still come back for tokens whose pools died weeks ago?
// Sample: real Solana pools created 2-8 weeks ago, taken from a deployer history we can see on chain later.
// Here: pull older pools via the megafilter sorted by pool age, then probe each one.
import { cg } from './cg.ts';
const r = await cg('/onchain/pools/megafilter?networks=solana&pool_created_hour_min=336&pool_created_hour_max=1344&sort=h24_volume_usd_asc&include=base_token&page=1');
console.log('megafilter', r.status, typeof r.body === 'string' ? r.body : r.body?.data?.length);
const pools = (r.body?.data ?? []).slice(0, 20);
let stats = { pools: 0, poolInfo: 0, ohlcv: 0, trades: 0 };
for (const p of pools) {
  stats.pools++;
  const addr = p.attributes.address;
  const pi = await cg(`/onchain/networks/solana/pools/${addr}`);
  const oh = await cg(`/onchain/networks/solana/pools/${addr}/ohlcv/hour?limit=1000`);
  const tr = await cg(`/onchain/networks/solana/pools/${addr}/trades`);
  const candles = oh.body?.data?.attributes?.ohlcv_list ?? [];
  const trades = tr.body?.data ?? [];
  if (pi.status === 200) stats.poolInfo++; if (candles.length) stats.ohlcv++; if (trades.length) stats.trades++;
  console.log(JSON.stringify({ created: p.attributes.pool_created_at, reserve: p.attributes.reserve_in_usd, vol24: p.attributes.volume_usd?.h24,
    pi: pi.status, candles: candles.length, firstCandle: candles.at(-1)?.[0] && new Date(candles.at(-1)[0]*1000).toISOString(),
    trades: trades.length, lastTrade: trades[0]?.attributes?.block_timestamp }));
}
console.log(stats);
