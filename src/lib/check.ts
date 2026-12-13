import type { Cache } from './cache';
import type { CoinGecko, Source } from './coingecko';
import { deployerDeps, resolveDeployer, type Deployer, type DeployerDeps } from './deployer';
import { marketHistory } from './fates/market';
import { clusterOf, type Cluster, type ClusterDeps } from './links/cluster';
import { clusterDeps } from './links/deps';
import { deployerRecord, SERVICE_MIN_SIGNED_FOR_OTHERS, type DeployerRecord, type RecordDeps } from './record';
import { assertSolanaAddress } from './solana/address';
import { roleIn } from './solana/creations';
import { creationHistory, type History } from './solana/history';
import type { Rpc } from './solana/rpc';
import { faceOf } from './tokens';

/** What the page shows while a check runs. Each event replaces the last one of the same stage. */
export type Progress =
  | { stage: 'deployer' }
  | { stage: 'history'; wallet: string; transactions: number; launches: number }
  | { stage: 'fates'; judged: number; of: number }
  | { stage: 'links' }
  | { stage: 'done'; seconds: number };

export interface CheckResult {
  /** The address that was checked, and what it turned out to be. */
  input: string;
  kind: 'token' | 'wallet';
  deployer: Deployer | null;
  /** The wallet whose record this is (the token's deployer, or the wallet itself). Null when none was found. */
  wallet: string | null;
  /** The record and links without their own source lists: every call is in `sources` once. */
  record: Omit<DeployerRecord, 'sources'> | null;
  cluster: Omit<Cluster, 'sources'> | null;
  /** Every CoinGecko call behind the answer, each endpoint once, for "how we worked this out". */
  sources: Source[];
  /** The Solana RPC host that history came from. */
  rpcHost: string | null;
  checkedAt: number; // seconds
  seconds: number;
}

export interface CheckDeps {
  deployer: DeployerDeps;
  /** The wallet's launch history (normally creationHistory over Helius, stored between checks). */
  history: (wallet: string, onProgress: (p: { transactions: number; creations: number }) => void) => Promise<History>;
  listed: RecordDeps['listed'];
  market: RecordDeps['market'];
  cluster: ClusterDeps;
  rpcHost?: string;
  now?: () => number; // ms
}

/**
 * Check one address: a token (its deployer's record and links) or a wallet (its own record and links).
 * An address counts as a token when its creation is found on chain or CoinGecko lists a developer for it.
 */
export async function check(deps: CheckDeps, input: string, onProgress: (p: Progress) => void = () => {}): Promise<CheckResult> {
  assertSolanaAddress(input, 'address');
  const now = deps.now ?? Date.now;
  const t0 = now();

  onProgress({ stage: 'deployer' });
  const who = await resolveDeployer(deps.deployer, input);
  const isToken = who.launch !== null || who.cgDeveloper !== null;
  const wallet = isToken ? who.wallet : input;
  const sources: Source[] = [...who.sources];
  if (!wallet) {
    const seconds = (now() - t0) / 1000;
    onProgress({ stage: 'done', seconds });
    return { input, kind: 'token', deployer: who, wallet: null, record: null, cluster: null, sources, rpcHost: deps.rpcHost ?? null, checkedAt: Math.floor(t0 / 1000), seconds };
  }

  // One read of the history serves both the record and the links.
  const history = await deps.history(wallet, (p) => onProgress({ stage: 'history', wallet, transactions: p.transactions, launches: p.creations }));
  // The final counts, also when the history came from the store and no walk reported progress.
  onProgress({ stage: 'history', wallet, transactions: history.transactions, launches: history.creations.length });

  const record = await deployerRecord(
    { walk: async () => history, listed: deps.listed, market: deps.market, now: () => Math.floor(now() / 1000) },
    wallet,
    { token: isToken ? who.launch : null, onProgress: (p) => onProgress({ stage: 'fates', ...p }) },
  );
  sources.push(...record.sources);

  onProgress({ stage: 'links' });
  const forOthers = history.creations.filter((c) => roleIn(c, wallet) === 'signed-for-another-wallet').length;
  const own = history.creations.length - forOthers;
  const cluster = await clusterOf({ ...deps.cluster, now: () => Math.floor(now() / 1000) }, wallet, history, {
    likelyService: forOthers >= SERVICE_MIN_SIGNED_FOR_OTHERS && forOthers > own,
  });
  sources.push(...cluster.sources);

  const seconds = (now() - t0) / 1000;
  onProgress({ stage: 'done', seconds });
  const { sources: _r, ...recordOnly } = record;
  const { sources: _c, ...clusterOnly } = cluster;
  return {
    input,
    kind: isToken ? 'token' : 'wallet',
    deployer: isToken ? who : null,
    wallet,
    record: recordOnly,
    cluster: clusterOnly,
    sources: uniqueSources(sources),
    rpcHost: deps.rpcHost ?? null,
    checkedAt: Math.floor(t0 / 1000),
    seconds,
  };
}

/** One entry per endpoint, keeping the first time it was called. */
function uniqueSources(sources: Source[]): Source[] {
  const seen = new Set<string>();
  return sources.filter((s) => !seen.has(s.endpoint) && (seen.add(s.endpoint), true));
}

/** CheckDeps over Helius, CoinGecko and the cache. */
export function checkDeps(rpc: Rpc & { host?: string }, cg: CoinGecko, cache: Cache): CheckDeps {
  return {
    deployer: deployerDeps(rpc, cg),
    history: (wallet, onProgress) => creationHistory(rpc, cache, wallet, { onProgress }),
    listed: async (mints) => {
      const pages = await cg.tokensMulti(mints, 3_600_000);
      const items = pages.flatMap((p) => p.data.data ?? []).filter((d) => d.attributes?.address);
      return {
        listed: new Set(items.map((d) => String(d.attributes.address))),
        faces: new Map(items.map((d) => [String(d.attributes.address), faceOf(d.attributes)])),
        sources: pages.map((p) => p.source),
      };
    },
    market: (mint, launchedAt) => marketHistory(cg, mint, undefined, { launchedAt }),
    cluster: clusterDeps(rpc, cg),
    rpcHost: rpc.host,
  };
}
