'use client';

import Link from 'next/link';
import { short, WalletSeal } from '@/components/identity';
import { SectionHead } from '@/components/SectionHead';
import type { CheckResult } from '@/lib/check';
import type { Relation } from '@/lib/links/cluster';
import styles from './check.module.css';

type Cluster = NonNullable<CheckResult['cluster']>;

const EXPLORER = 'https://explorer.solana.com';
const RELATIONS: Record<Relation, string> = {
  'funded-this-wallet': 'Sent the launcher its first SOL',
  'funded-its-funder': 'Funded the wallet that funded the launcher',
  'funded-by-same-wallet': "Paid by the launcher's funder around the same time",
  'launched-together': 'Signed launches together with the launcher',
};
const MONEY = new Set<Relation>(['funded-this-wallet', 'funded-its-funder', 'funded-by-same-wallet']);
const MAX_DRAWN = 14;

/** Wallets tied to the launcher, drawn around it, each tie backed by one transaction anyone can open. */
export function Ties({ cluster, wallet }: { cluster: Cluster; wallet: string }) {
  const links = cluster.links;
  const stops = cluster.stops;
  return (
    <section className={`page ${styles.ties}`} aria-labelledby="ties">
      <SectionHead id="ties" kicker="Tied wallets" title="Wallets tied to it." lede={cluster.summary} />
      <div className={styles.tiesBody}>
        <TieMap wallet={wallet} cluster={cluster} />
        <div>
          {links.length === 0 && stops.length === 0 && <p className="muted">No wallets are tied to this launcher by money or shared launches.</p>}
          {links.length > 0 && (
            <ul className={styles.tieList}>
              {links.map((l) => (
                <li key={`${l.wallet}-${l.relation}`}>
                  <WalletSeal address={l.wallet} size={36} />
                  <div>
                    <p>
                      {short(l.wallet)}: {RELATIONS[l.relation].toLowerCase()}
                      {l.via ? ` (through ${short(l.via)})` : ''}
                    </p>
                    {(l.launches !== null || l.evidence.sol !== undefined) && (
                      <p className="muted" style={{ fontSize: 14 }}>
                        {[
                          l.launches !== null ? `${l.launches}${l.launchesComplete ? '' : '+'} ${l.launches === 1 ? 'launch' : 'launches'} of its own` : null,
                          l.evidence.sol !== undefined ? `${l.evidence.sol.toLocaleString('en-US', { maximumFractionDigits: 3 })} SOL` : null,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    )}
                    <p className={styles.tieLinks}>
                      <a className="link" href={`${EXPLORER}/tx/${l.evidence.tx}`} target="_blank" rel="noopener">Evidence</a>
                      <Link className="link" href={`/check/${l.wallet}`}>Look up this wallet</Link>
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
          {stops.length > 0 && (
            <>
              <h3 className={styles.tieHead}>Where the trail stops</h3>
              <ul className={styles.tieList}>
                {stops.map((s) => (
                  <li key={s.wallet}>
                    <WalletSeal address={s.wallet} size={36} />
                    <div>
                      <p>
                        {short(s.wallet)}: {s.kind === 'hub' ? 'a busy hub, like an exchange' : 'a launch service'}
                      </p>
                      <p className="muted" style={{ fontSize: 14 }}>{s.reason}</p>
                      <p className={styles.tieLinks}>
                        <a className="link" href={`${EXPLORER}/tx/${s.evidence.tx}`} target="_blank" rel="noopener">Evidence</a>
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
              <p className="faint" style={{ fontSize: 14, marginTop: 12 }}>
                We don&apos;t link wallets through exchanges or launch services: they deal with thousands of strangers.
              </p>
            </>
          )}
        </div>
      </div>
    </section>
  );
}

function TieMap({ wallet, cluster }: { wallet: string; cluster: Cluster }) {
  const W = 420;
  const c = W / 2;
  const nodes = [
    ...cluster.links.slice(0, MAX_DRAWN).map((l) => ({ wallet: l.wallet, kind: MONEY.has(l.relation) ? ('money' as const) : ('launch' as const) })),
    ...cluster.stops.slice(0, 4).map((s) => ({ wallet: s.wallet, kind: 'stop' as const })),
  ];
  const ring = (i: number) => {
    const a = -Math.PI / 2 + (2 * Math.PI * i) / Math.max(nodes.length, 1);
    const radius = nodes[i].kind === 'stop' ? 178 : 132;
    return { x: c + radius * Math.cos(a), y: c + radius * Math.sin(a) };
  };
  return (
    <figure className={styles.map} data-reveal>
      <svg viewBox={`0 0 ${W} ${W}`} role="img" aria-label={`The launcher and ${nodes.length} tied wallets`}>
        <circle cx={c} cy={c} r={132} fill="none" stroke="var(--line)" strokeDasharray="2 6" />
        {nodes.map((n, i) => {
          const p = ring(i);
          return (
            <line
              key={`l-${n.wallet}`}
              x1={c} y1={c} x2={p.x} y2={p.y}
              stroke={n.kind === 'money' ? 'var(--ink)' : n.kind === 'launch' ? 'var(--accent)' : 'var(--faint)'}
              strokeWidth={n.kind === 'stop' ? 1 : 1.5}
              strokeDasharray={n.kind === 'stop' ? '4 5' : n.kind === 'launch' ? '6 4' : undefined}
            />
          );
        })}
        {nodes.map((n, i) => {
          const p = ring(i);
          const s = n.kind === 'stop' ? 26 : 34;
          return (
            <g key={`n-${n.wallet}`} transform={`translate(${p.x - s / 2} ${p.y - s / 2})`} opacity={n.kind === 'stop' ? 0.55 : 1}>
              <WalletSeal address={n.wallet} size={s} />
            </g>
          );
        })}
        <circle cx={c} cy={c} r={36} fill="var(--paper)" stroke="var(--ink)" strokeWidth={2} />
        <g transform={`translate(${c - 28} ${c - 28})`}>
          <WalletSeal address={wallet} size={56} />
        </g>
      </svg>
      <figcaption className={styles.mapKey}>
        <span><i style={{ borderTop: '2px solid var(--ink)' }} /> Money</span>
        <span><i style={{ borderTop: '2px dashed var(--accent)' }} /> Launched together</span>
        <span><i style={{ borderTop: '1px dashed var(--faint)' }} /> Trail stops</span>
      </figcaption>
    </figure>
  );
}
