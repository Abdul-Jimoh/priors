import { describe, expect, it } from 'vitest';
import { admission, visitorKey, visitorOf } from '@/lib/admission';
import { openCache } from '@/lib/cache';
import type { CheckResult, Progress } from '@/lib/check';
import { Checks, type CheckEvent } from '@/lib/checks';
import { MAX_WAITING } from '@/lib/limits';

const A = 'AqqyVxcy26YKrgi8xNzytxJ5ritCyVgpgpDgyD2A16Pg';
const B = 'ADXVTeBC6TJNwxMNF787nbuUnrPydprHwm4Fpet9di2g';
const C = 'EZX7c1hARBCiVTY62EJLEPwVsUaZWhmvKkuW3nxexidY';

const collect = async (it: AsyncIterable<CheckEvent>) => {
  const out: CheckEvent[] = [];
  for await (const e of it) out.push(e);
  return out;
};
const instant = async (input: string) => ({ input, wallet: input }) as CheckResult;

describe('admission: who may start a new check', () => {
  it('keys visitors by a hash of their IP, never the IP itself', () => {
    const k = visitorKey('203.0.113.7, 10.0.0.1')!;
    expect(k).toMatch(/^[0-9a-f]{24}$/);
    expect(k).not.toContain('203');
    expect(visitorKey('203.0.113.7')).toBe(k);
    expect(visitorKey('')).toBeNull();
    expect(visitorOf(new Request('https://x', { headers: { 'x-real-ip': '203.0.113.7' } }))).toBe(k);
  });

  it('lets a visitor start a set number of new checks an hour, then says so in plain words', async () => {
    let t = 1_800_000_000_000;
    const admit = admission(openCache(':memory:'), { perVisitorHour: 2, perDay: 100, now: () => t });
    expect(await admit('v1')).toBeNull();
    expect(await admit('v1')).toBeNull();
    expect(await admit('v1')).toMatch(/2 new checks in the last hour/);
    expect(await admit('v2')).toBeNull();
    t += 3_600_000;
    expect(await admit('v1')).toBeNull();
  });

  it('still limits when the shared store fails: each instance counts in memory too', async () => {
    const broken = { get: async () => { throw new Error('store down'); }, set: async () => { throw new Error('store down'); } };
    const admit = admission(broken, { perVisitorHour: 2, perDay: 100, now: () => 1_800_000_000_000 });
    expect(await admit('v1')).toBeNull();
    expect(await admit('v1')).toBeNull();
    expect(await admit('v1')).toMatch(/new checks in the last hour/);
  });

  it('caps new checks for the whole site per day', async () => {
    const admit = admission(openCache(':memory:'), { perVisitorHour: 100, perDay: 3, now: () => 1_800_000_000_000 });
    for (const v of ['a', 'b', 'c']) expect(await admit(v)).toBeNull();
    expect(await admit('d')).toMatch(/as many new checks as it can today/);
  });

  it('counts only new runs: stored results and runs already going are free', async () => {
    const cache = openCache(':memory:');
    const checks = new Checks(instant, cache, { admit: admission(cache, { perVisitorHour: 1, perDay: 100 }) });
    expect((await collect(checks.watch(A, 'v').events)).at(-1)?.type).toBe('result');
    // The same token again comes from the store, so the visitor's one check isn't spent twice.
    expect((await collect(checks.watch(A, 'v').events)).at(-1)).toMatchObject({ type: 'result', cached: true });
    // A new token is a new run: refused, with the reason.
    const refused = await collect(checks.watch(B, 'v').events);
    expect(refused).toEqual([{ type: 'error', message: expect.stringMatching(/new checks in the last hour/) }]);
    // Another visitor is unaffected.
    expect((await collect(checks.watch(C, 'w').events)).at(-1)?.type).toBe('result');
  });

  it('refuses a new check when the queue is full, and joins one already waiting', async () => {
    // Runs that report one step and never finish.
    const never = (_: string, onProgress: (p: Progress) => void) => {
      onProgress({ stage: 'deployer' } as Progress);
      return new Promise<CheckResult>(() => {});
    };
    const checks = new Checks(never, openCache(':memory:'), { maxRunning: 1 });
    const first = async (input: string) => (await checks.watch(input).events.next()).value as CheckEvent;
    await first('running');
    for (let i = 0; i < MAX_WAITING; i++) expect(await first(`waiting${i}`)).toMatchObject({ type: 'queued' });
    expect(await first('one-more')).toEqual({ type: 'error', message: expect.stringMatching(/very busy/) });
    expect(await first('waiting0')).toMatchObject({ type: 'queued' });
  });
});

