import type { Cache } from './cache';
import type { CheckResult, Progress } from './check';
import { isSolanaAddress } from './solana/address';
import { RpcError, redact } from './solana/rpc';
import { EXAMPLE_INPUTS, MAX_WAITING, RESULT_TTL_MS } from './limits';

/** What a visitor's page receives while a check runs, one per line of the stream. */
export type CheckEvent =
  | { type: 'queued'; ahead: number }
  | { type: 'progress'; progress: Progress }
  | { type: 'result'; result: CheckResult; cached: boolean }
  | { type: 'error'; message: string };

export { RESULT_TTL_MS } from './limits';
/** Distinct checks running at once. The free Solana RPC allows 10 requests a second across all of them. */
export const MAX_RUNNING = 3;

export type RunCheck = (input: string, onProgress: (p: Progress) => void) => Promise<CheckResult>;

// v16: the peak and the fall both need an actively traded candle; capped walks count only their unbroken stretch.
const resultKey = (input: string) => `check:v16:${input}`;

/** One running check that any number of visitors can watch. */
class Run {
  /** The latest event of each kind, so a visitor who arrives late sees where the check has got to. */
  private latest = new Map<string, CheckEvent>();
  private listeners = new Set<(e: CheckEvent) => void>();
  done = false;
  /** Settles once the run has finished and its result is stored (or it failed). */
  finished: Promise<void> = Promise.resolve();

  /** The run has left the queue: a visitor arriving now should not be told it is waiting. */
  started() {
    this.latest.delete('queued');
  }

  emit(e: CheckEvent) {
    const k = e.type === 'progress' ? `progress:${e.progress.stage}` : e.type;
    if (e.type === 'progress') this.latest.delete('queued');
    this.latest.set(k, e);
    if (e.type === 'result' || e.type === 'error') this.done = true;
    for (const l of this.listeners) l(e);
  }

  /** Replays what happened so far, then follows until the result or an error. */
  async *watch(): AsyncGenerator<CheckEvent> {
    const queue: CheckEvent[] = [...this.latest.values()];
    let wake: (() => void) | null = null;
    const listener = (e: CheckEvent) => {
      queue.push(e);
      wake?.();
    };
    this.listeners.add(listener);
    try {
      for (;;) {
        while (queue.length) {
          const e = queue.shift()!;
          yield e;
          if (e.type === 'result' || e.type === 'error') return;
        }
        await new Promise<void>((r) => (wake = r));
        wake = null;
      }
    } finally {
      this.listeners.delete(listener);
    }
  }
}

/**
 * Runs checks for the web app. A finished result is stored and served again for RESULT_TTL_MS. Visitors asking about the
 * same address at the same time share one run. At most MAX_RUNNING checks run at once; the rest wait in order and are
 * told how many are ahead of them. A visitor who leaves does not stop the run, so its result is stored for the next one.
 */
export class Checks {
  private runs = new Map<string, Run>();
  private running = 0;
  private waiting: { run: Run; start: () => void }[] = [];
  private readonly ttlMs: number;
  private readonly maxRunning: number;
  private readonly log: (msg: string) => void;
  private readonly admit: (visitor: string | null) => Promise<string | null>;

  constructor(
    private readonly runCheck: RunCheck,
    private readonly cache: Cache,
    opts: { ttlMs?: number; maxRunning?: number; log?: (msg: string) => void; admit?: (visitor: string | null) => Promise<string | null> } = {},
  ) {
    this.admit = opts.admit ?? (async () => null);
    this.ttlMs = opts.ttlMs ?? RESULT_TTL_MS;
    this.maxRunning = opts.maxRunning ?? MAX_RUNNING;
    this.log = opts.log ?? ((m) => console.error(m));
  }

  /**
   * Starts or joins the check of `input` (already a valid address). `events` replays and follows it; `done` settles once
   * the run has finished and stored its result, so a server can keep working after the visitor leaves. Only a check
   * that starts a new run is counted against `visitor` (see admission.ts); stored results and joined runs are free.
   */
  watch(input: string, visitor: string | null = null): { events: AsyncGenerator<CheckEvent>; done: Promise<void> } {
    const existing = this.runs.get(input);
    const ready: Promise<{ stored: CheckResult } | { run: Run } | { refused: string }> = existing
      ? Promise.resolve({ run: existing })
      : this.stored(input).then(async (stored) => {
          if (stored) return { stored };
          // Another visitor may have started the same check while the store was read.
          const joined = this.runs.get(input);
          if (joined) return { run: joined };
          if (this.running >= this.maxRunning && this.waiting.length >= MAX_WAITING) {
            return { refused: 'Priors is very busy right now. Please try again in a few minutes.' };
          }
          const refused = EXAMPLE_INPUTS.has(input) ? null : await this.admit(visitor).catch(() => null);
          if (refused) return { refused };
          return { run: this.runs.get(input) ?? this.start(input) };
        });
    async function* events(): AsyncGenerator<CheckEvent> {
      const r = await ready;
      if ('stored' in r) yield { type: 'result', result: r.stored, cached: true };
      else if ('refused' in r) yield { type: 'error', message: r.refused };
      else yield* r.run.watch();
    }
    return { events: events(), done: ready.then((r) => ('run' in r ? r.run.finished : undefined)) };
  }

