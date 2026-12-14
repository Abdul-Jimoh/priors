import type { Candle, MarketHistory } from './market';

/** Every threshold the fate rules use. Changing one here changes the rule text shown to users too. */
export const RULES = {
  /** Younger than this, a token is too new to judge. */
  tooNewSeconds: 24 * 3600,
  /** "Collapsed": price fell to this fraction of its peak or lower... */
  collapseFraction: 0.1,
  /** ...within this long of launch. */
  collapseWithinSeconds: 24 * 3600,
  /** "Liquidity pulled": at least this much was removed... */
  pulledMinUsd: 1_000,
  /** ...and the token's pools now hold less than this fraction of what was removed. */
  pulledRemainingFraction: 0.1,
  /** Data that starts within this long of launch counts as covering the launch. */
  launchCoveredWithinSeconds: 3600,
  /** "Never took off": never left its launch curve and traded less than this in its life (counted in full). */
  neverTookOffMaxVolumeUsd: 1_000,
  /** "Still trading": at least this much traded in the last 24 hours, and not 90% below its peak. */
  stillTradingMinVolume24hUsd: 1_000,
  /**
   * "Actively traded": a minute or hour candle with at least this much volume. Dead tokens keep drawing stray trades
   * worth cents for months; counting those, half of one deployer's tokens "stopped" 639 days after launch rather than
   * 18.5 hours, while fresh deployers barely moved (9 → 2 minutes, 9 → 4 minutes). Evidence:
   * test/fixtures/research/stray-trades-2026-12-07.json, from scripts/research/stray-trades.ts.
   */
  activeMinCandleUsd: 10,
} as const;

export type Fate =
  | 'not-tracked'
  | 'too-new'
  | 'liquidity-pulled'
  | 'collapsed-within-a-day'
  | 'never-took-off'
  | 'still-trading'
  | 'far-below-peak'
  | 'faded';

export interface FateFacts {
  ageSeconds: number;
  graduated: boolean;
  peakPriceUsd: number | null;
  peakAt: number | null;
  currentPriceUsd: number | null;
  /** 1 - current / peak, from 0 to 1. */
  dropFromPeak: number | null;
  /** End of the first candle whose close was at or below RULES.collapseFraction of its running peak. */
  fellBelowFractionAt: number | null;
  /** End of the first later candle that closed above the peak it had fallen from: the fall did not last. */
  recoveredAt: number | null;
  lastTradeAt: number | null;
  /** Start of the last candle with at least RULES.activeMinCandleUsd traded: when it was last actively traded. */
  lastActiveAt: number | null;
  lifetimeVolumeUsd: number;
  /** True when hourly data reaches the token's first hour, so lifetime volume is complete. */
  volumeComplete: boolean;
  /** When CoinGecko's data for the token's pools begins (earliest pool creation), seconds. */
  firstDataAt: number | null;
  /** True when that data reaches the token's first hour, so a fall in its first day can be checked. */
  launchCovered: boolean;
  volume24hUsd: number;
  reserveUsd: number;
  liquidityRemovedUsd: number;
  /** The wallet that removed the most in total, with its largest single removal (tx, at). */
  largestRemover: { wallet: string; usd: number; tx: string; at: number } | null;
}

export interface FateResult {
  fate: Fate;
  /** Plain words, no blame: what happened to the token. */
  headline: string;
  /** Which rule decided it, with the numbers. */
  because: string;
  facts: FateFacts;
}

const HOUR = 3600;

export function fmtUsd(n: number): string {
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 10_000) return `$${(n / 1_000).toFixed(1)}k`;
  return `$${Math.round(n).toLocaleString('en-US')}`;
}

export function fmtDuration(s: number): string {
  if (s < 60) return `${Math.max(0, Math.round(s))} seconds`;
  if (s < HOUR) {
    const m = Math.round(s / 60);
    return `${m} minute${m === 1 ? '' : 's'}`;
  }
  if (s < 48 * HOUR) {
    const h = Math.round(s / HOUR);
    return `${h} hour${h === 1 ? '' : 's'}`;
  }
  return `${Math.round(s / 86_400)} days`;
}

