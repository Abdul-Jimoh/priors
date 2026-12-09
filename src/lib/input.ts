import { isSolanaAddress } from './solana/address';

/** Mints people paste alongside the token they mean (the other side of a swap): never the one to check. */
const QUOTE_MINTS = new Set([
  'So11111111111111111111111111111111111111112', // wrapped SOL
  'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', // USDC
  'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB', // USDT
]);

const CANDIDATE = /[1-9A-HJ-NP-Za-km-z]{32,44}/g;

/**
 * The Solana address in what someone pasted: a bare address, or a link to a token page (pump.fun, Birdeye, Jupiter,
 * GeckoTerminal, Solscan, Solana Explorer and the like). In a swap link the token is the side that is not SOL or a
 * dollar stablecoin. Null when there is no address in it.
 */
export function addressFromInput(raw: string): string | null {
  const s = raw.trim();
  if (!s) return null;
  if (isSolanaAddress(s)) return s;

  let parts: string[] = [s];
  if (URL.canParse(s) || URL.canParse(`https://${s}`)) {
    const u = new URL(URL.canParse(s) ? s : `https://${s}`);
    // Query values first (?outputMint=…), then the path from its last segment back (/coin/<mint>, /token/<mint>).
    parts = [...u.searchParams.values(), ...u.pathname.split('/').reverse(), u.hash];
  }
  const found = parts.flatMap((p) => p.match(CANDIDATE) ?? []).filter(isSolanaAddress);
  return found.find((a) => !QUOTE_MINTS.has(a)) ?? found[0] ?? null;
}
