import { describe, expect, it } from 'vitest';
import { check, type Progress } from '@/lib/check';
import { InvalidAddressError } from '@/lib/solana/address';
import type { Source } from '@/lib/coingecko';
import { MARKETS, replayCheckDeps as deps, RUN, TOKEN } from '../support/check-replay';

describe('check', () => {
  it("a token: finds who launched it, reads that wallet's history once, and builds its record and links", async () => {
    const d = deps();
    const events: Progress[] = [];
    const r = await check(d, TOKEN.mint, (p) => events.push(p));
    expect(r.kind).toBe('token');
    expect(r.wallet).toBe('AqqyVxcy26YKrgi8xNzytxJ5ritCyVgpgpDgyD2A16Pg');
    expect(r.deployer?.agrees).toBe(true);
    expect(r.record!.token?.mint).toBe(TOKEN.mint);
    expect(d.historyReads).toEqual([r.wallet]);
    // The history step ends with its final counts, also when the history came from the store.
    expect(events.filter((e) => e.stage === 'history').at(-1)).toMatchObject({ transactions: r.record!.scan.transactions, launches: r.record!.launches.length });
    expect(r.record!.created).toBeGreaterThan(100);
    // Its funder is a hub, so the trail stops there; nothing else ties it to anyone (see cluster.test).
    expect(r.cluster!.stops.map((x) => x.wallet)).toEqual(['FHpcNSe6tb2n15bAdq4BkeYWGyZKFD7yLYrH92ng7wCT']);
    expect(r.rpcHost).toBe('mainnet.helius-rpc.com');

    // Every call is listed once, at the top: the record and links do not carry their own copies.
    expect(r.record).not.toHaveProperty('sources');
    expect(r.cluster).not.toHaveProperty('sources');
    const endpoints = r.sources.map((s) => s.endpoint);
    expect(endpoints.length).toBeGreaterThan(0);
    expect(new Set(endpoints).size).toBe(endpoints.length);

    // Progress runs through the stages in order and ends with done; fates count up to their total.
    const stages = events.map((e) => e.stage).filter((s, i, a) => s !== a[i - 1]);
    expect(stages).toEqual(['deployer', 'history', 'fates', 'links', 'done']);
    const fates = events.filter((e): e is Extract<Progress, { stage: 'fates' }> => e.stage === 'fates');
    expect(fates.at(-1)!.judged).toBe(fates[0].of);
    expect(fates[0].of).toBeGreaterThan(0);
  });

  it("a wallet: its own record and links, with no deployer lookup result", async () => {
    const d = deps();
    const r = await check(d, RUN.wallet);
    expect(r.kind).toBe('wallet');
    expect(r.deployer).toBeNull();
    expect(r.record!.token).toBeNull();
    expect(r.wallet).toBe(RUN.wallet);
    expect(d.historyReads).toEqual([RUN.wallet]);
    expect(r.cluster).not.toBeNull();
  });

  it('lists an endpoint called at two stages once, at its first call', async () => {
    const d = deps();
    const first: Source = { provider: 'coingecko', endpoint: '/onchain/networks/solana/tokens/multi/x', fetchedAt: 'first', cached: false };
    const again: Source = { ...first, fetchedAt: 'again', cached: true };
    d.deployer.cgDeveloper = async (a) => ({ developer: a === TOKEN.mint ? TOKEN.cgDeveloper : null, source: first });
    d.listed = async (mints) => ({ listed: new Set(mints.filter((m) => MARKETS.has(m))), sources: [again] });
    const r = await check(d, TOKEN.mint);
    expect(r.sources.filter((s) => s.endpoint === first.endpoint)).toEqual([first]);
  });

  it('refuses something that is not a Solana address before doing any work', async () => {
    const d = deps();
    await expect(check(d, '0x52908400098527886E0F7030069857D2E4169EE7')).rejects.toBeInstanceOf(InvalidAddressError);
    expect(d.historyReads).toEqual([]);
  });
});