/** Facts from CoinGecko's candles and pools. Minute candles give timing; hour candles give volume. */
export function facts(h: MarketHistory, createdAt: number, now: number): FateFacts {
  const minute = h.pools.flatMap((p) => p.minute).sort((a, b) => a.t - b.t);
  const hour = h.pools.flatMap((p) => p.hour).sort((a, b) => a.t - b.t);
  const all: Candle[] = [...minute, ...hour];

  // The peak, like a recovery, needs an actively traded candle: a stray trade worth cents can print any price.
  let peak: Candle | null = null;
  for (const c of all) if (c.volumeUsd >= RULES.activeMinCandleUsd && (!peak || c.high > peak.high)) peak = c;
  // Current price: the latest candle of the token's most active market (highest 24h volume, then reserve).
  const main = [...h.pools].sort((a, b) => b.volume24hUsd - a.volume24hUsd || b.reserveUsd - a.reserveUsd)[0];
  let latest: Candle | null = null;
  for (const c of main ? [...main.minute, ...main.hour] : []) if (!latest || c.t > latest.t) latest = c;

  // Scan minute candles first, then hour candles after the minute data ends, keeping a running peak.
  const minuteEnd = minute.length ? minute[minute.length - 1].t + 60 : -Infinity;
  // A candle's close is its price at the candle's end, so the fall is dated by the end (a minute or an hour later).
  const series = [...minute.map((c) => ({ c, len: 60 })), ...hour.filter((c) => c.t >= minuteEnd).map((c) => ({ c, len: HOUR }))];
  let running = 0;
  let fellAt: number | null = null;
  let recoveredAt: number | null = null;
  for (const { c, len } of series) {
    if (fellAt === null) {
      if (c.volumeUsd >= RULES.activeMinCandleUsd) running = Math.max(running, c.high);
      // The fall, like the peak, needs an actively traded candle: a stray trade can print a near-zero price too.
      if (running > 0 && c.close <= running * RULES.collapseFraction && c.volumeUsd >= RULES.activeMinCandleUsd) fellAt = c.t + len;
    } else if (c.close > running && c.volumeUsd >= RULES.activeMinCandleUsd) {
      // A stray trade can print any price; a recovery needs a candle that was actively traded.
      recoveredAt = c.t + len;
      break;
    }
  }

  const traded = all.filter((c) => c.volumeUsd > 0);
  const lastTradeAt = traded.length ? Math.max(...traded.map((c) => c.t)) : null;
  const active = all.filter((c) => c.volumeUsd >= RULES.activeMinCandleUsd);
  const lastActiveAt = active.length ? Math.max(...active.map((c) => c.t)) : null;
  const lifetimeVolumeUsd = hour.reduce((s, c) => s + c.volumeUsd, 0);
  // Hour data is the latest 1,000 trading hours; if a pool has fewer, they reach back to its launch.
  const volumeComplete = h.pools.every((p) => p.hour.length < 1000);

  const created = h.pools.map((p) => p.createdAt).filter((t): t is number => t !== null);
  const firstDataAt = created.length ? Math.min(...created) : null;
  // A launch-curve pool trades from the token's first minute (CoinGecko dates it by its graduation instead).
  const launchCovered = h.pools.some((p) => p.launchCurve) || (firstDataAt !== null && firstDataAt <= createdAt + RULES.launchCoveredWithinSeconds);

  const removals = h.pools.flatMap((p) => (p.liquidityEvents ?? []).filter((e) => e.kind === 'remove'));
  const liquidityRemovedUsd = removals.reduce((s, e) => s + e.usd, 0);
  // Per wallet: the total removed, and its largest single removal as the evidence to show.
  const byWallet = new Map<string, { usd: number; tx: string; at: number; largest: number }>();
  for (const e of removals) {
    const w = byWallet.get(e.from) ?? { usd: 0, tx: e.tx, at: e.t, largest: -1 };
    w.usd += e.usd;
    if (e.usd > w.largest) Object.assign(w, { tx: e.tx, at: e.t, largest: e.usd });
    byWallet.set(e.from, w);
  }
  let largestRemover: FateFacts['largestRemover'] = null;
  for (const [wallet, { usd, tx, at }] of byWallet) if (!largestRemover || usd > largestRemover.usd) largestRemover = { wallet, usd, tx, at };

  return {
    ageSeconds: now - createdAt,
    graduated: h.pools.some((p) => !p.launchCurve),
    peakPriceUsd: peak?.high ?? null,
    peakAt: peak?.t ?? null,
    currentPriceUsd: latest?.close ?? null,
    dropFromPeak: peak && latest && peak.high > 0 ? Math.min(1, Math.max(0, 1 - latest.close / peak.high)) : null,
    fellBelowFractionAt: fellAt,
    recoveredAt,
    lastTradeAt,
    lastActiveAt,
    lifetimeVolumeUsd,
    volumeComplete,
    firstDataAt,
    launchCovered,
    volume24hUsd: h.pools.reduce((s, p) => s + p.volume24hUsd, 0),
    reserveUsd: h.pools.reduce((s, p) => s + p.reserveUsd, 0),
    liquidityRemovedUsd,
    largestRemover,
  };
}

const short = (w: string) => `${w.slice(0, 4)}…${w.slice(-4)}`;

