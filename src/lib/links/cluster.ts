import type { Source } from '../coingecko';
import { signedBy, type Creation } from '../solana/creations';
import type { Funding } from './funding';
import { HUB_RULES, type HubProfile } from './hub';

/**
 * How a wallet is tied to the deployer. Every tie is one transaction anyone can open:
 * - funded-this-wallet: it sent the deployer its first SOL.
 * - funded-its-funder: it sent the first SOL to a pass-through wallet that then funded the deployer.
 * - funded-by-same-wallet: the deployer's funder also sent it SOL, within FUNDING_SIBLING_WINDOW of funding the deployer.
 * - launched-together: the deployer signed a launch transaction that this wallet also signed (as co-creator, payer
 *   or a buyer bundled into the launch) or was named creator in (see coLaunchers).
 */
export type Relation = 'funded-this-wallet' | 'funded-its-funder' | 'funded-by-same-wallet' | 'launched-together';

export interface Evidence {
  tx: string;
  at: number | null; // seconds
  sol?: number;
}

export interface ClusterLink {
  wallet: string;
  relation: Relation;
  /** The wallet the tie runs through (the shared funder), when not the deployer itself. */
  via: string | null;
  evidence: Evidence;
  /** Tokens this wallet created, from a bounded read of its history; null when not read. */
  launches: number | null;
  /** False when that read stopped before reaching the wallet's first transaction. */
  launchesComplete: boolean;
}

/** Where the trail stopped, and why. */
export interface ClusterStop {
  wallet: string;
  /** hub: too busy to link anyone by money. launch-service: launches with too many wallets to link anyone by launches. */
  kind: 'hub' | 'launch-service';
  /** True for the stop on the deployer's funding trail; false for a wallet that would otherwise have been linked. */
  onTrail: boolean;
  reason: string;
  evidence: Evidence;
}

export interface Cluster {
  root: string;
  links: ClusterLink[];
  stops: ClusterStop[];
  /** Wallets the funder paid that were checked for launches, and how many more were left unchecked. */
  siblingsChecked: number;
  siblingsUnchecked: number;
  /**
   * Funders that paid so many wallets around the time they funded the trail that those wallets are strangers to
   * each other (a payout service, an airdrop): their other recipients are not checked.
   */
  payoutFunders: { wallet: string; recipients: number; payments: number; atLeast: boolean }[];
  /** True when launch-together ties were left out because the deployer signs launches for many wallets. */
  coLaunchersSkipped: boolean;
  summary: string;
  sources: Source[];
}

export interface LaunchCount {
  created: number;
  complete: boolean;
  partners: number;
}

export interface Payment {
  to: string;
  tx: string;
  at: number;
  sol: number;
}

export interface ClusterDeps {
  funding: (wallet: string) => Promise<{ funding: Funding | null; sources: Source[] }>;
  hub: (wallet: string) => Promise<HubProfile>;
  /** SOL the wallet sent between two times, seconds (one page; `more` when the source had further pages). */
  paid: (wallet: string, from: number, to: number) => Promise<{ payments: Payment[]; more?: boolean; sources: Source[] }>;
  /**
   * Tokens the wallet created, read from a bounded slice of its history, and how many different wallets it
   * launched with (signers of its launches, creators of launches it signed).
   */
  launches: (wallet: string) => Promise<LaunchCount>;
  now?: () => number;
}

export interface ClusterOptions {
  /** Most wallets paid by the funder to check for launches (nearest in time to the deployer's funding first). */
  maxSiblings?: number;
  concurrency?: number;
  /** The deployer signs launches for many other wallets: launch-together ties would join strangers. */
  likelyService?: boolean;
}

/** Siblings: wallets the funder paid within this long of funding the deployer. */
export const FUNDING_SIBLING_WINDOW = 7 * 86_400;
/** A wallet that launched with at least this many different wallets is a launch service or platform, not a partner. */
export const SERVICE_PARTNERS = 5;
/** A funder with at most this many transactions only passes money on: follow it one more hop. */
export const RELAY_MAX_SIGNATURES = 5;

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

const short = (w: string) => `${w.slice(0, 4)}…${w.slice(-4)}`;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const sol = (x: number) => `${x >= 1 ? x.toFixed(2) : x.toPrecision(2)} SOL`;

