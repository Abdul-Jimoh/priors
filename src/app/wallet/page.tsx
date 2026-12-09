import type { Metadata } from 'next';
import { ConnectWallet } from '@/components/ConnectWallet';
import { SearchBox } from '@/components/SearchBox';
import styles from './wallet.module.css';

export const metadata: Metadata = {
  title: 'Check what a wallet holds',
  description: 'Paste a Solana wallet and see the tokens in it, valued with CoinGecko data, with a one-tap look at who launched each one.',
};

export default function WalletStart() {
  return (
    <section className={`page ${styles.start}`}>
      <p className="eyebrow">Check what you hold</p>
      <h1 className={`display ${styles.title}`}>What&apos;s in your wallet, and who made it?</h1>
      <p className={styles.lede}>
        Paste a Solana wallet address. You&apos;ll see the tokens it holds, what they&apos;re worth by CoinGecko&apos;s prices, and a button to look up who launched each one.
      </p>
      <div className={styles.searchWrap}>
        <SearchBox mode="wallet" autoFocus />
      </div>
      <ConnectWallet />
      <ol className={styles.tips}>
        <li>
          <strong>Where to find your address.</strong> In Phantom, Solflare or Backpack, tap your account name to copy it. It&apos;s public: sharing it can&apos;t move
          your funds.
        </li>
        <li>
          <strong>Airdropped tokens sink to the bottom.</strong> Tokens are ordered by what their markets could actually pay, so a spam token &ldquo;worth&rdquo;
          millions on an empty market doesn&apos;t sit on top.
        </li>
      </ol>
    </section>
  );
}
