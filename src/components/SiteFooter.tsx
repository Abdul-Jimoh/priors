import Link from 'next/link';
import { FooterMark } from './FooterMark';
import { CoinGeckoCredit } from './identity';
import { LogoMark } from './Logo';
import styles from './footer.module.css';

const COLUMNS = [
  { title: 'Use it', links: [{ href: '/#look-up', label: 'Look up a token' }, { href: '/wallet', label: 'Check a wallet' }, { href: '/how-it-works#blink', label: 'Use it from X (Blink)' }, { href: '/how-it-works#save', label: 'Save on Solana' }] },
  { title: 'Learn', links: [{ href: '/how-it-works', label: 'How it works' }, { href: '/how-it-works#rules', label: 'The rules' }, { href: '/how-it-works#limits', label: "What it can't tell you" }] },
  { title: 'Build', links: [{ href: '/developers', label: 'Developers' }, { href: '/actions.json', label: 'actions.json' }] },
];

/** The site's footer: what Priors is, where to go next, whose data it uses, and the wordmark rising into view. */
export function SiteFooter() {
  return (
    <footer className={styles.footer}>
      <div className="page">
        <div className={styles.cta}>
          <h2 className={styles.ctaTitle}>Paste a token. See who&apos;s behind it.</h2>
          <Link href="/#look-up" className={`btn ${styles.ctaBtn}`}>Look up a token</Link>
        </div>

        <div className={styles.grid}>
          <div className={styles.about}>
            <Link href="/" className={styles.brand}>
              <LogoMark size={28} />
              <span>Priors</span>
            </Link>
            <p>
              Priors reads public Solana data and CoinGecko market data. It states facts about wallets and the tokens they launched. It is research, not
              financial advice, and it never says who a wallet belongs to.
            </p>
            <CoinGeckoCredit logo onDark />
          </div>
          {COLUMNS.map((c) => (
            <nav key={c.title} aria-label={c.title} className={styles.col}>
              <h3>{c.title}</h3>
              <ul>
                {c.links.map((l) => (
                  <li key={l.href}><Link href={l.href}>{l.label}</Link></li>
                ))}
              </ul>
            </nav>
          ))}
        </div>

        <div className={styles.bottom}>
          <span>Research, not financial advice.</span>
          <span>Built on Solana, with CoinGecko data.</span>
        </div>
      </div>
      <FooterMark />
    </footer>
  );
}
