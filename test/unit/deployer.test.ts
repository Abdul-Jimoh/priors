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
