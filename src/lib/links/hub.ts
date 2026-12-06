import { fmtDuration } from '../fates/classify';
import type { ParsedIx, ParsedTx } from '../solana/creations';
import type { Rpc } from '../solana/rpc';
import { FULL, type Page } from '../solana/walker';

/**
 * When to stop following money: a wallet this busy is a hub (an exchange, a bridge, a bot, a payout service),
 * and the wallets it pays are strangers to each other. Measured on real funders (test/fixtures/funders/).
 * A false stop only hides a link; a false link would tie strangers together, so the rule errs towards stopping.
 */
export const HUB_RULES = {
  /** Signatures read to measure how busy a wallet is. */
  signatures: 1000,
  /** Busy: all of those signatures fall within this span. */
  busySpanSeconds: 24 * 3600,
  /** Recent transactions read for the payout check. */
  recentTxs: 100,
  /** Payout: SOL sent to at least this many different wallets in those transactions. */
  payoutRecipients: 100,
} as const;

export interface HubProfile {
  wallet: string;
  /** Signatures seen (at most HUB_RULES.signatures). */
  signatures: number;
  /** Newest minus oldest of those, seconds. */
  spanSeconds: number;
  /** Different wallets paid SOL in the latest HUB_RULES.recentTxs transactions. */
  recipients: number;
  hub: boolean;
  /** Plain words: why the wallet counts as a hub, or null. */
  reason: string | null;
}

export interface HubDeps {
  /** Block times of the latest signatures, newest first. */
  latestTimes: (wallet: string, limit: number) => Promise<number[]>;
  /** The latest successful transactions, newest first. */
  latestTxs: (wallet: string, limit: number) => Promise<ParsedTx[]>;
}

const SYSTEM = '11111111111111111111111111111111';

/** Wallets that `wallet` sent SOL to in these transactions (system transfers, top-level and inner). */
export function solRecipients(txs: ParsedTx[], wallet: string): Set<string> {
  const out = new Set<string>();
  for (const tx of txs) {
    if (tx.meta?.err) continue;
    const ixs: ParsedIx[] = [...tx.transaction.message.instructions, ...(tx.meta?.innerInstructions ?? []).flatMap((x) => x.instructions)];
    for (const ix of ixs) {
      if (ix.programId !== SYSTEM || typeof ix.parsed !== 'object' || !ix.parsed?.info) continue;
      const { type, info } = ix.parsed as { type?: string; info: Record<string, unknown> };
      const to = type === 'transfer' || type === 'transferWithSeed' ? info.destination : type === 'createAccount' || type === 'createAccountWithSeed' ? info.newAccount : null;
      if (info.source === wallet && typeof to === 'string' && to !== wallet) out.add(to);
    }
  }
  return out;
}

export function judgeHub(wallet: string, times: number[], txs: ParsedTx[]): HubProfile {
  const spanSeconds = times.length ? Math.max(...times) - Math.min(...times) : 0;
  const recipients = solRecipients(txs, wallet).size;
  const busy = times.length >= HUB_RULES.signatures && spanSeconds < HUB_RULES.busySpanSeconds;
  const payout = recipients >= HUB_RULES.payoutRecipients;
  const reason = busy
    ? `It made ${HUB_RULES.signatures.toLocaleString('en-US')} transactions in ${fmtDuration(spanSeconds)}, which is how exchanges and services behave.`
    : payout
      ? `It paid SOL to ${recipients} different wallets in its latest ${HUB_RULES.recentTxs} transactions, which is how payout services behave.`
      : null;
  return { wallet, signatures: times.length, spanSeconds, recipients, hub: busy || payout, reason };
}

export async function hubProfile(deps: HubDeps, wallet: string): Promise<HubProfile> {
  const [times, txs] = await Promise.all([deps.latestTimes(wallet, HUB_RULES.signatures), deps.latestTxs(wallet, HUB_RULES.recentTxs)]);
  return judgeHub(wallet, times, txs);
}

/** HubDeps over Helius. */
export function hubDeps(rpc: Rpc): HubDeps {
  return {
    latestTimes: async (wallet, limit) =>
      (await rpc.call<Page<{ blockTime: number | null }>>('getTransactionsForAddress', [wallet, { limit, sortOrder: 'desc' }])).data
        .map((r) => r.blockTime)
        .filter((t): t is number => t != null),
    latestTxs: async (wallet, limit) =>
      (await rpc.call<Page<ParsedTx>>('getTransactionsForAddress', [wallet, { ...FULL, limit, sortOrder: 'desc', filters: { status: 'succeeded' } }])).data,
  };
}
