import { classifyFate, fmtDuration, type Fate, type FateResult } from './fates/classify';
import type { MarketHistory } from './fates/market';
import type { Source } from './coingecko';
import { roleIn, type Creation } from './solana/creations';
import type { WalkResult } from './solana/walker';

export interface RecordDeps {
  /** The wallet's creations (normally creationHistory over Helius). */
  walk: (wallet: string) => Promise<WalkResult & { cached?: boolean }>;
  /** Which of these mints CoinGecko lists at all (normally one tokensMulti call per 30). */
  listed: (mints: string[]) => Promise<{ listed: Set<string>; sources: Source[] }>;
  /** A token's market history (normally marketHistory over CoinGecko). */
  market: (mint: string) => Promise<MarketHistory>;
  now?: () => number; // seconds
}

export interface RecordOptions {
  /** Most launches to classify (newest first); older ones are counted but not judged. */
  maxJudged?: number;
  concurrency?: number;
}

export type Role = 'created' | 'signed-for-another-wallet';

export interface Launch {
  mint: string;
  launchpad: Creation['launchpad'];
  instruction: string;
  signature: string;
  blockTime: number | null;
  role: Role;
  creator: string;
  /** Null when the launch was not judged (beyond maxJudged). */
  fate: FateResult | null;
}

export interface DeployerRecord {
  wallet: string;
  scan: { transactions: number; complete: boolean; readSince: number | null; oldest: number | null; newest: number | null };
  launches: Launch[];
  created: number;
  signedForOthers: number;
  judged: number;
  fates: Record<Fate, number>;
  /** Median time from launch to last trade, over judged launches that traded and are past the too-new window. */
  medianActiveSeconds: number | null;
  /** Most launches were signed for other wallets: this looks like a launch service, not one launcher. */
  likelyService: boolean;
  summary: string;
  sources: Source[];
}

const EMPTY_FATES: Record<Fate, number> = {
  'not-tracked': 0,
  'too-new': 0,
  'liquidity-pulled': 0,
  'collapsed-within-a-day': 0,
  'never-took-off': 0,
  'still-trading': 0,
  faded: 0,
};

/** A wallet that signed at least this many launches for others, and more than it created, is treated as a service. */
export const SERVICE_MIN_SIGNED_FOR_OTHERS = 5;

async function mapLimit<T, R>(items: T[], limit: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    }),
  );
  return out;
}

function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** One plain sentence or two, built only from the counts. States facts about the wallet, never about a person. */
export function summarise(r: Omit<DeployerRecord, 'summary'>): string {
  const total = r.created + r.signedForOthers;
  if (total === 0) {
    const scope = r.scan.complete ? '' : ' in the history we read';
    return `No other launches found from this wallet${scope}. A new launcher is neither a good nor a bad sign on its own.`;
  }
  if (r.likelyService)
    return `This wallet signed ${plural(r.signedForOthers, 'launch', 'launches')} for other wallets and created ${r.created} itself, so it looks like a launch service rather than a single launcher.`;

  const f = r.fates;
  const lead = `This wallet launched ${plural(r.created, 'token')}${r.signedForOthers ? ` and signed ${plural(r.signedForOthers, 'launch', 'launches')} for other wallets` : ''}.`;
  const judgedPast = r.judged - f['too-new'];
  if (judgedPast <= 0) return `${lead} All of them are too new to judge.`;

  const parts: string[] = [];
  if (f['collapsed-within-a-day']) parts.push(`${f['collapsed-within-a-day']} fell 90% within a day`);
  if (f['liquidity-pulled']) parts.push(`${f['liquidity-pulled']} had their liquidity removed`);
  if (f['never-took-off']) parts.push(`${f['never-took-off']} never took off`);
  if (f.faded) parts.push(`${f.faded} faded`);
  if (f['still-trading']) parts.push(`${f['still-trading']} ${f['still-trading'] === 1 ? 'is' : 'are'} still trading`);
  if (f['not-tracked']) parts.push(`${f['not-tracked']} never traded`);
  const of = r.judged < total ? ` Of the ${r.judged} most recent,` : ' Of those,';
  const life = r.medianActiveSeconds !== null ? ` Half stopped trading within ${fmtDuration(r.medianActiveSeconds)}.` : '';
  return `${lead}${of} ${parts.join(', ')}.${life}`;
}

export async function deployerRecord(deps: RecordDeps, wallet: string, opts: RecordOptions = {}): Promise<DeployerRecord> {
  const now = deps.now?.() ?? Math.floor(Date.now() / 1000);
  const maxJudged = opts.maxJudged ?? 60;
  const walk = await deps.walk(wallet);

  const all = walk.creations
    .map((c) => ({ c, role: roleIn(c, wallet) }))
    .filter((x): x is { c: Creation; role: Role } => x.role !== null)
    .sort((a, b) => (b.c.blockTime ?? 0) - (a.c.blockTime ?? 0));

  const toJudge = all.slice(0, maxJudged);
  const { listed, sources } = toJudge.length ? await deps.listed(toJudge.map((x) => x.c.mint)) : { listed: new Set<string>(), sources: [] };
  const allSources: Source[] = [...sources];

  const judged = await mapLimit(toJudge, opts.concurrency ?? 4, async ({ c }) => {
    const created = c.blockTime ?? now;
    if (!listed.has(c.mint)) {
      const h: MarketHistory = { mint: c.mint, tracked: false, pools: [], sources: [], fetchedAt: now };
      return classifyFate(h, created, now);
    }
    const h = await deps.market(c.mint);
    allSources.push(...h.sources);
    return classifyFate(h, created, now);
  });

  // A plain mint CoinGecko never listed is most likely a test or scratch token, not a launch: leave it out.
  const launches: Launch[] = [];
  all.forEach(({ c, role }, i) => {
    const fate = i < judged.length ? judged[i] : null;
    if (c.launchpad === 'spl-token' && fate?.fate === 'not-tracked') return;
    launches.push({ mint: c.mint, launchpad: c.launchpad, instruction: c.instruction, signature: c.signature, blockTime: c.blockTime, role, creator: c.creator, fate });
  });

  const fates = { ...EMPTY_FATES };
  for (const l of launches) if (l.fate) fates[l.fate.fate]++;
  const created = launches.filter((l) => l.role === 'created').length;
  const signedForOthers = launches.length - created;
  const active = launches
    .filter((l) => l.fate && l.fate.fate !== 'too-new' && l.fate.fate !== 'not-tracked' && l.fate.facts.lastTradeAt !== null && l.blockTime !== null)
    .map((l) => Math.max(0, l.fate!.facts.lastTradeAt! + 60 - l.blockTime!));

  const base = {
    wallet,
    scan: { transactions: walk.transactions, complete: walk.complete, readSince: walk.readSince, oldest: walk.oldest, newest: walk.newest },
    launches,
    created,
    signedForOthers,
    judged: launches.filter((l) => l.fate).length,
    fates,
    medianActiveSeconds: median(active),
    likelyService: signedForOthers >= SERVICE_MIN_SIGNED_FOR_OTHERS && signedForOthers > created,
    sources: allSources,
  };
  return { ...base, summary: summarise(base) };
}
