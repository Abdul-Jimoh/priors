'use client';

import type { Wallet } from '@wallet-standard/base';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { isSolanaAddress } from '@/lib/solana/address';
import { connectAccount, declined, useSolanaWallets } from './useWallets';
import styles from './connect.module.css';

type State = { step: 'idle' } | { step: 'choose' } | { step: 'asking'; wallet: string } | { step: 'none' } | { step: 'failed'; message: string };

/**
 * Reads the address of the visitor's wallet, nothing else: connecting asks the wallet to share its public address,
 * and checking what it holds never asks it to sign anything. Always shown; without a wallet it says how to go on.
 */
export function ConnectWallet() {
  const router = useRouter();
  const wallets = useSolanaWallets();
  const [state, setState] = useState<State>({ step: 'idle' });

  async function connect(wallet: Wallet) {
    setState({ step: 'asking', wallet: wallet.name });
    try {
      const { address } = await connectAccount(wallet);
      if (!isSolanaAddress(address)) throw new Error('The wallet shared an address that is not a Solana address.');
      router.push(`/wallet/${address}`);
    } catch (e) {
      const message = (e as Error)?.message ?? '';
      setState({ step: 'failed', message: declined(message) ? 'The wallet didn’t share its address. You can paste it instead.' : 'That didn’t work. You can paste the address instead.' });
    }
  }

  const start = () => (wallets.length === 0 ? setState({ step: 'none' }) : wallets.length === 1 ? connect(wallets[0]) : setState({ step: 'choose' }));

  return (
    <div className={styles.row}>
      <span className={styles.or}>or</span>
      {state.step === 'choose' ? (
        wallets.map((w) => (
          <button key={w.name} type="button" className="btn ghost small" onClick={() => connect(w)}>
            {/* eslint-disable-next-line @next/next/no-img-element -- the wallet's own icon, a data URL */}
            <img src={w.icon} alt="" width={18} height={18} />
            {w.name}
          </button>
        ))
      ) : (
        <button type="button" className="btn ghost small" onClick={start} disabled={state.step === 'asking'}>
          {state.step === 'asking' ? `Waiting for ${state.wallet}…` : 'Connect your wallet'}
        </button>
      )}
      <span className={styles.note}>
        {state.step === 'none'
          ? 'No Solana wallet found in this browser. Install Phantom, Solflare or Backpack, or paste the address above.'
          : state.step === 'failed'
            ? state.message
            : 'Only reads your address. Nothing to sign.'}
      </span>
    </div>
  );
}
