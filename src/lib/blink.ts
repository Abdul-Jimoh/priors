import type { CheckEvent, Checks } from './checks';
import type { CheckResult, Progress } from './check';
import { memoTransaction, recordMemo } from './memo';
import { isSolanaAddress } from './solana/address';
import { redact } from './solana/rpc';

/**
 * A Solana Action (a "Blink") for checking a token's launcher, following the Solana Actions spec v2.4
 * (@solana/actions-spec 2.4.2). Checking needs no transaction: its button posts to the check and the answer comes
 * back as the next action, inline. A check can take minutes, so the POST waits at most BLINK_WAIT_MS; if the record
 * is not ready by then, the visitor sees how far it got and a button to look again, while the run carries on.
 * Once the record is ready, an optional "Save this record on Solana" button returns a memo transaction (lib/memo.ts)
 * for the visitor's own wallet to sign; it is the only transaction this Action ever offers.
 */

export const ACTION_VERSION = '2.4';
/** CAIP-2 id of Solana mainnet, as @solana/actions 1.6.6 sends it. */
export const SOLANA_MAINNET = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp';
export const BLINK_WAIT_MS = 15_000;
export const ADDRESS_PATTERN = '^[1-9A-HJ-NP-Za-km-z]{32,44}$';

/** The spec's CORS headers (Access-Control-Allow-* as @solana/actions sends them), on every response and OPTIONS. */
export const ACTION_HEADERS: Record<string, string> = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET,POST,PUT,OPTIONS',
  'access-control-allow-headers': 'Content-Type, Authorization, Content-Encoding, Accept-Encoding, X-Accept-Action-Version, X-Accept-Blockchain-Ids',
  'access-control-expose-headers': 'X-Action-Version, X-Blockchain-Ids',
  'x-action-version': ACTION_VERSION,
  'x-blockchain-ids': SOLANA_MAINNET,
  'cache-control': 'no-store',
};

// The spec's types, the parts this Action uses.
export interface ActionParameter { name: string; label?: string; required?: boolean; pattern?: string; patternDescription?: string }
export interface LinkedAction { type: 'post' | 'external-link' | 'transaction'; href: string; label: string; parameters?: ActionParameter[] }
export interface Action {
  type: 'action' | 'completed';
  icon: string;
  title: string;
  description: string;
  label: string;
  disabled?: boolean;
  links?: { actions: LinkedAction[] };
  error?: { message: string };
}
export interface PostResponse { type: 'post'; message?: string; links: { next: { type: 'inline'; action: Action } } }
export interface ExternalLinkResponse { type: 'external-link'; externalLink: string; message?: string }
export interface TransactionResponse { type: 'transaction'; transaction: string; message?: string; links?: { next: { type: 'post'; href: string } } }

const COINGECKO_CREDIT = 'Powered by CoinGecko API.';
const ABOUT =
  "Enter a Solana token and see the on-chain record of the wallet that launched it: what happened to its other tokens, judged with CoinGecko market data, and which wallets are tied to it. Facts about wallets, not accusations.";

const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;
const iconOf = (origin: string) => `${origin}/blink-icon.svg`;

const addressParameter: ActionParameter = {
  name: 'address',
  label: 'Solana token or wallet address',
  required: true,
  pattern: ADDRESS_PATTERN,
  patternDescription: 'A Solana address: 32 to 44 letters and digits.',
};

const checkAnother: LinkedAction = { type: 'post', href: '/api/actions/check/{address}', label: 'Check', parameters: [addressParameter] };

/** GET /api/actions/check: the empty card, asking for an address. */
export function formAction(origin: string): Action {
  return { type: 'action', icon: iconOf(origin), title: 'Priors: who launched this token?', description: ABOUT, label: 'Check', links: { actions: [checkAnother] } };
}

/** GET /api/actions/check/<address>: a card for one token, ready to check. */
export function addressAction(origin: string, address: string): Action {
  return {
    type: 'action',
    icon: iconOf(origin),
    title: `Who launched ${short(address)}?`,
    description: ABOUT,
    label: 'Check launcher',
    links: { actions: [{ type: 'post', href: `/api/actions/check/${address}`, label: 'Check launcher' }] },
  };
}

