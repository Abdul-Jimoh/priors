import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { Rpc } from '@/lib/solana/rpc';
import { CREATOR, fakeHelius, history } from '../helpers/fake-helius';
import { walkCreations } from '@/lib/solana/walker';
import type { ParsedTx } from '@/lib/solana/creations';

const fakeRpc = fakeHelius;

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
        if (!r.complete) {
          // A capped walk reports one unbroken stretch: its count, launches and start all describe [readSince, newest].
          const inside = txs.filter((t) => r.readSince !== null && t.blockTime! >= r.readSince);
          expect(r.transactions).toBe(inside.length);
          expect(r.oldest).toBe(r.readSince);
          const want = new Set(inside.flatMap((t) => { const i = txs.indexOf(t); return creates[i] ? [`Mint${i}`] : []; }));
          expect(new Set(r.creations.map((c) => c.mint))).toEqual(want);
        }
      }),
      { numRuns: 150 },
    );
  });

  it("does not credit tokens other wallets created, but keeps them as launches it was part of", async () => {
    const txs = history([1_700_000_000, 1_700_000_100], [true, true]);
    const r = await walkCreations(fakeRpc(txs).rpc, 'SomeoneElse1111111111111111111111111111111');
    expect(r.creations).toEqual([]);
    expect(r.transactions).toBe(2);
    expect(r.alongside.map((c) => [c.mint, c.creator])).toEqual([
      ['Mint1', CREATOR],
      ['Mint0', CREATOR],
    ]);
  });

  it("the creator's own launches are not also listed as launches alongside", async () => {
    const r = await walkCreations(fakeRpc(history([1_700_000_000], [true])).rpc, CREATOR);
    expect(r.creations).toHaveLength(1);
    expect(r.alongside).toEqual([]);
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

  it('under a cap, a second that was only partly read is not counted as covered (crowded seconds)', async () => {
    // Times packed into a few seconds so many transactions share one.
    const crowded = fc
      .array(fc.tuple(fc.integer({ min: 0, max: 6 }), fc.boolean()), { minLength: 1, maxLength: 40 })
      .map((rows) => ({ times: rows.map((r) => 1_700_000_000 + r[0]), creates: rows.map((r) => r[1]) }));
    await fc.assert(
      fc.asyncProperty(crowded, fc.integer({ min: 1, max: 4 }), fc.integer({ min: 1, max: 5 }), fc.integer({ min: 1, max: 20 }), async ({ times, creates }, slices, pageSize, max) => {
        const txs = history(times, creates);
        const seen: string[] = [];
        const { rpc } = fakeHelius(txs);
        const spy: Rpc = {
          async call<T>(m: string, p: unknown[]) {
            const r = await rpc.call<{ data: { transaction: { signatures: string[] } }[] }>(m, p);
            if ((p[1] as { transactionDetails?: string }).transactionDetails === 'full') seen.push(...r.data.map((t) => t.transaction.signatures[0]));
            return r as T;
          },
        };
        const r = await walkCreations(spy, CREATOR, { slices, pageSize, maxTransactions: max });
        if (r.readSince !== null)
          for (const t of txs.filter((x) => x.blockTime! >= r.readSince!)) expect(seen).toContain(t.transaction.signatures[0]);
      }),
      { numRuns: 300 },
    );
  });

  it('a capped walk of a busy wallet reads its latest transactions end to end, not four separate chunks', async () => {
    // 4,000 transactions one second apart, a launch every 10th; cap 1,000, as in an outside review of the walk.
    const times = Array.from({ length: 4000 }, (_, i) => 1_700_000_000 + i);
    const creates = times.map((_, i) => i % 10 === 0);
    const txs = history(times, creates);
    const r = await walkCreations(fakeRpc(txs).rpc, CREATOR, { slices: 4, pageSize: 100, maxTransactions: 1000 });
    expect(r.complete).toBe(false);
    // Every transaction from readSince to the newest, and nothing older, is what the record describes.
    expect(r.transactions).toBe(1_700_003_999 - r.readSince! + 1);
    // Half the budget is spread over the slices, the rest goes to the newest: more than half the cap is unbroken.
    expect(r.transactions).toBeGreaterThan(500);
    expect(r.oldest).toBe(r.readSince);
    expect(Math.min(...r.creations.map((c) => c.blockTime!))).toBeGreaterThanOrEqual(r.readSince!);
    expect(r.creations).toHaveLength(times.filter((t, i) => creates[i] && t >= r.readSince!).length);
  });
});
