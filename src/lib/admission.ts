import { createHash } from 'node:crypto';
import type { Cache } from './cache';
import { NEW_CHECKS_PER_DAY, NEW_CHECKS_PER_VISITOR_HOUR } from './limits';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** A visitor's key: a hash of their IP address, so the store never holds the address itself. */
export function visitorKey(ip: string | null | undefined): string | null {
  const v = ip?.split(',')[0]?.trim();
  return v ? createHash('sha256').update(`priors:${v}`).digest('hex').slice(0, 24) : null;
}

/** The visitor's IP as the host's proxy reports it (Vercel sets x-forwarded-for and x-real-ip). */
export function visitorOf(req: Request): string | null {
  return visitorKey(req.headers.get('x-real-ip') ?? req.headers.get('x-forwarded-for'));
}

export interface AdmissionOptions {
  perVisitorHour?: number;
  perDay?: number;
  now?: () => number;
}

/**
 * Decides whether a new check may start, counting in the shared store so every server instance sees the same totals.
 * Counts are approximate under heavy concurrency (read, then write), which is enough to bound spending.
 * Returns null to admit, or the plain-words reason to give the visitor.
 */
export function admission(cache: Cache, opts: AdmissionOptions = {}) {
  const perVisitor = opts.perVisitorHour ?? NEW_CHECKS_PER_VISITOR_HOUR;
  const perDay = opts.perDay ?? NEW_CHECKS_PER_DAY;
  const now = opts.now ?? Date.now;

  const count = async (key: string) => (await cache.get<number>(key).catch(() => null))?.value ?? 0;

  return async function admit(visitor: string | null): Promise<string | null> {
    const t = now();
    const dayKey = `admit:day:${Math.floor(t / DAY)}`;
    const visitorKey = visitor ? `admit:v:${visitor}:${Math.floor(t / HOUR)}` : null;
    const [day, mine] = await Promise.all([count(dayKey), visitorKey ? count(visitorKey) : Promise.resolve(0)]);
    if (day >= perDay) return 'Priors has run as many new checks as it can today. Records checked recently still open; please try a new one tomorrow.';
    if (mine >= perVisitor) return `You've started ${perVisitor} new checks in the last hour, the most one visitor can. Records already checked still open; please try a new one in a little while.`;
    await Promise.all([
      cache.set(dayKey, day + 1, DAY).catch(() => undefined),
      visitorKey ? cache.set(visitorKey, mine + 1, HOUR).catch(() => undefined) : Promise.resolve(),
    ]);
    return null;
  };
}
