import Link from 'next/link';
import { CoinGeckoCredit, TokenAvatar } from '@/components/identity';
import { LaunchField, type HeroRecord } from '@/components/LaunchField';
import { Words } from '@/components/Reveals';
import { SearchBox } from '@/components/SearchBox';
import hero from '@/data/hero-record.json';
import { tokenFaces } from '@/lib/server';
import { FATES } from '@/lib/ui/fates';
import styles from './home.module.css';

/** Real tokens, each showing a different side of a record. */
const EXAMPLES = [
  { mint: 'CzLSujWBLFsSjncfkh59rUFqvafWcY5tzedWJSuypump', fallback: 'GOAT', shows: 'A famous token: what else did its launcher make?' },
  { mint: '9vxvQnC42JPYTqchj6YCucRQ1qE5LymRK41F6z2Jpump', fallback: '9vxv…Jpump', shows: 'A launcher with hundreds of tokens behind it' },
  { mint: 'GgPYBUQZKYGkbuy5KwcGgEqn8SzJDPLqWB1f4tgfpump', fallback: 'GgPY…fpump', shows: 'A launcher tied to other wallets' },
  { mint: '9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump', fallback: 'Fartcoin', shows: 'A very busy wallet, and what we could read of it' },
];

export const dynamic = 'force-dynamic';

/** A real record saved by scripts/hero-snapshot.ts, drawn as the field of launches beside the search. */
const heroRecord = hero as HeroRecord;

export default async function Home() {
  const faces = await tokenFaces(EXAMPLES.map((e) => e.mint));
  const examples = EXAMPLES.map((e) => ({ ...e, face: faces.get(e.mint) ?? null }));

  return (
    <>
      <section className={`page ${styles.hero}`}>
        <div className={styles.heroText}>
          <p className="eyebrow" data-reveal data-intro>Research for Solana tokens</p>
          <h1 className={`display ${styles.title}`} data-reveal="words" data-intro>
            <Words text="See the record behind any Solana token." />
          </h1>
          <p className={styles.lede} data-reveal data-intro data-delay="0.35">
            Paste a token. Priors finds the wallet that launched it, then shows you what happened to every other token that wallet launched, read straight
            from the Solana blockchain and judged with CoinGecko market data.
          </p>
          <div id="look-up" className={styles.searchWrap} data-reveal data-intro data-delay="0.5">
            <SearchBox autoFocus />
          </div>
          <div className={styles.examples} data-reveal data-intro data-delay="0.65">
            <span className="muted">Not sure where to start? Try one:</span>
            <div className={styles.exampleList}>
              {examples.map((e) => (
                <Link key={e.mint} href={`/check/${e.mint}`} className="chip" title={e.shows}>
                  <TokenAvatar imageUrl={e.face?.imageUrl ?? null} label={e.face?.symbol ?? e.fallback} size={28} />
                  <span>{e.face?.name ?? e.fallback}</span>
                </Link>
              ))}
            </div>
          </div>
        </div>
        <div className={styles.heroField} data-reveal data-intro data-delay="0.2">
          <LaunchField record={heroRecord} />
        </div>
      </section>

      <section className={`page ${styles.steps}`} aria-labelledby="how">
        <h2 id="how" className={styles.sectionTitle}>Three steps.</h2>
        <ol className={styles.stepList}>
          <li>
            <span className={styles.stepNo}>01</span>
            <h3>Paste a token</h3>
            <p className="muted">Its address, or a link from pump.fun, Birdeye, Jupiter or GeckoTerminal. Priors reads the address out of the link for you.</p>
          </li>
          <li>
            <span className={styles.stepNo}>02</span>
            <h3>We find who launched it</h3>
            <p className="muted">The token&apos;s first transaction on Solana names the wallet that created it. We read that wallet&apos;s history to find every other token it launched.</p>
          </li>
          <li>
            <span className={styles.stepNo}>03</span>
            <h3>You see what happened to them</h3>
            <p className="muted">Each past token is judged with CoinGecko&apos;s price, volume and liquidity history, by fixed rules you can read. Plus any wallets tied to the launcher by money.</p>
          </li>
        </ol>
      </section>

      <section className={`page ${styles.fates}`} aria-labelledby="fates">
        <div className={styles.fatesIntro}>
          <h2 id="fates" className={styles.sectionTitle}>What a record can show.</h2>
          <p className="muted">
            Every past token gets one of these outcomes. The rules are the same for every token and written out in full, so you can check any result yourself.
          </p>
          <Link href="/how-it-works#rules" className="link">Read the exact rules</Link>
        </div>
        <ul className={styles.fateGrid}>
          {FATES.map((f) => (
            <li key={f.fate}>
              <span className="fate-dot" style={{ background: f.color }} />
              <div>
                <strong>{f.label}</strong>
                <p className="muted">{f.meaning}</p>
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section className={`page ${styles.ways}`} aria-labelledby="ways">
        <h2 id="ways" className={styles.sectionTitle}>Three ways in.</h2>
        <div className={styles.wayGrid}>
          <Link href="/" className={`card ${styles.way}`}>
            <span className={styles.wayNo}>A</span>
            <h3>Look up a token</h3>
            <p className="muted">Before you buy, see the launcher&apos;s record. Share it as a card when you&apos;re done.</p>
          </Link>
          <Link href="/wallet" className={`card ${styles.way}`}>
            <span className={styles.wayNo}>B</span>
            <h3>Check what you hold</h3>
            <p className="muted">Paste your wallet and look up the launcher of each token in it, one tap each. Nothing to sign.</p>
          </Link>
          <Link href="/how-it-works#blink" className={`card ${styles.way}`}>
            <span className={styles.wayNo}>C</span>
            <h3>From X, as a Blink</h3>
            <p className="muted">Share a Priors link on X and it becomes a card people can use right there, without leaving the post.</p>
          </Link>
        </div>
      </section>

      <section className={`page ${styles.honest}`}>
        <p className={styles.honestText}>
          Priors states facts about wallets and tokens. It never says who owns a wallet or calls anyone a scammer, and it tells you when it couldn&apos;t read
          everything.
        </p>
        <div className={styles.honestLinks}>
          <Link href="/how-it-works#limits" className="link">What it can&apos;t tell you</Link>
          <CoinGeckoCredit />
        </div>
      </section>
    </>
  );
}
