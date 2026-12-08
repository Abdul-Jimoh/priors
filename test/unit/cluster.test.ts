import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { clusterOf, coLaunchers, RELAY_MAX_SIGNATURES, SERVICE_PARTNERS, type Cluster, type ClusterDeps, type LaunchCount, type Payment } from '@/lib/links/cluster';
import type { Funding } from '@/lib/links/funding';
import type { HubProfile } from '@/lib/links/hub';
import type { Creation } from '@/lib/solana/creations';

// Real runs recorded 2026-12-08 by `npx tsx scripts/cluster.ts <wallet> --record <label>`: every answer the
// cluster was given (Helius + CoinGecko), replayed here, and the cluster's answer when recorded (`result`).
type Recorded = { wallet: string; recordedAt: number; likelyService: boolean; creations: Creation[]; alongside: Creation[]; calls: Record<string, unknown>; result: Cluster };
const load = (prefix: string): Recorded => {
  const f = readdirSync('test/fixtures/links/cluster').find((x) => x.startsWith(prefix))!;
  return JSON.parse(readFileSync(`test/fixtures/links/cluster/${f}`, 'utf8'));
};
function replay(j: Recorded): ClusterDeps {
  const get = (k: string) => {
    if (!(k in j.calls)) throw new Error(`not recorded: ${k}`);
    return j.calls[k];
  };
  return {
    funding: async (w) => get(`funding:${w}`) as Awaited<ReturnType<ClusterDeps['funding']>>,
    hub: async (w) => get(`hub:${w}`) as HubProfile,
    paid: async (w, from, to) => get(`paid:${w}:${from}:${to}`) as Awaited<ReturnType<ClusterDeps['paid']>>,
    launches: async (w) => get(`launches:${w}`) as LaunchCount,
    now: () => j.recordedAt,
  };
}

describe('clusters of real deployers', () => {
  it('stops at a hub funder, and does not link a wallet whose launches it only appears in', async () => {
    const j = load('hubfunded-');
    const c = await clusterOf(replay(j), j.wallet, j);
    expect(c).toEqual(j.result);
    expect(c.stops).toEqual([expect.objectContaining({ wallet: 'FHpcNSe6tb2n15bAdq4BkeYWGyZKFD7yLYrH92ng7wCT', kind: 'hub' })]);
    // ADXVTeBC… launched tokens in transactions that list this deployer, but the deployer neither signed nor paid
    // for any of them: that is no tie anyone can check, so it is not a link (it was before 2026-12-07).
    const adxv = 'ADXVTeBC6TJNwxMNF787nbuUnrPydprHwm4Fpet9di2g';
    expect(j.alongside.filter((a) => a.creator === adxv).every((a) => a.signer !== j.wallet && a.feePayer !== j.wallet)).toBe(true);
    expect(j.alongside.some((a) => a.creator === adxv)).toBe(true);
    expect(c.links).toEqual([]);
    expect(c.summary).toMatch(/The trail stops there\.$/);
  });

  it('follows a real funder, does not tie together the hundreds of wallets it paid, and does not link a launch platform', async () => {
    const j = load('platform-');
    const c = await clusterOf(replay(j), j.wallet, j);
    expect(c).toEqual(j.result);
    expect(c.links[0]).toMatchObject({ relation: 'funded-this-wallet', wallet: 'Dv34prGm2BT7Ph2n6qKLgzeLgjnii87RJJ7Db6ZQQvKM' });
    // Dv34… paid 250+ wallets in the two weeks around funding this one: a payout pattern, so none are checked.
    expect(c.payoutFunders).toEqual([{ wallet: 'Dv34prGm2BT7Ph2n6qKLgzeLgjnii87RJJ7Db6ZQQvKM', recipients: expect.any(Number), payments: expect.any(Number), atLeast: true }]);
    expect(c.payoutFunders[0].recipients).toBeGreaterThanOrEqual(100);
    expect(c.siblingsChecked).toBe(0);
    expect(c.links.some((l) => l.relation === 'funded-by-same-wallet')).toBe(false);
    // It signed and paid for launches naming EUZ4HKd6… as creator: a tie anyone can open.
    const together = c.links.find((l) => l.relation === 'launched-together')!;
    expect(together.wallet).toBe('EUZ4HKd6Ggu6hdxBqo9kgJTPW7mXdCs4wxAfKRv7rnq8');
    const tx = j.creations.find((x) => x.signature === together.evidence.tx)!;
    expect(tx).toMatchObject({ creator: together.wallet, signer: j.wallet, feePayer: j.wallet });
    // The BAGS platform only appears in its transactions; it is neither linked nor needed as a stop.
    expect([...c.links, ...c.stops].some((x) => x.wallet === 'BAGSB9TpGrZxQbEsrEznv5jXXdwyP6AXerN8aVRiAmcv')).toBe(false);
    expect(c.summary).toMatch(/^Its first SOL \(9\.80 SOL\) came from Dv34…QvKM\./);
  });
});