/** Plain facts about the ties found. Never says what anyone intended. */
export function summariseCluster(c: Omit<Cluster, 'summary'>): string {
  const out: string[] = [];
  const funder = c.links.find((l) => l.relation === 'funded-this-wallet');
  const upstream = c.links.find((l) => l.relation === 'funded-its-funder');
  const stop = c.stops.find((s) => s.kind === 'hub' && s.onTrail);
  if (funder) {
    const launched = funder.launches ? ` That wallet created ${funder.launchesComplete ? '' : 'at least '}${plural(funder.launches, 'token')} itself.` : '';
    out.push(`Its first SOL (${sol(funder.evidence.sol ?? 0)}) came from ${short(funder.wallet)}.${launched}`);
    if (upstream) out.push(`That wallet only passed money on; its own SOL came from ${short(upstream.wallet)}.`);
  }
  if (stop) out.push(`${funder ? 'The next wallet up' : 'Its first SOL came from a wallet that'} is too busy to link people by: ${stop.reason.charAt(0).toLowerCase()}${stop.reason.slice(1)} The trail stops there.`);
  if (!funder && !stop) out.push('Where its first SOL came from could not be found.');

  const siblings = c.links.filter((l) => l.relation === 'funded-by-same-wallet');
  if (siblings.length) {
    const tokens = siblings.reduce((s, l) => s + (l.launches ?? 0), 0);
    const atLeast = siblings.some((l) => !l.launchesComplete) ? 'at least ' : '';
    out.push(`The same funder also sent SOL to ${plural(siblings.length, 'other wallet')} that launched ${atLeast}${plural(tokens, 'token')} between them.`);
  } else if (c.siblingsChecked === 1) out.push('The one other wallet the same funder paid around then did not launch tokens.');
  else if (c.siblingsChecked) out.push(`None of the ${c.siblingsChecked} other wallets the same funder paid around then launched tokens.`);

  for (const p of c.payoutFunders)
    out.push(
      p.recipients >= 100
        ? `${short(p.wallet)} paid SOL to ${p.recipients}${p.atLeast ? ' or more' : ''} wallets in the two weeks around then, like a payout service, so the other wallets it paid are not treated as linked.`
        : `${short(p.wallet)} made more than ${p.payments} SOL payments in the two weeks around then, too many to tell its own wallets from customers, so the other wallets it paid are not treated as linked.`,
    );

  const together = c.links.filter((l) => l.relation === 'launched-together');
  if (together.length) out.push(`It launched tokens in the same transactions as ${plural(together.length, 'other wallet')}.`);
  const busy = c.stops.filter((s) => s.kind === 'hub' && !s.onTrail);
  if (busy.length)
    out.push(`${plural(busy.length, 'wallet')} it was tied to ${busy.length === 1 ? 'is' : 'are'} too busy to link people by (exchange, bot or service activity), so ${busy.length === 1 ? 'it is' : 'they are'} not treated as linked.`);
  const services = c.stops.filter((s) => s.kind === 'launch-service');
  if (services.length)
    out.push(`It also launched with ${plural(services.length, 'wallet')} that ${services.length === 1 ? 'launches' : 'launch'} with many others, like a launch service; ${services.length === 1 ? 'that is' : 'those are'} not treated as linked.`);
  if (c.coLaunchersSkipped) out.push('It signs launches for many wallets, so wallets it launched with are not treated as linked.');
  return out.join(' ');
}

/**
 * The wallets tied to a deployer by money and by shared launches, stopping at hubs. Bounded: one funder hop
 * (two through a pass-through wallet), and at most maxSiblings wallets checked for launches.
 */
