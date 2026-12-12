import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { openCache } from '@/lib/cache';
import { check, type CheckResult, type Progress } from '@/lib/check';
import { Checks } from '@/lib/checks';
import {
  ACTION_HEADERS,
  actionsJsonResponse,
  addressResponse,
  checkActionResponse,
  formResponse,
  latestWithin,
  openResponse,
  optionsResponse,
  originOf,
  progressText,
  SOLANA_MAINNET,
  type Action,
  type PostResponse,
} from '@/lib/blink';
import { replayCheckDeps, TOKEN } from '../support/check-replay';

const ORIGIN = 'https://priors.example';
const W = 'AqqyVxcy26YKrgi8xNzytxJ5ritCyVgpgpDgyD2A16Pg';

/** Checks over the real recorded check of 9vxvQnC4… (see check.test). */
const realChecks = () => {
  const deps = replayCheckDeps();
  return new Checks((input, onProgress) => check(deps, input, onProgress), openCache(':memory:'));
};

/** A run that reports one progress event and then never finishes until the test says so. */
function stuck(progress: Progress) {
  let finish!: () => void;
  const checks = new Checks(
    (input, onProgress) =>
      new Promise<CheckResult>((resolve) => {
        onProgress(progress);
        finish = () => resolve({ input, wallet: null, record: null } as CheckResult);
      }),
    openCache(':memory:'),
  );
  return { checks, finish: () => finish() };
}

const nextOf = async (res: Response) => ((await res.json()) as PostResponse).links.next.action;

describe('the Blink follows the Solana Actions spec', () => {
  it('sends the CORS, action-version and Solana mainnet headers on every response, OPTIONS included', async () => {
    for (const res of [formResponse(ORIGIN), optionsResponse(), actionsJsonResponse(), addressResponse(ORIGIN, '0xabc'), openResponse(ORIGIN, W)]) {
      expect(res.headers.get('access-control-allow-origin')).toBe('*');
      expect(res.headers.get('access-control-allow-methods')).toBe('GET,POST,PUT,OPTIONS');
      expect(res.headers.get('access-control-allow-headers')).toContain('Content-Type, Authorization, Content-Encoding, Accept-Encoding');
      expect(res.headers.get('x-action-version')).toBe('2.4');
      expect(res.headers.get('x-blockchain-ids')).toBe(SOLANA_MAINNET);
    }
    expect(Object.keys(ACTION_HEADERS)).toContain('access-control-expose-headers');
  });

  it('the card asks for an address, validated client-side, with an absolute icon URL and a short verb label', async () => {
    const a = (await formResponse(ORIGIN).json()) as Action;
    expect(a.type).toBe('action');
    expect(a.icon).toBe(`${ORIGIN}/blink-icon.svg`);
    const [link] = a.links!.actions;
    expect(link).toMatchObject({ type: 'post', href: '/api/actions/check/{address}' });
    const p = link.parameters![0];
    expect(p).toMatchObject({ name: 'address', required: true });
    expect(new RegExp(p.pattern!).test(W)).toBe(true);
    expect(new RegExp(p.pattern!).test('0x52908400098527886E0F7030069857D2E4169EE7')).toBe(false);
    for (const label of [a.label, link.label]) expect(label.split(' ').length).toBeLessThanOrEqual(5);
  });

  it("a token's own card posts straight to its check; a bad address gets an ActionError", async () => {
    const a = (await addressResponse(ORIGIN, TOKEN.mint).json()) as Action;
    expect(a.links!.actions).toEqual([{ type: 'post', href: `/api/actions/check/${TOKEN.mint}`, label: 'Check launcher' }]);
    const bad = addressResponse(ORIGIN, 'nope');
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ message: 'That is not a Solana token or wallet address.' });
  });

  it('actions.json maps the check pages to the Action', async () => {
    expect(await actionsJsonResponse().json()).toEqual({
      rules: [
        { pathPattern: '/check/*', apiPath: '/api/actions/check/*' },
        { pathPattern: '/api/actions/**', apiPath: '/api/actions/**' },
      ],
    });
  });

  it('"See the full record" is an external link to the check page on the site', async () => {
    expect(await openResponse(ORIGIN, W).json()).toEqual({ type: 'external-link', externalLink: `${ORIGIN}/check/${W}` });
    expect(openResponse(ORIGIN, 'nope').status).toBe(400);
  });
});