// Synthetic money trails over generated wallets.
const W = (n: number) => `W${String(n).padStart(43, '0')}`;
const ROOT = W(0);
const T = 1_760_000_000;

interface World {
  fundedBy: Record<string, string>; // wallet -> its funder
  sigs: Record<string, number>; // wallet -> transactions (hub profile)
  hubs: Set<string>;
  paid: Record<string, string[]>; // funder -> wallets it paid
  launched: Record<string, number>;
  partners: Record<string, number>;
}

function worldDeps(w: World): ClusterDeps & { launchReads: string[] } {
  const launchReads: string[] = [];
  return {
    launchReads,
    funding: async (x) => {
      const from = w.fundedBy[x];
      const funding: Funding | null = from ? { wallet: x, from, tx: `fund-${x}`, at: T, sol: 1, foundBy: ['chain'] } : null;
      return { funding, sources: [] };
    },
    hub: async (x) => ({ wallet: x, signatures: w.sigs[x] ?? 50, spanSeconds: 1e6, recipients: 1, hub: w.hubs.has(x), reason: w.hubs.has(x) ? 'It is busy.' : null }),
    paid: async (x) => ({ payments: (w.paid[x] ?? []).map((to, i): Payment => ({ to, tx: `pay-${x}-${to}`, at: T + i, sol: 0.5 })), sources: [] }),
    launches: async (x) => {
      launchReads.push(x);
      return { created: w.launched[x] ?? 0, complete: true, partners: w.partners[x] ?? 0 };
    },
    now: () => T + 30 * 86_400,
  };
}

const launch = (creator: string, signer: string, i: number, feePayer = signer): Creation => ({
  mint: `M${i}`, creator, signer, feePayer, launchpad: 'pump.fun', instruction: 'create_v2', signature: `launch-${i}`, blockTime: T,
});

describe('money trails', () => {
  it('follows a pass-through funder one more hop', async () => {
    const w: World = { fundedBy: { [ROOT]: W(1), [W(1)]: W(2) }, sigs: { [W(1)]: RELAY_MAX_SIGNATURES }, hubs: new Set(), paid: {}, launched: {}, partners: {} };
    const c = await clusterOf(worldDeps(w), ROOT, { creations: [], alongside: [] });
    expect(c.links.map((l) => [l.wallet, l.relation, l.via])).toEqual([
      [W(1), 'funded-this-wallet', null],
      [W(2), 'funded-its-funder', W(1)],
    ]);
    expect(c.summary).toMatch(/only passed money on/);
  });

  it('does not go past an ordinary funder', async () => {
    const w: World = { fundedBy: { [ROOT]: W(1), [W(1)]: W(2) }, sigs: { [W(1)]: RELAY_MAX_SIGNATURES + 1 }, hubs: new Set(), paid: {}, launched: {}, partners: {} };
    const c = await clusterOf(worldDeps(w), ROOT, { creations: [], alongside: [] });
    expect(c.links.map((l) => l.wallet)).toEqual([W(1)]);
  });

  it('stops at a hub: nothing past it is linked, and the wallets it paid are not checked', async () => {
    const w: World = { fundedBy: { [ROOT]: W(1) }, sigs: {}, hubs: new Set([W(1)]), paid: { [W(1)]: [W(5), W(6)] }, launched: { [W(5)]: 3 }, partners: {} };
    const d = worldDeps(w);
    const c = await clusterOf(d, ROOT, { creations: [], alongside: [] });
    expect(c.links).toEqual([]);
    expect(c.stops).toEqual([expect.objectContaining({ wallet: W(1), kind: 'hub', evidence: { tx: `fund-${ROOT}`, at: T, sol: 1 } })]);
    expect(d.launchReads).toEqual([]);
  });

  it('links only the wallets the funder paid that launched tokens, checking at most maxSiblings', async () => {
    const paid = Array.from({ length: 30 }, (_, i) => W(10 + i));
    const w: World = { fundedBy: { [ROOT]: W(1) }, sigs: {}, hubs: new Set(), paid: { [W(1)]: [ROOT, ...paid] }, launched: { [W(10)]: 4, [W(12)]: 1, [W(39)]: 9 }, partners: {} };
    const c = await clusterOf(worldDeps(w), ROOT, { creations: [], alongside: [] }, { maxSiblings: 20 });
    const siblings = c.links.filter((l) => l.relation === 'funded-by-same-wallet');
    // Payments nearest in time to the deployer's funding are checked first; W(39) is past the cap.
    expect(siblings.map((l) => [l.wallet, l.launches, l.via])).toEqual([
      [W(10), 4, W(1)],
      [W(12), 1, W(1)],
    ]);
    expect(c.siblingsChecked).toBe(20);
    expect(c.siblingsUnchecked).toBe(10);
    expect(c.summary).toMatch(/also sent SOL to 2 other wallets that launched 5 tokens between them/);
  });
});

