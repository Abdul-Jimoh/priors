import { readFileSync, readdirSync } from 'node:fs';
import type { CheckDeps } from '@/lib/check';
import type { ClusterDeps, LaunchCount } from '@/lib/links/cluster';
import type { HubProfile } from '@/lib/links/hub';
import type { MarketHistory } from '@/lib/fates/market';
import type { Creation, ParsedTx } from '@/lib/solana/creations';
import type { History } from '@/lib/solana/history';

// All real recordings: the token 9vxvQnC4… and its deployer AqqyVx… (scripts/record-deployer.ts), that deployer's
// cluster run (scripts/cluster.ts --record) and market histories of its tokens (scripts/record-fates.ts).
const json = (path: string) => JSON.parse(readFileSync(path, 'utf8'));
const find = (dir: string, prefix: string) => `${dir}/${readdirSync(dir).find((f) => f.startsWith(prefix))}`;
export const TOKEN = json(find('test/fixtures/deployer', 'agrees-')) as { mint: string; firstTxs: ParsedTx[]; cgDeveloper: string };
export const RUN = json(find('test/fixtures/links/cluster', 'hubfunded-')) as { wallet: string; recordedAt: number; creations: Creation[]; alongside: Creation[]; calls: Record<string, unknown> };
export const MARKETS = new Map<string, MarketHistory>(
  readdirSync('test/fixtures/fates').map((f) => {
    const j = json(`test/fixtures/fates/${f}`);
    return [j.mint, j.history];
  }),
);

/** CheckDeps that replay the recordings; `historyReads` lists the wallets whose history was read. */
export function replayCheckDeps(): CheckDeps & { historyReads: string[] } {
  const historyReads: string[] = [];
  const call = <T>(k: string): T => {
    if (!(k in RUN.calls)) throw new Error(`not recorded: ${k}`);
    return RUN.calls[k] as T;
  };
  const cluster: ClusterDeps = {
    funding: async (w) => call(`funding:${w}`),
    hub: async (w) => call<HubProfile>(`hub:${w}`),
    paid: async (w, from, to) => call(`paid:${w}:${from}:${to}`),
    launches: async (w) => call<LaunchCount>(`launches:${w}`),
  };
  const history: History = {
    wallet: RUN.wallet, creations: RUN.creations, alongside: RUN.alongside, transactions: 3105, complete: true,
    readSince: null, oldest: null, newest: null, newestSignatures: [], updatedAt: 0, cached: false,
  };
  return {
    historyReads,
    deployer: {
      // A token's first transactions hold its creation; a wallet's do not hold the creation of a mint at its own address.
      firstTxs: async (a) => (a === TOKEN.mint ? TOKEN.firstTxs : []),
      cgDeveloper: async (a) => ({ developer: a === TOKEN.mint ? TOKEN.cgDeveloper : null, source: null }),
    },
    history: async (w, onProgress) => {
      historyReads.push(w);
      onProgress({ transactions: 3105, creations: history.creations.length });
      return history;
    },
    listed: async (mints) => ({ listed: new Set(mints.filter((m) => MARKETS.has(m))), sources: [] }),
    market: async (mint) => MARKETS.get(mint)!,
    cluster,
    rpcHost: 'mainnet.helius-rpc.com',
    now: () => RUN.recordedAt * 1000,
  };
}
