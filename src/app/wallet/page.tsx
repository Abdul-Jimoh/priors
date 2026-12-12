import type { Metadata } from 'next';
import Link from 'next/link';
import { ConnectWallet } from '@/components/ConnectWallet';
import { WalletSeal } from '@/components/identity';
import { Words } from '@/components/Reveals';
import { SearchBox } from '@/components/SearchBox';
import styles from './wallet.module.css';

export const metadata: Metadata = {
  title: 'Check what a wallet holds',
  description: 'Paste a Solana wallet and see the tokens in it, valued with CoinGecko data, with a one-tap look at who launched each one.',
};

/** Real wallets: the launchers of three of the home page's example tokens (found on chain; see test/fixtures/deployer). */
const EXAMPLES = [
  { address: 'EZX7c1hARBCiVTY62EJLEPwVsUaZWhmvKkuW3nxexidY', name: "Goatseus Maximus's launcher", shows: 'Hundreds of tokens, most of them airdropped' },
  { address: 'AqqyVxcy26YKrgi8xNzytxJ5ritCyVgpgpDgyD2A16Pg', name: "Gingy On Wheels's launcher", shows: 'A wallet that has launched hundreds of tokens' },
  { address: 'CmG77oUckdgjXwTXEanL24FXwcgU1YYzVhAaRc2BQMjc', name: "Marvel Coin's launcher", shows: 'The wallet that created Marvel Coin on chain' },
];

const TIPS = [
  {
    title: 'Where to find your address',
    text: "In Phantom, Solflare or Backpack, tap your account name to copy it. It's public: sharing it can't move your funds.",
  },
  {
    title: 'Nothing to sign',
    text: 'Connecting a wallet only reads its public address. Checking what it holds never asks for a signature or a transaction.',
  },
  {
    title: 'Airdropped tokens sink to the bottom',
    text: "Tokens are ordered by what their markets could actually pay, so a spam token “worth” millions on an empty market doesn't sit on top.",
  },
];

export default function WalletStart() {
  return (
    <section className={`page ${styles.start}`}>
      <div className={styles.startText}>
        <p className={styles.kicker} data-reveal data-intro>Check what you hold</p>
        <h1 className={`display ${styles.title}`} data-reveal="words" data-intro>
          <Words text="What's in your wallet, and who made it?" />
        </h1>
        <p className={styles.lede} data-reveal data-intro data-delay="0.3">
          Paste a Solana wallet address. You&apos;ll see the tokens it holds, what they&apos;re worth by CoinGecko&apos;s prices, and a button to look up who launched each one.
        </p>
        <div className={styles.searchWrap} data-reveal data-intro data-delay="0.45">
          <SearchBox mode="wallet" autoFocus />
        </div>
        <div data-reveal data-intro data-delay="0.55">
          <ConnectWallet />
        </div>
        <div className={styles.examples} data-reveal data-intro data-delay="0.65">
          <span className="muted">Not sure where to start? Try one:</span>
          <div className={styles.exampleList}>
            {EXAMPLES.map((e) => (
              <Link key={e.address} href={`/wallet/${e.address}`} className="chip" title={e.shows}>
                <WalletSeal address={e.address} size={28} />
                <span>{e.name}</span>
              </Link>
            ))}
          </div>
        </div>
      </div>
      <ol className={styles.tips} data-reveal data-intro data-delay="0.35">
        {TIPS.map((t, i) => (
          <li key={t.title}>
            <span className={styles.tipNo}>{String(i + 1).padStart(2, '0')}</span>
            <div>
              <strong>{t.title}</strong>
              <p>{t.text}</p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
