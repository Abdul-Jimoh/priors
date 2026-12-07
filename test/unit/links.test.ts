import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { FUNDING_WINDOWS_SECONDS, MIN_FUNDING_SOL, firstFunding, solInto, type CgTransfer, type Funding, type FundingDeps } from '@/lib/links/funding';
import { HUB_RULES, judgeHub, solRecipients } from '@/lib/links/hub';
import type { ParsedTx } from '@/lib/solana/creations';

// Real data recorded 2026-12-06 by scripts/record-links.ts (Helius + CoinGecko), trimmed to system instructions.
const load = <T>(dir: string, prefix: string): T => {
  const f = readdirSync(`test/fixtures/links/${dir}`).find((x) => x.startsWith(prefix))!;
  return JSON.parse(readFileSync(`test/fixtures/links/${dir}/${f}`, 'utf8')) as T;
};
type FundingFixture = {
  wallet: string;
  recordedAt: number;
  oldestTxs: ParsedTx[];
  incoming: { from: number; to: number; transfers: CgTransfer[] }[];
  result: Funding | null;
};
type HubFixture = { wallet: string; times: number[]; txs: ParsedTx[] };

/** Replays the recorded answers; an unrecorded CoinGecko window fails the test. */
function replay(j: FundingFixture): FundingDeps & { asked: [number, number][] } {
  const asked: [number, number][] = [];
  return {
    asked,
    oldestTxs: async () => j.oldestTxs,
    incomingSol: async (_w, from, to) => {
      asked.push([from, to]);
      const c = j.incoming.find((x) => x.from === from && x.to === to);
      if (!c) throw new Error(`window ${from}-${to} was not recorded`);
      return { transfers: c.transfers, source: null };
    },
    now: () => j.recordedAt,
  };
}

describe('first funding of real wallets', () => {
  it('CoinGecko and the chain name the same funder and transaction', async () => {
    const j = load<FundingFixture>('funding', 'both-');
    const r = await firstFunding(replay(j), j.wallet);
    expect(r.funding).toEqual(j.result);
    expect(r.funding?.from).toBe('8QCVZ7KL65pBhUxbvfwbyyg4ronxNAEXbDrGLYLrRNn5');
    expect(r.funding?.foundBy).toEqual(['coingecko', 'chain']);
  });

  it('a wallet that receives a lot: the first narrow window still finds the first funding', async () => {
    // HMbw… got 300+ incoming transfers in its first day; CoinGecko lists newest first, so a day-wide window
    // missed the 265.59 SOL that opened it. The one-hour window finds it.
    const j = load<FundingFixture>('funding', 'busy-');
    const d = replay(j);
    const r = await firstFunding(d, j.wallet);
    expect(r.funding).toMatchObject({ from: 'PJk9QWAPstRtYXm6uu1eLC2knX4gzX6KBsfNkRD2JPz', foundBy: ['coingecko', 'chain'] });
    expect(r.funding!.sol).toBeCloseTo(265.585993417, 6);
    expect(d.asked).toHaveLength(1);
    expect(d.asked[0][1] - d.asked[0][0]).toBe(FUNDING_WINDOWS_SECONDS[0] + 60);
  });

  it('when the first funding is past the oldest transactions read on chain, CoinGecko finds it in a wider window', async () => {
    const j = load<FundingFixture>('funding', 'cgonly-');
    const d = replay(j);
    const r = await firstFunding(d, j.wallet);
    expect(r.funding).toMatchObject({ from: 'Cc3bpPzUvgAzdW9Nv7dUQ8cpap8Xa7ujJgLdpqGrTCu6', foundBy: ['coingecko'] });
    expect(d.asked).toHaveLength(2);
  });

  it('never asks CoinGecko about the future', async () => {
    const j = load<FundingFixture>('funding', 'both-');
    const first = j.oldestTxs[0].blockTime!;
    const asked: number[] = [];
    await firstFunding(
      { oldestTxs: async () => j.oldestTxs, incomingSol: async (_w, _f, to) => (asked.push(to), { transfers: [], source: null }), now: () => first + 1800 },
      j.wallet,
    );
    expect(asked.length).toBeGreaterThan(0);
    for (const to of asked) expect(to).toBeLessThanOrEqual(first + 1800 - 60);
  });
});