describe('payout funders', () => {
  it("a funder that paid 100 or more wallets around then stays a link, but the wallets it paid are not checked", async () => {
    const paid = Array.from({ length: 100 }, (_, i) => W(100 + i));
    const w: World = { fundedBy: { [ROOT]: W(1) }, sigs: {}, hubs: new Set(), paid: { [W(1)]: paid }, launched: { [W(100)]: 5 }, partners: {} };
    const d = worldDeps(w);
    const c = await clusterOf(d, ROOT, { creations: [], alongside: [] });
    expect(c.links.map((l) => l.wallet)).toEqual([W(1)]);
    expect(c.payoutFunders).toEqual([{ wallet: W(1), recipients: 100, payments: 100, atLeast: false }]);
    expect(d.launchReads).toEqual([W(1)]);
    expect(c.summary).toMatch(/paid SOL to 100 wallets in the two weeks around then, like a payout service/);
  });

  it('a funder with more payments than one page holds is not checked either, even to few wallets', async () => {
    const w: World = { fundedBy: { [ROOT]: W(1) }, sigs: {}, hubs: new Set(), paid: { [W(1)]: [W(100), W(101)] }, launched: { [W(100)]: 5 }, partners: {} };
    const d = worldDeps(w);
    const c = await clusterOf({ ...d, paid: async (x, f, t) => ({ ...(await d.paid(x, f, t)), more: true }) }, ROOT, { creations: [], alongside: [] });
    expect(c.payoutFunders).toEqual([{ wallet: W(1), recipients: 2, payments: 2, atLeast: true }]);
    expect(c.links.map((l) => l.wallet)).toEqual([W(1)]);
    expect(c.summary).toMatch(/made more than 2 SOL payments in the two weeks around then/);
  });

  it('99 wallets is still a group worth checking', async () => {
    const paid = Array.from({ length: 99 }, (_, i) => W(100 + i));
    const w: World = { fundedBy: { [ROOT]: W(1) }, sigs: {}, hubs: new Set(), paid: { [W(1)]: paid }, launched: { [W(100)]: 5 }, partners: {} };
    const c = await clusterOf(worldDeps(w), ROOT, { creations: [], alongside: [] });
    expect(c.payoutFunders).toEqual([]);
    expect(c.links.map((l) => l.wallet)).toContain(W(100));
  });
});

describe('busy wallets reached other ways', () => {
  it('a hub the funder paid, or one that launched with the deployer, is a stop, not a link', async () => {
    const w: World = { fundedBy: { [ROOT]: W(1) }, sigs: {}, hubs: new Set([W(9), W(8)]), paid: { [W(1)]: [W(9), W(10)] }, launched: { [W(9)]: 3, [W(10)]: 2, [W(8)]: 1 }, partners: {} };
    const c = await clusterOf(worldDeps(w), ROOT, { creations: [launch(ROOT, W(8), 1, ROOT)], alongside: [] });
    expect(c.links.map((l) => [l.wallet, l.relation])).toEqual([
      [W(1), 'funded-this-wallet'],
      [W(10), 'funded-by-same-wallet'],
    ]);
    expect(c.stops.map((s) => [s.wallet, s.kind, s.onTrail])).toEqual([
      [W(9), 'hub', false],
      [W(8), 'hub', false],
    ]);
    expect(c.summary).toMatch(/2 wallets it was tied to are too busy to link people by/);
    expect(c.summary).not.toMatch(/The trail stops there/);
  });
});

