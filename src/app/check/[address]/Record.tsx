'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { CoinGeckoCredit, short, TokenAvatar, WalletSeal } from '@/components/identity';
import type { CheckResult } from '@/lib/check';
import { fmtDuration, RULES, type Fate } from '@/lib/fates/classify';
import type { Launch } from '@/lib/record';
import { MAX_JUDGED, RESULT_TTL_MS } from '@/lib/limits';
import { FATES, fateInfo } from '@/lib/ui/fates';
import { Ties } from './Ties';
import { Share } from './Share';
import styles from './check.module.css';

const EXPLORER = 'https://explorer.solana.com';
const LAUNCHPADS: Record<Launch['launchpad'], string> = { 'pump.fun': 'pump.fun', 'meteora-dbc': 'Meteora', 'raydium-launchlab': 'Raydium LaunchLab', 'spl-token': 'a plain token mint' };
const date = (s: number | null) => (s ? new Date(s * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : 'date unknown');
const ago = (s: number | null) => (s ? `${fmtDuration(Date.now() / 1000 - s)} ago` : null);


export function RecordView({ result, cached }: { result: CheckResult; cached: boolean }) {
  const r = result.record;
  const isToken = result.kind === 'token';
  return (
    <div className={styles.record}>
      <Header result={result} />
      {!result.wallet || !r ? (
        <section className="page" style={{ marginTop: 56 }}>
          <p className={styles.verdict}>
            We couldn&apos;t find who launched this token. Its creation isn&apos;t in a launchpad Priors reads yet, and CoinGecko lists no developer for it, so
            there is no launcher&apos;s record to show.
          </p>
          <p className="muted" style={{ marginTop: 20 }}>That isn&apos;t a good sign or a bad one: it means this tool can&apos;t tell you about it.</p>
          <p style={{ marginTop: 20 }}>
            <CoinGeckoCredit />
          </p>
        </section>
      ) : (
        <>
          <Verdict result={result} />
          {isToken && r.token?.fate && <ThisToken launch={r.token} />}
          <Wall result={result} />
          {result.cluster && <Ties cluster={result.cluster} wallet={result.wallet} />}
          <Method result={result} cached={cached} />
          <Share result={result} />
        </>
      )}
    </div>
  );
}

function Header({ result }: { result: CheckResult }) {
  const p = result.deployer?.profile ?? null;
  const isToken = result.kind === 'token';
  const launch = result.deployer?.launch ?? null;
  const name = p?.name ?? null;
  return (
    <section className={`page ${styles.header}`}>
      <p className="eyebrow">{isToken ? 'Token' : 'Wallet'}</p>
      <div className={styles.identity}>
        {isToken ? <TokenAvatar imageUrl={p?.imageUrl ?? null} label={p?.symbol ?? name} size={88} /> : <WalletSeal address={result.input} size={88} />}
        <div className={styles.identityText}>
          <h1 className={styles.name}>{isToken ? name ?? short(result.input) : `Wallet ${short(result.input)}`}</h1>
          {isToken && p?.symbol && <p className={styles.symbol}>{p.symbol}</p>}
          <Copyable text={result.input} />
        </div>
      </div>

      {isToken && p && (
        <ul className={styles.facts}>
          {p.holders !== null && <Fact label="Holders" value={p.holders.toLocaleString('en-US')} />}
          {p.mintAuthority !== undefined && (
            <Fact label="New supply" value={p.mintAuthority === null ? 'Fixed: nobody can mint more' : `${who(p.mintAuthority)} can still mint more`} />
          )}
          {p.freezeAuthority !== undefined && (
            <Fact label="Freezing" value={p.freezeAuthority === null ? 'Nobody can freeze balances' : `${who(p.freezeAuthority)} can freeze balances`} />
          )}
          {p.developerHoldingPct !== null && <Fact label="Developer holds" value={`${p.developerHoldingPct.toFixed(p.developerHoldingPct < 1 ? 2 : 1)}% of supply`} />}
        </ul>
      )}
      {isToken && p && (p.websites.length > 0 || p.twitter || p.telegram) && (
        <p className={styles.links}>
          {p.websites.slice(0, 2).map((w) => (
            <a key={w} href={w} target="_blank" rel="noopener nofollow" className="link">{hostOf(w)}</a>
          ))}
          {p.twitter && <a href={`https://x.com/${p.twitter}`} target="_blank" rel="noopener nofollow" className="link">@{p.twitter} on X</a>}
          {p.telegram && <a href={`https://t.me/${p.telegram}`} target="_blank" rel="noopener nofollow" className="link">Telegram</a>}
        </p>
      )}
      {isToken && p && (p.websites.length > 0 || p.twitter || p.telegram) && <p className={styles.linksNote}>Links as the token lists them; not checked by Priors.</p>}
      {isToken && p?.description && <p className={styles.description}>{p.description}</p>}
      {isToken && p && <CoinGeckoCredit className={styles.credit} />}

      {isToken && result.wallet && (
        <div className={styles.launcher}>
          <WalletSeal address={result.wallet} size={44} />
          <div>
            <p>
              Launched by {short(result.wallet)}
              {launch && <> on {LAUNCHPADS[launch.launchpad]}, {date(launch.blockTime)}</>}
            </p>
            <p className="muted" style={{ fontSize: 15 }}>
              {launch ? (
                <a className="link" href={`${EXPLORER}/tx/${launch.signature}`} target="_blank" rel="noopener">See the launch transaction</a>
              ) : (
                'Named by CoinGecko as the developer'
              )}
              {' · '}
              <a className="link" href={`${EXPLORER}/address/${result.wallet}`} target="_blank" rel="noopener">The wallet on Solana Explorer</a>
            </p>
          </div>
        </div>
      )}
      {result.deployer?.note && <p className={styles.note}>{result.deployer.note}</p>}
    </section>
  );
}

const hostOf = (w: string) => (URL.canParse(w) ? new URL(w).hostname.replace(/^www\./, '') : w);
const who = (a: string) => (a === 'someone' ? 'Someone' : short(a));

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <li>
      <span className="faint">{label}</span>
      <span>{value}</span>
    </li>
  );
}

