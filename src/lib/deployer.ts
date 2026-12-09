import { APIError } from '@coingecko/coingecko-typescript';
import type { CoinGecko, Source } from './coingecko';
import { parseCreations, roleIn, type Creation, type ParsedTx } from './solana/creations';
import type { Rpc } from './solana/rpc';
import { FULL, type Page } from './solana/walker';
import { profileOf, type TokenProfile } from './tokens';

/** A token mint's first transactions read when looking for its creation. */
export const LAUNCH_TXS = 5;

export interface DeployerDeps {
  /** The mint's oldest successful transactions, oldest first (normally Helius). */
  firstTxs: (mint: string) => Promise<ParsedTx[]>;
  /** CoinGecko's developer_address for the token; null when CoinGecko does not know the token or gives none. */
  cgDeveloper: (mint: string) => Promise<{ developer: string | null; source: Source | null; profile?: TokenProfile | null }>;
}

export interface Deployer {
  mint: string;
  /**
   * The wallet whose record is read: the on-chain creator when the creation was found (or the wallet that signed it,
   * when the named creator did not), else CoinGecko's developer.
   */
  wallet: string | null;
  /** The token's creation, read from the chain (null when not found, e.g. an unknown launchpad). */
  launch: Creation | null;
  /** What CoinGecko lists as the token's developer. */
  cgDeveloper: string | null;
  /** True or false when both are known; null when one is missing. */
  agrees: boolean | null;
  /** Plain words when the two disagree or the creation was not found; null otherwise. */
  note: string | null;
  /** The token's picture, name, links and set-up from CoinGecko; null when CoinGecko does not know it. */
  profile: TokenProfile | null;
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
  // Anyone can name any wallet as a launch's creator; a named creator that did not sign is not followed. This could
  // show a bot's or service's record for a user it launched for; in 40 sampled tokens it never happened
  // (test/fixtures/research/signed-launches-2026-12-08.json, field tokens[].creatorSigned).
  const onlyNamed = launch !== null && roleIn(launch, launch.creator) === 'named-by-another-wallet';
  const launcher = launch ? (onlyNamed ? launch.signer : launch.creator) : null;
  const wallet = launcher ?? cgDeveloper;
  const agrees = launcher && cgDeveloper ? launcher === cgDeveloper : null;
  const namedNote = onlyNamed
    ? `The launch named ${short(launch!.creator)} as its creator, but that wallet did not sign it; ${short(launch!.signer)} did, so this record follows ${short(launch!.signer)}.`
    : null;
  const note =
    agrees === false
      ? `CoinGecko lists ${short(cgDeveloper!)} as the developer, but the token was ${onlyNamed ? 'launched' : 'created'} by ${short(launcher!)} on chain. This record follows the wallet that ${onlyNamed ? 'launched' : 'created'} it.${namedNote ? ` ${namedNote}` : ''}`
      : namedNote
        ? namedNote
        : !launch && cgDeveloper
        ? `The token's creation was not found on chain (it may use a launchpad Priors does not read yet), so this record follows the developer CoinGecko lists.`
        : null;
  return { mint, wallet, launch, cgDeveloper, agrees, note, profile: cg.profile ?? null, sources: cg.source ? [cg.source] : [] };
}

/** DeployerDeps over Helius and CoinGecko. */
export function deployerDeps(rpc: Rpc, cg: CoinGecko): DeployerDeps {
  return {
    firstTxs: async (mint) =>
      (await rpc.call<Page<ParsedTx>>('getTransactionsForAddress', [mint, { ...FULL, limit: LAUNCH_TXS, sortOrder: 'asc', filters: { status: 'succeeded' } }])).data,
    cgDeveloper: async (mint) => {
      try {
        const r = await cg.tokenInfo(mint);
        const a = r.data.data?.attributes;
        return { developer: a?.developer_address ?? null, source: r.source, profile: profileOf(a as unknown as Record<string, unknown>) };
      } catch (e) {
        if (e instanceof APIError && e.status === 404) return { developer: null, source: null };
        throw e;
      }
    },
  };
}
