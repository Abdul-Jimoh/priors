import type { CoinGecko, Source } from './coingecko';
import { assertSolanaAddress, isSolanaAddress } from './solana/address';
import { redact, type Rpc } from './solana/rpc';
import { faceOf } from './tokens';

/** Token programs whose accounts hold fungible tokens: the original SPL Token program and Token-2022. */
export const TOKEN_PROGRAMS = ['TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'] as const;

/**
 * Tokens nobody needs a launcher's record for: wrapped SOL and the two main dollar stablecoins. They are listed with
 * their value but not checked.
 */
export const MAJOR_TOKENS: Record<string, string> = {
  So11111111111111111111111111111111111111112: 'Wrapped SOL',
  EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: 'USDC',
  Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB: 'USDT',
};

/**
 * Most distinct tokens priced per wallet (20 CoinGecko calls of 30). Wallets collect hundreds of airdropped spam tokens
 * (GOAT's deployer holds 463); past this the rest are counted in `unpriced`, not guessed at.
 */
export const MAX_PRICED = 600;

/** Most tokens one holdings answer lists. */
export const MAX_LISTED = 100;

export interface Holding {
  mint: string;
  /** Amount held, in whole tokens (summed over the wallet's accounts for this mint). */
  amount: number;
  name: string | null;
  symbol: string | null;
  imageUrl: string | null;
  priceUsd: number | null;
  /** amount × price; null when CoinGecko has no price. A thin market's price can make this absurd: see liquidUsd. */
  valueUsd: number | null;
  /** What the token's markets hold in all (CoinGecko total_reserve_in_usd); null when unknown. */
  reserveUsd: number | null;
  /**
   * The value no larger than its markets hold: a holding cannot be sold for more than that. Airdropped tokens are often
   * priced in the millions on a market holding cents (one held by GOAT's deployer: $5.26M "value", $0.0019 reserve;
   * test/fixtures/holdings/airdropped-EZX7c1hA.json). Holdings are ordered by this.
   */
  liquidUsd: number | null;
  /** CoinGecko lists the token at all. */
  listed: boolean;
  /** Wrapped SOL or a main stablecoin: shown, not checked. */
  major: boolean;
}

export interface Holdings {
  wallet: string;
  /** Largest liquidUsd first; tokens without a price after them, by amount. At most `max`. */
  tokens: Holding[];
  /** Distinct tokens held (non-zero balances), including any not returned. */
  held: number;
  /** Tokens held but not returned: past `max`, or past MAX_PRICED and so never priced. */
  more: number;
  /** Tokens past MAX_PRICED, never looked up: their value is unknown, so they are left out rather than guessed at. */
  unpriced: number;
  sources: Source[];
}

export interface TokenBalance {
  mint: string;
  amount: number;
}

export interface Market {
  name: string | null;
  symbol: string | null;
  /** Its picture from CoinGecko, when it has one. */
  imageUrl?: string | null;
  priceUsd: number | null;
  reserveUsd: number | null;
}

export interface HoldingsDeps {
  /** Every token account the wallet owns, with its mint and amount in whole tokens (normally Helius). */
  balances: (wallet: string) => Promise<TokenBalance[]>;
  /** CoinGecko's name, symbol and price for each mint it lists. */
  markets: (mints: string[]) => Promise<{ byMint: Map<string, Market>; sources: Source[] }>;
}

