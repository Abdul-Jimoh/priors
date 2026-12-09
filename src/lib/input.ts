import { isSolanaAddress } from './solana/address';

/** Mints people paste alongside the token they mean (the other side of a swap): never the one to check. */
const QUOTE_MINTS = new Set([
  'So11111111111111111111111111111111111111112', // wrapped SOL
  'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', // USDC
  'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB', // USDT
]);

/** Whole runs of base58: an address is a run of its own, never a slice of a longer one (a transaction signature). */
const RUN = /[1-9A-HJ-NP-Za-km-z]+/g;

export type InputReading = { address: string; problem: null } | { address: null; problem: string | null };

const TX_LINK = "That's a link to a transaction, not a token. Open the token's own page and paste that link, or paste the token's address.";
const POOL_LINK = "That's a link to a trading pool, not a token. Open the token's own page and paste that link, or paste the token's address.";

/**
 * The Solana address in what someone pasted: a bare address, or a link to a token page (pump.fun, Birdeye, Jupiter,
 * GeckoTerminal, Solscan, Solana Explorer and the like). In a swap link the token is the side that is not SOL or a
 * dollar stablecoin. Links to a transaction or a trading pool hold an address that is not the token's: those get a
 * plain explanation instead of a wrong lookup.
 */
export function readInput(raw: string): InputReading {
  const s = raw.trim();
  if (!s) return { address: null, problem: null };
  if (isSolanaAddress(s)) return { address: s, problem: null };

  let parts: string[] = [s];
  if (URL.canParse(s) || URL.canParse(`https://${s}`)) {
    const u = new URL(URL.canParse(s) ? s : `https://${s}`);
    const segments = u.pathname.split('/').filter(Boolean).map((x) => x.toLowerCase());
    // A transaction link is /tx/<signature>; a token page's "transactions" tab is not one.
    const at = (i: number) => segments[i + 1] !== undefined;
    if (segments.some((x, i) => (x === 'tx' || x === 'transaction') && at(i))) return { address: null, problem: TX_LINK };
    if (/(^|\.)dexscreener\.com$/i.test(u.hostname) || segments.some((x, i) => ['pools', 'pool', 'pairs', 'lp'].includes(x) && at(i)))
      return { address: null, problem: POOL_LINK };
    // Query values first (?outputMint=…), then the path from its last segment back (/coin/<mint>, /token/<mint>).
    parts = [...u.searchParams.values(), ...u.pathname.split('/').reverse(), u.hash];
  }
  const found = parts.flatMap((p) => p.match(RUN) ?? []).filter(isSolanaAddress);
  const address = found.find((a) => !QUOTE_MINTS.has(a)) ?? found[0] ?? null;
  return address ? { address, problem: null } : { address: null, problem: null };
}

export function addressFromInput(raw: string): string | null {
  return readInput(raw).address;
}
