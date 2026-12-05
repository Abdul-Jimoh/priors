import { APIError } from '@coingecko/coingecko-typescript';
import { CoinGecko, TTL, type Source } from '../coingecko';

/** A launch curve: the token has not moved to an open market yet. */
export const LAUNCH_CURVE_DEXES = new Set(['pump-fun', 'meteora-dbc', 'raydium-launchlab']);

export interface Candle {
  t: number; // start of the interval, seconds
  open: number;
  high: number;
  low: number;
  close: number;
  volumeUsd: number;
}

export interface PoolHistory {
  address: string;
  dex: string;
  /** Which side of the pool the token is on; candles are always the token's own price. */
  side: 'base' | 'quote';
  launchCurve: boolean;
  createdAt: number | null; // seconds
  reserveUsd: number;
  volume24hUsd: number;
  /** Minute candles for the pool's first ~16 hours of trading (only minutes with trades). Oldest first. */
  minute: Candle[];
  /** Hour candles, the latest 1,000 hours with trades. Oldest first. */
  hour: Candle[];
  /** Liquidity removals (newest first, up to 200). Null when CoinGecko does not track liquidity for this DEX. */
  liquidityEvents: LiquidityEvent[] | null;
}

export interface LiquidityEvent {
  t: number;
  kind: 'add' | 'remove';
  usd: number;
  from: string;
  tx: string;
}

export interface MarketHistory {
  mint: string;
  /** False when CoinGecko has no pool for the token. */
  tracked: boolean;
  pools: PoolHistory[];
  sources: Source[];
  fetchedAt: number; // seconds
}

const MAX_POOLS = 3;
/** Pages of pools (20 each) to read while looking for the token's own launch-curve pool. */
const MAX_POOL_PAGES = 3;
/** Pages of liquidity removals (50 each) to read per pool. */
const MAX_REMOVAL_PAGES = 4;
const tokenId = (mint: string) => `solana_${mint}`;

function candles(list: number[][] | undefined): Candle[] {
  return (list ?? [])
    .map(([t, o, h, l, c, v]) => ({ t, open: +o, high: +h, low: +l, close: +c, volumeUsd: +v }))
    .sort((a, b) => a.t - b.t);
}

const num = (v: unknown) => (v == null || v === '' ? 0 : Number(v));
const isUntracked = (e: unknown) => e instanceof APIError && (e.status === 400 || e.status === 404);

type Pool = NonNullable<Awaited<ReturnType<CoinGecko['tokenPools']>>['data']['data']>[number];
/** The parts of a CoinGecko pool that choosing pools needs. */
interface PoolLike {
  attributes?: { pool_created_at?: string | null };
  relationships?: { dex?: { data?: { id?: string } } };
}
const dexOf = (p: PoolLike) => String(p.relationships?.dex?.data?.id ?? 'unknown');
const createdOf = (p: PoolLike) => (p.attributes?.pool_created_at ? Math.floor(Date.parse(p.attributes.pool_created_at) / 1000) : null);

/**
 * Which pools to read: the token's own launch-curve pool (its first day of trading), the earliest-created pool,
 * and the busiest others, up to MAX_POOLS. Pools come busiest first from CoinGecko.
 */
export function choosePools<P extends PoolLike>(own: P[]): P[] {
  const picked: P[] = [];
  const add = (p: P | undefined) => p && !picked.includes(p) && picked.push(p);
  add(own.find((p) => LAUNCH_CURVE_DEXES.has(dexOf(p))));
  const dated = own.filter((p) => createdOf(p) !== null);
  add(dated.reduce<P | undefined>((a, p) => (!a || createdOf(p)! < createdOf(a)! ? p : a), undefined));
  for (const p of own) if (picked.length < MAX_POOLS) add(p);
  return picked.slice(0, MAX_POOLS);
}

/**
 * Everything CoinGecko knows about how a token traded: its pools (dead ones included), minute candles from
 * the token's launch, hourly candles, and liquidity events where CoinGecko tracks them.
 * `launchedAt` (the token's creation time, seconds) anchors the launch-curve pool's minute candles: CoinGecko
 * dates a curve pool by its graduation, not its launch. Long-dead tokens change little, so their data is cached for a day.
 */
