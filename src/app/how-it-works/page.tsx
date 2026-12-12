import type { Metadata } from 'next';
import Link from 'next/link';
import { DocNav } from '@/components/DocNav';
import { CoinGeckoCredit } from '@/components/identity';
import { Words } from '@/components/Reveals';
import { RULES } from '@/lib/fates/classify';
import { MAX_HISTORY_TXS } from '@/lib/limits';
import { FUNDING_SIBLING_WINDOW, SERVICE_PARTNERS } from '@/lib/links/cluster';
import { MIN_FUNDING_SOL } from '@/lib/links/funding';
import { HUB_RULES } from '@/lib/links/hub';
import { FATES } from '@/lib/ui/fates';
import styles from './how.module.css';

export const metadata: Metadata = {
  title: 'How it works',
  description: 'How Priors finds who launched a Solana token, judges what happened to their other tokens, and links wallets, with every rule written out.',
};

const pct = (x: number) => `${Math.round(x * 100)}%`;

const SECTIONS = [
  { id: 'launcher', label: 'Who launched it' },
  { id: 'launches', label: 'What else they launched' },
  { id: 'rules', label: 'What happened to each' },
  { id: 'ties', label: 'Tied wallets' },
  { id: 'blink', label: 'Using it from X' },
  { id: 'limits', label: "What it can't tell you" },
];
const no = (id: string) => String(SECTIONS.findIndex((x) => x.id === id) + 1).padStart(2, '0');

