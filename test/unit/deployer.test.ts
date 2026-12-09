import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { resolveDeployer, type DeployerDeps } from '@/lib/deployer';
import type { ParsedTx } from '@/lib/solana/creations';

// Real data recorded 2026-12-06 by scripts/record-deployer.ts: each token's first transactions (Helius) and
// CoinGecko's developer_address.
type Fixture = { mint: string; firstTxs: ParsedTx[]; cgDeveloper: string | null };
const load = (prefix: string): Fixture => {
  const f = readdirSync('test/fixtures/deployer').find((x) => x.startsWith(prefix))!;
  return JSON.parse(readFileSync(`test/fixtures/deployer/${f}`, 'utf8'));
};
const deps = (j: Fixture, over: Partial<{ firstTxs: ParsedTx[]; cgDeveloper: string | null }> = {}): DeployerDeps => ({
  firstTxs: async () => over.firstTxs ?? j.firstTxs,
  cgDeveloper: async () => ({ developer: 'cgDeveloper' in over ? over.cgDeveloper! : j.cgDeveloper, source: null }),
});

describe('who launched a token', () => {
  it('the on-chain creator, confirmed by CoinGecko', async () => {
    const j = load('agrees-');
    const d = await resolveDeployer(deps(j), j.mint);
    expect(d.wallet).toBe('AqqyVxcy26YKrgi8xNzytxJ5ritCyVgpgpDgyD2A16Pg');
    expect(d.launch).toMatchObject({ mint: j.mint, launchpad: 'pump.fun' });
    expect(d.agrees).toBe(true);
    expect(d.note).toBeNull();
    expect(d.profile).toBeNull();
  });

  it("passes on CoinGecko's profile of the token for the page to show", async () => {
    const j = load('agrees-');
    const profile = { name: 'N', symbol: 'S', imageUrl: null, description: null, websites: [], twitter: null, telegram: null, holders: 10, mintAuthority: null, freezeAuthority: null, developerHoldingPct: null };
    const d = await resolveDeployer({ ...deps(j), cgDeveloper: async () => ({ developer: j.cgDeveloper, source: null, profile }) }, j.mint);
    expect(d.profile).toEqual(profile);
  });

  it("GOAT (Goatseus Maximus, recorded 2026-12-08): created by EZX7c1hA…, as CoinGecko also lists", async () => {
    const j = load('goat-') as Fixture & { cgName: string; cgSymbol: string };
    expect([j.cgName, j.cgSymbol]).toEqual(['Goatseus Maximus', 'GOAT']);
    const d = await resolveDeployer(deps(j), j.mint);
    expect(d.wallet).toBe('EZX7c1hARBCiVTY62EJLEPwVsUaZWhmvKkuW3nxexidY');
    expect(d.agrees).toBe(true);
  });

  it('follows the chain when CoinGecko names a different developer, and says so', async () => {
    const j = load('differs-');
    const d = await resolveDeployer(deps(j), j.mint);
    expect(d.wallet).toBe('CmG77oUckdgjXwTXEanL24FXwcgU1YYzVhAaRc2BQMjc');
    expect(d.cgDeveloper).toBe(j.cgDeveloper);
    expect(d.agrees).toBe(false);
    expect(d.note).toMatch(/^CoinGecko lists 8awQ…\w{4} as the developer, but the token was created by CmG7…QMjc on chain\./);
    // CoinGecko's address appears nowhere in the creation transaction.
    expect(JSON.stringify(j.firstTxs)).not.toContain(j.cgDeveloper);
  });

  it('follows the wallet that signed the launch when the named creator did not sign it, and says so', async () => {
    // A real pump.fun create_v2 (test/fixtures/tx) that names a creator who neither signed nor paid for it.
    const dir = 'test/fixtures/tx';
    const tx = JSON.parse(readFileSync(`${dir}/${readdirSync(dir).find((f) => f.startsWith('create-pump-fun-create-v2-other-creator-'))}`, 'utf8')).tx as ParsedTx;
    const mint = '6dbNUBfQMx4Wcb6iioUa2Kr7avUf8HDRpE6w8kpFBpfx';
    const d = await resolveDeployer({ firstTxs: async () => [tx], cgDeveloper: async () => ({ developer: null, source: null }) }, mint);
    expect(d.launch?.creator).toBe('HuAiV7DT7TDWvRekmi8YxMetbeyEpogzBu51SaWr1BjW');
    expect(d.wallet).toBe('ydmVZVRtJMEgM7toC41DzgpvVdeM7tejHhGqoPPD1g5');
    expect(d.note).toBe('The launch named HuAi…1BjW as its creator, but that wallet did not sign it; ydmV…D1g5 did, so this record follows ydmV…D1g5.');

    // CoinGecko naming the named creator is a disagreement with the wallet followed.
    const cg = await resolveDeployer({ firstTxs: async () => [tx], cgDeveloper: async () => ({ developer: 'HuAiV7DT7TDWvRekmi8YxMetbeyEpogzBu51SaWr1BjW', source: null }) }, mint);
    expect(cg.agrees).toBe(false);
    expect(cg.note).toMatch(/^CoinGecko lists HuAi…1BjW as the developer, but the token was launched by ydmV…D1g5 on chain\. This record follows the wallet that launched it\. The launch named/);
  });

  it("falls back to CoinGecko's developer when the creation is not found, and says so", async () => {
    const j = load('agrees-');
    const d = await resolveDeployer(deps(j, { firstTxs: [] }), j.mint);
    expect(d.wallet).toBe(j.cgDeveloper);
    expect(d.launch).toBeNull();
    expect(d.agrees).toBeNull();
    expect(d.note).toMatch(/creation was not found on chain/);
  });

  it('knows nobody when neither source does', async () => {
    const j = load('agrees-');
    const d = await resolveDeployer(deps(j, { firstTxs: [], cgDeveloper: null }), j.mint);
    expect(d).toMatchObject({ wallet: null, launch: null, agrees: null, note: null });
  });
});