export async function clusterOf(
  deps: ClusterDeps,
  root: string,
  walk: { creations: Creation[]; alongside: Creation[] },
  opts: ClusterOptions = {},
): Promise<Cluster> {
  const now = deps.now?.() ?? Math.floor(Date.now() / 1000);
  const maxSiblings = opts.maxSiblings ?? 20;
  const concurrency = opts.concurrency ?? 4;
  const sources: Source[] = [];
  const links: ClusterLink[] = [];
  const stops: ClusterStop[] = [];
  const known = new Set<string>([root]);

  // Up the money trail.
  const funders: Funding[] = [];
  let wallet = root;
  for (let hop = 0; hop < 2; hop++) {
    const f = await deps.funding(wallet);
    sources.push(...f.sources);
    if (!f.funding || known.has(f.funding.from)) break;
    const fu = f.funding;
    const profile = await deps.hub(fu.from);
    const evidence = { tx: fu.tx, at: fu.at, sol: fu.sol };
    if (profile.hub) {
      stops.push({ wallet: fu.from, kind: 'hub', onTrail: true, reason: profile.reason ?? 'It is a busy wallet.', evidence });
      known.add(fu.from); // too busy to link anyone by, in any way
      break;
    }
    known.add(fu.from);
    funders.push(fu);
    links.push({ wallet: fu.from, relation: hop === 0 ? 'funded-this-wallet' : 'funded-its-funder', via: hop === 0 ? null : wallet, evidence, launches: null, launchesComplete: false });
    if (profile.signatures > RELAY_MAX_SIGNATURES) break;
    wallet = fu.from;
  }

  // Other wallets the funders paid around the time they funded the trail.
  const candidates = new Map<string, { via: string; p: Payment; distance: number }>();
  const payoutFunders: Cluster['payoutFunders'] = [];
  for (const fu of funders) {
    const r = await deps.paid(fu.from, fu.at - FUNDING_SIBLING_WINDOW, Math.min(fu.at + FUNDING_SIBLING_WINDOW, now - 60));
    sources.push(...r.sources);
    const recipients = new Set(r.payments.map((p) => p.to)).size;
    // More payments than one page holds: the page (newest first) may not even reach the deployer's funding, and a
    // wallet that busy is not a small group's funder either way.
    if (recipients >= HUB_RULES.payoutRecipients || r.more) {
      payoutFunders.push({ wallet: fu.from, recipients, payments: r.payments.length, atLeast: !!r.more });
      continue;
    }
    for (const p of r.payments) {
      if (known.has(p.to) || p.sol <= 0) continue;
      const distance = Math.abs(p.at - fu.at);
      const prev = candidates.get(p.to);
      if (!prev || distance < prev.distance) candidates.set(p.to, { via: fu.from, p, distance });
    }
  }
  const ordered = [...candidates.entries()].sort((a, b) => a[1].distance - b[1].distance);
  const checked = ordered.slice(0, maxSiblings);
  const counts = await mapLimit(checked, concurrency, ([w]) => deps.launches(w));
  checked.forEach(([w, { via, p }], i) => {
    if (counts[i].created > 0) {
      known.add(w);
      links.push({ wallet: w, relation: 'funded-by-same-wallet', via, evidence: { tx: p.tx, at: p.at, sol: p.sol }, launches: counts[i].created, launchesComplete: counts[i].complete });
    }
  });

  // Wallets in the deployer's own launch transactions.
  const coLaunchersSkipped = !!opts.likelyService;
  if (!coLaunchersSkipped) {
    for (const [w, c] of coLaunchers(walk, root)) {
      if (known.has(w)) continue;
      known.add(w);
      links.push({ wallet: w, relation: 'launched-together', via: null, evidence: { tx: c.signature, at: c.blockTime }, launches: null, launchesComplete: false });
    }
  }

  // How many tokens the funders and co-launchers created.
  const unread = links.filter((l) => l.launches === null);
  const unreadCounts = await mapLimit(unread, concurrency, (l) => deps.launches(l.wallet));
  unread.forEach((l, i) => Object.assign(l, { launches: unreadCounts[i].created, launchesComplete: unreadCounts[i].complete }));
  // A co-launcher that launches with many different wallets is a service or platform: it would tie strangers together.
  unread.forEach((l, i) => {
    if (l.relation !== 'launched-together' || unreadCounts[i].partners < SERVICE_PARTNERS) return;
    links.splice(links.indexOf(l), 1);
    stops.push({
      wallet: l.wallet,
      kind: 'launch-service',
      onTrail: false,
      reason: `It launched tokens together with ${unreadCounts[i].partners}${unreadCounts[i].complete ? '' : ' or more'} different wallets, as a launch service or platform does.`,
      evidence: l.evidence,
    });
  });

  // Every wallet about to be linked gets the same hub check as the funders: a busy bot or service that a funder
  // happened to pay, or that appeared in a launch, would otherwise tie strangers together.
  const unchecked = links.filter((l) => l.relation === 'funded-by-same-wallet' || l.relation === 'launched-together');
  const profiles = await mapLimit(unchecked, concurrency, (l) => deps.hub(l.wallet));
  unchecked.forEach((l, i) => {
    if (!profiles[i].hub) return;
    links.splice(links.indexOf(l), 1);
    stops.push({ wallet: l.wallet, kind: 'hub', onTrail: false, reason: profiles[i].reason ?? 'It is a busy wallet.', evidence: l.evidence });
  });

  const base = { root, links, stops, siblingsChecked: checked.length, siblingsUnchecked: ordered.length - checked.length, payoutFunders, coLaunchersSkipped, sources };
  return { ...base, summary: summariseCluster(base) };
}

/**
 * The other wallets in launch transactions `wallet` signed or paid for: their creator and signers, each with
 * the first such launch as evidence. A launch it only appears in proves nothing: strangers name famous wallets as
 * creator and airdrop them new tokens. GOAT's deployer (EZX7c1hA…, test/fixtures/deployer/goat-CzLSujWB.json) appeared in
 * 40 other wallets' launches and signed or paid for
 * none: 40 co-launchers under the old rule, 0 now (test/fixtures/research/signed-launches-2026-12-08.json).
 */
export function coLaunchers(walk: { creations: Creation[]; alongside: Creation[] }, wallet: string): Map<string, Creation> {
  const out = new Map<string, Creation>();
  for (const c of [...walk.creations, ...walk.alongside]) {
    if (!signedBy(c, wallet)) continue;
    for (const w of [c.creator, c.signer, c.feePayer, ...(c.signers ?? [])]) if (w !== wallet && !out.has(w)) out.set(w, c);
  }
  return out;
}
