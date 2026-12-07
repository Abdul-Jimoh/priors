import { APIError } from '@coingecko/coingecko-typescript';
import type { CoinGecko, Source } from './coingecko';
import { parseCreations, type Creation, type ParsedTx } from './solana/creations';
import type { Rpc } from './solana/rpc';
import { FULL, type Page } from './solana/walker';

/** A token mint's first transactions read when looking for its creation. */
export const LAUNCH_TXS = 5;

export interface DeployerDeps {
  /** The mint's oldest successful transactions, oldest first (normally Helius). */
  firstTxs: (mint: string) => Promise<ParsedTx[]>;
  /** CoinGecko's developer_address for the token; null when CoinGecko does not know the token or gives none. */
  cgDeveloper: (mint: string) => Promise<{ developer: string | null; source: Source | null }>;
}

export interface Deployer {
  mint: string;
  /** The wallet whose record is read: the on-chain creator when the creation was found, else CoinGecko's developer. */
  wallet: string | null;
  /** The token's creation, read from the chain (null when not found, e.g. an unknown launchpad). */
  launch: Creation | null;
  /** What CoinGecko lists as the token's developer. */
  cgDeveloper: string | null;
  /** True or false when both are known; null when one is missing. */
  agrees: boolean | null;
  /** Plain words when the two disagree or the creation was not found; null otherwise. */
  note: string | null;
  sources: Source[];
}

const short = (w: string) => `${w.slice(0, 4)}…${w.slice(-4)}`;

/**
 * Who launched a token. The chain is the source of truth: the wallet named as creator in the token's creation
 * transaction. CoinGecko's developer_address is checked against it. On fresh tokens it matched 30 of 35 and 35 of 39
 * (test/fixtures/funders/cluster-sample-2026-12-06.json and -07.json, field cgAgrees); where it differs, the address it
 * gives does not appear in the creation transaction at all (test/fixtures/deployer/differs-*.json).
 */
export async function resolveDeployer(deps: DeployerDeps, mint: string): Promise<Deployer> {
  const [txs, cg] = await Promise.all([deps.firstTxs(mint), deps.cgDeveloper(mint)]);
  const launch = txs.flatMap((t) => parseCreations(t)).find((c) => c.mint === mint) ?? null;
  const cgDeveloper = cg.developer;
  const wallet = launch?.creator ?? cgDeveloper;
  const agrees = launch && cgDeveloper ? launch.creator === cgDeveloper : null;
  const note =
    agrees === false
      ? `CoinGecko lists ${short(cgDeveloper!)} as the developer, but the token was created by ${short(launch!.creator)} on chain. This record follows the wallet that created it.`
      : !launch && cgDeveloper
        ? `The token's creation was not found on chain (it may use a launchpad Priors does not read yet), so this record follows the developer CoinGecko lists.`
        : null;
  return { mint, wallet, launch, cgDeveloper, agrees, note, sources: cg.source ? [cg.source] : [] };
}

/** DeployerDeps over Helius and CoinGecko. */
export function deployerDeps(rpc: Rpc, cg: CoinGecko): DeployerDeps {
  return {
    firstTxs: async (mint) =>
      (await rpc.call<Page<ParsedTx>>('getTransactionsForAddress', [mint, { ...FULL, limit: LAUNCH_TXS, sortOrder: 'asc', filters: { status: 'succeeded' } }])).data,
    cgDeveloper: async (mint) => {
      try {
        const r = await cg.tokenInfo(mint);
        return { developer: r.data.data?.attributes?.developer_address ?? null, source: r.source };
      } catch (e) {
        if (e instanceof APIError && e.status === 404) return { developer: null, source: null };
        throw e;
      }
    },
  };
}
