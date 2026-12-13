import { describe, expect, it } from 'vitest';
import { checkActionResponse, formResponse, openResponse, saveActionResponse, savedResponse, type LinkedAction } from '@/lib/blink';
import { fillHref, linkify, missing, ownPath, readResponse, safeUrl } from '@/lib/blinkClient';
import { openCache } from '@/lib/cache';
import { check } from '@/lib/check';
import { Checks } from '@/lib/checks';
import { replayCheckDeps, TOKEN as RECORDED } from '../support/check-replay';

const TOKEN = RECORDED.mint;
const ORIGIN = 'https://priors.example';
const PAYER = 'AqqyVxcy26YKrgi8xNzytxJ5ritCyVgpgpDgyD2A16Pg';
const BLOCKHASH = 'EkSnNWid2cvwEVnVx9aBqawnmiCNiDgp3gUdkDPTKN1N';
const SIGNATURE = '5'.repeat(88);

/** The server's real answer, read the way the /blink page reads it. */
const read = async (res: Response) => readResponse(res.ok, await res.json());

describe('the /blink page reading Priors’ own Action', () => {
  it('shows the form card, and its Check button posts to the address typed in', async () => {
    const next = await read(formResponse(ORIGIN));
    expect(next.kind).toBe('card');
    const button = next.kind === 'card' ? next.card.links!.actions[0] : null;
    expect(missing(button!, {})).toMatch(/Enter a Solana token or wallet address/);
    expect(missing(button!, { address: 'not an address' })).toMatch(/32 to 44/);
    expect(missing(button!, { address: TOKEN })).toBeNull();
    expect(ownPath(fillHref(button!.href, { address: ` ${TOKEN} ` }))).toBe(`/api/actions/check/${TOKEN}`);
  });

  it('turns a finished check into the result card with the save button', async () => {
    const checks = new Checks((input, onProgress) => check(replayCheckDeps(), input, onProgress), openCache(':memory:'));
    const next = await read(await checkActionResponse(() => checks, ORIGIN, TOKEN, () => {}, 30_000));
    expect(next.kind).toBe('card');
    const labels = next.kind === 'card' ? next.card.links!.actions.map((a) => `${a.type}:${a.label}`) : [];
    expect(labels).toContain('transaction:Save this record on Solana');
  });

  it('opens the full record from the external-link answer', async () => {
    expect(await read(openResponse(ORIGIN, TOKEN))).toEqual({ kind: 'open', url: `${ORIGIN}/check/${TOKEN}` });
  });

  it('hands the memo transaction to the wallet, then posts the signature to the saved card', async () => {
    const r = await check(replayCheckDeps(), TOKEN, () => {});
    const sign = await read(await saveActionResponse(async () => r, async () => BLOCKHASH, ORIGIN, TOKEN, { account: PAYER }));
    expect(sign.kind).toBe('sign');
    expect(sign.kind === 'sign' && sign.next).toBe(`/api/actions/saved/${TOKEN}`);
    const done = await read(savedResponse(ORIGIN, TOKEN, { signature: SIGNATURE }));
    expect(done.kind === 'card' && done.card.type).toBe('completed');
    const parts = done.kind === 'card' ? linkify(done.card.description) : [];
    expect(parts.find((p) => p.href)?.href).toBe(`https://explorer.solana.com/tx/${SIGNATURE}`);
  });

  it('shows the server’s own message when a request fails', async () => {
    const never = async () => { throw new Error('unused'); };
    expect(await read(await saveActionResponse(never, never, ORIGIN, TOKEN, {}))).toEqual({ kind: 'error', message: 'Connect a Solana wallet to save the record.' });
  });
});

describe('what the /blink page refuses', () => {
  it('only posts to Priors’ own Action paths', () => {
    expect(ownPath('/api/actions/check/abc')).toBe('/api/actions/check/abc');
    for (const bad of ['https://evil.example/api/actions/check', '//evil.example/api/actions/x', '/api/actions/../admin', '/api/actions/check?x=1', '/other']) {
      expect(ownPath(bad)).toBeNull();
    }
  });

  it('only sends visitors to https links, and never links other text', () => {
    expect(safeUrl('javascript:alert(1)')).toBeNull();
    expect(safeUrl('http://example.com')).toBeNull();
    expect(readResponse(true, { type: 'external-link', externalLink: 'javascript:alert(1)' }).kind).toBe('error');
    expect(linkify('see javascript:alert(1) now')).toEqual([{ text: 'see javascript:alert(1) now' }]);
  });

  it('drops a follow-up href that is not its own, and still lets the wallet sign', () => {
    const next = readResponse(true, { type: 'transaction', transaction: 'AQ==', links: { next: { type: 'post', href: 'https://evil.example/x' } } });
    expect(next).toEqual({ kind: 'sign', transaction: 'AQ==', message: undefined, next: undefined });
  });

  it('encodes what is typed into the href', () => {
    const link: LinkedAction = { type: 'post', href: '/api/actions/check/{address}', label: 'Check' };
    expect(fillHref(link.href, { address: 'a/../b' })).toBe('/api/actions/check/a%2F..%2Fb');
    expect(ownPath(fillHref(link.href, { address: 'a/../b' }))).toBeNull();
  });
});
