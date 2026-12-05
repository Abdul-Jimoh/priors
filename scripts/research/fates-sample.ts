// Pull CoinGecko data for every token a real deployer created, to choose the fate rules from real histories.
// Usage: node scripts/research/fates-sample.ts <wallet> [out.json]
import { writeFileSync } from 'node:fs';
import { cg } from '../verify/cg.ts';
import { rpc } from '../verify/rpc.ts';
import { createHash } from 'node:crypto';

const wallet = process.argv[2] ?? 'AqqyVxcy26YKrgi8xNzytxJ5ritCyVgpgpDgyD2A16Pg';
const out = process.argv[3];
const disc = (n: string) => createHash('sha256').update('global:' + n).digest().subarray(0, 8).toString('hex');
const A = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const b58hex = (s: string) => { let n = 0n; for (const c of s) n = n * 58n + BigInt(A.indexOf(c)); let h = n.toString(16); if (h.length % 2) h = '0' + h; return h; };
const PUMP = '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P';
const creates = new Set([disc('create'), disc('create_v2')]);

// 1. creations (pump.fun only, creator account) via Helius
const mints: { mint: string; t: number }[] = [];
let token: string | undefined;
for (;;) {
  const r: any = await rpc('getTransactionsForAddress', [wallet, { transactionDetails: 'full', encoding: 'jsonParsed', maxSupportedTransactionVersion: 1, limit: 100, paginationToken: token, filters: { status: 'succeeded' } }]);
  for (const t of r.data) for (const ix of t.transaction.message.instructions)
    if (ix.programId === PUMP && ix.data && creates.has(b58hex(ix.data).slice(0, 16))) {
      const creator = ix.accounts[ix.accounts.length === 16 ? 5 : 7];
      if (creator === wallet) mints.push({ mint: ix.accounts[0], t: t.blockTime });
    }
  token = r.paginationToken; if (!token || !r.data.length) break;
}
console.error('creations', mints.length);

// 2. per token: pools (incl. inactive), top pool hourly OHLCV since launch
const rows: any[] = [];
for (const { mint, t } of mints) {
  const pools = await cg(`/onchain/networks/solana/tokens/${mint}/pools?include_inactive_source=true&include=dex`);
  const list = pools.body?.data ?? [];
  const row: any = { mint, createdAt: t, poolsStatus: pools.status, pools: list.map((p: any) => ({ address: p.attributes.address, dex: p.relationships?.dex?.data?.id, created: p.attributes.pool_created_at, reserveUsd: +p.attributes.reserve_in_usd, fdvUsd: p.attributes.fdv_usd && +p.attributes.fdv_usd, vol24: +(p.attributes.volume_usd?.h24 ?? 0), priceUsd: +p.attributes.base_token_price_usd })) };
  const top = list[0];
  if (top) {
    const oh = await cg(`/onchain/networks/solana/pools/${top.attributes.address}/ohlcv/hour?limit=1000&currency=usd`);
    row.ohlcvStatus = oh.status;
    row.candles = (oh.body?.data?.attributes?.ohlcv_list ?? []).map((c: number[]) => c.map(Number)).reverse(); // oldest first: [t,o,h,l,c,v]
  }
  rows.push(row);
}
const summary = rows.map((r) => {
  const c = r.candles ?? [];
  const peak = c.length ? Math.max(...c.map((x: number[]) => x[2])) : null;
  const peakAt = c.length ? c.find((x: number[]) => x[2] === peak)[0] : null;
  const last = c.at(-1);
  const lastVolAt = [...c].reverse().find((x: number[]) => x[5] > 0)?.[0] ?? null;
  const totalVol = c.reduce((s: number, x: number[]) => s + x[5], 0);
  return {
    mint: r.mint.slice(0, 8), ageH: +((Date.now() / 1000 - r.createdAt) / 3600).toFixed(1), pools: r.pools.length, dexes: [...new Set(r.pools.map((p: any) => p.dex))].join('+'),
    reserveUsd: r.pools[0]?.reserveUsd ?? null, vol24: r.pools[0]?.vol24 ?? null, candles: c.length,
    peakOverLast: peak && last ? +(peak / last[4]).toFixed(1) : null,
    hoursToPeak: peakAt ? +((peakAt - r.createdAt) / 3600).toFixed(1) : null,
    activeHours: lastVolAt ? +((lastVolAt - r.createdAt) / 3600).toFixed(1) : null,
    totalVolUsd: Math.round(totalVol),
  };
});
console.table(summary);
if (out) writeFileSync(out, JSON.stringify({ wallet, measured: new Date().toISOString(), rows }, null, 1));
