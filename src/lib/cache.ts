import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { createClient, type Client } from '@libsql/client';

export interface CacheEntry<T> {
  value: T;
  fetchedAt: number;
}

export interface Cache {
  get<T>(key: string): Promise<CacheEntry<T> | null>;
  set<T>(key: string, value: T, ttlMs: number): Promise<void>;
}

/** SQLite cache: a local file in development, Turso (same client) when deployed. */
export class SqlCache implements Cache {
  private ready: Promise<void> | null = null;
  private lastSweep = 0;
  /** How often a write also deletes expired rows, so the store doesn't keep growing. */
  static readonly SWEEP_MS = 10 * 60_000;

  constructor(private readonly db: Client, private readonly now: () => number = Date.now) {}

  /** Creates the table on first use; a failure is retried on the next call instead of sticking. */
  private init(): Promise<void> {
    this.ready ??= this.db
      .execute(
        `CREATE TABLE IF NOT EXISTS http_cache (
           key TEXT PRIMARY KEY,
           value TEXT NOT NULL,
           fetched_at INTEGER NOT NULL,
           expires_at INTEGER NOT NULL)`,
      )
      .then(
        () => undefined,
        (e) => {
          this.ready = null;
          throw e;
        },
      );
    return this.ready;
  }

  async get<T>(key: string): Promise<CacheEntry<T> | null> {
    await this.init();
    const r = await this.db.execute({
      sql: 'SELECT value, fetched_at FROM http_cache WHERE key = ? AND expires_at > ?',
      args: [key, this.now()],
    });
    const row = r.rows[0];
    if (!row) return null;
    return { value: JSON.parse(String(row.value)) as T, fetchedAt: Number(row.fetched_at) };
  }

  async set<T>(key: string, value: T, ttlMs: number): Promise<void> {
    await this.init();
    const t = this.now();
    await this.db.execute({
      sql: `INSERT INTO http_cache (key, value, fetched_at, expires_at) VALUES (?, ?, ?, ?)
            ON CONFLICT(key) DO UPDATE SET value = excluded.value, fetched_at = excluded.fetched_at, expires_at = excluded.expires_at`,
      args: [key, JSON.stringify(value), t, t + ttlMs],
    });
    if (t - this.lastSweep >= SqlCache.SWEEP_MS) {
      this.lastSweep = t;
      await this.db.execute({ sql: 'DELETE FROM http_cache WHERE expires_at <= ?', args: [t] }).catch(() => undefined);
    }
  }

  /** Rows stored, expired or not (for tests and checks on the store's size). */
  async size(): Promise<number> {
    await this.init();
    const r = await this.db.execute('SELECT COUNT(*) AS n FROM http_cache');
    return Number(r.rows[0].n);
  }
}

/**
 * CACHE_DB_URL wins (a Turso libsql:// URL in production). Otherwise a local file: under data/cache in
 * development, under /tmp on Vercel, whose project folder is read-only.
 */
export function defaultCacheUrl(env: NodeJS.ProcessEnv = process.env): string {
  if (env.CACHE_DB_URL) return env.CACHE_DB_URL;
  return env.VERCEL ? 'file:/tmp/priors-cache.db' : 'file:data/cache/priors.db';
}

export function openCache(url = defaultCacheUrl(), authToken = process.env.CACHE_DB_TOKEN): SqlCache {
  // libsql opens a file but will not create its folder.
  if (url.startsWith('file:')) mkdirSync(dirname(url.slice('file:'.length)), { recursive: true });
  return new SqlCache(createClient({ url, authToken }));
}
