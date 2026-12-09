import type { Metadata, Viewport } from 'next';
import { Inter, Inter_Tight, JetBrains_Mono } from 'next/font/google';
import Link from 'next/link';
import { CoinGeckoCredit } from '@/components/identity';
import './globals.css';

const display = Inter_Tight({ subsets: ['latin'], variable: '--font-display', weight: ['500', '600'] });
const body = Inter({ subsets: ['latin'], variable: '--font-body' });
const mono = JetBrains_Mono({ subsets: ['latin'], variable: '--font-mono', weight: ['400', '500'] });

const site = process.env.SITE_URL && URL.canParse(process.env.SITE_URL) ? new URL(process.env.SITE_URL) : undefined;

export const metadata: Metadata = {
  metadataBase: site,
  title: { default: 'Priors: see who launched a Solana token, and what they launched before', template: '%s · Priors' },
  description:
    'Paste any Solana token. Priors finds the wallet that launched it and shows what happened to everything else that wallet launched, read from the chain and judged with CoinGecko market data.',
  openGraph: { siteName: 'Priors', type: 'website' },
  twitter: { card: 'summary_large_image' },
};

export const viewport: Viewport = { themeColor: '#f5f2eb', width: 'device-width', initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${display.variable} ${body.variable} ${mono.variable}`}>
      <body>
        <header className="site-header">
          <div className="page">
            <Link href="/" className="wordmark">Priors</Link>
            <nav className="nav" aria-label="Main">
              <Link href="/wallet">Check a wallet</Link>
              <Link href="/how-it-works">How it works</Link>
              <Link href="/developers" className="hide-sm">Developers</Link>
            </nav>
          </div>
        </header>
        <main>{children}</main>
        <footer className="site-footer">
          <div className="page">
            <div className="footer-grid">
              <div>
                <p style={{ maxWidth: 420 }} className="muted">
                  Priors reads public Solana data and CoinGecko market data. It states facts about wallets and the tokens they launched. It is research, not
                  financial advice, and it never says who a wallet belongs to.
                </p>
                <p style={{ marginTop: 16 }}>
                  <CoinGeckoCredit />
                </p>
              </div>
              <div>
                <h4>Use it</h4>
                <ul>
                  <li><Link href="/">Look up a token</Link></li>
                  <li><Link href="/wallet">Check a wallet</Link></li>
                  <li><Link href="/how-it-works#blink">Use it from X (Blink)</Link></li>
                </ul>
              </div>
              <div>
                <h4>Learn</h4>
                <ul>
                  <li><Link href="/how-it-works">How it works</Link></li>
                  <li><Link href="/how-it-works#limits">What it can't tell you</Link></li>
                  <li><Link href="/developers">Developers</Link></li>
                </ul>
              </div>
            </div>
            <div className="footer-wordmark" aria-hidden>Priors</div>
          </div>
        </footer>
      </body>
    </html>
  );
}
