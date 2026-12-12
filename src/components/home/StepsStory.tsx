'use client';

import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { useEffect, useRef, useState } from 'react';
import { short, WalletSeal } from '@/components/identity';
import type { HeroRecord } from '@/components/LaunchField';
import { FATES } from '@/lib/ui/fates';
import styles from './steps.module.css';

gsap.registerPlugin(ScrollTrigger);

const STEPS = [
  {
    title: 'Paste a token',
    text: 'Its address, or a link from pump.fun, Birdeye, Jupiter or GeckoTerminal. Priors reads the address out of the link for you.',
  },
  {
    title: 'We find who launched it',
    text: "The token's first transaction on Solana names the wallet that created it. We read that wallet's history to find every other token it launched.",
  },
  {
    title: 'You see what happened to them',
    text: "Each past token is judged with CoinGecko's price, volume and liquidity history, by fixed rules you can read. Plus any wallets tied to the launcher by money.",
  },
];

/**
 * The three steps, told with one real record. On wide screens the steps scroll past a pinned panel that plays each
 * one; on phones each step carries its own panel.
 */
export function StepsStory({ record }: { record: HeroRecord }) {
  const [active, setActive] = useState(0);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const ctx = gsap.context(() => {
      gsap.utils.toArray<HTMLElement>('[data-step]').forEach((el, i) => {
        ScrollTrigger.create({ trigger: el, start: 'top 60%', end: 'bottom 40%', onToggle: (s) => s.isActive && setActive(i) });
      });
    }, root);
    return () => ctx.revert();
  }, []);

  return (
    <div ref={root} className={styles.story}>
      <ol className={styles.steps}>
        {STEPS.map((s, i) => (
          <li key={s.title} data-step className={styles.step} data-active={active === i || undefined}>
            <span className={styles.no}>0{i + 1}</span>
            <h3 className={styles.title}>{s.title}</h3>
            <p className={styles.text}>{s.text}</p>
            <div className={styles.inline}>
              <Panel step={i} record={record} on={active === i} />
            </div>
          </li>
        ))}
      </ol>
      <div className={styles.stage} aria-hidden>
        <div className={styles.stageInner}>
          {STEPS.map((s, i) => (
            <div key={s.title} className={styles.layer} data-on={active === i || undefined}>
              <Panel step={i} record={record} on={active === i} />
            </div>
          ))}
          <div className={styles.progress}>
            {STEPS.map((s, i) => <span key={s.title} data-on={i <= active || undefined} />)}
          </div>
        </div>
      </div>
    </div>
  );
}

function Panel({ step, record, on }: { step: number; record: HeroRecord; on: boolean }) {
  if (step === 0) return <Typing address={record.token} on={on} />;
  if (step === 1) return <Launcher record={record} on={on} />;
  return <Outcomes record={record} on={on} />;
}

/** Step one: a link being pasted, and the address Priors reads out of it. */
function Typing({ address, on }: { address: string; on: boolean }) {
  const link = `https://pump.fun/coin/${address}`;
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!on) return;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return void setN(link.length);
    setN(0);
    const p = { n: 0 };
    const tw = gsap.to(p, { n: link.length, duration: 1.4, ease: 'none', delay: 0.2, onUpdate: () => setN(Math.round(p.n)) });
    return () => void tw.kill();
  }, [on, link.length]);
  const done = n >= link.length;
  return (
    <div className={styles.panel}>
      <p className={styles.panelLabel}>What you paste</p>
      <div className={styles.fakeInput}>
        {link.slice(0, n)}
        <span className={styles.caret} />
      </div>
      <p className={styles.found} data-on={done || undefined}>
        <span className={styles.tick} aria-hidden>✓</span>
        Found the token {short(address)} in that link.
      </p>
    </div>
  );
}

/** Step two: the wallet that created the token, and how much history it has. */
function Launcher({ record, on }: { record: HeroRecord; on: boolean }) {
  const [count, setCount] = useState(0);
  useEffect(() => {
    if (!on) return;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return void setCount(record.created);
    const p = { n: 0 };
    const tw = gsap.to(p, { n: record.created, duration: 1.6, ease: 'power2.out', delay: 0.5, onUpdate: () => setCount(Math.round(p.n)) });
    return () => void tw.kill();
  }, [on, record.created]);
  const first = Math.min(...record.launches.map((l) => l.t ?? Infinity));
  const since = new Date(first * 1000).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' });
  return (
    <div className={styles.panel}>
      <p className={styles.panelLabel}>The token&apos;s first transaction</p>
      <div className={styles.txRow}>
        <span className={styles.txKey}>Created by</span>
        <span className={styles.wallet}>
          <WalletSeal address={record.wallet} size={36} />
          <span>{short(record.wallet)}</span>
        </span>
      </div>
      <div className={styles.txRow}>
        <span className={styles.txKey}>{record.complete ? 'Tokens this wallet launched' : 'Launches found in its latest transactions'}</span>
        <span className={styles.count}>{count}</span>
      </div>
      <div className={styles.txRow}>
        <span className={styles.txKey}>Launching since</span>
        <span>{since}</span>
      </div>
    </div>
  );
}

/** Step three: the launcher's past tokens, coloured by what happened to each. */
function Outcomes({ record, on }: { record: HeroRecord; on: boolean }) {
  const grid = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!on || !grid.current || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const tw = gsap.fromTo(grid.current.children, { scale: 0, opacity: 0 }, { scale: 1, opacity: 1, duration: 0.5, ease: 'back.out(2)', stagger: { each: 0.006, from: 'start' } });
    return () => void tw.kill();
  }, [on]);
  const color = new Map(FATES.map((f) => [f.fate as string, f]));
  const judged = record.launches.filter((l) => l.f && color.has(l.f));
  const counts = new Map<string, number>();
  for (const l of judged) counts.set(l.f!, (counts.get(l.f!) ?? 0) + 1);
  return (
    <div className={styles.panel}>
      <p className={styles.panelLabel}>Its {judged.length} newest past tokens, by outcome</p>
      <div ref={grid} className={styles.wall}>
        {judged.map((l, i) => <span key={i} style={{ background: color.get(l.f!)!.color }} title={color.get(l.f!)!.label} />)}
      </div>
      <ul className={styles.legend}>
        {[...counts.entries()].sort((a, b) => b[1] - a[1]).map(([f, n]) => (
          <li key={f}><span className="fate-dot" style={{ background: color.get(f)!.color }} />{n} {color.get(f)!.label.toLowerCase()}</li>
        ))}
      </ul>
    </div>
  );
}
