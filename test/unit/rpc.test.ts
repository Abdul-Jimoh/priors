import { describe, expect, it } from 'vitest';
import { RateLimiter } from '@/lib/limiter';
import { RpcError, SolanaRpc, redact } from '@/lib/solana/rpc';

const URL_WITH_KEY = 'https://mainnet.helius-rpc.com/?api-key=00000000-secret-key';

function setup(replies: (Response | Error)[]) {
  let acquired = 0;
  let calls = 0;
  const limiter = new RateLimiter({ capacity: 1000, perWindow: 1000, windowMs: 1 });
  const acquire = limiter.acquire.bind(limiter);
  limiter.acquire = () => { acquired++; return acquire(); };
  const rpc = new SolanaRpc({
    url: URL_WITH_KEY,
    limiter,
    sleep: async () => {},
    fetch: (async () => {
      calls++;
      const r = replies.shift() ?? new Response(JSON.stringify({ result: 'ok' }));
      if (r instanceof Error) throw r;
      return r;
    }) as typeof fetch,
  });
  return { rpc, acquired: () => acquired, calls: () => calls };
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

describe('SolanaRpc', () => {
  it('retries rate limits, server errors and dropped connections, one limiter token per attempt', async () => {
    const s = setup([json({}, 429), json({ error: { code: -32429, message: 'slow down' } }), new TypeError('fetch failed'), json({}, 502), json({ result: 42 })]);
    expect(await s.rpc.call('getSlot', [])).toBe(42);
    expect(s.calls()).toBe(5);
    expect(s.acquired()).toBe(5);
  });

  it('retries a 200 reply cut off mid-body, but not a 4xx that is not JSON', async () => {
    const cut = setup([new Response('{"jsonrpc":"2.0","result":{"data":[{"blockTi', { status: 200 }), json({ result: 7 })]);
    expect(await cut.rpc.call('getSlot', [])).toBe(7);
    expect(cut.calls()).toBe(2);
    const html = setup([new Response('<html>Forbidden</html>', { status: 403 })]);
    await expect(html.rpc.call('getSlot', [])).rejects.toThrow(/403, body is not JSON/);
    expect(html.calls()).toBe(1);
  });

  it('keeps at most maxInFlight requests open at once', async () => {
    let open = 0;
    let most = 0;
    const rpc = new SolanaRpc({
      url: URL_WITH_KEY,
      limiter: new RateLimiter({ capacity: 1000, perWindow: 1000, windowMs: 1 }),
      maxInFlight: 3,
      fetch: (async () => {
        open++;
        most = Math.max(most, open);
        await new Promise((r) => setTimeout(r, 5));
        open--;
        return json({ result: 1 });
      }) as typeof fetch,
    });
    await Promise.all(Array.from({ length: 12 }, () => rpc.call('getSlot', [])));
    expect(most).toBe(3);
  });

  it('waits as long as a rate-limited reply asks, and releases its slot while waiting', async () => {
    const waits: number[] = [];
    const rpc = new SolanaRpc({
      url: URL_WITH_KEY,
      limiter: new RateLimiter({ capacity: 1000, perWindow: 1000, windowMs: 1 }),
      maxInFlight: 1,
      sleep: async (ms) => { waits.push(ms); },
      fetch: (async () => (waits.length ? json({ result: 'ok' }) : new Response('{}', { status: 429, headers: { 'retry-after': '7' } }))) as typeof fetch,
    });
    expect(await rpc.call('getSlot', [])).toBe('ok');
    expect(waits).toEqual([7000]);
    // One slot, so a second call could only finish if the first released it.
    expect(await rpc.call('getSlot', [])).toBe('ok');
  });

  it('calls a reply still downloading at the timeout a timeout, and retries it', async () => {
    const timeout = Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });
    // A 200 whose body is still arriving when the timeout fires: reading it rejects with the timeout.
    const slow = () => Object.defineProperty(new Response('{}'), 'json', { value: () => Promise.reject(timeout) });
    const s = setup([slow(), slow(), json({ result: 3 })]);
    expect(await s.rpc.call('getSlot', [])).toBe(3);
    const gaveUp = setup(Array.from({ length: 6 }, slow));
    await expect(gaveUp.rpc.call('getSlot', [])).rejects.toThrow(/timed out reading the reply/);
  });

  it('never retries a 4xx, even one whose body names a retryable code or times out', async () => {
    const coded = setup([json({ error: { code: -32603, message: 'internal' } }, 400)]);
    await expect(coded.rpc.call('getSlot', [])).rejects.toThrow(/HTTP 400, -32603/);
    expect(coded.calls()).toBe(1);
    const timeout = Object.assign(new Error('timeout'), { name: 'TimeoutError' });
    const slow = setup([Object.defineProperty(new Response('{}', { status: 404 }), 'json', { value: () => Promise.reject(timeout) })]);
    await expect(slow.rpc.call('getSlot', [])).rejects.toThrow(/HTTP 404/);
    expect(slow.calls()).toBe(1);
  });

  it('frees exactly one slot per attempt, retries included', async () => {
    // Every call fails once (503) and then succeeds slowly; a slot freed twice would let a third request in.
    let open = 0;
    let most = 0;
    const tried = new Set<number>();
    let n = 0;
    const rpc = new SolanaRpc({
      url: URL_WITH_KEY,
      limiter: new RateLimiter({ capacity: 1000, perWindow: 1000, windowMs: 1 }),
      maxInFlight: 2,
      sleep: async () => {},
      fetch: (async (_u: unknown, init?: RequestInit) => {
        const id = JSON.parse(String(init?.body)).params[0] as number;
        open++;
        most = Math.max(most, open);
        await new Promise((r) => setTimeout(r, 3));
        open--;
        n++;
        if (!tried.has(id)) {
          tried.add(id);
          return json({}, 503);
        }
        return json({ result: id });
      }) as typeof fetch,
    });
    const out = await Promise.all(Array.from({ length: 10 }, (_, i) => rpc.call('getSlot', [i])));
    expect(out).toEqual(Array.from({ length: 10 }, (_, i) => i));
    expect(n).toBe(20);
    expect(most).toBe(2);
  });

  it('does not retry a bad request', async () => {
    const s = setup([json({ error: { code: -32602, message: 'invalid params' } })]);
    await expect(s.rpc.call('getSlot', [])).rejects.toBeInstanceOf(RpcError);
    expect(s.calls()).toBe(1);
  });

  it('gives up after its attempts', async () => {
    const s = setup(Array.from({ length: 10 }, () => json({}, 503)));
    await expect(s.rpc.call('getSlot', [])).rejects.toThrow(/503/);
    expect(s.calls()).toBe(6);
  });

  it('never puts the API key in an error', async () => {
    const s = setup([new TypeError(`connect failed for ${URL_WITH_KEY}`), ...Array.from({ length: 5 }, () => new TypeError(`bad ${URL_WITH_KEY}`))]);
    const err = (await s.rpc.call('getSlot', []).catch((e: unknown) => e)) as Error;
    expect(String(err.message)).not.toContain('secret-key');
    expect(s.rpc.host).toBe('mainnet.helius-rpc.com');
  });

  it('refuses to start without a URL', () => {
    const prev = process.env.SOLANA_RPC_URL;
    delete process.env.SOLANA_RPC_URL;
    try {
      expect(() => new SolanaRpc()).toThrow(/SOLANA_RPC_URL/);
    } finally {
      if (prev !== undefined) process.env.SOLANA_RPC_URL = prev;
    }
  });

  it('does not retry its own failures, and rejects a reply with no result', async () => {
    const s = setup([json({ jsonrpc: '2.0', id: 1 })]);
    await expect(s.rpc.call('getSlot', [])).rejects.toThrow(/no result/);
    expect(s.calls()).toBe(1);
    const circular: unknown[] = [];
    circular.push(circular);
    const t = setup([]);
    const err = (await t.rpc.call('getSlot', circular).catch((e: unknown) => e)) as RpcError;
    expect(err).toBeInstanceOf(RpcError);
    expect(err.retryable).toBe(false);
    expect(t.calls()).toBe(0);
    expect(t.acquired()).toBe(1);
  });
});

