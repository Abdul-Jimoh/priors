import Coingecko, { APIError, APIConnectionError } from '@coingecko/coingecko-typescript';
import type { Cache } from './cache';
import { RateLimiter } from './limiter';
import { assertSolanaAddress } from './solana/address';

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
type LiquidityEvents = Awaited<ReturnType<SDK['onchain']['networks']['pools']['liquidityEvents']['get']>>;
type NewPools = Awaited<ReturnType<SDK['onchain']['networks']['newPools']['getNetwork']>>;
export type PoolData = Awaited<ReturnType<SDK['onchain']['networks']['pools']['getAddress']>>;

export const TIMEFRAMES = ['day', 'hour', 'minute'] as const;
export type Timeframe = (typeof TIMEFRAMES)[number];

/** How long a cache read may take before it counts as a miss (a stalled database must not stall answers). */
const CACHE_READ_TIMEOUT_MS = 2_000;

function check(ok: boolean, message: string): void {
  if (!ok) throw new RangeError(message);
}

/** Seconds between 2020 and 2100: anything else is a mistake, not a query. */
function isUnixSeconds(n: unknown): boolean {
  return Number.isInteger(n) && (n as number) >= 1_577_836_800 && (n as number) < 4_102_444_800;
}

/** YYYY-MM-DD or YYYY-MM-DDTHH:MM that names a real moment, or unix seconds. */
export function isDateParam(s: string): boolean {
  if (/^\d{10}$/.test(s)) return isUnixSeconds(Number(s));
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?$/.exec(s);
  if (!m) return false;
  const [y, mo, d, h = '0', mi = '0'] = m.slice(1).map((x) => x ?? '0');
  const t = Date.UTC(+y, +mo - 1, +d, +h, +mi);
  const back = new Date(t);
  return back.getUTCFullYear() === +y && back.getUTCMonth() === +mo - 1 && back.getUTCDate() === +d && back.getUTCHours() === +h && back.getUTCMinutes() === +mi && isUnixSeconds(t / 1000);
}

function withTimeout<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    const t = setTimeout(() => resolve(fallback), ms);
    p.then(
      (v) => { clearTimeout(t); resolve(v); },
      () => { clearTimeout(t); resolve(fallback); },
    );
  });
}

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
  sleep?: (ms: number) => Promise<void>;
  /** Attempts per request, each one taking a limiter token. */
  attempts?: number;
  /** A cache read slower than this counts as a miss (default 2 s), so a stalled cache never holds up an answer. */
  cacheReadTimeoutMs?: number;
}

/** Rate limits, server errors and dropped connections are worth another try; 4xx answers are not. */
export function isRetryable(e: unknown): boolean {
  if (e instanceof APIConnectionError) return true;
  if (e instanceof APIError) return e.status === 429 || (e.status !== undefined && e.status >= 500);
  return false;
}

export class CoinGecko {
  private readonly sdk: SDK;
  private readonly cache: Cache;
  private readonly limiter: RateLimiter;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly attempts: number;
  private readonly cacheReadTimeoutMs: number;
  private readonly inflight = new Map<string, Promise<Sourced<unknown>>>();

  constructor(opts: CoinGeckoOptions) {
    const apiKey = opts.apiKey ?? process.env.COINGECKO_API_KEY;
    if (!apiKey) throw new Error('COINGECKO_API_KEY is not set');
    // Retries are ours, not the SDK's, so that every attempt passes through the rate limiter.
    this.sdk = new Coingecko({ proAPIKey: apiKey, environment: 'pro', maxRetries: 0, timeout: 20_000, fetch: opts.fetch });
    this.cache = opts.cache;
    // Analyst plan: 500/min. Stay under it so retries have room.
    this.limiter = opts.limiter ?? new RateLimiter({ capacity: 20, perWindow: 450, windowMs: 60_000 });
    this.now = opts.now ?? Date.now;
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.attempts = opts.attempts ?? 4;
    this.cacheReadTimeoutMs = opts.cacheReadTimeoutMs ?? CACHE_READ_TIMEOUT_MS;
  }