function Copyable({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className={styles.copy}
      onClick={() => navigator.clipboard.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); })}
      title="Copy the address"
    >
      <span className="mono">{text}</span>
      <span className={styles.copyHint}>{copied ? 'Copied' : 'Copy address'}</span>
    </button>
  );
}

function Verdict({ result }: { result: CheckResult }) {
  const r = result.record!;
  const fell = r.fates['collapsed-within-a-day'] + r.fates['liquidity-pulled'];
  const judgedPast = r.judged - r.fates['too-new'];
  return (
    <section className={`page ${styles.verdictBlock}`} aria-labelledby="verdict">
      <p id="verdict" className="eyebrow">The launcher&apos;s record</p>
      <p className={styles.verdict}>{r.summary}</p>
      <div className={styles.stats}>
        <Stat value={r.launches.length.toLocaleString('en-US')} label={r.launches.length === 1 ? 'launch found' : 'launches found'} />
        <Stat value={judgedPast > 0 ? `${fell} of ${judgedPast}` : '—'} label={`fell ${Math.round((1 - RULES.collapseFraction) * 100)}% in a day or lost their liquidity`} />
        <Stat value={r.medianActiveSeconds !== null ? fmtDuration(r.medianActiveSeconds) : '—'} label="typical time until trading stopped" />
        <Stat value={r.scan.transactions.toLocaleString('en-US')} label={r.scan.complete ? 'transactions read: the whole history' : 'latest transactions read'} />
      </div>
      {!r.scan.complete && (
        <p className={styles.note}>
          This wallet is very busy, so we read its latest {r.scan.transactions.toLocaleString('en-US')} transactions
          {r.scan.oldest ? `, back to ${date(r.scan.oldest)}` : ''}. Launches older than that aren&apos;t counted here.
        </p>
      )}
      {r.likelyService && (
        <p className={styles.note}>Most of these launches were signed for other wallets, so this looks like a launch service or bot rather than one person launching tokens.</p>
      )}
      <CoinGeckoCredit className={styles.credit} />
    </section>
  );
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <div className={styles.stat}>
      <span className={styles.statValue}>{value}</span>
      <span className="muted">{label}</span>
    </div>
  );
}

