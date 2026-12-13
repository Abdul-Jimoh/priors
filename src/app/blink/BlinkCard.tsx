'use client';

import type { Wallet, WalletAccount } from '@wallet-standard/base';
import { useEffect, useState } from 'react';
import type { Action, LinkedAction } from '@/lib/blink';
import { fillHref, linkify, missing, ownPath, readResponse, type Next } from '@/lib/blinkClient';
import { base58Encode } from '@/lib/solana/base58';
import { connectAccount, declined, SIGN_AND_SEND, useSolanaWallets, type SignAndSend } from '@/components/useWallets';
import styles from './blink.module.css';

const post = async (href: string, body: object): Promise<Next> => {
  const res = await fetch(href, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return readResponse(res.ok, await res.json().catch(() => null));
};

/**
 * The Priors Blink, drawn on Priors' own site from its own Action API: the same cards and buttons a Blink viewer shows
 * on X or in a wallet. Checking needs no wallet; saving asks the visitor's wallet to sign and pay the fee.
 */
export function BlinkCard({ start }: { start: string }) {
  const wallets = useSolanaWallets(SIGN_AND_SEND);
  const [card, setCard] = useState<Action | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [choosing, setChoosing] = useState<LinkedAction | null>(null);
  const [wallet, setWallet] = useState<{ wallet: Wallet; account: WalletAccount } | null>(null);

  useEffect(() => {
    let live = true;
    fetch(start)
      .then(async (res) => readResponse(res.ok, await res.json().catch(() => null)))
      .catch((): Next => ({ kind: 'error', message: 'The Action could not be reached. Please try again in a minute.' }))
      .then((next) => {
        if (!live) return;
        if (next.kind === 'card') setCard(next.card);
        else setError(next.kind === 'error' ? next.message : 'The Action sent an unexpected first card.');
      });
    return () => { live = false; };
  }, [start]);

  const follow = async (next: Next, signer: { wallet: Wallet; account: WalletAccount } | null) => {
    if (next.kind === 'card') { setCard(next.card); setValues({}); return; }
    if (next.kind === 'open') { window.open(next.url, '_blank', 'noopener'); return; }
    if (next.kind === 'error') { setError(next.message); return; }
    if (!signer) { setError('Connect a Solana wallet to sign this.'); return; }
    setNote(next.message ?? null);
    const transaction = Uint8Array.from(atob(next.transaction), (c) => c.charCodeAt(0));
    const [sent] = await (signer.wallet.features[SIGN_AND_SEND] as SignAndSend).signAndSendTransaction({ account: signer.account, transaction, chain: 'solana:mainnet' });
    const signature = base58Encode(sent.signature);
    setNote(null);
    if (next.next) await follow(await post(next.next, { account: signer.account.address, signature }), signer);
  };

  const run = async (link: LinkedAction, chosen?: Wallet) => {
    setError(null);
    setChoosing(null);
    const problem = missing(link, values);
    if (problem) { setError(problem); return; }
    const href = ownPath(fillHref(link.href, values));
    if (!href) { setError('This button points outside Priors, so it was not followed.'); return; }
    let signer = wallet;
    if (link.type === 'transaction' && !signer) {
      if (!chosen) {
        if (wallets.length === 0) { setError('Saving needs a Solana wallet: open this page in a browser with Phantom, Solflare or Backpack, or in a wallet’s own browser.'); return; }
        if (wallets.length > 1) { setChoosing(link); return; }
      }
      const w = chosen ?? wallets[0];
      setBusy(link.label);
      try {
        signer = { wallet: w, account: await connectAccount(w) };
        setWallet(signer);
      } catch (e) {
        setBusy(null);
        setError(declined(String((e as Error)?.message)) ? 'Nothing was sent: the wallet request was declined.' : 'The wallet did not connect.');
        return;
      }
    }
    setBusy(link.label);
    try {
      // The spec has every POST carry the visitor's account; checking doesn't need one, so it's sent when known.
      await follow(await post(href, signer ? { account: signer.account.address } : {}), signer);
    } catch (e) {
      const message = String((e as Error)?.message ?? '');
      setError(declined(message) ? 'Nothing was sent: the wallet request was declined.' : 'Something went wrong. Please try again.');
    } finally {
      setBusy(null);
      setNote(null);
    }
  };

  if (!card) {
    return (
      <div className={styles.card} aria-busy={!error}>
        <div className={styles.cardBody}>{error ? <p className={styles.error}>{error}</p> : <p className="muted">Loading the Action…</p>}</div>
      </div>
    );
  }

  const done = card.type === 'completed';
  const buttons = card.links?.actions ?? [{ type: 'post' as const, href: '', label: card.label }];
  const inputs = buttons.flatMap((b) => b.parameters ?? []);

  return (
    <article className={styles.card} aria-live="polite">
      {/* eslint-disable-next-line @next/next/no-img-element -- the Action's own icon, as a Blink viewer shows it */}
      <img className={styles.icon} src={card.icon} alt="" />
      <div className={styles.cardBody}>
        <p className={styles.domain}>thepriors.site</p>
        <h2 className={styles.cardTitle}>{card.title}</h2>
        <p className={styles.description}>
          {linkify(card.description).map((p, i) =>
            p.href ? <a key={i} className="link" href={p.href} target="_blank" rel="noopener">{p.href.includes('/tx/') ? 'the transaction on Solana Explorer' : p.text}</a> : <span key={i}>{p.text}</span>,
          )}
        </p>
        {card.error && <p className={styles.error}>{card.error.message}</p>}

        {inputs.map((p) => (
          <label key={p.name} className={styles.field}>
            <input
              aria-label={p.label ?? p.name}
              value={values[p.name] ?? ''}
              onChange={(e) => setValues((v) => ({ ...v, [p.name]: e.target.value }))}
              placeholder={p.label ?? p.name}
              autoComplete="off"
              spellCheck={false}
              disabled={!!busy || done}
            />
          </label>
        ))}

        {choosing ? (
          <div className={styles.buttons}>
            {wallets.map((w) => (
              <button key={w.name} type="button" className="btn ghost small" onClick={() => run(choosing, w)}>
                {/* eslint-disable-next-line @next/next/no-img-element -- the wallet's own icon, a data URL */}
                <img src={w.icon} alt="" width={18} height={18} />
                {w.name}
              </button>
            ))}
          </div>
        ) : (
          <div className={styles.buttons}>
            {buttons.map((b) => (
              <button
                key={b.label + b.href}
                type="button"
                className={b === buttons[0] && !done ? 'btn' : 'btn ghost'}
                disabled={done || card.disabled || !!busy}
                onClick={() => run(b)}
              >
                {busy === b.label ? (b.type === 'transaction' ? 'Waiting for your wallet…' : 'Working…') : b.label}
                {b.type === 'external-link' && <span aria-hidden> ↗</span>}
              </button>
            ))}
          </div>
        )}
        {note && <p className="muted">{note}</p>}
        {error && <p className={styles.error}>{error}</p>}
      </div>
    </article>
  );
}
