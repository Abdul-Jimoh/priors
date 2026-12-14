import { Keypair, Transaction } from '@solana/web3.js';
import { describe, expect, it } from 'vitest';
import { checkActionResponse, saveActionResponse, savedResponse, type Action, type PostResponse, type TransactionResponse } from '@/lib/blink';
import { openCache } from '@/lib/cache';
import { check, type CheckResult } from '@/lib/check';
import { Checks } from '@/lib/checks';
import { MAX_MEMO_BYTES, MEMO_PROGRAM, memoTransaction, recordMemo } from '@/lib/memo';
import { replayCheckDeps, TOKEN as RECORDED } from '../support/check-replay';

const TOKEN = RECORDED.mint;

const ORIGIN = 'https://priors.example';
const PAYER = 'AqqyVxcy26YKrgi8xNzytxJ5ritCyVgpgpDgyD2A16Pg';
// A real mainnet blockhash's shape (32 bytes, base58); its value doesn't matter offline.
const BLOCKHASH = 'EkSnNWid2cvwEVnVx9aBqawnmiCNiDgp3gUdkDPTKN1N';

/** The real recorded check of 9vxvQnC4… (see check.test). */
const realResult = () => check(replayCheckDeps(), TOKEN, () => {});

describe('the record memo', () => {
  it('states the token, its launcher, the outcome counts, when, the source and the link, and nothing else', async () => {
    const r = await realResult();
    const memo = recordMemo(r, ORIGIN)!;
    expect(memo).toContain(`Token ${TOKEN}, launched by wallet ${r.wallet}.`);
    expect(memo).toContain(`launched ${r.record!.launches.length} tokens`);
    const tooNew = r.record!.fates['too-new'];
    expect(memo).toContain(`of ${r.record!.judged - tooNew} judged:`);
    // Launches from the last day are stated apart, never counted as judged.
    if (tooNew > 0) expect(memo).toContain(`; ${tooNew} launched in the last day, too new to tell`);
    expect(memo).not.toMatch(/judged:[^;]*too new/);
    expect(memo).toContain('Data: CoinGecko API.');
    expect(memo.endsWith(`${ORIGIN}/check/${TOKEN}`)).toBe(true);
    expect(new TextEncoder().encode(memo).length).toBeLessThanOrEqual(MAX_MEMO_BYTES);
    // Facts about a wallet, never a label about a person.
    expect(memo.toLowerCase()).not.toMatch(/scam|fraud|rug/);
  });

  it('says how much history was read when the walk stopped early', async () => {
    const r = await realResult();
    const partial: CheckResult = { ...r, record: { ...r.record!, scan: { ...r.record!.scan, complete: false, transactions: 10_000 } } };
    expect(recordMemo(partial, ORIGIN)).toContain('in its latest 10000 transactions');
  });

  it('shortens a summary that is too long by bytes, and keeps the source and the link back', async () => {
    const r = await realResult();
    const long: CheckResult = { ...r, input: TOKEN, record: { ...r.record!, scan: { ...r.record!.scan, complete: false, transactions: 10_000 } } };
    const origin = `https://priors.example/${'é'.repeat(140)}`; // multi-byte characters: 280 bytes
    const memo = recordMemo(long, origin)!;
    expect(new TextEncoder().encode(memo).length).toBeLessThanOrEqual(MAX_MEMO_BYTES);
    expect(memo).toContain('…');
    expect(memo.endsWith(`${origin}/check/${TOKEN}`)).toBe(true);
    expect(memo).toContain('Data: CoinGecko API.');
  });

  it('has nothing to save when no launcher was found', async () => {
    const r = await realResult();
    expect(recordMemo({ ...r, wallet: null, record: null }, ORIGIN)).toBeNull();
  });
});

