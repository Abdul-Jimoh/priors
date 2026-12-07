// Does CoinGecko's wallet transfers endpoint name the same first funder as the chain itself (Helius)?
// For each deployer: Helius reads its oldest transactions (top-level and inner instructions) for the first SOL
// that reached it; CoinGecko is asked for incoming native SOL in a window around the deployer's first transaction.
// Compares the very first SOL in, whatever the amount: it was recorded before the product ignored dust under
// 0.01 SOL (src/lib/links/funding.ts MIN_FUNDING_SOL), and 4 of the 40 rows in the 2026-12-06 file are dust.
// Usage: npx tsx scripts/research/funders-cg-vs-helius.ts [deployers=30]
import { writeFileSync } from 'node:fs';
import { cg } from '../verify/cg.ts';
import { rpc } from '../verify/rpc.ts';

const N = Number(process.argv[2] ?? 30);
const NATIVE_SOL = '11111111111111111111111111111111';
const full = { transactionDetails: 'full', encoding: 'jsonParsed', maxSupportedTransactionVersion: 1 };

const devs = new Set<string>();
for (let page = 1; page <= 10 && devs.size < N; page++) {
  const r = await cg(`/onchain/networks/solana/new_pools?include=base_token&page=${page}`);
  for (const p of (r.body.data ?? []) as any[]) {
    const mint = p.relationships.base_token.data.id.replace('solana_', '');
    const d = (await cg(`/onchain/networks/solana/tokens/${mint}/info`)).body?.data?.attributes?.developer_address;
    if (d) devs.add(d);
    if (devs.size >= N) break;
  }
}

type Funding = { from: string; tx: string; at: number; sol: number };
function solInto(t: any, wallet: string): Funding | null {
  const ixs = [...t.transaction.message.instructions, ...(t.meta?.innerInstructions ?? []).flatMap((x: any) => x.instructions)];
  for (const ix of ixs) {
    const i = ix.parsed?.info;
    if (ix.program !== 'system' || !i) continue;
    const type = ix.parsed.type;
    if ((type === 'transfer' || type === 'transferWithSeed') && i.destination === wallet && i.source !== wallet)
      return { from: i.source, tx: t.transaction.signatures[0], at: t.blockTime, sol: i.lamports / 1e9 };
    if ((type === 'createAccount' || type === 'createAccountWithSeed') && i.newAccount === wallet && i.source !== wallet)
      return { from: i.source, tx: t.transaction.signatures[0], at: t.blockTime, sol: i.lamports / 1e9 };
  }
  return null;
}

const rows: any[] = [];
for (const dev of devs) {
  const first: any = await rpc('getTransactionsForAddress', [dev, { ...full, limit: 50, sortOrder: 'asc', filters: { status: 'succeeded' } }]);
  const txs = first.data ?? [];
  let helius: Funding | null = null;
  let position = -1;
  for (const [i, t] of txs.entries()) {
    helius = solInto(t, dev);
    if (helius) { position = i; break; }
  }
  const firstAt: number | undefined = txs[0]?.blockTime;
  let coingecko: Funding | null = null;
  let cgStatus = 0;
  if (firstAt) {
    // Same windows as src/lib/links/funding.ts: CoinGecko lists newest first, so narrow windows come first.
    // (A first run with one day-wide window missed the first funding of a wallet that received 300+ transfers that day.)
    for (const w of [3600, 86_400, 7 * 86_400]) {
      const from = String(firstAt - 60);
      // CoinGecko refuses a window that ends in the future.
      const to = String(Math.min(firstAt + w, Math.floor(Date.now() / 1000) - 60));
      const r = await cg(`/onchain/networks/solana/wallets/${dev}/transfers?direction=in&token=${NATIVE_SOL}&per_page=300&from=${from}&to=${to}`);
      cgStatus = r.status;
      const list = ((r.body?.data ?? []) as any[])
        .map((d) => d.attributes)
        .filter((a) => a.from_address !== dev)
        .sort((a, b) => Date.parse(a.block_timestamp) - Date.parse(b.block_timestamp));
      const a = list[0];
      if (a) {
        coingecko = { from: a.from_address, tx: a.tx_hash, at: Date.parse(a.block_timestamp) / 1000, sol: Number(a.amount) };
        break;
      }
    }
  }
  const row = {
    dev,
    firstTxAt: firstAt ?? null,
    helius,
    heliusPosition: position,
    coingecko,
    cgStatus,
    sameFunder: !!helius && !!coingecko && helius.from === coingecko.from,
    sameTx: !!helius && !!coingecko && helius.tx === coingecko.tx,
  };
  rows.push(row);
  console.log(JSON.stringify({ dev: dev.slice(0, 8), h: helius?.from.slice(0, 8) ?? null, pos: position, cg: coingecko?.from.slice(0, 8) ?? null, cgStatus, same: row.sameFunder, sameTx: row.sameTx }));
}

const both = rows.filter((r) => r.helius && r.coingecko);
const summary = {
  deployers: rows.length,
  heliusFound: rows.filter((r) => r.helius).length,
  coingeckoFound: rows.filter((r) => r.coingecko).length,
  bothFound: both.length,
  sameFunder: both.filter((r) => r.sameFunder).length,
  sameTx: both.filter((r) => r.sameTx).length,
};
console.log(summary);
const today = new Date().toISOString().slice(0, 10);
const out = `test/fixtures/funders/cg-vs-helius-${today}.json`;
writeFileSync(out, JSON.stringify({ measured: new Date().toISOString(), source: 'scripts/research/funders-cg-vs-helius.ts', requestedDeployers: N, summary, rows }, null, 1) + '\n');
console.log('wrote', out);
