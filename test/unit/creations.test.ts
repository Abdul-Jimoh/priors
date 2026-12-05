import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { base58Decode } from '@/lib/solana/base58';
import { LAYOUTS, creationsBy, parseCreations, type ParsedTx } from '@/lib/solana/creations';

const dir = 'test/fixtures/tx';
const load = (f: string): ParsedTx => JSON.parse(readFileSync(`${dir}/${f}`, 'utf8')).tx;
const byPrefix = (p: string) => readdirSync(dir).find((f) => f.startsWith(p))!;

// Expected values per fixture. "cg" marks creators equal to CoinGecko's developer_address for the mint (checked
// 2026-12-05 by scripts/verify/11-creator-vs-coingecko.ts); the others are tokens CoinGecko returns 404 for.
const EXPECTED = [
  { file: 'create-pump-fun-4MuhJLMs', launchpad: 'pump.fun', instruction: 'create_v2', mint: '9DwSUSVJ6DLgqMnLV3XPb1A2STcwKisSVqUtA1Aspump', creator: 'De7ZaDfEmFtWk8gjVivLeNmR9r7HgaqxiP8hfYwBWF8q', cg: true },
  { file: 'create-pump-fun-create-34qfRsyV', launchpad: 'pump.fun', instruction: 'create', mint: 'Cu4fcwQuH1hXjJaw5ghxQJymqy6SZtPWpFbWxLbF3yZj', creator: '25zkehUqXqroixmbjt7Jd5G4rqcNgpHH4XsFf6icwiL5', cg: false },
  { file: 'create-meteora-dbc-5Ap1VibX', launchpad: 'meteora-dbc', instruction: 'initialize_virtual_pool_with_token2022', mint: 'GA2uKmzDd4J5d32T6aMJiEYA1ZzB1m996yd8qb78uiH7', creator: 'BFkpTbGWjTV3zoRy8nqwz1YP9KRXUPvUdNr5xGB4Sn6N', cg: true },
  { file: 'create-meteora-dbc-spl-23ESrcA7', launchpad: 'meteora-dbc', instruction: 'initialize_virtual_pool_with_spl_token', mint: 'Eaws7nt2iowoofQ2YYU4p9S8SmSfiHzLbS6hTWcjMbJr', creator: 'wAmJkN6SuXkTzCfj8xjHRNqdE7fZMQW8Qct3Y4RLdVN', cg: true },
  { file: 'create-raydium-launchlab-3hnH7BZX', launchpad: 'raydium-launchlab', instruction: 'initialize_v2', mint: '79GHij6KHwuxEi5yPivJ77epARZAKpS6yyWLJoJrqVN8', creator: '4E136VHy6hQmha1oXau5m554gZUBp3YYTKaGuymhchb5', cg: true },
  { file: 'create-raydium-launchlab-initialize-2CTFiNPF', launchpad: 'raydium-launchlab', instruction: 'initialize', mint: 'DbUqZ6DAm28XGZdJwkoDnTT5zqQ2p99wEEAJKtbhDS3u', creator: '8Z4WufwMCRjWBbLU8Re5unPFx3B6BS5N2AQ7anpZWicS', cg: false },
  { file: 'create-raydium-launchlab-token2022-42RgAsNo', launchpad: 'raydium-launchlab', instruction: 'initialize_with_token_2022', mint: '2UHZ8Lg896o5qSVLwrmytqRVpQqsyTa3yFVBBM8peXdD', creator: 'B3yqT9pdDu6ZzhFCAFLjzk91aFmW6eu7DNiQTqvG4JfE', cg: true },
] as const;

describe('creation layouts', () => {
  it('discriminators are sha256("global:<name>")[0..8]', () => {
    for (const layouts of Object.values(LAYOUTS))
      for (const l of layouts)
        expect(l.disc).toBe(createHash('sha256').update(`global:${l.name}`).digest().subarray(0, 8).toString('hex'));
  });

  it('every layout has a recorded real transaction', () => {
    const covered = new Set(EXPECTED.map((e) => e.instruction));
    for (const layouts of Object.values(LAYOUTS)) for (const l of layouts) expect(covered).toContain(l.name);
  });
});

