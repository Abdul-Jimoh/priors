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
  private ready: Promise<void>;

  constructor(private readonly db: Client, private readonly now: () => number = Date.now) {
    this.ready = db
      .execute(
        `CREATE TABLE IF NOT EXISTS http_cache (
           key TEXT PRIMARY KEY,
           value TEXT NOT NULL,
           fetched_at INTEGER NOT NULL,
           expires_at INTEGER NOT NULL)`,
      )
      .then(() => undefined);
  }

  async get<T>(key: string): Promise<CacheEntry<T> | null> {
    await this.ready;
    const r = await this.db.execute({
      sql: 'SELECT value, fetched_at FROM http_cache WHERE key = ? AND expires_at > ?',
      args: [key, this.now()],
    });
    const row = r.rows[0];
    if (!row) return null;
    return { value: JSON.parse(String(row.value)) as T, fetchedAt: Number(row.fetched_at) };
  }

  async set<T>(key: string, value: T, ttlMs: number): Promise<void> {
    await this.ready;
    const t = this.now();
    await this.db.execute({
      sql: `INSERT INTO http_cache (key, value, fetched_at, expires_at) VALUES (?, ?, ?, ?)
            ON CONFLICT(key) DO UPDATE SET value = excluded.value, fetched_at = excluded.fetched_at, expires_at = excluded.expires_at`,
      args: [key, JSON.stringify(value), t, t + ttlMs],
    });
  }
}

export function openCache(url = process.env.CACHE_DB_URL ?? 'file:data/cache/priors.db', authToken = process.env.CACHE_DB_TOKEN): SqlCache {
  return new SqlCache(createClient({ url, authToken }));
}
