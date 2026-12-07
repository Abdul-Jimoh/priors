import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { createClient } from '@libsql/client';
import { SqlCache } from '@/lib/cache';
import { creationHistory, FRESH_MS } from '@/lib/solana/history';
import { walkCreations } from '@/lib/solana/walker';
import { CREATOR, fakeHelius, history } from '../helpers/fake-helius';

const T0 = 1_700_000_000;
const batch = fc.array(fc.tuple(fc.integer({ min: 0, max: 500 }), fc.boolean()), { maxLength: 40 });

describe('creationHistory', () => {
  it('a top-up after new activity equals a fresh full walk, even when new transactions share the last second', async () => {
    await fc.assert(
      fc.asyncProperty(batch, batch, fc.boolean(), fc.integer({ min: 1, max: 5 }), fc.integer({ min: 1, max: 30 }), async (a, b, sameSecond, slices, pageSize) => {
        const first = history(a.map(([d]) => T0 + d), a.map(([, c]) => c));
        const newest = first.length ? Math.max(...first.map((t) => t.blockTime!)) : T0;
        // New activity: after the last walk, optionally starting in the very second the last walk ended on.
        const second = history(b.map(([d], i) => (sameSecond && i === 0 ? newest : newest + 1 + d)), b.map(([, c]) => c), 1_000);
        const txs = [...first];
        const helius = fakeHelius(txs);
        let t = 0;
        const cache = new SqlCache(createClient({ url: ':memory:' }), () => t);
        const opts = { slices, pageSize, now: () => t };

        await creationHistory(helius.rpc, cache, CREATOR, opts);
        txs.push(...second);
        t += FRESH_MS + 1;
        const before = helius.fullTxsServed();
        const topped = await creationHistory(helius.rpc, cache, CREATOR, opts);
        const fresh = await walkCreations(fakeHelius(txs).rpc, CREATOR, { slices, pageSize });

        expect(topped.cached).toBe(false);
        expect(topped.transactions).toBe(fresh.transactions);
        expect(new Set(topped.creations.map((c) => c.mint))).toEqual(new Set(fresh.creations.map((c) => c.mint)));
        expect(topped.complete).toBe(true);
        expect(topped.newest).toBe(fresh.newest);
        // The top-up read only the new transactions (plus the last second's), not the whole history again.
        if (first.length) expect(helius.fullTxsServed() - before).toBeLessThanOrEqual(second.length + first.filter((x) => x.blockTime === newest).length);
      }),
      { numRuns: 120 },
    );
    // Over a hundred walks with real fixture pages: about a second alone, several when the whole suite runs at once.
  }, 30_000);

  it("a top-up keeps other wallets' launches the wallet took part in, like a fresh walk", async () => {
    const OTHER = 'SomeoneElse1111111111111111111111111111111';
    const txs = history([T0, T0 + 10], [true, false]);
    let t = 0;
    const cache = new SqlCache(createClient({ url: ':memory:' }), () => t);
    const helius = fakeHelius(txs);
    await creationHistory(helius.rpc, cache, OTHER, { now: () => t });
    txs.push(...history([T0 + 20], [true], 100));
    t += FRESH_MS + 1;
    const topped = await creationHistory(helius.rpc, cache, OTHER, { now: () => t });
    const fresh = await walkCreations(fakeHelius(txs).rpc, OTHER);
    expect(topped.alongside.map((c) => c.mint)).toEqual(fresh.alongside.map((c) => c.mint));
    expect(topped.alongside).toHaveLength(2);
  });

  it('answers from storage while fresh, without touching the chain', async () => {
    const helius = fakeHelius(history([T0, T0 + 5], [true, false]));
    let t = 0;
    const cache = new SqlCache(createClient({ url: ':memory:' }), () => t);
    const a = await creationHistory(helius.rpc, cache, CREATOR, { now: () => t });
    const calls = helius.calls();
    t += FRESH_MS - 1;
    const b = await creationHistory(helius.rpc, cache, CREATOR, { now: () => t });
    expect(helius.calls()).toBe(calls);
    expect(b.cached).toBe(true);
    expect(b.creations).toEqual(a.creations);
  });

  it('re-reads a capped walk in full instead of topping it up', async () => {
    const txs = history(Array.from({ length: 30 }, (_, i) => T0 + i), Array.from({ length: 30 }, (_, i) => i % 3 === 0));
    const helius = fakeHelius(txs);
    let t = 0;
    const cache = new SqlCache(createClient({ url: ':memory:' }), () => t);
    const capped = await creationHistory(helius.rpc, cache, CREATOR, { maxTransactions: 10, pageSize: 5, slices: 1, now: () => t });
    expect(capped.complete).toBe(false);
    t += FRESH_MS + 1;
    const full = await creationHistory(helius.rpc, cache, CREATOR, { pageSize: 5, slices: 1, now: () => t });
    expect(full.complete).toBe(true);
    expect(full.creations).toHaveLength(10);
  });

  it('several top-ups in a row that all land in the same last second still match a fresh walk', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(fc.integer({ min: 1, max: 4 }), { minLength: 2, maxLength: 5 }), fc.integer({ min: 1, max: 3 }), async (bursts, pageSize) => {
        const last = T0 + 100;
        const txs = history([T0, last], [true, false]);
        const helius = fakeHelius(txs);
        let t = 0;
        const cache = new SqlCache(createClient({ url: ':memory:' }), () => t);
        await creationHistory(helius.rpc, cache, CREATOR, { pageSize, now: () => t });
        let id = 10_000;
        let topped;
        for (const n of bursts) {
          txs.push(...history(Array(n).fill(last), Array(n).fill(true), id));
          id += n;
          t += FRESH_MS + 1;
          topped = await creationHistory(helius.rpc, cache, CREATOR, { pageSize, now: () => t });
        }
        const fresh = await walkCreations(fakeHelius(txs).rpc, CREATOR, { pageSize });
        expect(topped!.transactions).toBe(fresh.transactions);
        expect(new Set(topped!.creations.map((c) => c.mint))).toEqual(new Set(fresh.creations.map((c) => c.mint)));
      }),
      { numRuns: 100 },
    );
  }, 30_000);
});
