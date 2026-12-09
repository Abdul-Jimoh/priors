import { classifyFate, fmtDuration, RULES, type Fate, type FateResult } from './fates/classify';
import type { MarketHistory } from './fates/market';
import type { Source } from './coingecko';
import { roleIn, type Creation } from './solana/creations';
import type { WalkResult } from './solana/walker';
import type { TokenFace } from './tokens';
import { MAX_JUDGED } from './limits';

export interface RecordDeps {
  /** The wallet's creations (normally creationHistory over Helius). */
  walk: (wallet: string) => Promise<WalkResult & { cached?: boolean }>;
  /** Which of these mints CoinGecko lists at all (normally one tokensMulti call per 30). */
  /** Which mints CoinGecko lists, and how each looks (its face) when the source has it. */
  listed: (mints: string[]) => Promise<{ listed: Set<string>; faces?: Map<string, TokenFace>; sources: Source[] }>;
  /** A token's market history (normally marketHistory over CoinGecko); launchedAt is its creation time, seconds. */
  market: (mint: string, launchedAt: number | null) => Promise<MarketHistory>;
  now?: () => number; // seconds
}

export interface RecordOptions {
  /**
   * Most launches past the too-new window to classify (newest first); older ones are counted but not judged.
   * Launches from the last day are always marked too new, without a market call, and do not use this budget.
   */
  maxJudged?: number;
  /**
   * The token being checked, when there is one. It is always judged and returned as `token`, even when the walk did not
   * reach it or it is older than the judging budget; it is not added to the counts, which stay those of the walk.
   */
  token?: Creation | null;
  concurrency?: number;
  /** Called as market histories arrive: `of` is how many will be read in all. */
  onProgress?: (p: { judged: number; of: number }) => void;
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
  /** Its picture and name from CoinGecko; null when not looked up or not listed. */
  face: TokenFace | null;
}

export interface DeployerRecord {
  wallet: string;
  scan: { transactions: number; complete: boolean; readSince: number | null; oldest: number | null; newest: number | null };
  launches: Launch[];
  /** Launches by other wallets that named this one as creator without its signature: not counted as its own. */
  namedByOthers: number;
  /** The checked token's own launch and fate (RecordOptions.token), or null. */
  token: Launch | null;
  created: number;
  signedForOthers: number;
  judged: number;
  fates: Record<Fate, number>;
  /** Judged launches not actively traded (RULES.activeMinCandleUsd) in the last STOPPED_QUIET_SECONDS. */
  stopped: number;
  /** Median time from launch to the last actively traded candle, over the launches that stopped. */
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
  'far-below-peak': 0,
  faded: 0,
};

/** A wallet that signed at least this many launches for others, and more than it created, is treated as a service. */
export const SERVICE_MIN_SIGNED_FOR_OTHERS = 5;

/** A token with no trade for this long counts as having stopped trading. */
export const STOPPED_QUIET_SECONDS = 24 * 3600;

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
  const n = r.namedByOthers;
  const named = n
    ? ` ${n === 1 ? 'One more launch' : `${n} more launches`} by other wallets named this one as creator without its signature; ${n === 1 ? 'it is' : 'they are'} not counted, since anyone can name any wallet.`
    : '';
  return summariseOwn(r) + named;
}

