'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { CoinGeckoCredit, short, TokenAvatar, WalletSeal } from '@/components/identity';
import type { Holding, Holdings } from '@/lib/holdings';
import styles from '../wallet.module.css';

const usd = (n: number | null) =>
  n === null ? '—' : n >= 1 ? `$${n.toLocaleString('en-US', n >= 1000 ? { maximumFractionDigits: 0 } : { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : n > 0 ? '< $1' : '$0';
const amount = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: n >= 1000 ? 0 : 4 });

export function HoldingsView({ address }: { address: string }) {
  const [data, setData] = useState<Holdings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [max, setMax] = useState(20);
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const abort = new AbortController();
    setLoading(true);
    setError(null);
    fetch(`/api/holdings/${address}?max=${max}`, { signal: abort.signal })
      .then(async (res) => {
        // A failing host may answer with a page, not JSON: never show a parser's message to the visitor.
        const body = await res.json().catch(() => null);
        if (!res.ok || !body) throw new Error(body?.error ?? "The wallet's tokens could not be read right now. Please try again in a minute.");
        setData(body as Holdings);
        setError(null);
      })
      .catch((e) => {
        if (abort.signal.aborted) return;
        setError(e instanceof TypeError ? 'The connection dropped. Please try again.' : (e as Error).message);
      })
      .finally(() => !abort.signal.aborted && setLoading(false));
    return () => abort.abort();
  }, [address, max, attempt]);

  const total = data?.tokens.reduce((s, t) => s + (t.liquidUsd ?? 0), 0) ?? 0;

  return (
    <section className={`page ${styles.view}`}>
      <p className={styles.kicker}>Wallet</p>
      <div className={styles.walletHead}>
        <WalletSeal address={address} size={84} />
        <div className={styles.walletWho}>
          <h1 className={styles.walletName}>Wallet {short(address)}</h1>
          <p className={styles.address}>{address}</p>
        </div>
      </div>

      {error && !loading && (
        <div style={{ marginTop: 40 }}>
          <p className={styles.errorText}>{error}</p>
          <button className="btn" style={{ marginTop: 20 }} onClick={() => setAttempt((n) => n + 1)}>Try again</button>
        </div>
      )}
      {loading && !data && (
        <div className={styles.loadingCard}>
          <span className={styles.spinner} aria-hidden />
          <p>Reading the wallet&apos;s tokens and their CoinGecko prices…</p>
        </div>
      )}

      {data && (
        <>
          <div className={styles.summary}>
            <div className={styles.summaryTop}>
              <p className={styles.panelKicker}>What it holds</p>
              <CoinGeckoCredit logo onDark className={styles.panelCredit} />
            </div>
            <div className={styles.summaryStats}>
              <div>
                <span className={styles.big}>{data.held.toLocaleString('en-US')}</span>
                <span className={styles.bigLabel}>different tokens held</span>
              </div>
              <div>
                <span className={styles.big}>{usd(total)}</span>
                <span className={styles.bigLabel}>what the {data.tokens.length} shown could sell for, by their markets&apos; depth</span>
              </div>
            </div>
          </div>
          <p className={styles.help}>
            Tap <strong>Who launched it?</strong> on any token to see its launcher&apos;s record. Wrapped SOL and the big stablecoins are marked; they don&apos;t need one.
            {data.unpriced > 0 && ` ${data.unpriced} more tokens weren't priced: this wallet holds more than we look up at once.`}
          </p>

          {data.tokens.length === 0 ? (
            <p className={styles.loading}>This wallet holds no tokens right now.</p>
          ) : (
            <ul className={styles.list}>
              <li className={styles.listHead} aria-hidden>
                <span>Token</span>
                <span>Amount</span>
                <span>Value</span>
                <span />
              </li>
              {data.tokens.map((t) => (
                <Row key={t.mint} t={t} />
              ))}
            </ul>
          )}
          {data.more > 0 && data.tokens.length < 100 && (
            <button className="btn ghost" style={{ marginTop: 24 }} disabled={loading} onClick={() => setMax(100)}>
              {loading ? 'Loading…' : `Show more (${data.more} not shown)`}
            </button>
          )}
        </>
      )}
    </section>
  );
}

function Row({ t }: { t: Holding }) {
  const thin = t.valueUsd !== null && t.liquidUsd !== null && t.valueUsd > 10 && t.liquidUsd < t.valueUsd / 10;
  return (
    <li className={styles.row}>
      <div className={styles.token}>
        <TokenAvatar imageUrl={t.imageUrl} label={t.symbol ?? t.name ?? t.mint} size={40} />
        <div style={{ minWidth: 0 }}>
          <strong className={styles.tokenName}>{t.name ?? short(t.mint)}</strong>
          <span className="faint" style={{ fontSize: 13 }}>{t.symbol ?? (t.listed ? '' : 'Not on CoinGecko')}</span>
        </div>
      </div>
      <span className="mono">{amount(t.amount)}</span>
      <span>
        {usd(t.liquidUsd)}
        {thin && <span className={styles.thin}>Priced at {usd(t.valueUsd)}, but its markets hold only {usd(t.reserveUsd)}</span>}
      </span>
      <span className={styles.action}>
        {t.major ? (
          <span className="faint" style={{ fontSize: 14 }}>Major token</span>
        ) : (
          <Link href={`/check/${t.mint}`} className="btn small ghost">Who launched it?</Link>
        )}
      </span>
    </li>
  );
}