describe('checking through the Blink', () => {
  it('a real check that finishes in time: the verdict the full page gives, with the CoinGecko credit, and no transaction to check', async () => {
    const checks = realChecks();
    const kept: Promise<void>[] = [];
    const res = await checkActionResponse(() => checks, ORIGIN, TOKEN.mint, (d) => kept.push(d), 10_000);
    expect(res.status).toBe(200);
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
    expect(res.headers.get('x-action-version')).toBe('2.4');
    expect(res.headers.get('x-blockchain-ids')).toBe(SOLANA_MAINNET);
    const body = (await res.clone().json()) as PostResponse;
    expect(body.type).toBe('post');
    expect(body).not.toHaveProperty('transaction');
    expect(body.links.next.type).toBe('inline');

    const next = body.links.next.action;
    const result = (await (async () => {
      for await (const e of checks.events(TOKEN.mint)) if (e.type === 'result') return e.result;
    })())!;
    expect(next.title).toBe(`${TOKEN.mint.slice(0, 4)}…${TOKEN.mint.slice(-4)} was launched by Aqqy…16Pg`);
    expect(next.description).toBe(`${result.record!.summary} ${result.cluster!.summary} Powered by CoinGecko API.`);
    // Checking never needs a signature; the one transaction button is the optional save (see memo.test).
    expect(next.links!.actions.map((l) => [l.type, l.href])).toEqual([
      ['external-link', `/api/actions/open/${TOKEN.mint}`],
      ['transaction', `/api/actions/save/${TOKEN.mint}`],
      ['post', '/api/actions/check/{address}'],
    ]);
    expect(kept).toHaveLength(1);
    await kept[0];
  });

  it("a check still running when the wait ends: says how far it got, offers to look again, and the run carries on", async () => {
    const { checks, finish } = stuck({ stage: 'history', wallet: W, transactions: 12_400, launches: 37 });
    const kept: Promise<void>[] = [];
    const next = await nextOf(await checkActionResponse(() => checks, ORIGIN, W, (d) => kept.push(d), 50));
    expect(next.title).toBe('Checking Aqqy…16Pg');
    expect(next.description).toMatch(/^Reading the launcher's history: 12,400 transactions and 37 launches so far\./);
    expect(next.links!.actions[0]).toEqual({ type: 'post', href: `/api/actions/check/${W}`, label: 'Check again' });

    // The run was not stopped by the visitor leaving: finishing it stores the result for "Check again".
    finish();
    await kept[0];
    const again = await nextOf(await checkActionResponse(() => checks, ORIGIN, W, () => {}, 50));
    expect(again.title).toBe('No launcher found for Aqqy…16Pg');
  });

  it('a failed check: its plain-words message as the card error, and a Try again button', async () => {
    const checks = new Checks(async () => { throw new Error('boom'); }, openCache(':memory:'), { log: () => {} });
    const next = await nextOf(await checkActionResponse(() => checks, ORIGIN, W, () => {}, 5_000));
    expect(next.error).toEqual({ message: 'The check could not finish. Please try again in a minute.' });
    expect(next.links!.actions[0]).toMatchObject({ type: 'post', label: 'Try again' });
  });

  it('a server that cannot build its checker answers with an ActionError and the CORS headers, the key kept out of the log', async () => {
    const logs: string[] = [];
    const broken = () => {
      throw new Error('bad url https://rpc.example.com/?api-key=secret0123456789');
    };
    const res = await checkActionResponse(broken, ORIGIN, W, () => {}, 50, (m) => logs.push(m));
    expect(res.status).toBe(503);
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
    expect(await res.json()).toEqual({ message: 'The check could not start right now. Please try again in a minute.' });
    expect(logs[0]).toContain('could not start');
    expect(logs[0]).not.toContain('secret0123456789');
  });

  it('refuses a bad address with an ActionError before building the checker', async () => {
    let built = 0;
    const res = await checkActionResponse(() => { built++; return realChecks(); }, ORIGIN, '0xabc');
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ message: 'That is not a Solana token or wallet address.' });
    expect(built).toBe(0);
  });
});

describe('progress in plain words', () => {
  it('names each stage', () => {
    expect(progressText(null)).toBe('The check is starting.');
    expect(progressText({ type: 'queued', ahead: 2 })).toBe('Waiting for a free slot: 2 checks are ahead.');
    expect(progressText({ type: 'queued', ahead: 1 })).toBe('Waiting for a free slot: 1 check is ahead.');
    expect(progressText({ type: 'queued', ahead: 0 })).toBe('The check starts next.');
    expect(progressText({ type: 'progress', progress: { stage: 'fates', judged: 4, of: 60 } })).toBe('Judging its launches with CoinGecko market data: 4 of 60.');
  });

  it('latestWithin stops listening at the deadline without waiting for the next event', async () => {
    async function* never() {
      yield { type: 'queued' as const, ahead: 1 };
      await new Promise(() => {});
    }
    const t0 = Date.now();
    expect(await latestWithin(never(), 30)).toEqual({ type: 'queued', ahead: 1 });
    expect(Date.now() - t0).toBeLessThan(1_000);
  });
});

describe('the public origin', () => {
  it('is SITE_URL when set, otherwise the request host', () => {
    const req = new Request('http://10.0.0.5:3000/api/actions/check');
    expect(originOf(req, {})).toBe('http://10.0.0.5:3000');
    expect(originOf(req, { SITE_URL: 'https://priors.example/' })).toBe('https://priors.example');
    for (const bad of ['priors.example', 'ftp://priors.example', ' ']) expect(originOf(req, { SITE_URL: bad })).toBe('http://10.0.0.5:3000');
  });
});

describe('the icon', () => {
  it('is an SVG served from public/', () => {
    expect(readFileSync('public/blink-icon.svg', 'utf8')).toMatch(/^<svg[\s>]/);
  });
});