export default function HowItWorks() {
  return (
    <article className={`page ${styles.article}`}>
      <header className={styles.head}>
        <p className={styles.kicker} data-reveal data-intro>How it works</p>
        <h1 className={`display ${styles.title}`} data-reveal="words" data-intro>
          <Words text="Every number, and where it comes from." />
        </h1>
        <p className={styles.lede} data-reveal data-intro data-delay="0.3">
          Priors only uses public data: the Solana blockchain, and CoinGecko&apos;s market data for Solana tokens. The same rules apply to every token, and they&apos;re all
          on this page.
        </p>
      </header>

      <div className={styles.layout}>
      <DocNav items={SECTIONS} />
      <div className={styles.content}>

      <section id="launcher" className={styles.section}>
        <p className={styles.secNo}>{no('launcher')}</p>
        <h2>Who launched it</h2>
        <div className={styles.body}>
          <p>
            Every Solana token starts with a transaction that creates it. Priors reads the token&apos;s first transactions and finds that one. It names the wallet that
            created the token, and that wallet signed it. Priors reads launches from pump.fun, Meteora, Raydium LaunchLab and plain token mints.
          </p>
          <p>
            CoinGecko also lists a &ldquo;developer&rdquo; for many tokens. Priors checks it against the chain and tells you when the two disagree. The chain wins,
            because anyone can see that transaction.
          </p>
          <p>
            If the wallet named as creator didn&apos;t sign the launch, someone else launched it in that wallet&apos;s name. Priors then follows the wallet that signed, and
            says so.
          </p>
        </div>
      </section>

      <section id="launches" className={styles.section}>
        <p className={styles.secNo}>{no('launches')}</p>
        <h2>What else they launched</h2>
        <div className={styles.body}>
          <p>
            Priors reads that wallet&apos;s transactions, newest first, and picks out every token launch it signed or paid for. For very busy wallets it reads the latest
            {' '}{MAX_HISTORY_TXS.toLocaleString('en-US')} transactions and tells you it stopped there.
          </p>
          <p>
            A launch counts as theirs only if they signed it or paid for it. Wallets that merely bought into a launch in the same transaction, or that another wallet
            named without their signature, don&apos;t get the launch counted against them.
          </p>
          <p>The newest 60 launches old enough to judge are judged in each check, so a check stays quick.</p>
        </div>
      </section>

      <section id="rules" className={styles.section}>
        <p className={styles.secNo}>{no('rules')}</p>
        <h2>What happened to each</h2>
        <div className={styles.body}>
          <p>
            For each past token, Priors reads CoinGecko&apos;s on-chain data: its pools, its minute and hour price candles, and when liquidity was added or removed.
            Each token gets exactly one of these outcomes:
          </p>
          <ol className={styles.rules}>
            {FATES.filter((f) => f.fate !== 'not-tracked').map((f) => (
              <li key={f.fate} style={{ ['--fate' as string]: f.color }}>
                <strong>
                  <span className="fate-dot" style={{ background: f.color }} />
                  {f.label}
                </strong>
                <p className="muted">{f.meaning}</p>
              </li>
            ))}
          </ol>
          <p>
            <strong>A fall that didn&apos;t last isn&apos;t a fall.</strong> If a token dropped {pct(1 - RULES.collapseFraction)} but later traded above the high it fell
            from, with at least ${RULES.activeMinCandleUsd} traded in that candle, it isn&apos;t counted as falling within a day. The record says it fell and came back.
          </p>
          <p>
            <strong>&ldquo;Stopped trading&rdquo;</strong> means no hour with at least ${RULES.activeMinCandleUsd} traded in the last day. Stray one-cent trades long after
            a token died don&apos;t count as trading.
          </p>
          <p>
            <strong>No trading data:</strong> {FATES.find((f) => f.fate === 'not-tracked')!.meaning} That suggests it never traded; it doesn&apos;t prove it.
          </p>
          <CoinGeckoCredit />
        </div>
      </section>

      <section id="ties" className={styles.section}>
        <p className={styles.secNo}>{no('ties')}</p>
        <h2>Tied wallets</h2>
        <div className={styles.body}>
          <p>Priors links wallets only through transactions you can open yourself. Each tie shows its evidence.</p>
          <ul className={styles.list}>
            <li><strong>Its funder:</strong> the wallet that sent the launcher its first SOL ({MIN_FUNDING_SOL} SOL or more; smaller amounts are dust anyone can send).</li>
            <li><strong>Funded around the same time:</strong> other wallets that funder paid within {FUNDING_SIBLING_WINDOW / 86_400} days, if they launched tokens too.</li>
            <li><strong>Launched together:</strong> wallets that signed the same launch transactions as the launcher.</li>
          </ul>
          <p>
            <strong>The trail stops at busy wallets.</strong> Exchanges and payment services fund thousands of strangers, so linking through them would tie unrelated
            people together. A wallet counts as a hub when its last {HUB_RULES.signatures.toLocaleString('en-US')} transactions all happened within{' '}
            {HUB_RULES.busySpanSeconds / 3600} hours, or when it paid {HUB_RULES.payoutRecipients}+ different wallets in its last {HUB_RULES.recentTxs} transactions. A
            wallet that launched with {SERVICE_PARTNERS}+ different partners is treated as a launch service, and nobody is linked through it.
          </p>
        </div>
      </section>

      <section id="blink" className={styles.section}>
        <p className={styles.secNo}>{no('blink')}</p>
        <h2>Using it from X</h2>
        <div className={styles.body}>
          <p>
            Priors is also a Solana Action, or &ldquo;Blink&rdquo;. When a Priors link is shared on X, Blink-aware wallets and extensions show it as a card with a
            button. Pressing it runs the check right there and shows the record&apos;s summary. Checking needs no transaction and nothing to sign.
          </p>
          <p>
            <strong>Saving a record on Solana</strong> is the one optional step that uses a transaction. On the record page or in the Blink, your wallet can sign a
            memo transaction (Solana&apos;s Memo program) that writes the record&apos;s summary on chain, with when it was checked and a link back to the full
            record. You pay only the network fee; Priors holds no keys and takes nothing.
          </p>
          <p>
            To share one, look up a token and use <strong>Share what you found</strong> at the bottom of its record. The Action lives at{' '}
            /api/actions/check; developers can read more on the <Link href="/developers" className="link">developers page</Link>.
          </p>
        </div>
      </section>

      <section id="limits" className={styles.section}>
        <p className={styles.secNo}>{no('limits')}</p>
        <h2>What it can&apos;t tell you</h2>
        <div className={styles.body}>
          <ul className={styles.list}>
            <li><strong>Who owns a wallet.</strong> Wallets are pseudonymous. A record is about a wallet, not a person, and one person can use many wallets.</li>
            <li><strong>The future.</strong> A clean record doesn&apos;t make a token safe, and a poor one doesn&apos;t make it a scam. It&apos;s one more fact to weigh.</li>
            <li><strong>Very old launches of very busy wallets.</strong> Past the latest {MAX_HISTORY_TXS.toLocaleString('en-US')} transactions, older launches aren&apos;t read. The record says when this happens.</li>
            <li><strong>Tokens CoinGecko doesn&apos;t track.</strong> Without market data, a token can&apos;t be judged; it shows as &ldquo;No trading data&rdquo;.</li>
            <li><strong>Every possible link.</strong> Wallets tied through exchanges, or through many hops, aren&apos;t followed. Some technical accounts that co-sign launches could appear as ties.</li>
            <li><strong>Launchpads it doesn&apos;t read yet.</strong> Tokens from other launchpads may show &ldquo;launcher not found&rdquo;, or follow CoinGecko&apos;s listed developer.</li>
          </ul>
          <p className={styles.callout}>Priors is research, not financial advice.</p>
        </div>
      </section>
      </div>
      </div>
    </article>
  );
}
