'use client';

import { getWallets } from '@wallet-standard/app';
import type { Wallet, WalletAccount } from '@wallet-standard/base';
import { useEffect, useState } from 'react';

// The wallet-standard features Priors uses, typed here so pages don't load a Solana library.
export const CONNECT = 'standard:connect';
export const SIGN_AND_SEND = 'solana:signAndSendTransaction';
type Connect = { connect: () => Promise<{ accounts: readonly WalletAccount[] }> };
export type SignAndSend = {
  signAndSendTransaction: (input: { account: WalletAccount; transaction: Uint8Array; chain: string }) => Promise<readonly { signature: Uint8Array }[]>;
};

const isSolana = (w: Wallet) => w.chains.some((c) => c.startsWith('solana:')) && CONNECT in w.features;

/** Solana wallets installed in this browser (Phantom, Solflare, Backpack…), found through the wallet standard. */
export function useSolanaWallets(need?: string): Wallet[] {
  const [wallets, setWallets] = useState<Wallet[]>([]);
  useEffect(() => {
    const { get, on } = getWallets();
    const refresh = () => setWallets(get().filter((w) => isSolana(w) && (!need || need in w.features)));
    refresh();
    const offs = [on('register', refresh), on('unregister', refresh)];
    return () => offs.forEach((off) => off());
  }, [need]);
  return wallets;
}

/** Asks a wallet to share its accounts and returns its Solana account. Shares the public address only. */
export async function connectAccount(wallet: Wallet): Promise<WalletAccount> {
  const { accounts } = await (wallet.features[CONNECT] as Connect).connect();
  const account = accounts.find((a) => a.chains.some((c) => c.startsWith('solana:'))) ?? accounts[0];
  if (!account) throw new Error('The wallet did not share an account.');
  return account;
}

/** A wallet's "request rejected" error, said calmly. */
export const declined = (message: string) => /reject|denied|cancel/i.test(message);
