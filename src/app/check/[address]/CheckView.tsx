'use client';

import { useEffect, useState } from 'react';
import type { CheckResult, Progress } from '@/lib/check';
import type { CheckEvent } from '@/lib/checks';
import { RecordView } from './Record';
import styles from './check.module.css';

type Stage = 'deployer' | 'history' | 'fates' | 'links';

interface State {
  phase: 'connecting' | 'queued' | 'running' | 'done' | 'error';
  ahead: number;
  progress: Partial<{ [K in Stage]: Extract<Progress, { stage: K }> }>;
  result: CheckResult | null;
  cached: boolean;
  error: string | null;
}

const START: State = { phase: 'connecting', ahead: 0, progress: {}, result: null, cached: false, error: null };

/** Follows the check's event stream and shows each step as it happens, then the record. */
export function CheckView({ address }: { address: string }) {
  const [state, setState] = useState<State>(START);
  const [attempt, setAttempt] = useState(0);
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    const abort = new AbortController();
    const started = Date.now();
    setState(START);
    setElapsed(0);
    const tick = setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 1000);

    const apply = (e: CheckEvent) =>
      setState((s) => {
        if (e.type === 'queued') return { ...s, phase: 'queued', ahead: e.ahead };
        if (e.type === 'progress') {
          if (e.progress.stage === 'done') return s;
          return { ...s, phase: 'running', progress: { ...s.progress, [e.progress.stage]: e.progress } };
        }
        if (e.type === 'result') return { ...s, phase: 'done', result: e.result, cached: e.cached };
        return { ...s, phase: 'error', error: e.message };
      });

    (async () => {
      try {
        const res = await fetch(`/api/check/${address}`, { signal: abort.signal });
        if (!res.ok || !res.body) {
          const body = await res.json().catch(() => null);
          setState((s) => ({ ...s, phase: 'error', error: body?.error ?? 'The check could not start. Please try again in a minute.' }));
          return;
        }
        const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
        let buffer = '';
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += value;
          const lines = buffer.split('\n');
          buffer = lines.pop() ?? '';
          for (const line of lines) if (line.trim()) apply(JSON.parse(line) as CheckEvent);
        }
        setState((s) => (s.phase === 'done' || s.phase === 'error' ? s : { ...s, phase: 'error', error: 'The connection closed before the check finished. It is still running: try again to pick it up.' }));
      } catch (e) {
        if (abort.signal.aborted) return;
        setState((s) => ({ ...s, phase: 'error', error: 'The connection dropped. The check keeps running on our side: try again to pick it up.' }));
        console.error(e);
      } finally {
        clearInterval(tick);
      }
    })();

    return () => {
      abort.abort();
      clearInterval(tick);
    };
  }, [address, attempt]);

  if (state.result) return <RecordView result={state.result} cached={state.cached} />;
  return <Working address={address} state={state} elapsed={elapsed} retry={() => setAttempt((n) => n + 1)} />;
}

const STEPS: { stage: Stage; title: string; explain: string }[] = [
  { stage: 'deployer', title: 'Finding who launched it', explain: "We read the token's first transactions on Solana. The one that created it names the wallet that launched it." },
  { stage: 'history', title: "Reading the launcher's history", explain: 'We go through that wallet\'s transactions, newest first, and pick out every token it launched.' },
  { stage: 'fates', title: 'Judging each past token', explain: "For each one, CoinGecko's price, volume and liquidity history decide what happened to it, by fixed rules." },
  { stage: 'links', title: 'Looking for tied wallets', explain: 'We follow who funded the launcher, and who launched tokens together with it, stopping at exchanges and big services.' },
];

function Working({ address, state, elapsed, retry }: { address: string; state: State; elapsed: number; retry: () => void }) {
  const reached = STEPS.findLastIndex((s) => state.progress[s.stage]);
  const short = `${address.slice(0, 4)}…${address.slice(-4)}`;
  const detail = (stage: Stage): string | null => {
    if (stage === 'history' && state.progress.history) {
      const p = state.progress.history;
      return `${p.transactions.toLocaleString('en-US')} transactions read, ${p.launches.toLocaleString('en-US')} launches found so far`;
    }
    if (stage === 'fates' && state.progress.fates) {
      const p = state.progress.fates;
      return p.of ? `${p.judged} of ${p.of} judged` : 'No past tokens CoinGecko lists';
    }
    return null;
  };

  return (
    <section className={`page ${styles.working}`} aria-live="polite">
      <div className={styles.workingText}>
        <p className={styles.kicker}>Looking up {short}</p>
        {state.phase === 'error' ? (
          <>
            <h1 className={`display ${styles.workingTitle}`}>That didn&apos;t finish.</h1>
            <p className={styles.workingLede}>{state.error}</p>
            <button className="btn" style={{ marginTop: 28 }} onClick={retry}>Try again</button>
          </>
        ) : (
          <>
            <h1 className={`display ${styles.workingTitle}`}>{state.phase === 'queued' ? 'You’re in line.' : 'Reading the record…'}</h1>
            <p className={styles.workingLede}>
              {state.phase === 'queued'
                ? state.ahead === 0
                  ? 'Yours starts next. It begins on its own; keep this page open.'
                  : `${state.ahead} ${state.ahead === 1 ? 'check is' : 'checks are'} ahead of yours. It starts on its own; keep this page open.`
                : 'Most checks take under a minute. A launcher with a long history can take two or three; the result is saved, so nobody waits twice.'}
            </p>
          </>
        )}
        <p className={styles.elapsed}>{elapsed > 0 ? `${elapsed} seconds so far` : '\u00a0'}</p>
      </div>

      <ol className={styles.stepper}>
        {STEPS.map((s, i) => {
          // On an error, the step that was running failed; only the ones before it finished.
          const status = state.phase === 'error' ? (i < Math.max(reached, 0) ? 'done' : i === Math.max(reached, 0) ? 'failed' : 'pending') : i < reached ? 'done' : i === reached ? 'active' : state.phase !== 'queued' && i === 0 && reached < 0 ? 'active' : 'pending';
          return (
            <li key={s.stage} className={styles[status]}>
              <span className={styles.stepMark} aria-hidden>{status === 'done' ? '✓' : status === 'failed' ? '!' : String(i + 1).padStart(2, '0')}</span>
              <div>
                <h3>{s.title}</h3>
                {status === 'failed' && <p className={styles.stepFailed}>This step didn&apos;t finish.</p>}
                <p className="muted">{s.explain}</p>
                {detail(s.stage) && <p className={styles.stepDetail}>{detail(s.stage)}</p>}
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
