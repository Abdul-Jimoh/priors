import type { CheckResult } from './check';
import { base58Decode } from './solana/base58';
import { FATES } from './ui/fates';

/**
 * "Save this record on Solana": a transaction with one SPL Memo instruction carrying a short, factual summary of a
 * finished record. The visitor's wallet pays the network fee and signs it, so the summary sits on chain under their
 * own signature, with a link back to the full record. Priors never holds a key and takes no fee.
 */

/** SPL Memo program v2 (spl-memo crate, `spl_memo::id()`). */
export const MEMO_PROGRAM = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';
/** Solana's limit is the transaction size (1,232 bytes); keep the memo well inside it. */
export const MAX_MEMO_BYTES = 560;

/** The memo's text: what was checked, the launcher, the outcome counts, when, the data source and the full record's link. */
export function recordMemo(r: CheckResult, origin: string): string | null {
  if (!r.wallet || !r.record) return null;
  const rec = r.record;
  // Launches from the last day are too new to judge: counted apart, as the record's summary does.
  const tooNew = rec.fates['too-new'];
  const counts = FATES.filter((f) => f.fate !== 'too-new' && rec.fates[f.fate] > 0).map((f) => `${rec.fates[f.fate]} ${f.label.toLowerCase()}`);
  const judgedPast = rec.judged - tooNew;
  const n = rec.launches.length;
  const launched = rec.scan.complete
    ? `That wallet launched ${n} ${n === 1 ? 'token' : 'tokens'}`
    : `That wallet launched ${n} ${n === 1 ? 'token' : 'tokens'} in its latest ${rec.scan.transactions} transactions`;
  const judged =
    (judgedPast > 0 ? `; of ${judgedPast} judged: ${counts.join(', ')}` : '') + (tooNew > 0 ? `; ${tooNew} launched in the last day, too new to tell` : '');
  const when = new Date(r.checkedAt * 1000).toISOString().slice(0, 16).replace('T', ' ');
  const subject = r.kind === 'token' ? `Token ${r.input}, launched by wallet ${r.wallet}.` : `Wallet ${r.wallet}.`;
  const tail = ` Data: CoinGecko API. ${origin}/check/${r.input}`;
  const head = `Priors record, checked ${when} UTC. ${subject} ${launched}${judged}.`;
  const bytes = (t: string) => new TextEncoder().encode(t).length;
  if (bytes(head + tail) <= MAX_MEMO_BYTES) return head + tail;
  // Too long: shorten the summary, by whole characters and counting bytes, and always keep the source and the link.
  const chars = [...head];
  while (chars.length && bytes(chars.join('') + '…' + tail) > MAX_MEMO_BYTES) chars.pop();
  return chars.join('') + '…' + tail;
}

/** Solana's compact-u16 length prefix. */
function compactU16(n: number): number[] {
  const out: number[] = [];
  for (;;) {
    const byte = n & 0x7f;
    n >>= 7;
    if (n === 0) return [...out, byte];
    out.push(byte | 0x80);
  }
}

/**
 * A legacy transaction, unsigned, in wire format: the payer signs and pays, and the memo instruction lists the payer as
 * its one signer account, so the Memo program records who signed it.
 */
export function memoTransaction(payer: string, memo: string, recentBlockhash: string): Uint8Array {
  const payerKey = base58Decode(payer);
  const program = base58Decode(MEMO_PROGRAM);
  const blockhash = base58Decode(recentBlockhash);
  if (payerKey.length !== 32 || blockhash.length !== 32) throw new Error('payer and blockhash must be 32 bytes');
  const data = new TextEncoder().encode(memo);
  const message = [
    // Header: one required signature (the payer), no read-only signers, one read-only unsigned account (the program).
    1, 0, 1,
    ...compactU16(2), ...payerKey, ...program,
    ...blockhash,
    ...compactU16(1),
    // The instruction: program index 1, accounts [0] (the payer), then the memo bytes.
    1, ...compactU16(1), 0, ...compactU16(data.length), ...data,
  ];
  // One empty signature slot for the wallet to fill.
  return Uint8Array.from([...compactU16(1), ...new Uint8Array(64), ...message]);
}
