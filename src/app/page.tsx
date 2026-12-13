import Link from 'next/link';
import { StepsStory } from '@/components/home/StepsStory';
import { SectionHead } from '@/components/SectionHead';
import { TokenAvatar } from '@/components/identity';
import { LaunchField, type HeroRecord } from '@/components/LaunchField';
import { Words } from '@/components/Reveals';
import { SearchBox } from '@/components/SearchBox';
import hero from '@/data/hero-record.json';
import { tokenFaces } from '@/lib/server';
import type { Fate } from '@/lib/fates/classify';
import { fateInfo } from '@/lib/ui/fates';
import styles from './home.module.css';

/** Real tokens, each showing a different side of a record. */
const EXAMPLES = [
  { mint: 'CzLSujWBLFsSjncfkh59rUFqvafWcY5tzedWJSuypump', fallback: 'GOAT', shows: 'A famous token: what else did its launcher make?' },
  { mint: '9vxvQnC42JPYTqchj6YCucRQ1qE5LymRK41F6z2Jpump', fallback: '9vxv…Jpump', shows: 'A launcher with hundreds of tokens behind it' },
  { mint: 'GgPYBUQZKYGkbuy5KwcGgEqn8SzJDPLqWB1f4tgfpump', fallback: 'GgPY…fpump', shows: 'A launcher tied to other wallets' },
  { mint: '9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump', fallback: 'Fartcoin', shows: 'A very busy wallet, and what we could read of it' },
];

/** The outcomes, grouped by how a token's story ended. */
const BANDS: { name: string; fates: Fate[] }[] = [
  { name: 'Ended badly', fates: ['collapsed-within-a-day', 'liquidity-pulled'] },
  { name: 'Faded out', fates: ['never-took-off', 'faded', 'far-below-peak'] },
  { name: 'Still going, or too soon to say', fates: ['still-trading', 'too-new', 'not-tracked'] },
];

const WAYS = [
  { href: '/#look-up', title: 'Look up a token', text: "Before you buy, see the launcher's record. Share it as a card when you're done." },
  { href: '/wallet', title: 'Check what you hold', text: 'Paste your wallet and look up the launcher of each token in it, one tap each. Nothing to sign.' },
  { href: '/blink', title: 'From X, as a Blink', text: 'Share a Priors link on X and it becomes a card people can use right there, without leaving the post. Try the card here.' },
  { href: '/how-it-works#save', title: 'Keep it on Solana', text: 'Save any record on chain from your own wallet: a memo with its summary and a link back. It costs only the network fee.' },
];

const PROMISES = [
  { mark: '01', title: 'Facts, not labels', text: 'It says what happened to each token. It never calls a person a scammer, and never guesses who owns a wallet.' },
  { mark: '02', title: 'It shows its gaps', text: "When a wallet has more history than it could read, or a token has no market data, the record says so instead of guessing." },
  { mark: '03', title: 'Rules in the open', text: 'Every outcome comes from the same written rules, with the numbers behind it, so you can check any result yourself.' },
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

      <section className={`page ${styles.section}`} aria-labelledby="how">
        <SectionHead id="how" kicker="How it works" title="Three steps, one real record." lede="What happens when you paste a token, played out with the same record as above." />
        <StepsStory record={heroRecord} />
      </section>

      <section className={`page ${styles.section}`} aria-labelledby="fates">
        <SectionHead
          id="fates"
          kicker="What a record shows"
          title="Every past token gets one outcome."
          lede="The rules are the same for every token and written out in full, so you can check any result yourself."
        />
        <div className={styles.bands}>
          {BANDS.map((band, i) => (
            <article key={band.name} className={styles.band} data-reveal data-delay={String(i * 0.08)}>
              <div className={styles.bandBar} aria-hidden>
                {band.fates.map((f) => <span key={f} style={{ background: fateInfo(f).color }} />)}
              </div>
              <h3 className={styles.bandName}>{band.name}</h3>
              <ul className={styles.bandList}>
                {band.fates.map((f) => (
                  <li key={f}>
                    <span className="fate-dot" style={{ background: fateInfo(f).color }} />
                    <div>
                      <strong>{fateInfo(f).label}</strong>
                      <p>{fateInfo(f).meaning}</p>
                    </div>
                  </li>
                ))}
              </ul>
            </article>
          ))}
        </div>
        <Link href="/how-it-works#rules" className={`link ${styles.after}`}>Read the exact rules</Link>
      </section>

      <section className={`page ${styles.section}`} aria-labelledby="ways">
        <SectionHead id="ways" kicker="Ways in" title="Use it wherever you find a token." />
        <ul className={styles.ways}>
          {WAYS.map((w, i) => (
            <li key={w.title} data-reveal data-delay={String(i * 0.06)}>
              <Link href={w.href} className={styles.way}>
                <span className={styles.wayNo}>0{i + 1}</span>
                <span className={styles.wayTitle}>{w.title}</span>
                <span className={styles.wayText}>{w.text}</span>
                <span className={styles.wayArrow} aria-hidden>→</span>
              </Link>
            </li>
          ))}
        </ul>
      </section>

      <section className={`page ${styles.section}`} aria-labelledby="honest">
        <SectionHead id="honest" kicker="Our promise" title="What Priors will and won't say." />
        <div className={styles.promises}>
          {PROMISES.map((p, i) => (
            <article key={p.title} className={styles.promise} data-reveal data-delay={String(i * 0.08)}>
              <span className={styles.promiseMark} aria-hidden>{p.mark}</span>
              <h3>{p.title}</h3>
              <p>{p.text}</p>
            </article>
          ))}
        </div>
        <Link href="/how-it-works#limits" className={`link ${styles.after}`}>What it can&apos;t tell you</Link>
      </section>
    </>
  );
}
