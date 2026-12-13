import { openCache, type Cache } from './cache';
import { check, checkDeps } from './check';
import { admission } from './admission';
import { Checks } from './checks';
import { CoinGecko } from './coingecko';
import { holdingsDeps, type HoldingsDeps } from './holdings';
import { SolanaRpc } from './solana/rpc';
import { faceOf, type TokenFace } from './tokens';

let clients: { cache: Cache; cg: CoinGecko; rpc: SolanaRpc } | null = null;
let checker: Checks | null = null;
let holder: HoldingsDeps | null = null;

/**
 * One set of clients per server process, built on first use, so every request shares the same rate limiters and
 * store. Needs COINGECKO_API_KEY and SOLANA_RPC_URL in the environment.
 */
function shared() {
  if (!clients) {
    const cache = openCache();
    clients = { cache, cg: new CoinGecko({ cache }), rpc: new SolanaRpc() };
  }
  return clients;
}

/** The one check runner for this process: every visitor shares its queue and its stored results. */
export function checks(): Checks {
  if (!checker) {
    const { cache, cg, rpc } = shared();
    const deps = checkDeps(rpc, cg, cache);
    checker = new Checks((input, onProgress) => check(deps, input, onProgress), cache, { admit: admission(cache) });
  }
  return checker;
}

/** The CoinGecko client, for one-off lookups such as a pasted pool link. */
export function coingecko() {
  return shared().cg;
}

/** Holdings lookups over the same clients. */
export function holdingsService(): HoldingsDeps {
  holder ??= holdingsDeps(shared().rpc, shared().cg);
  return holder;
}

/**
 * Pictures and names of a few tokens, for pages that show them (the home page's examples). Empty when CoinGecko cannot
 * be reached or the server has no key: the page then shows the tokens without pictures.
 */
export async function tokenFaces(mints: string[]): Promise<Map<string, TokenFace>> {
  try {
    const pages = await shared().cg.tokensMulti(mints, 6 * 3_600_000);
    return new Map(pages.flatMap((p) => p.data.data ?? []).filter((d) => d.attributes?.address).map((d) => [String(d.attributes.address), faceOf(d.attributes)]));
  } catch {
    return new Map();
  }
}

/** A recent blockhash for a transaction the visitor's wallet will sign (the save-on-Solana memo). */
export async function latestBlockhash(): Promise<string> {
  const r = await shared().rpc.call<{ value: { blockhash: string } }>('getLatestBlockhash', [{ commitment: 'confirmed' }]);
  return r.value.blockhash;
}