describe('the memo transaction, decoded by @solana/web3.js', () => {
  it('is one Memo-program instruction, paid and signed by the visitor, carrying the memo bytes', () => {
    const memo = 'Priors record, test';
    const tx = Transaction.from(memoTransaction(PAYER, memo, BLOCKHASH));
    expect(tx.feePayer?.toBase58()).toBe(PAYER);
    expect(tx.recentBlockhash).toBe(BLOCKHASH);
    expect(tx.instructions).toHaveLength(1);
    const [ix] = tx.instructions;
    expect(ix.programId.toBase58()).toBe(MEMO_PROGRAM);
    expect(ix.keys).toEqual([expect.objectContaining({ isSigner: true, isWritable: true })]);
    expect(ix.keys[0].pubkey.toBase58()).toBe(PAYER);
    expect(new TextDecoder().decode(ix.data)).toBe(memo);
    expect(tx.signatures).toHaveLength(1);
    expect(tx.signatures[0].signature).toBeNull();
  });

  it('a wallet can sign it, and the signature verifies', () => {
    const wallet = Keypair.generate();
    const tx = Transaction.from(memoTransaction(wallet.publicKey.toBase58(), 'x'.repeat(400), BLOCKHASH));
    tx.sign(wallet);
    expect(tx.verifySignatures()).toBe(true);
    expect(tx.serialize().length).toBeLessThanOrEqual(1232);
  });

  it('a full-length memo still fits in one transaction', () => {
    const wallet = Keypair.generate();
    const tx = Transaction.from(memoTransaction(wallet.publicKey.toBase58(), 'x'.repeat(MAX_MEMO_BYTES), BLOCKHASH));
    tx.sign(wallet);
    expect(tx.serialize().length).toBeLessThanOrEqual(1232);
  });
});

describe('saving from the Blink', () => {
  const checks = () => {
    const deps = replayCheckDeps();
    return new Checks((input, onProgress) => check(deps, input, onProgress), openCache(':memory:'));
  };

  it('offers "Save this record on Solana" on the result card, as a transaction button', async () => {
    const c = checks();
    const res = await checkActionResponse(() => c, ORIGIN, TOKEN, () => {}, 30_000);
    const next = ((await res.json()) as PostResponse).links.next.action;
    expect(next.links!.actions).toContainEqual({ type: 'transaction', href: `/api/actions/save/${TOKEN}`, label: 'Save this record on Solana' });
  });

  it('returns the memo transaction for the stored record, with a follow-up card', async () => {
    const r = await realResult();
    const res = await saveActionResponse(async () => r, async () => BLOCKHASH, ORIGIN, TOKEN, { account: PAYER });
    expect(res.status).toBe(200);
    expect(res.headers.get('x-action-version')).toBe('2.4');
    const body = (await res.json()) as TransactionResponse;
    expect(body.type).toBe('transaction');
    expect(body.links?.next).toEqual({ type: 'post', href: `/api/actions/saved/${TOKEN}` });
    const tx = Transaction.from(Buffer.from(body.transaction, 'base64'));
    expect(tx.feePayer?.toBase58()).toBe(PAYER);
    expect(new TextDecoder().decode(tx.instructions[0].data)).toBe(recordMemo(r, ORIGIN));
  });

  it('never runs a check: without a stored record it asks to check again', async () => {
    const res = await saveActionResponse(async () => null, async () => BLOCKHASH, ORIGIN, TOKEN, { account: PAYER });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { message: string }).message).toMatch(/check the token again/i);
  });

  it('refuses a missing or malformed account, and a bad address, before reading anything', async () => {
    const never = async () => { throw new Error('should not be read'); };
    expect((await saveActionResponse(never, never, ORIGIN, TOKEN, {})).status).toBe(400);
    expect((await saveActionResponse(never, never, ORIGIN, TOKEN, { account: 'nope' })).status).toBe(400);
    expect((await saveActionResponse(never, never, ORIGIN, '0xabc', { account: PAYER })).status).toBe(400);
  });

  it('answers in plain words when the blockhash cannot be fetched', async () => {
    const r = await realResult();
    const res = await saveActionResponse(async () => r, async () => { throw new Error('rpc down https://rpc.example/?api-key=secret'); }, ORIGIN, TOKEN, { account: PAYER }, () => {});
    expect(res.status).toBe(503);
    expect(JSON.stringify(await res.json())).not.toContain('secret');
  });

  it('closes with a completed card linking the transaction', async () => {
    const sig = '5XsFhQyyC57rP1CZtDL9oM2KN3WExskUznKJQpZ8EdteYEnhcbndVhEZFR8tjnPSuaYR7neCu7hE2KBkUK8kihug';
    const card = (await savedResponse(ORIGIN, TOKEN, { signature: sig }).json()) as Action;
    expect(card.type).toBe('completed');
    expect(card.description).toContain(`https://explorer.solana.com/tx/${sig}`);
    const odd = (await savedResponse(ORIGIN, TOKEN, { signature: '<script>' }).json()) as Action;
    expect(odd.description).not.toContain('<script>');
  });
});