/** Where a check stands, in plain words, from the latest event of its run. */
export function progressText(e: CheckEvent | null): string {
  if (!e) return 'The check is starting.';
  if (e.type === 'queued') return e.ahead === 0 ? 'The check starts next.' : `Waiting for a free slot: ${e.ahead} ${e.ahead === 1 ? 'check is' : 'checks are'} ahead.`;
  if (e.type !== 'progress') return 'The check is starting.';
  const p: Progress = e.progress;
  switch (p.stage) {
    case 'deployer':
      return 'Finding the wallet that launched it.';
    case 'history':
      return `Reading the launcher's history: ${p.transactions.toLocaleString('en-US')} transactions and ${p.launches.toLocaleString('en-US')} launches so far.`;
    case 'fates':
      return `Judging its launches with CoinGecko market data: ${p.judged} of ${p.of}.`;
    case 'links':
      return 'Looking for wallets tied to the launcher.';
    case 'done':
      return 'Finishing.';
  }
}

/** The verdict a card can hold: the record's summary and the links' summary, as the full page states them. */
export function resultText(r: CheckResult): { title: string; description: string } {
  if (!r.wallet || !r.record) {
    return {
      title: `No launcher found for ${short(r.input)}`,
      description: `No launch of this token was found on chain, and CoinGecko lists no developer for it, so there is no launcher's record to show. ${COINGECKO_CREDIT}`,
    };
  }
  const title = r.kind === 'token' ? `${short(r.input)} was launched by ${short(r.wallet)}` : `Launch record of ${short(r.wallet)}`;
  return { title, description: [r.record.summary, r.cluster?.summary, COINGECKO_CREDIT].filter(Boolean).join(' ') };
}

/** The next card after a POST: the verdict, the error, or how far the check got. */
export function nextAction(origin: string, address: string, last: CheckEvent | null): Action {
  const again: LinkedAction = { type: 'post', href: `/api/actions/check/${address}`, label: 'Check again' };
  const full: LinkedAction = { type: 'external-link', href: `/api/actions/open/${address}`, label: 'See the full record' };
  const base = { type: 'action' as const, icon: iconOf(origin) };
  if (last?.type === 'result') {
    const save: LinkedAction = { type: 'transaction', href: `/api/actions/save/${address}`, label: 'Save this record on Solana' };
    const actions = last.result.record ? [full, save, checkAnother] : [full, checkAnother];
    return { ...base, ...resultText(last.result), label: 'Check another', links: { actions } };
  }
  if (last?.type === 'error') {
    return { ...base, title: `Checking ${short(address)}`, description: ABOUT, label: 'Try again', error: { message: last.message }, links: { actions: [{ ...again, label: 'Try again' }] } };
  }
  return {
    ...base,
    title: `Checking ${short(address)}`,
    description: `${progressText(last)} A launcher with a long history can take a few minutes; the check keeps going while you wait.`,
    label: 'Check again',
    links: { actions: [again, full] },
  };
}

const TIMEOUT = Symbol('timeout');

/** Follows a run's events for at most `ms`, returning the latest one seen. Stops early at the result or an error. */
export async function latestWithin(events: AsyncGenerator<CheckEvent>, ms: number): Promise<CheckEvent | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<typeof TIMEOUT>((r) => (timer = setTimeout(() => r(TIMEOUT), ms)));
  let last: CheckEvent | null = null;
  try {
    for (;;) {
      const r = await Promise.race([events.next(), deadline]);
      if (r === TIMEOUT || r.done) return last;
      last = r.value;
      if (last.type === 'result' || last.type === 'error') return last;
    }
  } finally {
    clearTimeout(timer);
    // Leaving the stream does not stop the run (Checks keeps it going); this only stops listening.
    void events.return(undefined);
  }
}

/**
 * The site's public origin, for the icon and links: SITE_URL when set (a proxy may hand the server another host),
 * otherwise the request's own. A SITE_URL that is not a URL is ignored rather than breaking every Action route.
 */
export function originOf(req: Request, env: Record<string, string | undefined> = process.env): string {
  if (env.SITE_URL && URL.canParse(env.SITE_URL)) {
    const site = new URL(env.SITE_URL);
    if (site.protocol === 'https:' || site.protocol === 'http:') return site.origin;
  }
  return new URL(req.url).origin;
}

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: ACTION_HEADERS });
const badAddress = () => json({ message: 'That is not a Solana token or wallet address.' }, 400);

export function optionsResponse(): Response {
  return new Response(null, { status: 204, headers: ACTION_HEADERS });
}

export function formResponse(origin: string): Response {
  return json(formAction(origin));
}

export function addressResponse(origin: string, address: string): Response {
  return isSolanaAddress(address) ? json(addressAction(origin, address)) : badAddress();
}