function ThisToken({ launch }: { launch: Launch }) {
  const f = launch.fate!;
  const info = fateInfo(f.fate);
  return (
    <section className="page" style={{ marginTop: 40 }}>
      <div className={`card ${styles.thisToken}`} style={{ borderColor: info.color }}>
        <span className="pill" style={{ background: info.color, color: '#fff' }}>This token: {f.headline}</span>
        <p>{f.because}</p>
      </div>
    </section>
  );
}

const PAGE = 24;

function Wall({ result }: { result: CheckResult }) {
  const r = result.record!;
  const [filter, setFilter] = useState<Fate | null>(null);
  const [shown, setShown] = useState(PAGE);
  const judged = useMemo(() => r.launches.filter((l) => l.fate), [r.launches]);
  const counts = useMemo(() => FATES.map((f) => ({ ...f, n: r.fates[f.fate] })).filter((f) => f.n > 0), [r.fates]);
  const list = filter ? judged.filter((l) => l.fate!.fate === filter) : judged;
  const unjudged = r.launches.length - judged.length;
  if (r.launches.length === 0) return null;

  return (
    <section className={`page ${styles.wall}`} aria-labelledby="wall">
      <div className={styles.sectionHead}>
        <h2 id="wall">Everything it launched{r.scan.complete ? '' : ' that we read'}.</h2>
        <p className="muted">
          Newest first. Each card is one token, judged by the same rules. Tap an outcome to show only those.
          {unjudged > 0 && ` ${unjudged} older ${unjudged === 1 ? 'launch was' : 'launches were'} found but not judged, to keep the check quick.`}
        </p>
      </div>

      {judged.length > 0 && (
        <div className={styles.bar} role="img" aria-label={counts.map((c) => `${c.n} ${c.label}`).join(', ')}>
          {counts.map((c) => (
            <span key={c.fate} style={{ flexGrow: c.n, background: c.color }} />
          ))}
        </div>
      )}
      <div className={styles.legend}>
        <button type="button" className={`chip plain ${filter === null ? styles.on : ''}`} onClick={() => { setFilter(null); setShown(PAGE); }}>
          All {judged.length}
        </button>
        {counts.map((c) => (
          <button key={c.fate} type="button" className={`chip plain ${filter === c.fate ? styles.on : ''}`} onClick={() => { setFilter(filter === c.fate ? null : c.fate); setShown(PAGE); }}>
            <span className="fate-dot" style={{ background: c.color }} />
            {c.label} {c.n}
          </button>
        ))}
      </div>

      <ul className={styles.grid}>
        {list.slice(0, shown).map((l) => (
          <LaunchCard key={`${l.mint}-${l.signature}`} launch={l} isThis={l.mint === result.input} />
        ))}
      </ul>
      {list.length > shown && (
        <button type="button" className="btn ghost" style={{ marginTop: 24 }} onClick={() => setShown(list.length)}>
          Show all {list.length}
        </button>
      )}
      <p style={{ marginTop: 20 }}>
        <CoinGeckoCredit />
      </p>
    </section>
  );
}

