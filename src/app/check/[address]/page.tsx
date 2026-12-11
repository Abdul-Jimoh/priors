import type { Metadata } from 'next';
import Link from 'next/link';
import { SearchBox } from '@/components/SearchBox';
import { isSolanaAddress } from '@/lib/solana/address';
import { CheckView } from './CheckView';

type Props = { params: Promise<{ address: string }> };

const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { address } = await params;
  if (!isSolanaAddress(address)) return { title: 'Not a Solana address' };
  return {
    title: `Who launched ${short(address)}?`,
    description: `The on-chain record of the wallet that launched ${address}: what happened to the other tokens it launched, judged with CoinGecko market data.`,
  };
}

export default async function CheckPage({ params }: Props) {
  const { address } = await params;
  if (!isSolanaAddress(address)) {
    return (
      <section className="page" style={{ padding: 'clamp(32px, 5vw, 72px) 0 96px', minHeight: '60vh' }}>
        <p className="eyebrow">Look up a token</p>
        <h1 className="display" style={{ fontSize: 'clamp(44px, 6vw, 88px)', marginTop: 16, maxWidth: '14ch' }}>That isn&apos;t a Solana address.</h1>
        <p className="muted" style={{ marginTop: 20, maxWidth: 560 }}>
          A Solana address is 32 to 44 letters and digits. Paste the token&apos;s address or a link to its page. For example:
        </p>
        <p className="mono" style={{ marginTop: 8, overflowWrap: 'anywhere' }}>CzLSujWBLFsSjncfkh59rUFqvafWcY5tzedWJSuypump</p>
        <div style={{ marginTop: 32, maxWidth: 760 }}>
          <SearchBox autoFocus />
        </div>
        <p style={{ marginTop: 16 }}>
          <Link href="/" className="link">Back to the start</Link>
        </p>
      </section>
    );
  }
  return <CheckView address={address} />;
}
