import type { Metadata } from 'next';
import Link from 'next/link';
import { Words } from '@/components/Reveals';
import { isSolanaAddress } from '@/lib/solana/address';
import { BlinkCard } from './BlinkCard';
import styles from './blink.module.css';

export const metadata: Metadata = {
  title: 'Try the Blink',
  description: 'The Priors Solana Action (Blink), drawn from its live API: check a token, see the record, and save it on Solana with your wallet.',
};

const NOTES = [
  {
    title: 'What a Blink is',
    text: 'A Solana Action is an API that answers with cards and buttons. Blink viewers on X and in wallets draw those cards, so people can check a token without leaving the post.',
  },
  {
    title: 'The same cards, drawn here',
    text: 'This page reads the same Action, at /api/actions/check, and draws the cards the way a viewer would. Dialect’s viewer, dial.to, was paused when we last checked (13 Dec 2026), so this is where to try it.',
  },
  {
    title: 'Checking needs no wallet',
    text: 'Only “Save this record on Solana” asks for one: your wallet signs a memo transaction and pays the network fee. Priors takes nothing.',
  },
];

type Props = { searchParams: Promise<{ address?: string }> };

export default async function BlinkPage({ searchParams }: Props) {
  const { address } = await searchParams;
  const start = address && isSolanaAddress(address) ? `/api/actions/check/${address}` : '/api/actions/check';
  return (
    <section className={`page ${styles.start}`}>
      <div className={styles.text}>
        <p className={styles.kicker} data-reveal data-intro>Solana Action</p>
        <h1 className={`display ${styles.title}`} data-reveal="words" data-intro>
          <Words text="Use Priors as a Blink." />
        </h1>
        <p className={styles.lede} data-reveal data-intro data-delay="0.3">
          Paste a token in the card. It runs the same check as the site and answers with the launcher&apos;s record, in a card made to sit inside a post on X.
        </p>
        <ol className={styles.notes} data-reveal data-intro data-delay="0.45">
          {NOTES.map((n, i) => (
            <li key={n.title}>
              <span className={styles.no}>{String(i + 1).padStart(2, '0')}</span>
              <div>
                <strong>{n.title}</strong>
                <p>{n.text}</p>
              </div>
            </li>
          ))}
        </ol>
        <p className={styles.more} data-reveal data-intro data-delay="0.55">
          Building your own viewer? The endpoints are on <Link className="link" href="/developers#actions">Developers</Link>.
        </p>
      </div>
      <div className={styles.stage} data-reveal data-intro data-delay="0.35">
        <BlinkCard start={start} />
      </div>
    </section>
  );
}
