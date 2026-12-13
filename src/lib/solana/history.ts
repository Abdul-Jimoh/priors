import type { Cache } from '../cache';
import type { Rpc } from './rpc';
import { walkCreations, type WalkOptions, type WalkResult } from './walker';

/** Stored walks are kept a week; once older than FRESH_MS they are topped up with only the newer transactions. */
const KEEP_MS = 7 * 86_400_000;
export const FRESH_MS = 10 * 60_000;

export interface History extends WalkResult {
  /** When the stored walk was last brought up to date (ms). */
  updatedAt: number;
  /** True if this answer came from storage without reading the chain. */
  cached: boolean;
}

/**
 * A wallet's creations, read once and then kept up to date incrementally. Only a complete walk is topped up;
 * a capped walk is re-read in full when it goes stale, so the cap never hides history for good.
 */
export async function creationHistory(
  rpc: Rpc,
  cache: Cache,
  wallet: string,
  opts: WalkOptions & { now?: () => number } = {},
): Promise<History> {
  const now = opts.now ?? Date.now;
  // v2: walks also keep launches by other wallets found in this wallet's transactions.
  // v6: creations carry the transaction's signers (without the accounts it created); paid-for launches count.
  // v7: a capped walk counts only its unbroken stretch (transactions, launches, oldest).
  const key = `walk:v7:${wallet}`;
  const stored = await cache.get<History>(key).catch(() => null);
  if (stored && now() - stored.value.updatedAt < FRESH_MS) return { ...stored.value, cached: true };

  let result: WalkResult | null = null;
  const prev = stored?.value;
  if (prev?.complete && prev.newest !== null) {
    // Re-read from the newest second: more transactions may have landed in it after the last walk.
    const top = await walkCreations(rpc, wallet, { ...opts, since: prev.newest, skip: new Set(prev.newestSignatures) });
    if (top.complete) {
      const byMint = new Map(prev.creations.map((c) => [c.mint, c]));
      for (const c of top.creations) byMint.set(c.mint, c);
      const alongside = new Map(prev.alongside.map((c) => [c.mint, c]));
      for (const c of top.alongside) if (!byMint.has(c.mint)) alongside.set(c.mint, c);
      const newest = top.newest ?? prev.newest;
      result = {
        wallet,
        creations: [...byMint.values()].sort((a, b) => (b.blockTime ?? 0) - (a.blockTime ?? 0)),
        alongside: [...alongside.values()].filter((c) => !byMint.has(c.mint)).sort((a, b) => (b.blockTime ?? 0) - (a.blockTime ?? 0)),
        transactions: prev.transactions + top.transactions,
        complete: true,
        readSince: prev.readSince,
        oldest: prev.oldest,
        newest,
        newestSignatures: newest === prev.newest ? [...prev.newestSignatures, ...top.newestSignatures] : top.newestSignatures,
      };
    }
  }
  result ??= await walkCreations(rpc, wallet, opts);

  const history: History = { ...result, updatedAt: now(), cached: false };
  await cache.set(key, history, KEEP_MS).catch(() => undefined);
  return history;
}