describe('parseCreations on real transactions', () => {
  for (const e of EXPECTED) {
    it(`${e.file}: one ${e.launchpad} ${e.instruction}, right mint and creator`, () => {
      const tx = load(byPrefix(e.file));
      const found = parseCreations(tx);
      expect(found).toHaveLength(1);
      expect(found[0]).toMatchObject({ launchpad: e.launchpad, instruction: e.instruction, mint: e.mint, creator: e.creator, signature: tx.transaction.signatures[0], blockTime: tx.blockTime });
      // The mint is the one the token program actually initialised in this transaction.
      const inner = (tx.meta!.innerInstructions ?? []).flatMap((g) => g.instructions);
      const initialised = inner.map((i) => (typeof i.parsed === 'object' && /initializeMint/.test(i.parsed.type ?? '') ? i.parsed.info?.mint : null)).filter(Boolean);
      expect(initialised).toContain(e.mint);
      expect(creationsBy(tx, e.creator)).toHaveLength(1);
    });
  }

  it('pump.fun legacy create: the creator is not the fee payer, and is credited anyway', () => {
    const tx = load(byPrefix('create-pump-fun-create-34qfRsyV'));
    const [c] = parseCreations(tx);
    expect(c.feePayer).not.toBe(c.creator);
    expect(creationsBy(tx, c.feePayer)).toHaveLength(0);
    expect(creationsBy(tx, c.creator)).toHaveLength(1);
  });

  it('a trade creates nothing', () => {
    expect(parseCreations(load(byPrefix('other-pump-trade-')))).toEqual([]);
  });

  it('a failed transaction creates nothing', () => {
    const tx = structuredClone(load(byPrefix('create-pump-fun-4MuhJLMs')));
    tx.meta!.err = { InstructionError: [2, { Custom: 6000 }] };
    expect(parseCreations(tx)).toEqual([]);
  });

  it('a creation called from another program (inner instruction) is found', () => {
    const tx = structuredClone(load(byPrefix('create-pump-fun-4MuhJLMs')));
    const msg = tx.transaction.message;
    const idx = msg.instructions.findIndex((i) => i.programId === '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P');
    const [moved] = msg.instructions.splice(idx, 1);
    tx.meta!.innerInstructions = [...(tx.meta!.innerInstructions ?? []), { instructions: [moved] }];
    expect(parseCreations(tx).map((c) => c.launchpad)).toContain('pump.fun');
  });

  it('a plain SPL mint with no launchpad is credited to its payer or mint authority', () => {
    const tx: ParsedTx = {
      blockTime: 1,
      meta: { err: null, innerInstructions: [] },
      transaction: {
        signatures: ['sig'],
        message: {
          accountKeys: [{ pubkey: 'Payer' }],
          instructions: [{ programId: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', program: 'spl-token', parsed: { type: 'initializeMint2', info: { mint: 'M', mintAuthority: 'Auth' } } }],
        },
      },
    };
    expect(parseCreations(tx)).toMatchObject([{ launchpad: 'spl-token', mint: 'M', creator: 'Payer', mintAuthority: 'Auth' }]);
    expect(creationsBy(tx, 'Payer')).toHaveLength(1);
    expect(creationsBy(tx, 'Auth')).toHaveLength(1);
    expect(creationsBy(tx, 'Someone')).toHaveLength(0);
  });

  it('the token mint a launchpad initialises is not counted twice as a plain SPL mint', () => {
    for (const e of EXPECTED) expect(parseCreations(load(byPrefix(e.file))).filter((c) => c.launchpad === 'spl-token')).toEqual([]);
  });
});

describe('base58Decode', () => {
  const A = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  const encode = (b: Uint8Array) => {
    let n = 0n;
    for (const x of b) n = n * 256n + BigInt(x);
    let s = '';
    while (n > 0n) { s = A[Number(n % 58n)] + s; n /= 58n; }
    for (const x of b) { if (x !== 0) break; s = '1' + s; }
    return s;
  };
  it('round-trips arbitrary bytes, including leading zeros', () => {
    fc.assert(fc.property(fc.uint8Array({ maxLength: 64 }), (b) => {
      expect(Array.from(base58Decode(encode(b)))).toEqual(Array.from(b));
    }));
  });
  it('rejects characters outside the alphabet', () => {
    expect(() => base58Decode('0OIl')).toThrow();
  });
});
