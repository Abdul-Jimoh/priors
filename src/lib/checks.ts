import type { Cache } from './cache';
import type { CheckResult, Progress } from './check';
import { isSolanaAddress } from './solana/address';
import { RpcError, redact } from './solana/rpc';

/** What a visitor's page receives while a check runs, one per line of the stream. */
export type CheckEvent =
  | { type: 'queued'; ahead: number }
  | { type: 'progress'; progress: Progress }
  | { type: 'result'; result: CheckResult; cached: boolean }
  | { type: 'error'; message: string };

/** A finished check is served from the store for this long; launches and markets move, so not for longer. */
export const RESULT_TTL_MS = 30 * 60_000;
/** Distinct checks running at once. The free Solana RPC allows 10 requests a second across all of them. */
export const MAX_RUNNING = 3;

export type RunCheck = (input: string, onProgress: (p: Progress) => void) => Promise<CheckResult>;

const resultKey = (input: string) => `check:v10:${input}`;

/** One running check that any number of visitors can watch. */
class Run {
  /** The latest event of each kind, so a visitor who arrives late sees where the check has got to. */
  private latest = new Map<string, CheckEvent>();
  private listeners = new Set<(e: CheckEvent) => void>();
  done = false;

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

  constructor(
    private readonly runCheck: RunCheck,
    private readonly cache: Cache,
    opts: { ttlMs?: number; maxRunning?: number; log?: (msg: string) => void } = {},
  ) {
    this.ttlMs = opts.ttlMs ?? RESULT_TTL_MS;
    this.maxRunning = opts.maxRunning ?? MAX_RUNNING;
    this.log = opts.log ?? ((m) => console.error(m));
  }

  /** Events for one check of `input`, which must already be a valid address. */
  async *events(input: string): AsyncGenerator<CheckEvent> {
    let run = this.runs.get(input);
    if (!run) {
      const stored = await this.stored(input);
      if (stored) {
        yield { type: 'result', result: stored, cached: true };
        return;
      }
      // Another visitor may have started the same check while the store was read.
      run = this.runs.get(input) ?? this.start(input);
    }
    yield* run.watch();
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
    const go = () => {
      this.running++;
      void this.execute(input, run).finally(() => {
        this.running--;
        this.runs.delete(input);
        this.waiting.shift()?.start();
        this.announceQueue();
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

/** The HTTP answer for a check: 400 for something that is not a Solana address, otherwise the event stream. */
export function checkResponse(checks: Pick<Checks, 'events'>, address: string): Response {
  if (!isSolanaAddress(address)) {
    return Response.json({ error: 'That is not a Solana token or wallet address.' }, { status: 400, headers: { 'cache-control': 'no-store' } });
  }
  return new Response(ndjson(checks.events(address)), {
    headers: {
      'content-type': 'application/x-ndjson; charset=utf-8',
      'cache-control': 'no-store',
      // Ask proxies not to hold lines back, so progress shows as it happens.
      'x-accel-buffering': 'no',
    },
  });
}