  /** Cache, then rate limit, then call. The endpoint string is both the cache key and the source shown to users. */
  private get<T>(endpoint: string, ttlMs: number, call: () => Promise<T>): Promise<Sourced<T>> {
    if (!(Number.isFinite(ttlMs) && ttlMs > 0)) return Promise.reject(new RangeError('ttlMs must be a positive number'));
    // Identical requests already on their way share one upstream call.
    const pending = this.inflight.get(endpoint);
    if (pending) return pending as Promise<Sourced<T>>;
    const p = this.fetchThroughCache(endpoint, ttlMs, call).finally(() => this.inflight.delete(endpoint));
    this.inflight.set(endpoint, p);
    return p;
  }

  private async fetchThroughCache<T>(endpoint: string, ttlMs: number, call: () => Promise<T>): Promise<Sourced<T>> {
    const key = `cg:${endpoint}`;
    // A broken or stalled cache costs speed, not answers: fall through to the API.
    const hit = await withTimeout(this.cache.get<T>(key), this.cacheReadTimeoutMs, null);
    if (hit) return { data: hit.value, source: this.source(endpoint, hit.fetchedAt, true) };
    const data = await this.withRetries(call);
    const t = this.now();
    await this.cache.set(key, data, ttlMs).catch(() => undefined);
    return { data, source: this.source(endpoint, t, false) };
  }