describe('redact', () => {
  it('blanks any api-key value and the configured keys wherever they appear', () => {
    const env = { COINGECKO_API_KEY: 'CG-abcdefgh12345', SOLANA_RPC_URL: 'https://x.example/?api-key=rpc-secret-999', CACHE_DB_TOKEN: 'tok-zzzzzzzz' };
    const text = 'header x-cg-pro-api-key: CG-abcdefgh12345; url https://y/?api-key=other; key rpc-secret-999 and tok-zzzzzzzz';
    const out = redact(text, env);
    for (const secret of ['CG-abcdefgh12345', 'other', 'rpc-secret-999', 'tok-zzzzzzzz']) expect(out).not.toContain(secret);
    expect(redact('nothing secret here', env)).toBe('nothing secret here');
    // A provider that puts the key in the path.
    const pathEnv = { SOLANA_RPC_URL: 'https://solana-mainnet.example.com/v2/pathKey0123456789abcdef' };
    const logged = redact('fetch failed: https://solana-mainnet.example.com/v2/pathKey0123456789abcdef and pathKey0123456789abcdef', pathEnv);
    expect(logged).not.toContain('pathKey0123456789abcdef');
    expect(redact('solana-mainnet.example.com is the host', pathEnv)).toBe('solana-mainnet.example.com is the host');
  });
});
