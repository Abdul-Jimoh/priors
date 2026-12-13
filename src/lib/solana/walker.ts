import type { Rpc } from './rpc';
import { MAX_HISTORY_TXS } from '../limits';
import { creationsBy, parseCreations, type Creation, type ParsedTx } from './creations';

export interface WalkOptions {
  /** Stop after this many transactions and mark the walk partial. Bounds cost: Helius bills 10 credits per 100. */
  maxTransactions?: number;
  /** Time slices fetched in parallel. */
  slices?: number;
  pageSize?: number;
  /** Only read transactions at or after this block time (seconds). */
  since?: number;
  /** Signatures already counted by an earlier walk: skipped, not counted again. */
  skip?: ReadonlySet<string>;
  onProgress?: (p: { transactions: number; creations: number }) => void;
}

export interface WalkResult {
  wallet: string;
  creations: Creation[];
  /** Launchpad launches by other wallets inside this wallet's transactions (it took part, but neither created nor signed them). */
  alongside: Creation[];
  transactions: number;
  /** False when maxTransactions was reached before the whole history was read. */
  complete: boolean;
  /** Every successful transaction from this time (seconds) to the newest was read, with no gaps. Null if no whole second was. */
  readSince: number | null;
  /** Oldest and newest block times seen, in seconds. */
  oldest: number | null;
  newest: number | null;
  /** Signatures in the newest second, so a later top-up that re-reads that second can skip them. */
  newestSignatures: string[];
}

export interface Page<T> {
  data: T[];
  paginationToken: string | null;
}

interface SigRow {
  signature: string;
  blockTime: number | null;
}

/** Full jsonParsed transactions, version 1 included. */
export const FULL = { transactionDetails: 'full', encoding: 'jsonParsed', maxSupportedTransactionVersion: 1 } as const;

/**
 * Reads a wallet's successful transactions (Helius getTransactionsForAddress) and returns every token it created.
 * The history is cut into time slices that are read in parallel until half the budget is spent; any slices left are
 * then read one after another, newest first. A capped walk therefore reports one unbroken stretch, from the newest
 * transaction back to `readSince`, and counts only the transactions and launches inside it.
 */
export async function walkCreations(rpc: Rpc, wallet: string, opts: WalkOptions = {}): Promise<WalkResult> {
  const max = opts.maxTransactions ?? MAX_HISTORY_TXS;
  const pageSize = opts.pageSize ?? 100;
  const slices = Math.max(1, opts.slices ?? 4);

  const [newestPage, oldestPage] = await Promise.all([
    rpc.call<Page<SigRow>>('getTransactionsForAddress', [wallet, { limit: 1, sortOrder: 'desc', filters: { status: 'succeeded' } }]),
    rpc.call<Page<SigRow>>('getTransactionsForAddress', [wallet, { limit: 1, sortOrder: 'asc', filters: { status: 'succeeded' } }]),
  ]);
  const hi = newestPage.data[0]?.blockTime ?? null;
  const first = oldestPage.data[0]?.blockTime ?? null;
  const lo = first === null ? null : Math.max(first, opts.since ?? first);
  if (hi === null || lo === null || lo > hi) return { wallet, creations: [], alongside: [], transactions: 0, complete: true, readSince: lo, oldest: lo, newest: hi, newestSignatures: [] };

  // Half-open slices [start, end) that cover [lo, hi] exactly once, newest first.
  const span = hi + 1 - lo;
  const n = Math.min(slices, span);
  const bounds = Array.from({ length: n }, (_, i) => {
    const start = lo + Math.floor((span * i) / n);
    const end = lo + Math.floor((span * (i + 1)) / n);
    return { start, end };
  }).reverse();

  let seen = 0;
  let stopped = false;
  const found = new Map<string, Creation>();
  const others = new Map<string, Creation>();
  const signatures = new Set<string>(opts.skip ?? []);
  const atNewest: string[] = [];
  const times: number[] = [];
  let inFlight = 0;

  // Per slice: finished, the oldest block time read so far (pages come newest first), and where to resume.
  const progress = bounds.map((b) => ({ done: false, reached: b.end, token: undefined as string | null | undefined }));

  async function readSlice({ start, end }: { start: number; end: number }, i: number, budget: number) {
    let token = progress[i].token;
    do {
      // Pages already requested by other slices count against the budget before they arrive.
      if (seen + inFlight * pageSize >= budget) {
        progress[i].token = token;
        if (seen >= max) stopped = true;
        return;
      }
      inFlight++;
      const page = await rpc.call<Page<ParsedTx>>('getTransactionsForAddress', [
        wallet,
        { ...FULL, limit: pageSize, sortOrder: 'desc', paginationToken: token ?? undefined, filters: { status: 'succeeded', blockTime: { gte: start, lt: end } } },
      ]).finally(() => inFlight--);
      for (const tx of page.data) {
        const sig = tx.transaction.signatures[0];
        if (signatures.has(sig)) continue;
        signatures.add(sig);
        seen++;
        if (tx.blockTime != null) times.push(tx.blockTime);
        if (tx.blockTime === hi) atNewest.push(sig);
        if (tx.blockTime != null) progress[i].reached = Math.min(progress[i].reached, tx.blockTime);
        const own = creationsBy(tx, wallet);
        for (const c of own) if (!found.has(c.mint)) found.set(c.mint, c);
        for (const c of parseCreations(tx)) if (c.launchpad !== 'spl-token' && !own.some((o) => o.mint === c.mint) && !others.has(c.mint)) others.set(c.mint, c);
      }
      opts.onProgress?.({ transactions: seen, creations: found.size });
      token = page.data.length ? page.paginationToken : null;
    } while (token);
    progress[i].done = true;
  }

  // In parallel while half the budget lasts, then newest first, so the budget isn't spread over gaps.
  await Promise.all(bounds.map((b, i) => readSlice(b, i, Math.ceil(max / 2))));
  for (let i = 0; i < bounds.length && !stopped; i++) if (!progress[i].done) await readSlice(bounds[i], i, max);

  // Walk slices newest to oldest; coverage is contiguous until the first unfinished one.
  let readSince: number = hi + 1;
  for (let i = 0; i < bounds.length; i++) {
    if (progress[i].done) {
      readSince = bounds[i].start;
      continue;
    }
    // Block times are whole seconds and several transactions can share one: the oldest second reached
    // may be only partly read, so coverage starts at the next second.
    readSince = progress[i].reached + 1;
    break;
  }
  const complete = !stopped && progress.every((p) => p.done);

  const byTime = (a: Creation, b: Creation) => (b.blockTime ?? 0) - (a.blockTime ?? 0);
  const newestSignatures = atNewest;
  if (complete) {
    const creations = [...found.values()].sort(byTime);
    const alongside = [...others.values()].filter((c) => !found.has(c.mint)).sort(byTime);
    return { wallet, creations, alongside, transactions: seen, complete, readSince: lo, oldest: lo, newest: hi, newestSignatures };
  }
  // Capped: keep only the unbroken stretch, so counts and dates describe what was actually read end to end.
  const since = readSince > hi ? null : readSince;
  const inside = (t: number | null | undefined) => since !== null && t != null && t >= since;
  const creations = [...found.values()].filter((c) => inside(c.blockTime)).sort(byTime);
  const alongside = [...others.values()].filter((c) => !found.has(c.mint) && inside(c.blockTime)).sort(byTime);
  const transactions = times.filter((t) => inside(t)).length;
  return { wallet, creations, alongside, transactions, complete, readSince: since, oldest: since, newest: hi, newestSignatures };
}
