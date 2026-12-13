import { APIError } from '@coingecko/coingecko-typescript';
import { describe, expect, it } from 'vitest';
import type { PoolData } from '@/lib/coingecko';
import { readInput } from '@/lib/input';
import { poolResponse, poolToken, tokenOfPool } from '@/lib/pool';

// A real pool and its token, from test/fixtures/fates/graduated2-r4vBT3kr.json (a PumpSwap pool against SOL).
const POOL = '6CZwXVVkehxde1WpcpAu4yqYv38LcwdMwenMzEcPzcgR';
const TOKEN = 'r4vBT3krK2kT9PSqwkVqDeCUJwEXcDokXMHjhAJpump';
const SOL = 'So11111111111111111111111111111111111111112';

/** CoinGecko's /onchain/networks/solana/pools/<address> answer, in the SDK's shape (only the fields read here). */
const poolData = (base: string, quote: string) =>
  ({ data: { id: `solana_${POOL}`, type: 'pool', relationships: { base_token: { data: { id: `solana_${base}`, type: 'token' } }, quote_token: { data: { id: `solana_${quote}`, type: 'token' } } } } }) as unknown as PoolData;
const source = { provider: 'coingecko' as const, endpoint: `/onchain/networks/solana/pools/${POOL}`, fetchedAt: '2026-12-14T00:00:00.000Z', cached: false };

describe('pool links', () => {
  it.each([
    [`https://dexscreener.com/solana/${POOL}`],
    [`dexscreener.com/solana/${POOL}?maker=x`],
    [`https://www.geckoterminal.com/solana/pools/${POOL}`],
    [`https://photon-sol.tinyastro.io/en/lp/${POOL}`],
  ])('%s gives the pool to look up', (raw) => {
    expect(readInput(raw)).toEqual({ address: null, problem: null, pool: POOL });
  });

  it('a DexScreener link for another chain says so', () => {
    expect(readInput('https://dexscreener.com/ethereum/0xabc').problem).toMatch(/another blockchain/);
  });

  it("finds the pool's token: the base side, or the quote side when the base is SOL", () => {
    expect(tokenOfPool(poolData(TOKEN, SOL))).toBe(TOKEN);
    expect(tokenOfPool(poolData(SOL, TOKEN))).toBe(TOKEN);
  });

  it('answers 404 for a pool CoinGecko does not know, and 400 for a non-address', async () => {
    const missing = { pool: async () => { throw new APIError(404, undefined, 'not found', new Headers()); } };
    expect(await poolToken(missing, POOL)).toEqual({ token: null, source: null });
    expect((await poolResponse(() => missing, POOL)).status).toBe(404);
    expect((await poolResponse(() => missing, 'nope')).status).toBe(400);
  });

  it('answers with the token, and in plain words when the lookup fails', async () => {
    const ok = { pool: async () => ({ data: poolData(TOKEN, SOL), source }) };
    const res = await poolResponse(() => ok, POOL);
    expect(await res.json()).toEqual({ token: TOKEN });
    const logs: string[] = [];
    const down = await poolResponse(() => ({ pool: async () => { throw new Error('boom'); } }), POOL, (m) => logs.push(m));
    expect(down.status).toBe(503);
    expect(logs[0]).toMatch(/pool .* lookup failed/);
  });
});