describe('launched together', () => {
  it('a wallet that launches with many different wallets is a service: a stop, not a link', async () => {
    const w: World = { fundedBy: {}, sigs: {}, hubs: new Set(), paid: {}, launched: { [W(7)]: 2, [W(8)]: 400 }, partners: { [W(7)]: 1, [W(8)]: SERVICE_PARTNERS } };
    const c = await clusterOf(worldDeps(w), ROOT, { creations: [launch(ROOT, W(7), 1, ROOT)], alongside: [launch(W(8), W(8), 2, ROOT)] });
    expect(c.links.map((l) => l.wallet)).toEqual([W(7)]);
    expect(c.stops).toEqual([expect.objectContaining({ wallet: W(8), kind: 'launch-service', evidence: { tx: 'launch-2', at: T } })]);
  });

  it('only launches the deployer signed or paid for tie it to anyone: appearing in one, or being named in one, does not', async () => {
    const w: World = { fundedBy: {}, sigs: {}, hubs: new Set(), paid: {}, launched: {}, partners: {} };
    const walk = {
      creations: [launch(ROOT, W(5), 1), launch(W(6), ROOT, 2, W(7))],
      alongside: [launch(W(8), W(8), 3), launch(W(9), W(9), 4, ROOT)],
    };
    // Named by W(5) without signing: nothing. Signed W(6)'s launch, paid by W(7): both. Only listed in W(8)'s: nothing.
    // Paid for W(9)'s: W(9).
    expect([...coLaunchers(walk, ROOT).keys()].sort()).toEqual([W(6), W(7), W(9)]);
    const c = await clusterOf(worldDeps(w), ROOT, walk);
    expect(c.links.map((l) => l.wallet).sort()).toEqual([W(6), W(7), W(9)]);
  });

  it('a wallet that co-signed a launch with the deployer is tied to it, even if it is neither its signer nor its payer', () => {
    const c: Creation = { ...launch(W(3), W(3), 5), signers: [W(3), ROOT, W(4)] };
    expect([...coLaunchers({ creations: [], alongside: [c] }, ROOT).keys()].sort()).toEqual([W(3), W(4)]);
    // Without the deployer among the signers, nothing.
    expect(coLaunchers({ creations: [], alongside: [{ ...c, signers: [W(3), W(4)] }] }, ROOT).size).toBe(0);
  });

  it('a deployer that signs launches for many wallets is not tied to them', async () => {
    const w: World = { fundedBy: {}, sigs: {}, hubs: new Set(), paid: {}, launched: {}, partners: {} };
    const c = await clusterOf(worldDeps(w), ROOT, { creations: [launch(W(7), ROOT, 1)], alongside: [] }, { likelyService: true });
    expect(c.links).toEqual([]);
    expect(c.coLaunchersSkipped).toBe(true);
    expect(c.summary).toMatch(/not treated as linked/);
  });
});

describe('any cluster', () => {
  const world = fc
    .record({
      fundedBy: fc.dictionary(fc.integer({ min: 0, max: 12 }).map(W), fc.integer({ min: 0, max: 12 }).map(W)),
      relay: fc.subarray(Array.from({ length: 13 }, (_, i) => W(i))),
      hubs: fc.subarray(Array.from({ length: 13 }, (_, i) => W(i))),
      paid: fc.dictionary(fc.integer({ min: 0, max: 12 }).map(W), fc.array(fc.integer({ min: 0, max: 12 }).map(W), { maxLength: 8 })),
      launched: fc.dictionary(fc.integer({ min: 0, max: 12 }).map(W), fc.integer({ min: 0, max: 50 })),
      partners: fc.dictionary(fc.integer({ min: 0, max: 12 }).map(W), fc.integer({ min: 0, max: 10 })),
      together: fc.array(fc.tuple(fc.integer({ min: 0, max: 12 }).map(W), fc.integer({ min: 0, max: 12 }).map(W)), { maxLength: 6 }),
    })
    .map(({ relay, hubs, ...r }): World & { together: [string, string][] } => ({
      ...r,
      sigs: Object.fromEntries(relay.map((x) => [x, 1])),
      hubs: new Set(hubs),
    }));

  it('every link is one transaction away, never the deployer itself, never twice, and stated without blame', async () => {
    await fc.assert(
      fc.asyncProperty(world, fc.boolean(), async (w, likelyService) => {
        const creations = w.together.map(([a, b], i) => launch(i % 2 ? ROOT : a, i % 2 ? b : ROOT, i));
        const c = await clusterOf(worldDeps(w), ROOT, { creations, alongside: [] }, { likelyService, maxSiblings: 5 });
        const wallets = c.links.map((l) => l.wallet);
        expect(wallets).not.toContain(ROOT);
        expect(new Set(wallets).size).toBe(wallets.length);
        for (const l of c.links) expect(l.evidence.tx.length).toBeGreaterThan(0);
        for (const s of c.stops) expect(wallets).not.toContain(s.wallet);
        // Nothing is linked through a hub.
        for (const l of c.links) if (l.via) expect(w.hubs.has(l.via)).toBe(false);
        // Nor is any hub itself linked, however it was reached.
        for (const l of c.links) expect(w.hubs.has(l.wallet)).toBe(false);
        expect(c.siblingsChecked).toBeLessThanOrEqual(5);
        if (likelyService) expect(c.links.some((l) => l.relation === 'launched-together')).toBe(false);
        expect(c.summary).not.toMatch(/scam|rug|fraud|thief|criminal|steal|insider|sybil/i);
      }),
      { numRuns: 300 },
    );
  });
});
