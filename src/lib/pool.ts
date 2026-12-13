import { APIError } from '@coingecko/coingecko-typescript';
import type { CoinGecko, PoolData, Source } from './coingecko';
import { QUOTE_MINTS } from './input';
import { isSolanaAddress } from './solana/address';
import { redact } from './solana/rpc';

type Relation = { data?: { id?: string } } | undefined;
const mintOf = (r: Relation): string | null => {
  const id = r?.data?.id ?? '';
  const mint = id.startsWith('solana_') ? id.slice('solana_'.length) : '';
  return isSolanaAddress(mint) ? mint : null;
};

/** The token a pool trades, by CoinGecko's pool data: its base token, or the quote side when the base is SOL or a stablecoin. */
export function tokenOfPool(pool: PoolData): string | null {
  const rel = (pool.data as { relationships?: { base_token?: Relation; quote_token?: Relation } }).relationships;
  const base = mintOf(rel?.base_token);
  const quote = mintOf(rel?.quote_token);
  if (base && !QUOTE_MINTS.has(base)) return base;
  if (quote && !QUOTE_MINTS.has(quote)) return quote;
  return base ?? quote;
}

/** Looks up a pasted pool link's token. Null when CoinGecko doesn't know the pool. */
export async function poolToken(cg: Pick<CoinGecko, 'pool'>, address: string): Promise<{ token: string | null; source: Source | null }> {
  try {
    const { data, source } = await cg.pool(address);
    return { token: tokenOfPool(data), source };
  } catch (e) {
    if (e instanceof APIError && e.status === 404) return { token: null, source: null };
    throw e;
  }
}

/**
 * GET /api/pool/<address>: `{ token }` for a pool CoinGecko knows, 404 otherwise, 400 for something that isn't an
 * address. The search box calls it when someone pastes a DexScreener or GeckoTerminal pool link.
 */
export async function poolResponse(cg: () => Pick<CoinGecko, 'pool'>, address: string, log: (m: string) => void = (m) => console.error(m)): Promise<Response> {
  const headers = { 'cache-control': 'no-store' };
  if (!isSolanaAddress(address)) return Response.json({ error: 'That is not a Solana pool address.' }, { status: 400, headers });
  try {
    const { token } = await poolToken(cg(), address);
    if (!token) return Response.json({ error: "CoinGecko doesn't know that pool, so its token couldn't be found. Paste the token's address instead." }, { status: 404, headers });
    return Response.json({ token }, { headers });
  } catch (e) {
    log(`pool ${address} lookup failed: ${redact(String((e as Error)?.stack ?? e))}`);
    return Response.json({ error: 'The pool could not be looked up right now. Paste the token’s address instead.' }, { status: 503, headers });
  }
}
