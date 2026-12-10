import type { Metadata, Viewport } from 'next';
import { Geist, Inter_Tight, JetBrains_Mono } from 'next/font/google';
import { Reveals } from '@/components/Reveals';
import { SiteFooter } from '@/components/SiteFooter';
import { SiteHeader } from '@/components/SiteHeader';
import { SmoothScroll } from '@/components/SmoothScroll';
import './globals.css';

const display = Inter_Tight({ subsets: ['latin'], variable: '--font-display', weight: ['500', '600'] });
const body = Geist({ subsets: ['latin'], variable: '--font-body' });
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
    <html lang="en" className={`${display.variable} ${body.variable} ${mono.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: "document.documentElement.classList.add('js')" }} />
      </head>
      <body>
        <SmoothScroll />
        <SiteHeader />
        <Reveals />
        <main>{children}</main>
        <SiteFooter />
      </body>
    </html>
  );
}