function summariseOwn(r: Omit<DeployerRecord, 'summary'>): string {
  const total = r.created + r.signedForOthers;
  if (total === 0) {
    const scope = r.scan.complete ? '' : ' in the history we read';
    return `No other launches found from this wallet${scope}. A new launcher is neither a good nor a bad sign on its own.`;
  }
  const scope = r.scan.complete ? '' : `In the latest ${r.scan.transactions.toLocaleString('en-US')} transactions we read, t`;
  if (r.likelyService)
    return `${scope || 'T'}his wallet signed ${plural(r.signedForOthers, 'launch', 'launches')} for other wallets and created ${r.created} itself, so it looks like a launch service rather than a single launcher.`;

  const f = r.fates;
  const lead = `${scope || 'T'}his wallet launched ${plural(r.created, 'token')}${r.signedForOthers ? ` and signed ${plural(r.signedForOthers, 'launch', 'launches')} for other wallets` : ''}.`;
  const tooNew = f['too-new'];
  const past = r.launches.length - tooNew; // every launch from the last day is marked too new
  const judgedPast = r.judged - tooNew;
  const recent = tooNew ? ` ${tooNew === r.launches.length ? (tooNew === 1 ? 'It was' : 'All were') : `${tooNew} ${tooNew === 1 ? 'was' : 'were'}`} launched in the last day, too soon to judge.` : '';
  if (judgedPast <= 0) return `${lead}${recent}`;

  const parts: string[] = [];
  const drop = Math.round((1 - RULES.collapseFraction) * 100);
  if (f['collapsed-within-a-day']) parts.push(`${f['collapsed-within-a-day']} fell ${drop}% within ${fmtDuration(RULES.collapseWithinSeconds)}`);
  if (f['liquidity-pulled']) parts.push(`${f['liquidity-pulled']} had their liquidity removed`);
  if (f['never-took-off']) parts.push(`${f['never-took-off']} never took off`);
  if (f['far-below-peak']) parts.push(`${f['far-below-peak']} ${f['far-below-peak'] === 1 ? 'trades' : 'trade'} far below ${f['far-below-peak'] === 1 ? 'its' : 'their'} peak`);
  if (f.faded) parts.push(`${f.faded} faded`);
  if (f['still-trading']) parts.push(`${f['still-trading']} ${f['still-trading'] === 1 ? 'is' : 'are'} still trading`);
  // CoinGecko not listing a token suggests it never traded; it does not prove it.
  if (f['not-tracked']) parts.push(`${f['not-tracked']} ${f['not-tracked'] === 1 ? 'has' : 'have'} no trading data on CoinGecko`);
  const of =
    judgedPast < past ? ` Of the ${judgedPast} most recent${tooNew ? ' from before that' : ''},` : tooNew ? ' Of the older ones,' : ' Of those,';
  const life =
    r.medianActiveSeconds === null
      ? ''
      : r.stopped === 1
        ? ` The one no longer actively traded stopped ${fmtDuration(r.medianActiveSeconds)} after launch.`
        : r.stopped < judgedPast - f['not-tracked']
          ? ` Of those no longer actively traded, half stopped within ${fmtDuration(r.medianActiveSeconds)} of launch.`
          : ` Half stopped being actively traded within ${fmtDuration(r.medianActiveSeconds)} of launch.`;
  return `${lead}${recent}${of} ${parts.join(', ')}.${life}`;
}

