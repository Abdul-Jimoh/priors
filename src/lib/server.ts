import { openCache, type Cache } from './cache';
import { check, checkDeps } from './check';
import { Checks } from './checks';
import { CoinGecko } from './coingecko';
import { holdingsDeps, type HoldingsDeps } from './holdings';
import { SolanaRpc } from './solana/rpc';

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
    checker = new Checks((input, onProgress) => check(deps, input, onProgress), cache);
  }
  return checker;
}

/** Holdings lookups over the same clients. */
export function holdingsService(): HoldingsDeps {
  holder ??= holdingsDeps(shared().rpc, shared().cg);
  return holder;
}
