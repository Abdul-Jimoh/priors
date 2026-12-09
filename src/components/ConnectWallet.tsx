'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { isSolanaAddress } from '@/lib/solana/address';

type Provider = { connect: () => Promise<{ publicKey: { toString(): string } }>; publicKey?: { toString(): string } | null };

/** Solana wallets that inject a provider into the page (Phantom, Solflare, Backpack and wallets that copy Phantom's API). */
function findProvider(): Provider | null {
  const w = window as unknown as Record<string, unknown>;
  const candidates = [(w.phantom as { solana?: unknown } | undefined)?.solana, w.solflare, (w.backpack as { solana?: unknown } | undefined)?.solana, w.solana];
  return (candidates.find((p) => p && typeof (p as Provider).connect === 'function') as Provider | undefined) ?? null;
}

/**
 * Reads the address of the visitor's wallet, nothing else: connecting asks the wallet to share its public address,
 * and Priors never asks it to sign anything. Hidden when no wallet is installed (pasting the address works everywhere).
 */
export function ConnectWallet() {
  const router = useRouter();
  const [available, setAvailable] = useState(false);
  const [state, setState] = useState<'idle' | 'asking' | 'failed'>('idle');
  useEffect(() => setAvailable(!!findProvider()), []);
  if (!available) return null;

  async function connect() {
    const provider = findProvider();
    if (!provider) return;
    setState('asking');
    try {
      const { publicKey } = await provider.connect();
      const address = publicKey.toString();
      if (!isSolanaAddress(address)) throw new Error('not a Solana address');
      router.push(`/wallet/${address}`);
    } catch {
      setState('failed');
    }
  }

  return (
    <div style={{ display: 'flex', gap: 16, alignItems: 'center', flexWrap: 'wrap' }}>
      <button type="button" className="btn ghost" onClick={connect} disabled={state === 'asking'}>
        {state === 'asking' ? 'Waiting for your wallet…' : 'Use my connected wallet'}
      </button>
      <span className="muted" style={{ fontSize: 14 }}>
        {state === 'failed' ? 'The wallet didn’t share its address. You can paste it instead.' : 'Only reads your address. Nothing to sign.'}
      </span>
    </div>
  );
}
