import { describe, expect, it } from 'vitest';
import type { Cache, CacheEntry } from '@/lib/cache';
import type { CheckResult, Progress } from '@/lib/check';
import { Checks, checkResponse, ndjson, type CheckEvent } from '@/lib/checks';
import { RpcError } from '@/lib/solana/rpc';

const A = 'AqqyVxcy26YKrgi8xNzytxJ5ritCyVgpgpDgyD2A16Pg';
const B = 'ADXVTeBC6TJNwxMNF787nbuUnrPydprHwm4Fpet9di2g';

class MemCache implements Cache {
  map = new Map<string, { value: unknown; ttl: number }>();
  failReads = false;
  async get<T>(key: string): Promise<CacheEntry<T> | null> {
    if (this.failReads) throw new Error('db down');
    const e = this.map.get(key);
    return e ? { value: e.value as T, fetchedAt: 0 } : null;
  }
  async set<T>(key: string, value: T, ttl: number) {
    this.map.set(key, { value, ttl });
  }
}

/** A check that runs only when the test lets it: step() sends the next progress event, finish() ends it. */
function controlled() {
  const runs: { input: string; progress: (p: Progress) => void; finish: () => void; fail: (e: unknown) => void }[] = [];
  const run = (input: string, progress: (p: Progress) => void) =>
    new Promise<CheckResult>((resolve, reject) => {
      runs.push({ input, progress, finish: () => resolve({ input, wallet: input } as CheckResult), fail: reject });
    });
  return { runs, run };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

async function collect(it: AsyncIterable<CheckEvent>): Promise<CheckEvent[]> {
  const out: CheckEvent[] = [];
  for await (const e of it) out.push(e);
  return out;
}

describe('Checks', () => {
  it('streams progress then the result, stores it, and serves the next visitor from the store without running again', async () => {
    const { runs, run } = controlled();
    const cache = new MemCache();
    const checks = new Checks(run, cache);
    const first = collect(checks.events(A));
    await tick();
    runs[0].progress({ stage: 'deployer' });
    runs[0].progress({ stage: 'fates', judged: 1, of: 2 });
    runs[0].finish();
    const events = await first;
    expect(events.map((e) => e.type)).toEqual(['progress', 'progress', 'result']);
    expect(events.at(-1)).toMatchObject({ type: 'result', cached: false, result: { input: A } });
    expect(cache.map.get(`check:v15:${A}`)?.ttl).toBe(30 * 60_000);

    const again = await collect(checks.events(A));
    expect(again).toEqual([{ type: 'result', result: { input: A, wallet: A }, cached: true }]);
    expect(runs).toHaveLength(1);
  });

  it('two visitors asking at once share one run, and the later one first sees where it has got to', async () => {
    const { runs, run } = controlled();
    const checks = new Checks(run, new MemCache());
    const first = collect(checks.events(A));
    await tick();
    runs[0].progress({ stage: 'deployer' });
    runs[0].progress({ stage: 'fates', judged: 1, of: 3 });
    runs[0].progress({ stage: 'fates', judged: 2, of: 3 });
    const second = collect(checks.events(A));
    await tick();
    runs[0].finish();
    const [a, b] = await Promise.all([first, second]);
    expect(runs).toHaveLength(1);
    expect(a).toHaveLength(4);
    // Only the latest event of each stage is replayed.
    expect(b).toEqual([
      { type: 'progress', progress: { stage: 'deployer' } },
      { type: 'progress', progress: { stage: 'fates', judged: 2, of: 3 } },
      { type: 'result', result: { input: A, wallet: A }, cached: false },
    ]);
  });

  it('past the limit a check waits its turn, is told how many are ahead, and starts when one finishes', async () => {
    const { runs, run } = controlled();
    const checks = new Checks(run, new MemCache(), { maxRunning: 1 });
    const first = collect(checks.events(A));
    const second = collect(checks.events(B));
    await tick();
    expect(runs.map((r) => r.input)).toEqual([A]);
    runs[0].finish();
    await first;
    await tick();
    expect(runs.map((r) => r.input)).toEqual([A, B]);
    runs[1].progress({ stage: 'deployer' });
    runs[1].finish();
    const events = await second;
    expect(events.map((e) => e.type)).toEqual(['queued', 'progress', 'result']);
    expect(events[0]).toEqual({ type: 'queued', ahead: 0 });
  });

  it('a failure reaches the visitor in plain words, is logged without the key, and is not stored', async () => {
    const { runs, run } = controlled();
    const cache = new MemCache();
    const logs: string[] = [];
    const checks = new Checks(run, cache, { log: (m) => logs.push(m) });
    const p = collect(checks.events(A));
    await tick();
    runs[0].fail(new RpcError('getTransactionsForAddress', 429, 'HTTP 429 at https://x/?api-key=SECRET123', true));
    const events = await p;
    expect(events).toEqual([{ type: 'error', message: 'The Solana data provider is busy right now. Please try again in a minute.' }]);
    expect(logs.join('\n')).not.toContain('SECRET123');
    expect(logs.join('\n')).toContain('api-key=REDACTED');
    expect(cache.map.size).toBe(0);

    // The failed run is gone, so the next visitor starts a fresh one.
    const retry = collect(checks.events(A));
    await tick();
    expect(runs).toHaveLength(2);
    runs[1].finish();
    expect((await retry).at(-1)?.type).toBe('result');
  });

  it('an unknown failure says only that the check could not finish, and its logged text has any key redacted', async () => {
    const { runs, run } = controlled();
    const logs: string[] = [];
    const checks = new Checks(run, new MemCache(), { log: (m) => logs.push(m) });
    const p = collect(checks.events(A));
    await tick();
    runs[0].fail(new Error('fetch failed for https://mainnet.helius-rpc.com/?api-key=SECRET456'));
    expect(await p).toEqual([{ type: 'error', message: 'The check could not finish. Please try again in a minute.' }]);
    expect(logs.join('\n')).not.toContain('SECRET456');
  });

  it('a store that cannot be read does not stop the check', async () => {
    const { runs, run } = controlled();
    const cache = new MemCache();
    cache.failReads = true;
    const checks = new Checks(run, cache, { log: () => {} });
    const p = collect(checks.events(A));
    await tick();
    runs[0].finish();
    expect((await p).at(-1)).toMatchObject({ type: 'result', cached: false });
  });
});

describe('ndjson', () => {
  it('writes one JSON event per line', async () => {
    const { runs, run } = controlled();
    const checks = new Checks(run, new MemCache());
    const stream = ndjson(checks.events(A));
    const text = new Response(stream).text();
    await tick();
    runs[0].progress({ stage: 'deployer' });
    runs[0].finish();
    const lines = (await text).trim().split('\n').map((l) => JSON.parse(l));
    expect(lines.map((l) => l.type)).toEqual(['progress', 'result']);
  });

  it('a visitor who leaves does not stop the run: its result is still stored', async () => {
    const { runs, run } = controlled();
    const cache = new MemCache();
    const checks = new Checks(run, cache);
    const reader = ndjson(checks.events(A)).getReader();
    const firstChunk = reader.read();
    await tick();
    runs[0].progress({ stage: 'deployer' });
    await firstChunk;
    await reader.cancel();
    runs[0].finish();
    await tick();
    expect(cache.map.has(`check:v15:${A}`)).toBe(true);
  });
});

describe('peek', () => {
  it('reads a stored result without starting a check, and is null before one finished', async () => {
    const cache = new MemCache();
    let ran = 0;
    const checks = new Checks(async (input) => { ran++; return { input, wallet: input } as CheckResult; }, cache);
    expect(await checks.peek(A)).toBeNull();
    expect(ran).toBe(0);
    for await (const e of checks.events(A)) void e;
    expect(await checks.peek(A)).toMatchObject({ input: A });
    expect(ran).toBe(1);
  });
});

describe('checkResponse', () => {
  it('refuses a non-Solana address with a 400 without even building the checker (so a misconfigured server still answers)', async () => {
    let built = 0;
    const res = checkResponse(() => {
      built++;
      throw new Error('COINGECKO_API_KEY is not set');
    }, '0x52908400098527886E0F7030069857D2E4169EE7');
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'That is not a Solana token or wallet address.' });
    expect(built).toBe(0);
  });

  it('a server that cannot build its checker answers a valid address with a plain-words 503, the key kept out of the log', async () => {
    const logs: string[] = [];
    const res = checkResponse(
      () => {
        throw new Error('bad url https://rpc.example.com/?api-key=secret0123456789');
      },
      A,
      () => {},
      (m) => logs.push(m),
    );
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: 'The check could not start right now. Please try again in a minute.' });
    expect(logs[0]).toContain('could not start');
    expect(logs[0]).not.toContain('secret0123456789');
  });

  it('streams a valid address as uncached newline-delimited JSON', async () => {
    const events = (async function* () { yield { type: 'error', message: 'x' } as CheckEvent; })();
    const res = checkResponse(() => ({ watch: () => ({ events, done: Promise.resolve() }) }), A);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('application/x-ndjson');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.text()).toBe('{"type":"error","message":"x"}\n');
  });

  it('hands the server a promise that settles only once the run is stored, even after the visitor has left', async () => {
    const { runs, run } = controlled();
    const cache = new MemCache();
    const checks = new Checks(run, cache);
    let done: Promise<void> | null = null;
    const res = checkResponse(() => checks, A, (d) => (done = d));
    const reader = res.body!.getReader();
    const first = reader.read();
    await tick();
    runs[0].progress({ stage: 'deployer' });
    await first;
    await reader.cancel();
    let settled = false;
    void done!.then(() => (settled = true));
    await tick();
    expect(settled).toBe(false);
    runs[0].finish();
    await done!;
    expect(cache.map.has(`check:v15:${A}`)).toBe(true);
  });
});