/** What a wallet holds, valued with CoinGecko prices, largest first, so the page can check who launched each one. */
export async function holdings(deps: HoldingsDeps, wallet: string, opts: { max?: number } = {}): Promise<Holdings> {
  assertSolanaAddress(wallet, 'wallet');
  const max = opts.max ?? 20;
  if (!Number.isInteger(max) || max < 1) throw new RangeError('max must be a whole number, 1 or more');

  const totals = new Map<string, number>();
  for (const b of await deps.balances(wallet)) {
    if (!(Number.isFinite(b.amount) && b.amount > 0)) continue;
    totals.set(b.mint, (totals.get(b.mint) ?? 0) + b.amount);
  }
  // An amount says nothing about value (spam airdrops are often huge amounts), so the cap is set to price whole
  // wallets; past it, wrapped SOL and the main stablecoins come first, then the rest in a fixed order.
  const major = (m: string) => (m in MAJOR_TOKENS ? 0 : 1);
  const mints = [...totals.keys()].sort((a, b) => major(a) - major(b) || totals.get(b)! - totals.get(a)! || a.localeCompare(b));
  const priced = mints.slice(0, MAX_PRICED);
  const { byMint, sources } = priced.length ? await deps.markets(priced) : { byMint: new Map<string, Market>(), sources: [] };

  const all: Holding[] = priced.map((mint) => {
    const m = byMint.get(mint);
    const amount = totals.get(mint)!;
    const priceUsd = m?.priceUsd ?? null;
    const valueUsd = priceUsd === null ? null : amount * priceUsd;
    const reserveUsd = m?.reserveUsd ?? null;
    return {
      mint,
      amount,
      name: m?.name ?? MAJOR_TOKENS[mint] ?? null,
      symbol: m?.symbol ?? null,
      imageUrl: m?.imageUrl ?? null,
      priceUsd,
      valueUsd,
      reserveUsd,
      liquidUsd: valueUsd === null ? null : reserveUsd === null ? valueUsd : Math.min(valueUsd, reserveUsd),
      listed: !!m,
      major: mint in MAJOR_TOKENS,
    };
  });
  all.sort((a, b) => {
    if (a.liquidUsd !== null && b.liquidUsd !== null) return b.liquidUsd - a.liquidUsd || a.mint.localeCompare(b.mint);
    if (a.liquidUsd !== null) return -1;
    if (b.liquidUsd !== null) return 1;
    return b.amount - a.amount || a.mint.localeCompare(b.mint);
  });
  const tokens = all.slice(0, max);
  return { wallet, tokens, held: mints.length, more: mints.length - tokens.length, unpriced: mints.length - priced.length, sources };
}

interface ParsedTokenAccount {
  account: { data: { parsed: { info: { mint: string; tokenAmount: { uiAmountString?: string; uiAmount: number | null } } } } };
}

/** HoldingsDeps over Helius (token accounts) and CoinGecko (tokens/multi). */
export function holdingsDeps(rpc: Rpc, cg: CoinGecko): HoldingsDeps {
  return {
    balances: async (wallet) => {
      const pages = await Promise.all(
        TOKEN_PROGRAMS.map((programId) =>
          rpc.call<{ value: ParsedTokenAccount[] }>('getTokenAccountsByOwner', [wallet, { programId }, { encoding: 'jsonParsed', commitment: 'confirmed' }]),
        ),
      );
      return pages.flatMap((p) =>
        p.value.map((a) => {
          const info = a.account.data.parsed.info;
          return { mint: info.mint, amount: Number(info.tokenAmount.uiAmountString ?? info.tokenAmount.uiAmount ?? 0) };
        }),
      );
    },
    markets: async (mints) => {
      const pages = await cg.tokensMulti(mints);
      const byMint = new Map<string, Market>();
      for (const p of pages)
        for (const d of p.data.data ?? []) {
          const a = d.attributes;
          if (!a?.address) continue;
          const num = (x: unknown) => {
            const n = x === null || x === undefined ? NaN : Number(x);
            return Number.isFinite(n) ? n : null;
          };
          const face = faceOf(a);
          byMint.set(String(a.address), { name: face.name, symbol: face.symbol, imageUrl: face.imageUrl, priceUsd: num(a.price_usd), reserveUsd: num(a.total_reserve_in_usd) });
        }
      return { byMint, sources: pages.map((p) => p.source) };
    },
  };
}

/**
 * The HTTP answer for a holdings lookup: 400 for something that is not a Solana address (before any client is built),
 * the holdings as JSON, or 502 in plain words when a data source fails (the full error goes to the log, keys blanked).
 */
export async function holdingsResponse(
  deps: () => HoldingsDeps,
  wallet: string,
  log: (m: string) => void = (m) => console.error(m),
  max = 20,
): Promise<Response> {
  const headers = { 'cache-control': 'no-store' };
  if (!isSolanaAddress(wallet)) return Response.json({ error: 'That is not a Solana wallet address.' }, { status: 400, headers });
  try {
    return Response.json(await holdings(deps(), wallet, { max: Math.min(MAX_LISTED, Math.max(1, Math.floor(max) || 20)) }), { headers });
  } catch (e) {
    log(`holdings ${wallet} failed: ${redact(String((e as Error)?.stack ?? e))}`);
    return Response.json({ error: "The wallet's tokens could not be read right now. Please try again in a minute." }, { status: 502, headers });
  }
}