describe('the earlier of the two sources wins', () => {
  const W = 'Wa11et1111111111111111111111111111111111111';
  const tx = (sig: string, at: number, from: string, sol: number): ParsedTx => ({
    blockTime: at,
    meta: { err: null, innerInstructions: [] },
    transaction: {
      signatures: [sig],
      message: { accountKeys: [], instructions: [{ programId: '11111111111111111111111111111111', program: 'system', parsed: { type: 'transfer', info: { source: from, destination: W, lamports: sol * 1e9 } } }] },
    },
  });
  it('dust is not funding: tiny amounts sprayed at many wallets say nothing about who owns one', async () => {
    const base = 1_760_000_000;
    const d: FundingDeps = {
      oldestTxs: async () => [tx('dust', base, 'DustSender', 0.002044188), tx('real', base + 60, 'RealFunder', 0.5)],
      incomingSol: async () => ({ transfers: [{ from: 'DustSender', tx: 'dust', at: base, sol: 0.002044188 }], source: null }),
      now: () => base + 10 * 86_400,
    };
    const r = await firstFunding(d, W);
    expect(r.funding).toMatchObject({ from: 'RealFunder', tx: 'real', foundBy: ['chain'] });
    expect(MIN_FUNDING_SOL).toBe(0.01);
  });

  it('dust and real funding in one transaction: the real funding counts', async () => {
    const base = 1_760_000_000;
    const both = tx('mixed', base, 'DustSender', 0.002);
    both.transaction.message.instructions.push({ programId: '11111111111111111111111111111111', parsed: { type: 'transfer', info: { source: 'RealFunder', destination: W, lamports: 0.5e9 } } });
    const d: FundingDeps = { oldestTxs: async () => [both], incomingSol: async () => ({ transfers: [], source: null }), now: () => base + 10 * 86_400 };
    expect((await firstFunding(d, W)).funding).toMatchObject({ from: 'RealFunder', tx: 'mixed', sol: 0.5 });
  });

  it('for any times', async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 0, max: 5000 }), fc.integer({ min: 0, max: 5000 }), fc.boolean(), fc.boolean(), async (tc, tg, hasChain, hasCg) => {
        const base = 1_760_000_000;
        const d: FundingDeps = {
          oldestTxs: async () => (hasChain ? [tx('chain-sig', base + tc, 'ChainFunder', 1)] : [tx('noop', base, W, 0)]),
          incomingSol: async () => ({ transfers: hasCg ? [{ from: 'CgFunder', tx: 'cg-sig', at: base + tg, sol: 2 }] : [], source: null }),
          now: () => base + 10 * 86_400,
        };
        const r = await firstFunding(d, W);
        if (!hasChain && !hasCg) {
          expect(r.funding).toBeNull();
          return;
        }
        if (hasChain && hasCg) expect(r.funding!.from).toBe(tg < tc ? 'CgFunder' : 'ChainFunder');
        else expect(r.funding!.from).toBe(hasChain ? 'ChainFunder' : 'CgFunder');
      }),
      { numRuns: 200 },
    );
  });
});

describe('solInto', () => {
  it('reads transfers and account creations, top-level and inner, and ignores failed transactions and self-transfers', () => {
    const j = load<FundingFixture>('funding', 'both-');
    const funded = j.oldestTxs.find((t) => solInto(t, j.wallet));
    expect(funded).toBeTruthy();
    expect(solInto({ ...funded!, meta: { ...funded!.meta!, err: { InstructionError: [0, 'x'] } } }, j.wallet)).toBeNull();
    const inner: ParsedTx = {
      blockTime: 1,
      meta: { err: null, innerInstructions: [{ instructions: [{ programId: '11111111111111111111111111111111', parsed: { type: 'createAccount', info: { source: 'Payer', newAccount: 'New', lamports: 5e8 } } }] }] },
      transaction: { signatures: ['s'], message: { accountKeys: [], instructions: [] } },
    };
    expect(solInto(inner, 'New')).toEqual({ from: 'Payer', sol: 0.5 });
    expect(solInto(inner, 'Payer')).toBeNull();
  });
});

describe('hubs, on real wallets', () => {
  it('a wallet with 1,000 transactions in a few hours is a hub', () => {
    const j = load<HubFixture>('hub', 'busy-');
    const p = judgeHub(j.wallet, j.times, j.txs);
    expect(p.signatures).toBe(HUB_RULES.signatures);
    expect(p.spanSeconds).toBeLessThan(HUB_RULES.busySpanSeconds);
    expect(p.hub).toBe(true);
    expect(p.reason).toMatch(/^It made 1,000 transactions in \d+ (hours?|minutes?), which is how exchanges/);
  });

  it('a wallet that paid SOL to hundreds of wallets is a hub', () => {
    const j = load<HubFixture>('hub', 'payout-');
    const p = judgeHub(j.wallet, j.times, j.txs);
    expect(p.signatures).toBeLessThan(HUB_RULES.signatures);
    expect(p.recipients).toBeGreaterThanOrEqual(HUB_RULES.payoutRecipients);
    expect(p.hub).toBe(true);
    expect(p.reason).toMatch(/paid SOL to \d+ different wallets/);
  });

  it('a quiet wallet is not a hub', () => {
    const j = load<HubFixture>('hub', 'quiet-');
    const p = judgeHub(j.wallet, j.times, j.txs);
    expect(p).toMatchObject({ hub: false, reason: null });
    expect(p.recipients).toBeLessThan(HUB_RULES.payoutRecipients);
  });

  it('counts only SOL the wallet itself sent', () => {
    const j = load<HubFixture>('hub', 'payout-');
    expect(solRecipients(j.txs, 'SomeoneElse1111111111111111111111111111111').size).toBe(0);
  });
});
