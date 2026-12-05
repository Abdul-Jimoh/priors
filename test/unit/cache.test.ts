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

  it('misses unknown keys', async () => {
    expect(await make().cache.get('nope')).toBeNull();
  });
});
