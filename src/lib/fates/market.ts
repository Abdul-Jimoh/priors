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
  /** Null when CoinGecko does not track liquidity for this DEX. */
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
const tokenId = (mint: string) => `solana_${mint}`;

function candles(list: number[][] | undefined): Candle[] {
  return (list ?? [])
    .map(([t, o, h, l, c, v]) => ({ t, open: +o, high: +h, low: +l, close: +c, volumeUsd: +v }))
    .sort((a, b) => a.t - b.t);
}

const num = (v: unknown) => (v == null || v === '' ? 0 : Number(v));
const isUntracked = (e: unknown) => e instanceof APIError && (e.status === 400 || e.status === 404);

/**
 * Everything CoinGecko knows about how a token traded: its pools (dead ones included), minute candles from
 * each pool's launch, hourly candles, and liquidity events where CoinGecko tracks them.
 * Long-dead tokens change little, so their data is cached for a day.
 */
export async function marketHistory(cg: CoinGecko, mint: string, now: number = Math.floor(Date.now() / 1000)): Promise<MarketHistory> {
  const sources: Source[] = [];
  let pools;
  try {
    pools = await cg.tokenPools(mint);
  } catch (e) {
    if (isUntracked(e)) return { mint, tracked: false, pools: [], sources, fetchedAt: now };
    throw e;
  }
  sources.push(pools.source);
  // The list also holds pools where the token is only the quote side (other tokens paired against it).
  // Keep the token's own markets; quote-side pools count only when no base-side pool exists.
  const all = pools.data.data ?? [];
  type Pool = (typeof all)[number];
  const sideOf = (p: Pool): 'base' | 'quote' | null =>
    p.relationships?.base_token?.data?.id === tokenId(mint)
      ? 'base'
      : p.relationships?.quote_token?.data?.id === tokenId(mint)
        ? 'quote'
        : null;
  const own = all.filter((p) => sideOf(p) === 'base');
  const list = (own.length ? own : all.filter((p) => sideOf(p) === 'quote')).slice(0, MAX_POOLS);
  if (!list.length) return { mint, tracked: false, pools: [], sources, fetchedAt: now };

  const out: PoolHistory[] = [];
  for (const p of list) {
    const a = p.attributes ?? {};
    const address = String(a.address);
    const dex = String(p.relationships?.dex?.data?.id ?? 'unknown');
    const side = sideOf(p) as 'base' | 'quote';
    const createdAt = a.pool_created_at ? Math.floor(Date.parse(a.pool_created_at) / 1000) : null;
    const quiet = num(a.volume_usd?.h24) === 0;
    const ttl = quiet ? TTL.day : TTL.tenMinutes;

    // Minute candles counted back from 1,000 minutes after the pool opened: its first ~16 hours.
    const launchWindowEnd = createdAt ? Math.min(createdAt + 60_000, now) : undefined;
    const [minute, hour] = await Promise.all([
      cg.poolOhlcv(address, 'minute', { beforeTimestamp: launchWindowEnd, limit: 1000, token: side }, ttl),
      cg.poolOhlcv(address, 'hour', { limit: 1000, token: side }, ttl),
    ]);
    sources.push(minute.source, hour.source);

    let liquidityEvents: LiquidityEvent[] | null = null;
    if (!LAUNCH_CURVE_DEXES.has(dex)) {
      try {
        const le = await cg.poolLiquidityEvents(address, { perPage: 50 }, ttl);
        sources.push(le.source);
        liquidityEvents = (le.data.data ?? []).map((e) => {
          const x = e.attributes;
          return {
            t: Math.floor(Date.parse(x.block_timestamp) / 1000),
            kind: x.kind,
            usd: num(x.volume_in_usd) || num(x.base_token_amount) * num(x.base_token_price_in_usd) + num(x.quote_token_amount) * num(x.quote_token_price_in_usd),
            from: x.tx_from_address,
            tx: x.tx_hash,
          };
        });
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
