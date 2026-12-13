import { describe, expect, it } from 'vitest';
import { createClient } from '@libsql/client';
import { SqlCache } from '@/lib/cache';

function make() {
  let t = 1_000;
  const cache = new SqlCache(createClient({ url: ':memory:' }), () => t);
  return { cache, advance: (ms: number) => { t += ms; } };
}

describe('SqlCache', () => {
  it('returns what was stored, with the time it was fetched', async () => {
    const { cache } = make();
    await cache.set('k', { a: 1 }, 5_000);
    expect(await cache.get('k')).toEqual({ value: { a: 1 }, fetchedAt: 1_000 });
  });

  it('expires entries after their TTL', async () => {
    const { cache, advance } = make();
    await cache.set('k', 'v', 5_000);
    advance(4_999);
    expect(await cache.get('k')).not.toBeNull();
    advance(1);
    expect(await cache.get('k')).toBeNull();
  });

  it('overwrites an existing key and resets its clock', async () => {
    const { cache, advance } = make();
    await cache.set('k', 1, 1_000);
    advance(900);
    await cache.set('k', 2, 1_000);
    advance(900);
    expect(await cache.get('k')).toEqual({ value: 2, fetchedAt: 1_900 });
  });

  it('deletes expired rows as it goes, so the store does not keep growing', async () => {
    const { cache, advance } = make();
    advance(SqlCache.SWEEP_MS);
    await cache.set('old1', 1, 1_000);
    await cache.set('old2', 2, 1_000);
    await cache.set('keep', 3, 60 * 60_000);
    expect(await cache.size()).toBe(3);
    advance(SqlCache.SWEEP_MS);
    await cache.set('new', 4, 1_000);
    expect(await cache.size()).toBe(2);
    expect(await cache.get('keep')).toEqual({ value: 3, fetchedAt: expect.any(Number) });
  });

  it('misses unknown keys', async () => {
    expect(await make().cache.get('nope')).toBeNull();
  });
});

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defaultCacheUrl, openCache } from '@/lib/cache';

describe('openCache', () => {
  it('creates the folder for a file database that does not exist yet', async () => {
    const root = mkdtempSync(join(tmpdir(), 'priors-cache-'));
    try {
      const cache = openCache(`file:${join(root, 'a', 'b', 'c.db')}`);
      await cache.set('k', 1, 1_000);
      expect((await cache.get('k'))?.value).toBe(1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('picks Turso when configured, /tmp on Vercel, a local file otherwise', () => {
    expect(defaultCacheUrl({ CACHE_DB_URL: 'libsql://x.turso.io' } as unknown as NodeJS.ProcessEnv)).toBe('libsql://x.turso.io');
    expect(defaultCacheUrl({ VERCEL: '1' } as unknown as NodeJS.ProcessEnv)).toBe('file:/tmp/priors-cache.db');
    expect(defaultCacheUrl({} as NodeJS.ProcessEnv)).toBe('file:data/cache/priors.db');
  });

  it('recovers when creating the table failed once', async () => {
    let fail = true;
    const real = createClient({ url: ':memory:' });
    const flaky = new Proxy(real, {
      get(t, p, r) {
        if (p === 'execute') return (...a: Parameters<typeof real.execute>) => {
          if (fail) { fail = false; return Promise.reject(new Error('unreachable')); }
          return real.execute(...a);
        };
        return Reflect.get(t, p, r);
      },
    });
    const cache = new SqlCache(flaky);
    await expect(cache.get('k')).rejects.toThrow('unreachable');
    await cache.set('k', 2, 1_000);
    expect((await cache.get('k'))?.value).toBe(2);
  });
});
