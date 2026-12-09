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
      <section className="page" style={{ padding: '96px 0' }}>
        <h1 className="display" style={{ fontSize: 'clamp(40px, 6vw, 72px)' }}>That isn&apos;t a Solana wallet address.</h1>
        <p style={{ marginTop: 20 }}>
          <Link href="/wallet" className="link">Try again</Link>
        </p>
      </section>
    );
  }
  return <HoldingsView address={address} />;
}
