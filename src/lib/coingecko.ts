import Coingecko from '@coingecko/coingecko-typescript';
import type { Cache } from './cache';
import { RateLimiter } from './limiter';

export const NETWORK = 'solana';
/** CoinGecko lists native SOL transfers under the System Program address. */
export const NATIVE_SOL = '11111111111111111111111111111111';
const API_BASE = 'https://pro-api.coingecko.com/api/v3';

/** Where a number came from, so "how we worked this out" can show it. Never contains the key. */
export interface Source {
  provider: 'coingecko';
  /** REST path and query, e.g. /onchain/networks/solana/tokens/<mint>/info */
  endpoint: string;
  fetchedAt: string;
  cached: boolean;
}

export interface Sourced<T> {
  data: T;
  source: Source;
}

export const TTL = {
  minute: 60_000,
  tenMinutes: 600_000,
  hour: 3_600_000,
  day: 86_400_000,
} as const;

type SDK = InstanceType<typeof Coingecko>;
type TokenInfo = Awaited<ReturnType<SDK['onchain']['networks']['tokens']['info']['get']>>;
type TokenPools = Awaited<ReturnType<SDK['onchain']['networks']['tokens']['pools']['get']>>;
type TokensMulti = Awaited<ReturnType<SDK['onchain']['networks']['tokens']['multi']['getAddresses']>>;
type PoolOhlcv = Awaited<ReturnType<SDK['onchain']['networks']['pools']['ohlcv']['getTimeframe']>>;
type WalletTransfers = Awaited<ReturnType<SDK['onchain']['networks']['wallets']['transfers']['get']>>;
type NewPools = Awaited<ReturnType<SDK['onchain']['networks']['newPools']['getNetwork']>>;

export type Timeframe = 'day' | 'hour' | 'minute';

function path(p: string, q: Record<string, string | number | boolean | undefined> = {}): string {
  const qs = Object.entries(q)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join('&');
  return qs ? `${p}?${qs}` : p;
}

export interface CoinGeckoOptions {
  apiKey?: string;
  cache: Cache;
  limiter?: RateLimiter;
  /** For tests: replaces the network. */
  fetch?: typeof fetch;
  now?: () => number;
}

export class CoinGecko {
  private readonly sdk: SDK;
  private readonly cache: Cache;
  private readonly limiter: RateLimiter;
  private readonly now: () => number;

  constructor(opts: CoinGeckoOptions) {
    const apiKey = opts.apiKey ?? process.env.COINGECKO_API_KEY;
    if (!apiKey) throw new Error('COINGECKO_API_KEY is not set');
    this.sdk = new Coingecko({ proAPIKey: apiKey, environment: 'pro', maxRetries: 3, timeout: 20_000, fetch: opts.fetch });
    this.cache = opts.cache;
    // Analyst plan: 500/min. Stay under it so retries have room.
    this.limiter = opts.limiter ?? new RateLimiter({ capacity: 20, perWindow: 450, windowMs: 60_000 });
    this.now = opts.now ?? Date.now;
  }

  /** Cache, then rate limit, then call. The endpoint string is both the cache key and the source shown to users. */
  private async get<T>(endpoint: string, ttlMs: number, call: () => Promise<T>): Promise<Sourced<T>> {
    const hit = await this.cache.get<T>(`cg:${endpoint}`);
    if (hit) return { data: hit.value, source: this.source(endpoint, hit.fetchedAt, true) };
    await this.limiter.acquire();
    const data = await call();
    const t = this.now();
    await this.cache.set(`cg:${endpoint}`, data, ttlMs);
    return { data, source: this.source(endpoint, t, false) };
  }

  private source(endpoint: string, fetchedAt: number, cached: boolean): Source {
    return { provider: 'coingecko', endpoint, fetchedAt: new Date(fetchedAt).toISOString(), cached };
  }

  /** Public URL of an endpoint (works with a key header; shown in the UI as provenance). */
  static url(endpoint: string): string {
    return API_BASE + endpoint;
  }

  tokenInfo(mint: string): Promise<Sourced<TokenInfo>> {
    const ep = path(`/onchain/networks/${NETWORK}/tokens/${mint}/info`);
    return this.get(ep, TTL.tenMinutes, () => this.sdk.onchain.networks.tokens.info.get(mint, { network: NETWORK }));
  }

  /** Pools for a token, including ones CoinGecko no longer lists as active (dead tokens need these). */
  tokenPools(mint: string, ttlMs: number = TTL.tenMinutes): Promise<Sourced<TokenPools>> {
    const q = { include: 'base_token,quote_token,dex', include_inactive_source: true };
    const ep = path(`/onchain/networks/${NETWORK}/tokens/${mint}/pools`, q);
    return this.get(ep, ttlMs, () => this.sdk.onchain.networks.tokens.pools.get(mint, { network: NETWORK, ...q }));
  }

  /** Up to 30 tokens per call; larger lists are split. */
  async tokensMulti(mints: string[], ttlMs: number = TTL.tenMinutes): Promise<Sourced<TokensMulti>[]> {
    const out: Sourced<TokensMulti>[] = [];
    for (let i = 0; i < mints.length; i += 30) {
      const chunk = [...mints.slice(i, i + 30)].sort();
      const q = { include: 'top_pools' as const, include_inactive_source: true };
      const ep = path(`/onchain/networks/${NETWORK}/tokens/multi/${chunk.join(',')}`, q);
      out.push(await this.get(ep, ttlMs, () => this.sdk.onchain.networks.tokens.multi.getAddresses(chunk.join(','), { network: NETWORK, ...q })));
    }
    return out;
  }

  poolOhlcv(
    pool: string,
    timeframe: Timeframe,
    opts: { aggregate?: number; beforeTimestamp?: number; limit?: number; token?: 'base' | 'quote' } = {},
    ttlMs: number = TTL.tenMinutes,
  ): Promise<Sourced<PoolOhlcv>> {
    const q = {
      aggregate: opts.aggregate?.toString(),
      before_timestamp: opts.beforeTimestamp,
      limit: opts.limit ?? 1000,
      currency: 'usd' as const,
      token: opts.token,
    };
    const ep = path(`/onchain/networks/${NETWORK}/pools/${pool}/ohlcv/${timeframe}`, q);
    return this.get(ep, ttlMs, () =>
      this.sdk.onchain.networks.pools.ohlcv.getTimeframe(timeframe, { network: NETWORK, pool_address: pool, ...q }),
    );
  }

  /** One page of a wallet's token transfers (native SOL included). */
  walletTransfers(
    wallet: string,
    opts: { direction?: 'in' | 'out'; token?: string; cursor?: string; perPage?: number; from?: string; to?: string } = {},
    ttlMs: number = TTL.tenMinutes,
  ): Promise<Sourced<WalletTransfers>> {
    const q = {
      direction: opts.direction,
      token: opts.token,
      cursor: opts.cursor,
      per_page: opts.perPage ?? 300,
      from: opts.from,
      to: opts.to,
    };
    const ep = path(`/onchain/networks/${NETWORK}/wallets/${wallet}/transfers`, q);
    return this.get(ep, ttlMs, () => this.sdk.onchain.networks.wallets.transfers.get(wallet, { network: NETWORK, ...q }));
  }

  newPools(page = 1): Promise<Sourced<NewPools>> {
    const q = { include: 'base_token,dex', page };
    const ep = path(`/onchain/networks/${NETWORK}/new_pools`, q);
    return this.get(ep, TTL.minute, () => this.sdk.onchain.networks.newPools.getNetwork(NETWORK, q));
  }
}
