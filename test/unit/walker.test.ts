import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { Rpc } from '@/lib/solana/rpc';
import { walkCreations } from '@/lib/solana/walker';
import type { ParsedTx } from '@/lib/solana/creations';

const dir = 'test/fixtures/tx';
const load = (prefix: string): ParsedTx => JSON.parse(readFileSync(`${dir}/${readdirSync(dir).find((f) => f.startsWith(prefix))}`, 'utf8')).tx;
const CREATE = load('create-pump-fun-4MuhJLMs');
const CREATOR = 'De7ZaDfEmFtWk8gjVivLeNmR9r7HgaqxiP8hfYwBWF8q';
const ORIGINAL_MINT = '9DwSUSVJ6DLgqMnLV3XPb1A2STcwKisSVqUtA1Aspump';
const TRADE = load('other-pump-trade-');

/** A history of `times.length` transactions; those flagged as creations are copies of a real create with a fresh mint. */
function history(times: number[], isCreate: boolean[]): ParsedTx[] {
  const CREATE_JSON = JSON.stringify(CREATE);
  return times.map((t, i) => {
    // Swap the mint everywhere it appears, as a different real creation would have it.
    const tx: ParsedTx = isCreate[i] ? JSON.parse(CREATE_JSON.split(ORIGINAL_MINT).join(`Mint${i}`)) : structuredClone(TRADE);
    tx.blockTime = t;
    tx.transaction.signatures = [`sig${i}`];
    return tx;
  });
}

/** Fake Helius getTransactionsForAddress: blockTime gte/lt, sortOrder, limit, paginationToken (an offset). */
function fakeRpc(txs: ParsedTx[]) {
  let calls = 0;
  const rpc: Rpc = {
    async call<T>(method: string, params: unknown[]): Promise<T> {
      calls++;
      if (method !== 'getTransactionsForAddress') throw new Error(method);
      const o = params[1] as { limit: number; sortOrder?: 'asc' | 'desc'; paginationToken?: string; transactionDetails?: string; filters?: { blockTime?: { gte?: number; lt?: number } } };
      const bt = o.filters?.blockTime;
      let rows = txs.filter((t) => (bt?.gte === undefined || t.blockTime! >= bt.gte) && (bt?.lt === undefined || t.blockTime! < bt.lt));
      rows = [...rows].sort((a, b) => (o.sortOrder === 'asc' ? 1 : -1) * (a.blockTime! - b.blockTime!) || a.transaction.signatures[0].localeCompare(b.transaction.signatures[0]));
      const from = Number(o.paginationToken ?? 0);
      const page = rows.slice(from, from + o.limit);
      const next = from + o.limit < rows.length ? String(from + o.limit) : null;
      const data = o.transactionDetails === 'full' ? page : page.map((t) => ({ signature: t.transaction.signatures[0], blockTime: t.blockTime }));
      return { data, paginationToken: next } as T;
    },
  };
  return { rpc, calls: () => calls };
}

const arbHistory = fc
  .array(fc.tuple(fc.integer({ min: 1_700_000_000, max: 1_700_100_000 }), fc.boolean()), { maxLength: 120 })
  .map((rows) => ({ times: rows.map((r) => r[0]), creates: rows.map((r) => r[1]) }));

describe('walkCreations', () => {
  it('reads every transaction exactly once and finds every creation, for any history, slicing and page size', async () => {
    await fc.assert(
      fc.asyncProperty(arbHistory, fc.integer({ min: 1, max: 9 }), fc.integer({ min: 1, max: 50 }), async ({ times, creates }, slices, pageSize) => {
        const txs = history(times, creates);
        const r = await walkCreations(fakeRpc(txs).rpc, CREATOR, { slices, pageSize });
        expect(r.transactions).toBe(txs.length);
        expect(r.complete).toBe(true);
        expect(new Set(r.creations.map((c) => c.mint))).toEqual(new Set(creates.flatMap((c, i) => (c ? [`Mint${i}`] : []))));
        if (txs.length) {
          expect(r.oldest).toBe(Math.min(...times));
          expect(r.newest).toBe(Math.max(...times));
          expect(r.readSince).toBe(r.oldest);
        }
      }),
      { numRuns: 150 },
    );
  });

  it('when capped, says so, and every transaction since readSince was read', async () => {
    await fc.assert(
      fc.asyncProperty(arbHistory, fc.integer({ min: 1, max: 6 }), fc.integer({ min: 1, max: 20 }), fc.integer({ min: 1, max: 60 }), async ({ times, creates }, slices, pageSize, max) => {
        const txs = history(times, creates);
        const seen: string[] = [];
        const { rpc } = fakeRpc(txs);
        const spy: Rpc = {
          async call<T>(m: string, p: unknown[]) {
            const r = await rpc.call<{ data: ParsedTx[] }>(m, p);
            if ((p[1] as { transactionDetails?: string }).transactionDetails === 'full') seen.push(...r.data.map((t) => t.transaction.signatures[0]));
            return r as T;
          },
        };
        const r = await walkCreations(spy, CREATOR, { slices, pageSize, maxTransactions: max });
        // "complete" is true exactly when every transaction was read.
        expect(r.complete).toBe(new Set(seen).size === txs.length);
        // The cap is checked between pages, so a walk overshoots by at most one page per slice.
        expect(r.transactions).toBeLessThanOrEqual(Math.max(max, txs.length > max ? max + slices * pageSize : txs.length));
        if (r.readSince !== null) {
          const mustHave = txs.filter((t) => t.blockTime! >= r.readSince!).map((t) => t.transaction.signatures[0]);
          for (const s of mustHave) expect(seen).toContain(s);
        }
        // Creations reported are real ones from this history.
        for (const c of r.creations) expect(c.mint).toMatch(/^Mint\d+$/);
      }),
      { numRuns: 150 },
    );
  });

  it('ignores tokens other wallets created', async () => {
    const txs = history([1_700_000_000, 1_700_000_100], [true, true]);
    const r = await walkCreations(fakeRpc(txs).rpc, 'SomeoneElse1111111111111111111111111111111');
    expect(r.creations).toEqual([]);
    expect(r.transactions).toBe(2);
  });

  it('handles a wallet with no history', async () => {
    const r = await walkCreations(fakeRpc([]).rpc, CREATOR);
    expect(r).toMatchObject({ creations: [], transactions: 0, complete: true, oldest: null, newest: null });
  });

  it('lists creations newest first', async () => {
    const txs = history([1_700_000_300, 1_700_000_100, 1_700_000_200], [true, true, true]);
    const r = await walkCreations(fakeRpc(txs).rpc, CREATOR, { slices: 2, pageSize: 1 });
    expect(r.creations.map((c) => c.blockTime)).toEqual([1_700_000_300, 1_700_000_200, 1_700_000_100]);
  });
});
