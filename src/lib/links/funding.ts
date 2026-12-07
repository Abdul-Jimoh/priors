import { CoinGecko, NATIVE_SOL, type Source } from '../coingecko';
import type { ParsedIx, ParsedTx } from '../solana/creations';
import type { Rpc } from '../solana/rpc';
import { FULL, type Page } from '../solana/walker';

/** The first SOL that reached a wallet: who sent it, in which transaction, and which source showed it. */
export interface Funding {
  wallet: string;
  from: string;
  tx: string;
  at: number; // seconds
  sol: number;
  foundBy: ('coingecko' | 'chain')[];
}

/** One incoming native SOL transfer as CoinGecko lists it. */
export interface CgTransfer {
  from: string;
  tx: string;
  at: number;
  sol: number;
}

export interface FundingDeps {
  /** The wallet's oldest successful transactions, oldest first (normally Helius getTransactionsForAddress). */
  oldestTxs: (wallet: string) => Promise<ParsedTx[]>;
  /** Incoming native SOL between two times, seconds (normally CoinGecko wallet transfers). */
  incomingSol: (wallet: string, from: number, to: number) => Promise<{ transfers: CgTransfer[]; source: Source | null }>;
  now?: () => number;
}

/**
 * Windows after a wallet's first transaction in which CoinGecko is asked for incoming SOL, tried in turn until one
 * has any. CoinGecko lists transfers newest first, a page at a time, so a narrow window keeps the first funding on
 * the first page even for wallets that receive a lot.
 */
export const FUNDING_WINDOWS_SECONDS = [3600, 86_400, 7 * 86_400] as const;
/**
 * Smaller amounts are not counted as funding: dust is sprayed at many wallets at once (often to plant look-alike
 * addresses in their history), so the sender says nothing about who owns the wallet.
 */
export const MIN_FUNDING_SOL = 0.01;

/** Oldest transactions read on chain when looking for the first funding. */
export const OLDEST_TXS = 50;

const SYSTEM = '11111111111111111111111111111111';

/** The first SOL of at least `minSol` moved into `wallet` by a system transfer or account creation, top-level or inner. */
export function solInto(tx: ParsedTx, wallet: string, minSol = Number.MIN_VALUE): { from: string; sol: number } | null {
  if (tx.meta?.err) return null;
  const ixs: ParsedIx[] = [...tx.transaction.message.instructions, ...(tx.meta?.innerInstructions ?? []).flatMap((x) => x.instructions)];
  for (const ix of ixs) {
    if (ix.programId !== SYSTEM || typeof ix.parsed !== 'object' || !ix.parsed?.info) continue;
    const { type, info } = ix.parsed as { type?: string; info: Record<string, unknown> };
    const to = type === 'transfer' || type === 'transferWithSeed' ? info.destination : type === 'createAccount' || type === 'createAccountWithSeed' ? info.newAccount : null;
    const from = info.source;
    const sol = Number(info.lamports) / 1e9;
    if (to === wallet && typeof from === 'string' && from !== wallet && sol >= minSol) return { from, sol };
  }
  return null;
}

/**
 * Who first sent SOL to a wallet. The chain's oldest transactions and CoinGecko's transfer list are both read;
 * the earlier funding wins, and when both show the same transaction both are credited.
 */
export async function firstFunding(deps: FundingDeps, wallet: string): Promise<{ funding: Funding | null; firstTxAt: number | null; sources: Source[] }> {
  const now = deps.now?.() ?? Math.floor(Date.now() / 1000);
  const txs = await deps.oldestTxs(wallet);
  const firstTxAt = txs.find((t) => t.blockTime != null)?.blockTime ?? null;

  let chain: Funding | null = null;
  for (const t of txs) {
    const s = solInto(t, wallet, MIN_FUNDING_SOL);
    if (s && t.blockTime != null) {
      chain = { wallet, from: s.from, sol: s.sol, tx: t.transaction.signatures[0], at: t.blockTime, foundBy: ['chain'] };
      break;
    }
  }

  const sources: Source[] = [];
  let cg: Funding | null = null;
  if (firstTxAt !== null) {
    const from = firstTxAt - 60;
    for (const w of FUNDING_WINDOWS_SECONDS) {
      // CoinGecko refuses a window that ends in the future.
      const to = Math.min(firstTxAt + w, now - 60);
      if (to <= from) break;
      const r = await deps.incomingSol(wallet, from, to);
      if (r.source) sources.push(r.source);
      const earliest = r.transfers.filter((x) => x.from !== wallet && x.sol >= MIN_FUNDING_SOL).sort((a, b) => a.at - b.at)[0];
      if (earliest) {
        cg = { wallet, ...earliest, foundBy: ['coingecko'] };
        break;
      }
      if (to < firstTxAt + w) break; // the window already reaches now
    }
  }

  let funding: Funding | null;
  if (chain && cg && chain.tx === cg.tx) funding = { ...chain, foundBy: ['coingecko', 'chain'] };
  else if (chain && cg) funding = cg.at < chain.at ? cg : chain;
  else funding = chain ?? cg;
  return { funding, firstTxAt, sources };
}

/** FundingDeps over Helius and CoinGecko. */
export function fundingDeps(rpc: Rpc, cg: CoinGecko): FundingDeps {
  return {
    oldestTxs: async (wallet) =>
      (await rpc.call<Page<ParsedTx>>('getTransactionsForAddress', [wallet, { ...FULL, limit: OLDEST_TXS, sortOrder: 'asc', filters: { status: 'succeeded' } }])).data,
    incomingSol: async (wallet, from, to) => {
      const r = await cg.walletTransfers(wallet, { direction: 'in', token: NATIVE_SOL, perPage: 300, from: String(from), to: String(to) });
      const transfers = (r.data.data ?? []).map((d) => ({
        from: d.attributes.from_address,
        tx: d.attributes.tx_hash,
        at: Math.floor(Date.parse(d.attributes.block_timestamp) / 1000),
        sol: Number(d.attributes.amount ?? Number(d.attributes.amount_raw) / 1e9),
      }));
      return { transfers, source: r.source };
    },
  };
}