/**
 * POST /api/actions/check/<address>: starts the check (or joins the one running, or reads the stored result) and
 * answers within `waitMs` with the next card. `keepAlive` gets the promise that settles when the run is stored.
 */
export async function checkActionResponse(
  checks: () => Pick<Checks, 'watch'>,
  origin: string,
  address: string,
  keepAlive: (done: Promise<void>) => void = () => {},
  waitMs = BLINK_WAIT_MS,
  log: (m: string) => void = (m) => console.error(m),
  visitor: string | null = null,
): Promise<Response> {
  if (!isSolanaAddress(address)) return badAddress();
  let watched: ReturnType<Checks['watch']>;
  try {
    watched = checks().watch(address, visitor);
  } catch (e) {
    // A server that cannot build its clients (a missing key, an unreachable store) still answers as an Action.
    log(`blink check ${address} could not start: ${redact(String((e as Error)?.stack ?? e))}`);
    return json({ message: 'The check could not start right now. Please try again in a minute.' }, 503);
  }
  const { events, done } = watched;
  keepAlive(done);
  const last = await latestWithin(events, waitMs);
  const response: PostResponse = { type: 'post', links: { next: { type: 'inline', action: nextAction(origin, address, last) } } };
  return json(response);
}

/**
 * POST /api/actions/save/<address> with `{ account }`: a memo transaction holding the stored record's summary, for
 * `account` to sign and pay. Never runs a check: the record must have finished within RESULT_TTL_MS.
 */
export async function saveActionResponse(
  peek: (address: string) => Promise<CheckResult | null>,
  blockhash: () => Promise<string>,
  origin: string,
  address: string,
  body: unknown,
  log: (m: string) => void = (m) => console.error(m),
): Promise<Response> {
  if (!isSolanaAddress(address)) return badAddress();
  const account = (body as { account?: unknown } | null)?.account;
  if (typeof account !== 'string' || !isSolanaAddress(account)) return json({ message: 'Connect a Solana wallet to save the record.' }, 400);
  let memo: string | null;
  let hash: string;
  try {
    const result = await peek(address);
    if (!result) return json({ message: 'This record is no longer saved. Check the token again, then save it.' }, 409);
    memo = recordMemo(result, origin);
    if (!memo) return json({ message: 'There is no launcher record to save for this token.' }, 409);
    hash = await blockhash();
  } catch (e) {
    log(`save ${address} failed: ${redact(String((e as Error)?.stack ?? e))}`);
    return json({ message: 'The transaction could not be prepared right now. Please try again in a minute.' }, 503);
  }
  const tx = memoTransaction(account, memo, hash);
  const response: TransactionResponse = {
    type: 'transaction',
    transaction: Buffer.from(tx).toString('base64'),
    message: 'Saves a summary of this record on Solana, signed by your wallet. It only costs the network fee.',
    links: { next: { type: 'post', href: `/api/actions/saved/${address}` } },
  };
  return json(response);
}

/** POST /api/actions/saved/<address> with `{ signature }`: the closing card, linking the transaction. */
export function savedResponse(origin: string, address: string, body: unknown): Response {
  if (!isSolanaAddress(address)) return badAddress();
  const signature = (body as { signature?: unknown } | null)?.signature;
  const sig = typeof signature === 'string' && /^[1-9A-HJ-NP-Za-km-z]{64,90}$/.test(signature) ? signature : null;
  const action: Action = {
    type: 'completed',
    icon: iconOf(origin),
    title: 'Saved on Solana',
    description: sig
      ? `This record's summary is on chain, signed by your wallet: https://explorer.solana.com/tx/${sig}`
      : "This record's summary was sent to Solana, signed by your wallet.",
    label: 'Saved',
  };
  return json(action);
}

/** POST /api/actions/open/<address>: the full record on the site. */
export function openResponse(origin: string, address: string): Response {
  if (!isSolanaAddress(address)) return badAddress();
  const body: ExternalLinkResponse = { type: 'external-link', externalLink: `${origin}/check/${address}` };
  return json(body);
}

/** /actions.json: maps the site's check pages to their Action, so a shared link unfurls as a Blink. */
export function actionsJsonResponse(): Response {
  return json({
    rules: [
      { pathPattern: '/check/*', apiPath: '/api/actions/check/*' },
      { pathPattern: '/api/actions/**', apiPath: '/api/actions/**' },
    ],
  });
}
