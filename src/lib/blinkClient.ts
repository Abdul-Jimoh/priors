import type { Action, LinkedAction } from './blink';

/**
 * The client side of the Priors Blink: what the /blink page does with each Action response. It follows the Solana
 * Actions spec (v2.4) for the response types Priors' own Action sends, and talks only to Priors' own Action paths.
 */

/** What to do after an Action POST answered. */
export type Next =
  | { kind: 'card'; card: Action }
  | { kind: 'open'; url: string }
  | { kind: 'sign'; transaction: string; message?: string; next?: string }
  | { kind: 'error'; message: string };

const ACTION_PATH = /^\/api\/actions\/[A-Za-z0-9/_-]+$/;

/** `href` with each `{name}` replaced by the visitor's value for that parameter, URL-encoded. */
export function fillHref(href: string, values: Record<string, string>): string {
  return href.replace(/\{([A-Za-z0-9_]+)\}/g, (_, name: string) => encodeURIComponent((values[name] ?? '').trim()));
}

/** The href when it is one of Priors' own Action paths (relative, no dots or queries); null for anything else. */
export function ownPath(href: string): string | null {
  return ACTION_PATH.test(href) ? href : null;
}

/** A link the visitor may be sent to: https only. */
export function safeUrl(url: unknown): string | null {
  if (typeof url !== 'string') return null;
  try {
    return new URL(url).protocol === 'https:' ? url : null;
  } catch {
    return null;
  }
}

/** The parameters a button needs before it can run, and whether the visitor's values satisfy them. */
export function missing(link: LinkedAction, values: Record<string, string>): string | null {
  for (const p of link.parameters ?? []) {
    const v = (values[p.name] ?? '').trim();
    if (!v && p.required !== false) return `Enter a ${p.label ?? p.name}.`;
    if (v && p.pattern && !new RegExp(p.pattern).test(v)) return p.patternDescription ?? `That ${p.label ?? p.name} doesn't look right.`;
  }
  return null;
}

const isCard = (x: unknown): x is Action => {
  const a = x as Action | null;
  return !!a && (a.type === 'action' || a.type === 'completed') && typeof a.title === 'string' && typeof a.label === 'string';
};

/** Reads a GET or POST answer from the Action into what the card shows or does next. */
export function readResponse(ok: boolean, body: unknown): Next {
  const b = body as Record<string, unknown> | null;
  const message = typeof b?.message === 'string' ? b.message : null;
  if (!ok) return { kind: 'error', message: message ?? 'The Action did not answer. Please try again in a minute.' };
  if (isCard(b)) return { kind: 'card', card: b };
  if (b?.type === 'post') {
    const next = (b.links as { next?: { type?: string; action?: unknown } } | undefined)?.next;
    if (next?.type === 'inline' && isCard(next.action)) return { kind: 'card', card: next.action };
  }
  if (b?.type === 'external-link') {
    const url = safeUrl(b.externalLink);
    if (url) return { kind: 'open', url };
  }
  if (b?.type === 'transaction' && typeof b.transaction === 'string') {
    const href = (b.links as { next?: { type?: string; href?: string } } | undefined)?.next;
    const next = href?.type === 'post' && typeof href.href === 'string' ? ownPath(href.href) ?? undefined : undefined;
    return { kind: 'sign', transaction: b.transaction, message: message ?? undefined, next };
  }
  return { kind: 'error', message: 'The Action sent an answer this page cannot show.' };
}

/** Splits text into plain parts and https links, so a card's description can link its transaction. */
export function linkify(text: string): { text: string; href?: string }[] {
  return text
    .split(/(https:\/\/[^\s]+)/)
    .filter(Boolean)
    .map((part) => (part.startsWith('https://') && safeUrl(part) ? { text: part, href: part } : { text: part }));
}