  private async withRetries<T>(call: () => Promise<T>): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      await this.limiter.acquire();
      try {
        return await call();
      } catch (e) {
        if (attempt >= this.attempts || !isRetryable(e)) throw e;
        await this.sleep(500 * 2 ** (attempt - 1));
      }
    }
  }

  private source(endpoint: string, fetchedAt: number, cached: boolean): Source {
    return { provider: 'coingecko', endpoint, fetchedAt: new Date(fetchedAt).toISOString(), cached };
  }

  /** Public URL of an endpoint (works with a key header; shown in the UI as provenance). */
  static url(endpoint: string): string {
    return API_BASE + endpoint;
  }

  async tokenInfo(mint: string): Promise<Sourced<TokenInfo>> {
    assertSolanaAddress(mint, 'token mint');
    const ep = path(`/onchain/networks/${NETWORK}/tokens/${mint}/info`);
    return this.get(ep, TTL.tenMinutes, () => this.sdk.onchain.networks.tokens.info.get(mint, { network: NETWORK }));
  }

  /** Pools for a token, including ones CoinGecko no longer lists as active (dead tokens need these). */
  /** 20 pools a page, busiest first; `page` runs 1-10. */
  async tokenPools(mint: string, ttlMs: number = TTL.tenMinutes, page = 1): Promise<Sourced<TokenPools>> {
    assertSolanaAddress(mint, 'token mint');
    check(Number.isInteger(page) && page >= 1 && page <= 10, 'page must be 1-10');
    const q = { include: 'base_token,quote_token,dex', include_inactive_source: true, ...(page > 1 ? { page } : {}) };
    const ep = path(`/onchain/networks/${NETWORK}/tokens/${mint}/pools`, q);
    return this.get(ep, ttlMs, () => this.sdk.onchain.networks.tokens.pools.get(mint, { network: NETWORK, ...q }));
  }

  /** Up to 30 tokens per call; larger lists are split. */
  async tokensMulti(mints: string[], ttlMs: number = TTL.tenMinutes): Promise<Sourced<TokensMulti>[]> {
    for (const m of mints) assertSolanaAddress(m, 'token mint');
    mints = [...new Set(mints)].sort();
    const out: Sourced<TokensMulti>[] = [];
    for (let i = 0; i < mints.length; i += 30) {
      const chunk = mints.slice(i, i + 30);
      const q = { include: 'top_pools' as const, include_inactive_source: true };
      const ep = path(`/onchain/networks/${NETWORK}/tokens/multi/${chunk.join(',')}`, q);
      out.push(await this.get(ep, ttlMs, () => this.sdk.onchain.networks.tokens.multi.getAddresses(chunk.join(','), { network: NETWORK, ...q })));
    }
    return out;
  }

  async poolOhlcv(
    pool: string,
    timeframe: Timeframe,
    opts: { aggregate?: number; beforeTimestamp?: number; limit?: number; token?: 'base' | 'quote' } = {},
    ttlMs: number = TTL.tenMinutes,
  ): Promise<Sourced<PoolOhlcv>> {
    assertSolanaAddress(pool, 'pool');
    check((TIMEFRAMES as readonly string[]).includes(timeframe), `timeframe must be one of ${TIMEFRAMES.join(', ')}`);
    if (opts.aggregate !== undefined) check(Number.isInteger(opts.aggregate) && opts.aggregate > 0 && opts.aggregate <= 240, 'aggregate must be a positive integer');
    if (opts.beforeTimestamp !== undefined) check(isUnixSeconds(opts.beforeTimestamp), 'beforeTimestamp must be a unix time in seconds');
    if (opts.limit !== undefined) check(Number.isInteger(opts.limit) && opts.limit >= 1 && opts.limit <= 1000, 'limit must be 1-1000');
    if (opts.token !== undefined) check(opts.token === 'base' || opts.token === 'quote', "token must be 'base' or 'quote'");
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
  async walletTransfers(
    wallet: string,
    opts: { direction?: 'in' | 'out'; token?: string; cursor?: string; perPage?: number; from?: string; to?: string } = {},
    ttlMs: number = TTL.tenMinutes,
  ): Promise<Sourced<WalletTransfers>> {
    assertSolanaAddress(wallet, 'wallet');
    if (opts.token !== undefined) assertSolanaAddress(opts.token, 'token');
    if (opts.direction !== undefined) check(opts.direction === 'in' || opts.direction === 'out', "direction must be 'in' or 'out'");
    if (opts.perPage !== undefined) check(Number.isInteger(opts.perPage) && opts.perPage >= 1 && opts.perPage <= 300, 'perPage must be 1-300');
    if (opts.cursor !== undefined) check(/^[A-Za-z0-9_\-=+/.:]{1,512}$/.test(opts.cursor), 'cursor has unexpected characters');
    for (const d of [opts.from, opts.to]) if (d !== undefined) check(isDateParam(d), 'from/to must be a real YYYY-MM-DD[THH:MM] date or a unix time');
    check((opts.from === undefined) === (opts.to === undefined), 'from and to go together');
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

  /**
   * One page of liquidity adds and removes on a pool, with who sent each. CoinGecko answers 400 for DEXes it
   * does not track (pump.fun's launch curve among them); callers treat that as "no data", not as an error.
   */
  async poolLiquidityEvents(
    pool: string,
    opts: { kind?: 'add' | 'remove'; cursor?: string; perPage?: number } = {},
    ttlMs: number = TTL.tenMinutes,
  ): Promise<Sourced<LiquidityEvents>> {
    assertSolanaAddress(pool, 'pool');
    if (opts.kind !== undefined) check(opts.kind === 'add' || opts.kind === 'remove', "kind must be 'add' or 'remove'");
    // CoinGecko answers 400 above 50 for this endpoint.
    if (opts.perPage !== undefined) check(Number.isInteger(opts.perPage) && opts.perPage >= 1 && opts.perPage <= 50, 'perPage must be 1-50');
    if (opts.cursor !== undefined) check(/^[A-Za-z0-9_\-=+/.:]{1,512}$/.test(opts.cursor), 'cursor has unexpected characters');
    const q = { kind: opts.kind, cursor: opts.cursor, per_page: opts.perPage };
    const ep = path(`/onchain/networks/${NETWORK}/pools/${pool}/liquidity_events`, q);
    return this.get(ep, ttlMs, () => this.sdk.onchain.networks.pools.liquidityEvents.get(pool, { network: NETWORK, ...q }));
  }

  /** One pool, to find which token a pasted pool link trades. */
  async pool(address: string): Promise<Sourced<PoolData>> {
    assertSolanaAddress(address, 'pool address');
    const ep = path(`/onchain/networks/${NETWORK}/pools/${address}`);
    return this.get(ep, TTL.tenMinutes, () => this.sdk.onchain.networks.pools.getAddress(address, { network: NETWORK }));
  }

  async newPools(page = 1): Promise<Sourced<NewPools>> {
    if (!Number.isInteger(page) || page < 1 || page > 10) throw new RangeError('page must be 1-10');
    const q = { include: 'base_token,dex', page };
    const ep = path(`/onchain/networks/${NETWORK}/new_pools`, q);
    return this.get(ep, TTL.minute, () => this.sdk.onchain.networks.newPools.getNetwork(NETWORK, q));
  }
}
