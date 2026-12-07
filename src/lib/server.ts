import { openCache } from './cache';
import { check, checkDeps } from './check';
import { Checks } from './checks';
import { CoinGecko } from './coingecko';
import { SolanaRpc } from './solana/rpc';

let instance: Checks | null = null;

/**
 * The one check runner for this server process, built on first use, so every visitor shares the same rate limiters,
 * store and queue. Needs COINGECKO_API_KEY and SOLANA_RPC_URL in the environment.
 */
export function checks(): Checks {
  if (!instance) {
    const cache = openCache();
    const cg = new CoinGecko({ cache });
    const rpc = new SolanaRpc();
    const deps = checkDeps(rpc, cg, cache);
    instance = new Checks((input, onProgress) => check(deps, input, onProgress), cache);
  }
  return instance;
}
