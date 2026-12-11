import type { Metadata } from 'next';
import Link from 'next/link';
import { isSolanaAddress } from '@/lib/solana/address';
import { HoldingsView } from './HoldingsView';

type Props = { params: Promise<{ address: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { address } = await params;
  return { title: isSolanaAddress(address) ? `What ${address.slice(0, 4)}…${address.slice(-4)} holds` : 'Not a Solana address' };
}

export default async function WalletPage({ params }: Props) {
  const { address } = await params;
  if (!isSolanaAddress(address)) {
    return (
      <section className="page" style={{ padding: 'clamp(32px, 5vw, 72px) 0 96px', minHeight: '60vh' }}>
        <h1 className="display" style={{ fontSize: 'clamp(44px, 6vw, 88px)', maxWidth: '14ch' }}>That isn&apos;t a Solana wallet address.</h1>
        <p style={{ marginTop: 20 }}>
          <Link href="/wallet" className="link">Try again</Link>
        </p>
      </section>
    );
  }
  return <HoldingsView address={address} />;
}
