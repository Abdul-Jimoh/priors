import { RateLimiter } from '../limiter';

/**
 * Blanks secrets in text bound for a log or a visitor: any `api-key=` value (the RPC URL carries its key in the query
 * string), the configured RPC URL and its long pieces (a key in the path), and the configured keys themselves wherever
 * they appear (CoinGecko's travels in a header).
 */
export function redact(s: string, env: Record<string, string | undefined> = process.env): string {
  let out = s.replace(/api-key=[^"&\s]+/g, 'api-key=REDACTED');
  const rpc = env.SOLANA_RPC_URL;
  // Some providers put the key in the path (/v2/<key>): blank the whole URL, then any long piece of it.
  const rpcPieces = rpc ? [rpc, ...rpc.split(/[/?&=#:]+/).filter((p) => p.length >= 16 && !p.includes('.'))] : [];
  const rpcKey = rpc?.match(/api-key=([^"&\s]+)/)?.[1];
  for (const secret of [env.COINGECKO_API_KEY, rpcKey, ...rpcPieces, env.CACHE_DB_TOKEN]) {
    if (secret && secret.length >= 8) out = out.split(secret).join('REDACTED');
  }
  return out;
}

export class RpcError extends Error {
  constructor(
    public readonly method: string,
    public readonly code: number | undefined,
    message: string,
    public readonly retryable: boolean,
    /** Seconds the server asked us to wait (Retry-After), if it said. */
    public readonly retryAfter?: number,
  ) {
    super(redact(`${method}: ${message}`));
    this.name = 'RpcError';
  }
}

/** Waits for a free slot: at most `max` requests in flight at once. */
class Slots {
  private free: number;
  private readonly waiting: (() => void)[] = [];
  constructor(max: number) {
    this.free = max;
  }
  async take(): Promise<void> {
    if (this.free > 0) {
      this.free--;
      return;
    }
    await new Promise<void>((r) => this.waiting.push(r));
  }
  give(): void {
    const next = this.waiting.shift();
    if (next) next();
    else this.free++;
  }
}

export interface RpcOptions {
  url?: string;
  limiter?: RateLimiter;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  attempts?: number;
  /**
   * Most requests in flight at once (default 6). The rate limit caps how fast requests start; this caps how many
   * large replies (a page of full transactions runs to ~1.6 MB) are downloading together.
   */
  maxInFlight?: number;
  /** Whole-request timeout, reply body included (default 60 s). */
  timeoutMs?: number;
}

export interface Rpc {
  call<T>(method: string, params: unknown[]): Promise<T>;
}

/** JSON-RPC over HTTP with a rate limit (Helius free: 10 requests a second) and retries that each take a token. */
export class SolanaRpc implements Rpc {
  private readonly url: string;
  private readonly limiter: RateLimiter;
  private readonly fetchFn: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly attempts: number;
  private readonly slots: Slots;
  private readonly timeoutMs: number;
  private id = 0;

  constructor(opts: RpcOptions = {}) {
    const url = opts.url ?? process.env.SOLANA_RPC_URL;
    if (!url) throw new Error('SOLANA_RPC_URL is not set');
    this.url = url;
    this.limiter = opts.limiter ?? new RateLimiter({ capacity: 8, perWindow: 8, windowMs: 1_000 });
    this.fetchFn = opts.fetch ?? fetch;
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.attempts = opts.attempts ?? 6;
    this.slots = new Slots(opts.maxInFlight ?? 6);
    this.timeoutMs = opts.timeoutMs ?? 60_000;
  }

  /** Host only, for logs and "how we worked this out". */
  get host(): string {
    return new URL(this.url).host;
  }

  async call<T>(method: string, params: unknown[]): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      let waitMs: number;
      await this.slots.take();
      try {
        await this.limiter.acquire();
        return await this.once<T>(method, params);
      } catch (e) {
        // Network and HTTP failures arrive as RpcError; anything else is a bug here and retrying will not help.
        if (!(e instanceof RpcError)) throw new RpcError(method, undefined, String((e as Error)?.message ?? e), false);
        if (attempt >= this.attempts || !e.retryable) throw e;
        // Back off 0.5, 1, 2, 4 s, or as long as the server asked (up to 30 s).
        waitMs = Math.min(30_000, Math.max(500 * 2 ** (attempt - 1), (e.retryAfter ?? 0) * 1000));
      } finally {
        this.slots.give();
      }
      // The slot is free while waiting, so other requests can use it.
      await this.sleep(waitMs);
    }
  }

  private async once<T>(method: string, params: unknown[]): Promise<T> {
    let body0: string;
    try {
      body0 = JSON.stringify({ jsonrpc: '2.0', id: ++this.id, method, params });
    } catch (e) {
      throw new RpcError(method, undefined, `bad request: ${(e as Error)?.message ?? e}`, false);
    }
    let res: Response;
    try {
      res = await this.fetchFn(this.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: body0,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (e) {
      throw new RpcError(method, undefined, `network: ${(e as Error)?.message ?? e}`, true);
    }
    if (res.status === 429 || res.status >= 500) {
      const after = Number(res.headers.get('retry-after'));
      throw new RpcError(method, res.status, `HTTP ${res.status}`, true, Number.isFinite(after) && after > 0 ? after : undefined);
    }
    let body: { result?: T; error?: { code?: number; message?: string } };
    // Any other non-2xx is an answer about our request: never retried, whatever its body says.
    if (!res.ok) {
      const detail = await res
        .json()
        .then((b: typeof body) => (b?.error ? `, ${b.error.code}: ${b.error.message ?? 'error'}` : ''))
        .catch(() => ', body is not JSON');
      throw new RpcError(method, res.status, `HTTP ${res.status}${detail}`, false);
    }
    try {
      body = await res.json();
    } catch (e) {
      // The timeout covers the body too: a large reply still downloading when it fires is a timeout, not bad JSON.
      const name = (e as Error)?.name;
      if (name === 'TimeoutError' || name === 'AbortError') throw new RpcError(method, res.status, `timed out reading the reply after ${this.timeoutMs / 1000} s`, true);
      // A 200 whose body will not parse was cut off or garbled in transit (large pages of full transactions).
      throw new RpcError(method, res.status, `HTTP ${res.status}, body is not JSON`, true);
    }
    if (body.error) {
      const code = body.error.code;
      // -32429/429: rate limited; -32603: internal; -32005 / -32014: node behind. Everything else is our request.
      const retryable = code === 429 || code === -32429 || code === -32603 || code === -32005 || code === -32014;
      throw new RpcError(method, code, `${code}: ${body.error.message ?? 'error'}`, retryable);
    }
    if (body.result === undefined) throw new RpcError(method, res.status, 'response has no result', false);
    return body.result as T;
  }
}