function LaunchCard({ launch: l, isThis }: { launch: Launch; isThis: boolean }) {
  const f = l.fate!;
  const info = fateInfo(f.fate);
  const label = l.face?.name ?? short(l.mint);
  return (
    <li className={`${styles.launch} ${isThis ? styles.isThis : ''}`}>
      <div className={styles.launchTop}>
        <TokenAvatar imageUrl={l.face?.imageUrl ?? null} label={l.face?.symbol ?? l.face?.name ?? l.mint} size={44} tint={info.color} />
        <div className={styles.launchName}>
          <strong title={label}>{label}</strong>
          <span className="faint">{[l.face?.symbol, date(l.blockTime), ago(l.blockTime)].filter(Boolean).join(' · ')}</span>
          {l.role === 'signed-for-another-wallet' && <span className="faint">Signed for another wallet</span>}
        </div>
      </div>
      <div className={styles.pills}>
        <span className="pill" style={{ background: `color-mix(in srgb, ${info.color} 16%, transparent)`, color: 'var(--ink)' }}>
          <span className="fate-dot" style={{ background: info.color }} />
          {f.headline}
        </span>
        {isThis && <span className="pill" style={{ background: 'var(--ink)', color: 'var(--paper)' }}>The token you looked up</span>}
      </div>
      <p className={styles.because}>{f.because}</p>
      <p className={styles.launchLinks}>
        <a href={`https://www.geckoterminal.com/solana/tokens/${l.mint}`} target="_blank" rel="noopener" className="link">Market</a>
        <a href={`${EXPLORER}/tx/${l.signature}`} target="_blank" rel="noopener" className="link">Launch tx</a>
      </p>
    </li>
  );
}

function Method({ result, cached }: { result: CheckResult; cached: boolean }) {
  const r = result.record!;
  return (
    <section className={`page ${styles.method}`} aria-labelledby="method">
      <details>
        <summary>
          <h2 id="method">How we worked this out</h2>
          <span className="muted">Every number above, and where it came from</span>
        </summary>
        <ol className={styles.methodList}>
          <li>
            <h3>Who launched it</h3>
            <p className="muted">
              {result.deployer?.launch
                ? `The token's creation transaction on Solana names ${short(result.wallet!)} as the wallet that created it${result.deployer.agrees ? ', and CoinGecko lists the same developer.' : '.'}`
                : result.kind === 'wallet'
                  ? 'You looked up a wallet, so this is its own record.'
                  : 'We could not find the creation on chain, so we followed the developer CoinGecko lists.'}
            </p>
          </li>
          <li>
            <h3>What it launched</h3>
            <p className="muted">
              We read {r.scan.complete ? 'its whole history' : `its latest ${r.scan.transactions.toLocaleString('en-US')} transactions`} from Solana
              {result.rpcHost ? ` (through ${result.rpcHost})` : ''} and kept the launches it signed or paid for. Launches where another wallet only named it, without its
              signature, aren&apos;t counted{r.namedByOthers ? ` (${r.namedByOthers} of those)` : ''}.
            </p>
          </li>
          <li>
            <h3>What happened to each</h3>
            <p className="muted">
              CoinGecko&apos;s pools, price candles and liquidity events for each token, judged by the rules on{' '}
              <Link href="/how-it-works#rules" className="link">How it works</Link>. Up to {MAX_JUDGED} of the newest launches old enough to judge are judged in each check.
            </p>
          </li>
          <li>
            <h3>Data used</h3>
            <p className="muted">
              Checked {new Date(result.checkedAt * 1000).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })} in {Math.round(result.seconds)} seconds
              {cached ? `, and saved for ${RESULT_TTL_MS / 60_000} minutes, so this is that saved copy` : ''}. {result.sources.length} CoinGecko requests:
            </p>
            <ul className={styles.sources}>
              {result.sources.slice(0, 200).map((s) => (
                <li key={s.endpoint} className="mono">
                  {s.endpoint}
                  {s.cached ? ' (saved)' : ''}
                </li>
              ))}
            </ul>
          </li>
        </ol>
        <CoinGeckoCredit />
      </details>
    </section>
  );
}