export async function marketHistory(
  cg: CoinGecko,
  mint: string,
  now: number = Math.floor(Date.now() / 1000),
  opts: { launchedAt?: number | null } = {},
): Promise<MarketHistory> {
  const sources: Source[] = [];
  const sideOf = (p: Pool): 'base' | 'quote' | null =>
    p.relationships?.base_token?.data?.id === tokenId(mint)
      ? 'base'
      : p.relationships?.quote_token?.data?.id === tokenId(mint)
        ? 'quote'
        : null;
  // Busy tokens have many pools where they are only the quote side, which can push their own launch-curve pool
  // off the first page: read on until it turns up, the list ends, or MAX_POOL_PAGES.
  const all: Pool[] = [];
  for (let page = 1; page <= MAX_POOL_PAGES; page++) {
    let res;
    try {
      res = await cg.tokenPools(mint, TTL.tenMinutes, page);
    } catch (e) {
      if (page === 1 && isUntracked(e)) return { mint, tracked: false, pools: [], sources, fetchedAt: now };
      if (isUntracked(e)) break;
      throw e;
    }
    sources.push(res.source);
    const got = res.data.data ?? [];
    all.push(...got);
    if (got.length < 20 || all.some((p) => sideOf(p) === 'base' && LAUNCH_CURVE_DEXES.has(dexOf(p)))) break;
  }
  // The list also holds pools where the token is only the quote side (other tokens paired against it).
  // Keep the token's own markets; quote-side pools count only when no base-side pool exists.
  const own = all.filter((p) => sideOf(p) === 'base');
  const list = choosePools(own.length ? own : all.filter((p) => sideOf(p) === 'quote'));
  if (!list.length) return { mint, tracked: false, pools: [], sources, fetchedAt: now };

  const out: PoolHistory[] = [];
  for (const p of list) {
    const a = p.attributes ?? {};
    const address = String(a.address);
    const dex = dexOf(p);
    const side = sideOf(p) as 'base' | 'quote';
    const createdAt = createdOf(p);
    const quiet = num(a.volume_usd?.h24) === 0;
    const ttl = quiet ? TTL.day : TTL.tenMinutes;

    // Minute candles counted back from 1,000 minutes after trading began: its first ~16 hours.
    const start = LAUNCH_CURVE_DEXES.has(dex) && opts.launchedAt ? opts.launchedAt : createdAt;
    const launchWindowEnd = start ? Math.min(start + 60_000, now) : undefined;
    const [minute, hour] = await Promise.all([
      cg.poolOhlcv(address, 'minute', { beforeTimestamp: launchWindowEnd, limit: 1000, token: side }, ttl),
      cg.poolOhlcv(address, 'hour', { limit: 1000, token: side }, ttl),
    ]);
    sources.push(minute.source, hour.source);

    let liquidityEvents: LiquidityEvent[] | null = null;
    if (!LAUNCH_CURVE_DEXES.has(dex)) {
      try {
        // Only removals feed the rules. Read up to MAX_REMOVAL_PAGES pages; on busier pools the total is a lower bound.
        const events: LiquidityEvent[] = [];
        let cursor: string | undefined;
        for (let page = 0; page < MAX_REMOVAL_PAGES; page++) {
          const le = await cg.poolLiquidityEvents(address, { kind: 'remove', perPage: 50, cursor }, ttl);
          sources.push(le.source);
          for (const e of le.data.data ?? []) {
            const x = e.attributes;
            events.push({
              t: Math.floor(Date.parse(x.block_timestamp) / 1000),
              kind: x.kind,
              usd: num(x.volume_in_usd) || num(x.base_token_amount) * num(x.base_token_price_in_usd) + num(x.quote_token_amount) * num(x.quote_token_price_in_usd),
              from: x.tx_from_address,
              tx: x.tx_hash,
            });
          }
          cursor = le.data.meta?.next_cursor ?? undefined;
          if (!cursor) break;
        }
        liquidityEvents = events;
      } catch (e) {
        if (!isUntracked(e)) throw e;
      }
    }

    out.push({
      address,
      dex,
      side,
      launchCurve: LAUNCH_CURVE_DEXES.has(dex),
      createdAt,
      reserveUsd: num(a.reserve_in_usd),
      volume24hUsd: num(a.volume_usd?.h24),
      minute: candles(minute.data.data?.attributes?.ohlcv_list),
      hour: candles(hour.data.data?.attributes?.ohlcv_list),
      liquidityEvents,
    });
  }
  return { mint, tracked: true, pools: out, sources, fetchedAt: now };
}