describe('storing the result', () => {
  it('a run counts as finished only once its result is in the store, so a server kept alive for it can stop safely', async () => {
    const { runs, run } = controlled();
    let release!: () => void;
    const cache = new MemCache();
    const slowSet = cache.set.bind(cache);
    cache.set = async (k, v, ttl) => {
      await new Promise<void>((r) => (release = r));
      return slowSet(k, v, ttl);
    };
    const checks = new Checks(run, cache);
    const { events, done } = checks.watch(A);
    const seen = collect(events);
    let finished = false;
    void done.then(() => (finished = true));
    await tick();
    runs[0].finish();
    await tick();
    expect(finished).toBe(false);
    release();
    await done;
    expect(cache.map.has(`check:v15:${A}`)).toBe(true);
    expect((await seen).at(-1)?.type).toBe('result');
  });
});

describe('Checks under load', () => {
  const addr = (i: number) => `${'1'.repeat(43)}${'ABCDEFGH'[i]}`;

  it('tells each waiting check how many are ahead, counting down as runs finish', async () => {
    const { runs, run } = controlled();
    const checks = new Checks(run, new MemCache(), { maxRunning: 1 });
    const seen = [0, 1, 2, 3].map((i) => collect(checks.events(addr(i))));
    await tick();
    for (let i = 0; i < 4; i++) {
      runs[i].finish();
      await tick();
    }
    const events = await Promise.all(seen);
    const queued = events.map((e) => e.filter((x) => x.type === 'queued').map((x) => (x as { ahead: number }).ahead));
    expect(queued).toEqual([[], [0], [1, 0], [2, 1, 0]]);
  });

  it('two visitors arriving together, while the store is still being read, share one run', async () => {
    const { runs, run } = controlled();
    const checks = new Checks(run, new MemCache());
    const a = collect(checks.events(A));
    const b = collect(checks.events(A));
    await tick();
    expect(runs).toHaveLength(1);
    runs[0].finish();
    expect((await a).at(-1)).toEqual((await b).at(-1));
  });

  it('a visitor who arrives after a queued run has started is not told it is waiting', async () => {
    const { runs, run } = controlled();
    const checks = new Checks(run, new MemCache(), { maxRunning: 1 });
    void collect(checks.events(A));
    void collect(checks.events(B));
    await tick();
    runs[0].finish();
    await tick();
    expect(runs.map((r) => r.input)).toEqual([A, B]);
    const late = collect(checks.events(B));
    await tick();
    runs[1].finish();
    expect((await late).map((e) => e.type)).toEqual(['result']);
  });
});