  /** Events for one check of `input`, which must already be a valid address. */
  events(input: string): AsyncGenerator<CheckEvent> {
    return this.watch(input).events;
  }

  /** The stored result for `input`, if a check finished within RESULT_TTL_MS; never starts one (for share cards). */
  peek(input: string): Promise<CheckResult | null> {
    return this.stored(input);
  }

  private async stored(input: string): Promise<CheckResult | null> {
    try {
      return (await this.cache.get<CheckResult>(resultKey(input)))?.value ?? null;
    } catch (e) {
      this.log(`check store read failed: ${redact(String(e))}`);
      return null;
    }
  }

  private start(input: string): Run {
    const run = new Run();
    this.runs.set(input, run);
    let finish!: () => void;
    run.finished = new Promise<void>((r) => (finish = r));
    const go = () => {
      this.running++;
      run.started();
      void this.execute(input, run).finally(() => {
        this.running--;
        this.runs.delete(input);
        this.waiting.shift()?.start();
        this.announceQueue();
        finish();
      });
    };
    if (this.running < this.maxRunning) go();
    else {
      this.waiting.push({ run, start: go });
      this.announceQueue();
    }
    return run;
  }

  private announceQueue() {
    this.waiting.forEach((w, i) => w.run.emit({ type: 'queued', ahead: i }));
  }

  private async execute(input: string, run: Run) {
    try {
      const result = await this.runCheck(input, (progress) => run.emit({ type: 'progress', progress }));
      try {
        await this.cache.set(resultKey(input), result, this.ttlMs);
      } catch (e) {
        this.log(`check store write failed: ${redact(String(e))}`);
      }
      run.emit({ type: 'result', result, cached: false });
    } catch (e) {
      // The full error stays in the server log (with any key redacted); the visitor gets plain words.
      this.log(`check ${input} failed: ${redact(String((e as Error)?.stack ?? e))}`);
      run.emit({ type: 'error', message: failureMessage(e) });
    }
  }
}

function failureMessage(e: unknown): string {
  if (e instanceof RpcError && e.code === 429) return 'The Solana data provider is busy right now. Please try again in a minute.';
  if (e instanceof RpcError) return 'Solana history could not be read right now. Please try again in a minute.';
  return 'The check could not finish. Please try again in a minute.';
}

/** Newline-delimited JSON: one event per line, flushed as it happens. Closing the stream early leaves the run going. */
export function ndjson(events: AsyncIterable<CheckEvent>): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  const it = events[Symbol.asyncIterator]();
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const { value, done } = await it.next();
      if (done) controller.close();
      else controller.enqueue(enc.encode(JSON.stringify(value) + '\n'));
    },
    async cancel() {
      await it.return?.(undefined);
    },
  });
}

/**
 * The HTTP answer for a check: 400 for something that is not a Solana address (before the checker is even built, so a
 * misconfigured server still answers bad input properly), otherwise the event stream. `keepAlive` receives a promise
 * that settles when the run is stored; on serverless hosting, pass it to after() so the run outlives a visitor who leaves.
 */
export function checkResponse(
  checks: () => Pick<Checks, 'watch'>,
  address: string,
  keepAlive: (done: Promise<void>) => void = () => {},
  log: (m: string) => void = (m) => console.error(m),
  visitor: string | null = null,
): Response {
  if (!isSolanaAddress(address)) {
    return Response.json({ error: 'That is not a Solana token or wallet address.' }, { status: 400, headers: { 'cache-control': 'no-store' } });
  }
  let watched: ReturnType<Checks['watch']>;
  try {
    watched = checks().watch(address, visitor);
  } catch (e) {
    // A server that cannot build its clients (a missing key, an unreachable store) answers in plain words, not a crash page.
    log(`check ${address} could not start: ${redact(String((e as Error)?.stack ?? e))}`);
    return Response.json({ error: 'The check could not start right now. Please try again in a minute.' }, { status: 503, headers: { 'cache-control': 'no-store' } });
  }
  const { events, done } = watched;
  keepAlive(done);
  return new Response(ndjson(events), {
    headers: {
      'content-type': 'application/x-ndjson; charset=utf-8',
      'cache-control': 'no-store',
      // Ask proxies not to hold lines back, so progress shows as it happens.
      'x-accel-buffering': 'no',
    },
  });
}
