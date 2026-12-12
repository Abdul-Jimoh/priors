'use client';

/* eslint-disable @next/next/no-img-element -- the card is generated on request */
import { useEffect, useState } from 'react';
import { SectionHead } from '@/components/SectionHead';
import type { CheckResult } from '@/lib/check';
import { SaveOnSolana } from './SaveOnSolana';
import styles from './check.module.css';

/** The research as a card: the same image people see when the link is shared, plus ways to pass it on. */
export function Share({ result }: { result: CheckResult }) {
  const [url, setUrl] = useState('');
  const [copied, setCopied] = useState<string | null>(null);
  useEffect(() => setUrl(`${window.location.origin}/check/${result.input}`), [result.input]);

  const copy = (text: string, what: string) =>
    navigator.clipboard.writeText(text).then(() => {
      setCopied(what);
      setTimeout(() => setCopied(null), 1800);
    });
  const name = result.deployer?.profile?.name ?? `${result.input.slice(0, 4)}…${result.input.slice(-4)}`;
  const tweet = `Checked who launched ${name} before buying, and what else they launched:`;

  return (
    <section className={`page ${styles.share}`} aria-labelledby="share">
      <SectionHead id="share" kicker="Share" title="Share what you found." lede="The link opens this record. On X it shows as this card, and people can run their own check from it." />
      <div className={styles.shareBody} data-reveal>
        <img className={styles.cardPreview} src={`/check/${result.input}/opengraph-image`} alt={`Priors card for ${name}`} width={1200} height={630} />
        <div className={styles.shareActions}>
          <button type="button" className="btn" onClick={() => copy(url, 'link')} disabled={!url}>
            {copied === 'link' ? 'Link copied' : 'Copy link'}
          </button>
          <a
            className="btn ghost"
            href={`https://x.com/intent/post?text=${encodeURIComponent(tweet)}&url=${encodeURIComponent(url)}`}
            target="_blank"
            rel="noopener"
          >
            Post on X
          </a>
          <a className="btn ghost" href={`/check/${result.input}/opengraph-image`} download={`priors-${result.input.slice(0, 8)}.png`}>
            Download the card
          </a>
        </div>
      </div>
      <SaveOnSolana address={result.input} />
    </section>
  );
}
