import { isSolanaAddress } from './solana/address';

/**
 * How a token looks and what it says about itself, from CoinGecko's on-chain token data: enough for a page to show
 * a token as people know it (its picture, name and links) instead of a bare address.
 */

/** Picture, name and symbol: what a list of tokens shows for each one. */
export interface TokenFace {
  name: string | null;
  symbol: string | null;
  /** An https image, or null when CoinGecko has none (it serves a "missing" placeholder for those). */
  imageUrl: string | null;
}

/** The checked token's own details: its face plus what it publishes and how it is set up. */
export interface TokenProfile extends TokenFace {
  description: string | null;
  websites: string[];
  twitter: string | null;
  telegram: string | null;
  holders: number | null;
  /**
   * Who can still mint more of it, or freeze holders' balances: an address, 'someone' when CoinGecko only says one
   * exists, null when nobody can, undefined when CoinGecko doesn't say.
   */
  mintAuthority: Authority;
  freezeAuthority: Authority;
  /** The share of supply CoinGecko says its developer holds, in percent. */
  developerHoldingPct: number | null;
}

export type Authority = string | 'someone' | null | undefined;

/** CoinGecko gives an authority as "no", "yes" or an address. */
function authorityOf(x: unknown): Authority {
  const t = typeof x === 'string' ? x.trim() : null;
  if (t === null || t === '') return x === null ? null : undefined;
  if (/^(no|none|false)$/i.test(t)) return null;
  if (/^(yes|true)$/i.test(t)) return 'someone';
  if (/^null$/i.test(t)) return null;
  // Anything else should be the authority's address; a value that isn't one says nothing we can show.
  return isSolanaAddress(t) ? t : undefined;
}

const text = (x: unknown): string | null => (typeof x === 'string' && x.trim() ? x.trim() : null);
const num = (x: unknown): number | null => {
  const n = x === null || x === undefined || x === '' ? NaN : Number(x);
  return Number.isFinite(n) ? n : null;
};

/** An https image URL CoinGecko actually has, or null. */
export function imageOf(x: unknown): string | null {
  const url = text(x);
  if (!url || !URL.canParse(url)) return null;
  const u = new URL(url);
  if (u.protocol !== 'https:' || /missing[^/]*\.png$/i.test(u.pathname)) return null;
  return u.href;
}

/** A face from a token's attributes (tokens/multi or token info). */
export function faceOf(a: { name?: unknown; symbol?: unknown; image_url?: unknown } | null | undefined): TokenFace {
  return { name: text(a?.name), symbol: text(a?.symbol), imageUrl: imageOf(a?.image_url) };
}

/** A handle without a leading @, or null. */
const handle = (x: unknown) => text(x)?.replace(/^@+/, '') || null;

/** A profile from CoinGecko's token info attributes. */
export function profileOf(a: Record<string, unknown> | null | undefined): TokenProfile | null {
  if (!a) return null;
  const holders = a.holders as { count?: unknown } | undefined;
  // Token creators write these themselves: keep only links a browser can open, as their parsed form.
  const websites = Array.isArray(a.websites)
    ? a.websites
        .map(text)
        .filter((w): w is string => !!w && URL.canParse(w) && /^https?:$/.test(new URL(w).protocol) && !!new URL(w).hostname)
        .map((w) => new URL(w).href)
    : [];
  return {
    ...faceOf(a),
    description: text(a.description),
    websites,
    twitter: handle(a.twitter_handle),
    telegram: handle(a.telegram_handle),
    holders: num(holders?.count),
    mintAuthority: authorityOf(a.mint_authority),
    freezeAuthority: authorityOf(a.freeze_authority),
    developerHoldingPct: num(a.developer_holding_percentage),
  };
}
