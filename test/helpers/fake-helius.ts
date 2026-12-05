import { readFileSync, readdirSync } from 'node:fs';
import type { Rpc } from '@/lib/solana/rpc';
import type { ParsedTx } from '@/lib/solana/creations';

const dir = 'test/fixtures/tx';
export const loadTx = (prefix: string): ParsedTx =>
  JSON.parse(readFileSync(`${dir}/${readdirSync(dir).find((f) => f.startsWith(prefix))}`, 'utf8')).tx;

const CREATE = loadTx('create-pump-fun-4MuhJLMs');
const CREATE_JSON = JSON.stringify(CREATE);
const TRADE = loadTx('other-pump-trade-');
export const CREATOR = 'De7ZaDfEmFtWk8gjVivLeNmR9r7HgaqxiP8hfYwBWF8q';
const ORIGINAL_MINT = '9DwSUSVJ6DLgqMnLV3XPb1A2STcwKisSVqUtA1Aspump';

/**
 * Transactions at the given block times; creations are copies of a real pump.fun create by CREATOR with the mint
 * swapped everywhere it appears (as a different real creation would have it). `offset` keeps ids unique across batches.
 */
export function history(times: number[], isCreate: boolean[], offset = 0): ParsedTx[] {
  return times.map((t, k) => {
    const i = k + offset;
    const tx: ParsedTx = isCreate[k] ? JSON.parse(CREATE_JSON.split(ORIGINAL_MINT).join(`Mint${i}`)) : structuredClone(TRADE);
    tx.blockTime = t;
    tx.transaction.signatures = [`sig${i}`];
    return tx;
  });
}

/** Fake Helius getTransactionsForAddress over a mutable list: blockTime gte/lt, sortOrder, limit, paginationToken. */
export function fakeHelius(txs: ParsedTx[]) {
  let calls = 0;
  let fullTxsServed = 0;
  const rpc: Rpc = {
    async call<T>(method: string, params: unknown[]): Promise<T> {
      calls++;
      if (method !== 'getTransactionsForAddress') throw new Error(method);
      const o = params[1] as {
        limit: number;
        sortOrder?: 'asc' | 'desc';
        paginationToken?: string;
        transactionDetails?: string;
        filters?: { blockTime?: { gte?: number; lt?: number } };
      };
      const bt = o.filters?.blockTime;
      let rows = txs.filter((t) => (bt?.gte === undefined || t.blockTime! >= bt.gte) && (bt?.lt === undefined || t.blockTime! < bt.lt));
      rows = [...rows].sort(
        (a, b) => (o.sortOrder === 'asc' ? 1 : -1) * (a.blockTime! - b.blockTime!) || a.transaction.signatures[0].localeCompare(b.transaction.signatures[0]),
      );
      const from = Number(o.paginationToken ?? 0);
      const page = rows.slice(from, from + o.limit);
      const next = from + o.limit < rows.length ? String(from + o.limit) : null;
      if (o.transactionDetails === 'full') fullTxsServed += page.length;
      const data = o.transactionDetails === 'full' ? page : page.map((t) => ({ signature: t.transaction.signatures[0], blockTime: t.blockTime }));
      return { data, paginationToken: next } as T;
    },
  };
  return { rpc, calls: () => calls, fullTxsServed: () => fullTxsServed };
}