export async function deployerRecord(deps: RecordDeps, wallet: string, opts: RecordOptions = {}): Promise<DeployerRecord> {
  const now = deps.now?.() ?? Math.floor(Date.now() / 1000);
  const maxJudged = opts.maxJudged ?? MAX_JUDGED;
  const concurrency = opts.concurrency ?? 4;
  if (!Number.isInteger(maxJudged) || maxJudged < 0) throw new RangeError('maxJudged must be a whole number, 0 or more');
  if (!Number.isInteger(concurrency) || concurrency < 1) throw new RangeError('concurrency must be a whole number, 1 or more');
  const walk = await deps.walk(wallet);

  const roles = walk.creations.map((c) => ({ c, role: roleIn(c, wallet) }));
  const namedByOthers = roles.filter((x) => x.role === 'named-by-another-wallet').length;
  const all = roles
    .filter((x): x is { c: Creation; role: Role } => x.role === 'created' || x.role === 'signed-for-another-wallet')
    .sort((a, b) => (b.c.blockTime ?? 0) - (a.c.blockTime ?? 0));

  // Launches from the last day are too new to judge whatever their market says: mark them without a market call,
  // and spend the judging budget on the newest launches old enough to have a fate.
  // A launch with no block time (rare) is judged, dated by its earliest pool.
  const isRecent = (c: Creation) => c.blockTime !== null && now - c.blockTime < RULES.tooNewSeconds;
  const recent = all.filter((x) => isRecent(x.c));
  const toJudge = all.filter((x) => !isRecent(x.c)).slice(0, maxJudged);
  // The checked token, when the walk did not reach it or the budget did not: judged on its own.
  const tokenC = opts.token ?? null;
  const tokenInWalk = tokenC ? [...recent, ...toJudge].find((x) => x.c.mint === tokenC.mint)?.c ?? null : null;
  const extra = tokenC && !tokenInWalk ? tokenC : null;
  const asked = [...recent, ...toJudge].map((x) => x.c.mint).concat(extra ? [extra.mint] : []);
  const { listed, faces, sources } = asked.length ? await deps.listed(asked) : { listed: new Set<string>(), faces: undefined, sources: [] };
  const faceOf = (mint: string) => faces?.get(mint) ?? null;
  const allSources: Source[] = [...sources];

  const fateOf = new Map<Creation, FateResult>();
  for (const { c } of recent) {
    const h: MarketHistory = { mint: c.mint, tracked: true, pools: [], sources: [], fetchedAt: now };
    fateOf.set(c, classifyFate(h, c.blockTime!, now));
  }
  const extraNeedsMarket = extra !== null && !isRecent(extra) && listed.has(extra.mint);
  const of = toJudge.filter(({ c }) => listed.has(c.mint)).length + (extraNeedsMarket ? 1 : 0);
  let done = 0;
  opts.onProgress?.({ judged: 0, of });
  const judge = async (c: Creation): Promise<FateResult> => {
    if (isRecent(c)) return classifyFate({ mint: c.mint, tracked: true, pools: [], sources: [], fetchedAt: now }, c.blockTime!, now);
    if (!listed.has(c.mint)) {
      const h: MarketHistory = { mint: c.mint, tracked: false, pools: [], sources: [], fetchedAt: now };
      return classifyFate(h, c.blockTime ?? now, now);
    }
    const h = await deps.market(c.mint, c.blockTime);
    opts.onProgress?.({ judged: ++done, of });
    allSources.push(...h.sources);
    const firstPool = Math.min(...h.pools.map((p) => p.createdAt ?? Infinity));
    return classifyFate(h, c.blockTime ?? (Number.isFinite(firstPool) ? firstPool : now), now);
  };
  const [judged, extraFate] = await Promise.all([mapLimit(toJudge, concurrency, ({ c }) => judge(c)), extra ? judge(extra) : null]);
  toJudge.forEach(({ c }, i) => fateOf.set(c, judged[i]));

  // A plain mint CoinGecko never listed is most likely a test or scratch token, not a launch: leave it out.
  const launches: Launch[] = [];
  for (const { c, role } of all) {
    const fate = fateOf.get(c) ?? null;
    if (c.launchpad === 'spl-token' && fate && !listed.has(c.mint)) continue;
    launches.push({ mint: c.mint, launchpad: c.launchpad, instruction: c.instruction, signature: c.signature, blockTime: c.blockTime, role, creator: c.creator, fate, face: faceOf(c.mint) });
  }

  const launchOf = (c: Creation, fate: FateResult | null): Launch => ({
    mint: c.mint, launchpad: c.launchpad, instruction: c.instruction, signature: c.signature, blockTime: c.blockTime,
    role: roleIn(c, wallet) === 'signed-for-another-wallet' ? 'signed-for-another-wallet' : 'created', creator: c.creator, fate, face: faceOf(c.mint),
  });
  const token = tokenInWalk ? launchOf(tokenInWalk, fateOf.get(tokenInWalk) ?? null) : extra ? launchOf(extra, extraFate) : null;

  const fates = { ...EMPTY_FATES };
  for (const l of launches) if (l.fate) fates[l.fate.fate]++;
  const created = launches.filter((l) => l.role === 'created').length;
  const signedForOthers = launches.length - created;
  // Stopped: judged, actively traded at some point, and not since. lastActiveAt is a candle's start; allow the full hour.
  const stoppedLaunches = launches.filter((l) => {
    const t = l.fate && l.fate.fate !== 'too-new' && l.fate.fate !== 'not-tracked' ? l.fate.facts.lastActiveAt : null;
    return t !== null && t !== undefined && now - (t + 3600) >= STOPPED_QUIET_SECONDS;
  });
  const active = stoppedLaunches
    .filter((l) => l.blockTime !== null)
    .map((l) => Math.max(0, l.fate!.facts.lastActiveAt! + 60 - l.blockTime!));

  const base = {
    wallet,
    scan: { transactions: walk.transactions, complete: walk.complete, readSince: walk.readSince, oldest: walk.oldest, newest: walk.newest },
    launches,
    namedByOthers,
    token,
    created,
    signedForOthers,
    judged: launches.filter((l) => l.fate).length,
    fates,
    stopped: stoppedLaunches.length,
    medianActiveSeconds: median(active),
    likelyService: signedForOthers >= SERVICE_MIN_SIGNED_FOR_OTHERS && signedForOthers > created,
    sources: allSources,
  };
  return { ...base, summary: summarise(base) };
}