/** What happened to a token, by the first rule (in this order) that matches. */
export function classifyFate(h: MarketHistory, createdAt: number, now: number): FateResult {
  const f = facts(h, createdAt, now);
  const pct = (x: number) => `${Math.round(x * 100)}%`;
  // How far below its peak, rounded down: 89.6% must not read as "90%", the line between still trading and far below.
  const below = (x: number) => `${Math.floor(x * 100 + 1e-9)}%`; // + 1e-9: 0.29 * 100 is 28.999…
  const drop = Math.round((1 - RULES.collapseFraction) * 100);

  if (!h.tracked)
    return { fate: 'not-tracked', headline: 'No trading data', because: 'CoinGecko has no market for this token, so it most likely never traded.', facts: f };

  if (f.ageSeconds < RULES.tooNewSeconds)
    return {
      fate: 'too-new',
      headline: 'Too new to tell',
      because: `Launched ${fmtDuration(f.ageSeconds)} ago; tokens are judged after ${fmtDuration(RULES.tooNewSeconds)}.`,
      facts: f,
    };

  if (f.largestRemover && f.liquidityRemovedUsd >= RULES.pulledMinUsd && f.reserveUsd < f.liquidityRemovedUsd * RULES.pulledRemainingFraction)
    return {
      fate: 'liquidity-pulled',
      headline: 'Liquidity removed',
      because: `${fmtUsd(f.liquidityRemovedUsd)} of liquidity was removed (most by ${short(f.largestRemover.wallet)}), and its pools now hold ${fmtUsd(f.reserveUsd)}.`,
      facts: f,
    };

  const fellEarly = f.fellBelowFractionAt !== null && f.fellBelowFractionAt - createdAt <= RULES.collapseWithinSeconds;
  // A token that fell hard early and then climbed past its old high is not called collapsed, but the fall is still told.
  const recovered =
    fellEarly && f.recoveredAt !== null
      ? ` It fell ${drop}% within ${fmtDuration(Math.max(60, f.fellBelowFractionAt! - createdAt))} of launch, then traded above its earlier high ${fmtDuration(f.recoveredAt - createdAt)} after launch.`
      : '';
  if (fellEarly && f.recoveredAt === null) {
    const took = fmtDuration(Math.max(60, f.fellBelowFractionAt! - createdAt));
    return {
      fate: 'collapsed-within-a-day',
      headline: `Price fell ${drop}% within ${took}`,
      because: `It closed at ${pct(RULES.collapseFraction)} of its peak or lower ${took} after launch (rule: a ${drop}% drop within ${fmtDuration(RULES.collapseWithinSeconds)}).`,
      facts: f,
    };
  }

  if (!f.graduated && f.volumeComplete && f.lifetimeVolumeUsd < RULES.neverTookOffMaxVolumeUsd)
    return {
      fate: 'never-took-off',
      headline: 'Never took off',
      because: `It never left its launch curve, and only ${fmtUsd(f.lifetimeVolumeUsd)} traded in its life (rule: under ${fmtUsd(RULES.neverTookOffMaxVolumeUsd)}).${recovered}`,
      facts: f,
    };

  // Without data from its first day, a fall in that day can't be ruled out: say so rather than imply it didn't happen.
  const gap = f.launchCovered
    ? ''
    : f.firstDataAt !== null
      ? ` CoinGecko's data for it starts ${fmtDuration(f.firstDataAt - createdAt)} after launch, so its first day can't be checked.`
      : " CoinGecko doesn't say when its markets opened, so its first day can't be checked.";

  // With no price history to compare, a token that trades is still trading: no drop was measured, so none is claimed.
  if (f.volume24hUsd >= RULES.stillTradingMinVolume24hUsd && (f.dropFromPeak === null || f.dropFromPeak < 1 - RULES.collapseFraction))
    return {
      fate: 'still-trading',
      headline: 'Still trading',
      because:
        f.dropFromPeak === null
          ? `${fmtUsd(f.volume24hUsd)} traded in the last 24 hours. CoinGecko has no price history for it, so its peak can't be compared.${recovered}${gap}`
          : `${fmtUsd(f.volume24hUsd)} traded in the last 24 hours, ${below(f.dropFromPeak)} below its peak.${recovered}${gap}`,
      facts: f,
    };

  // Still traded, but 90% or more below its peak: not dead, so not "faded" (Fartcoin traded $690k a day at 90%+ down).
  if (f.volume24hUsd >= RULES.stillTradingMinVolume24hUsd)
    return {
      fate: 'far-below-peak',
      headline: 'Far below its peak',
      because: `${below(f.dropFromPeak!)} below its peak, though ${fmtUsd(f.volume24hUsd)} traded in the last 24 hours.${recovered}${gap}`,
      facts: f,
    };

  return {
    fate: 'faded',
    headline: 'Faded',
    because:
      `Only ${fmtUsd(f.volume24hUsd)} traded in the last 24 hours` +
      (f.lastTradeAt ? `; last trade ${fmtDuration(now - f.lastTradeAt)} ago` : '') +
      (f.dropFromPeak !== null ? `; ${below(f.dropFromPeak)} below its peak.` : '.') +
      recovered +
      gap,
    facts: f,
  };
}
