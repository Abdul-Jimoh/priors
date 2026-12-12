'use client';

import { getWallets } from '@wallet-standard/app';
import type { Wallet, WalletAccount } from '@wallet-standard/base';
import { useEffect, useState } from 'react';
import { base58Encode } from '@/lib/solana/base58';
import styles from './check.module.css';

// The two wallet-standard features this needs, typed here so the page doesn't load a Solana library.
const CONNECT = 'standard:connect';
const SIGN_AND_SEND = 'solana:signAndSendTransaction';
type Connect = { connect: () => Promise<{ accounts: readonly WalletAccount[] }> };
type SignAndSend = {
  signAndSendTransaction: (input: { account: WalletAccount; transaction: Uint8Array; chain: string }) => Promise<readonly { signature: Uint8Array }[]>;
};

type State =
  | { step: 'idle' }
  | { step: 'choose' }
  | { step: 'working'; wallet: string }
  | { step: 'done'; signature: string }
  | { step: 'error'; message: string };

const canSave = (w: Wallet) => w.chains.some((c) => c.startsWith('solana:')) && CONNECT in w.features && SIGN_AND_SEND in w.features;

/**
 * "Save this record on Solana": the visitor's wallet signs and pays for a memo transaction holding the record's
 * summary (built by /api/actions/save, the same endpoint the Blink uses). Nothing happens without their approval.
 */
export function SaveOnSolana({ address }: { address: string }) {
  const [wallets, setWallets] = useState<Wallet[]>([]);
  const [state, setState] = useState<State>({ step: 'idle' });

  useEffect(() => {
    const { get, on } = getWallets();
    const refresh = () => setWallets(get().filter(canSave));
    refresh();
    const offs = [on('register', refresh), on('unregister', refresh)];
    return () => offs.forEach((off) => off());
  }, []);

  const save = async (wallet: Wallet) => {
    setState({ step: 'working', wallet: wallet.name });
    try {
      const { accounts } = await (wallet.features[CONNECT] as Connect).connect();
      const account = accounts.find((a) => a.chains.some((c) => c.startsWith('solana:'))) ?? accounts[0];
      if (!account) throw new Error('The wallet did not share an account.');
      const res = await fetch(`/api/actions/save/${address}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ account: account.address }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok || body?.type !== 'transaction') throw new Error(body?.message ?? 'The transaction could not be prepared. Please try again.');
      const transaction = Uint8Array.from(atob(body.transaction), (c) => c.charCodeAt(0));
      const [sent] = await (wallet.features[SIGN_AND_SEND] as SignAndSend).signAndSendTransaction({ account, transaction, chain: 'solana:mainnet' });
      setState({ step: 'done', signature: base58Encode(sent.signature) });
    } catch (e) {
      const message = (e as Error)?.message ?? '';
      // A wallet's "user rejected" error is not a failure worth alarming anyone about.
      setState({ step: 'error', message: /reject|denied|cancel/i.test(message) ? 'Nothing was sent: the wallet request was declined.' : message || 'Something went wrong. Please try again.' });
    }
  };

  const start = () => (wallets.length === 1 ? save(wallets[0]) : setState({ step: 'choose' }));

  return (
    <div className={styles.save}>
      <div>
        <h3>Save this record on Solana</h3>
        <p className="muted">
          Your wallet signs a small transaction that writes this record&apos;s summary on chain, with a link back here. It costs only the network fee, and
          Priors takes nothing.
        </p>
      </div>
      {state.step === 'done' ? (
        <p className={styles.saveDone}>
          Saved.{' '}
          <a className="link" href={`https://explorer.solana.com/tx/${state.signature}`} target="_blank" rel="noopener">
            See the transaction on Solana Explorer
          </a>
        </p>
      ) : wallets.length === 0 ? (
        <p className="muted">Open this page in a Solana wallet&apos;s browser, or in a browser with Phantom, Solflare or Backpack, to save it.</p>
      ) : state.step === 'choose' ? (
        <div className={styles.saveWallets}>
          {wallets.map((w) => (
            <button key={w.name} type="button" className="btn ghost small" onClick={() => save(w)}>
              {/* eslint-disable-next-line @next/next/no-img-element -- the wallet's own icon, a data URL */}
              <img src={w.icon} alt="" width={18} height={18} />
              {w.name}
            </button>
          ))}
        </div>
      ) : (
        <button type="button" className="btn ghost" onClick={start} disabled={state.step === 'working'}>
          {state.step === 'working' ? `Waiting for ${state.wallet}…` : 'Save on Solana'}
        </button>
      )}
      {state.step === 'error' && <p className={styles.saveError}>{state.message}</p>}
    </div>
  );
}
