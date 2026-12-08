import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { base58Decode, base58Encode } from '@/lib/solana/base58';
import { LAYOUTS, creationsBy, parseCreations, roleIn, signedBy, type Creation, type ParsedTx } from '@/lib/solana/creations';

const dir = 'test/fixtures/tx';
const load = (f: string): ParsedTx => JSON.parse(readFileSync(`${dir}/${f}`, 'utf8')).tx;
const byPrefix = (p: string) => readdirSync(dir).find((f) => f.startsWith(p))!;

// Expected values per fixture. Where CoinGecko knows the token, the creator must also equal its developer_address,
// recorded in test/fixtures/coingecko/developer-addresses.json by scripts/verify/11-creator-vs-coingecko.ts.
const NOARG_MINT = '2DaTrnb8qEEwA57XKixa2Uj58TQx318tYuamWtsN68M9';
const NOARG_USER = 'ERo17sMMUfGeoeoG1LGYqC3DL7UEqr7YeWNX3wnUwxAx';
const OTHER_MINT = '6dbNUBfQMx4Wcb6iioUa2Kr7avUf8HDRpE6w8kpFBpfx';
const OTHER_CREATOR = 'HuAiV7DT7TDWvRekmi8YxMetbeyEpogzBu51SaWr1BjW';
const OTHER_SIGNER = 'ydmVZVRtJMEgM7toC41DzgpvVdeM7tejHhGqoPPD1g5';

const EXPECTED = [
  // March 2024 layout: no creator argument; the signing user launched it.
  { file: 'create-pump-fun-create-noarg-yENJ1xym', launchpad: 'pump.fun', instruction: 'create', mint: NOARG_MINT, creator: NOARG_USER, cg: false },
  // create_v2 naming a creator other than the signer.
  { file: 'create-pump-fun-create-v2-other-creator-7NAmjBGo', launchpad: 'pump.fun', instruction: 'create_v2', mint: OTHER_MINT, creator: OTHER_CREATOR, cg: false },
  { file: 'create-pump-fun-4MuhJLMs', launchpad: 'pump.fun', instruction: 'create_v2', mint: '9DwSUSVJ6DLgqMnLV3XPb1A2STcwKisSVqUtA1Aspump', creator: 'De7ZaDfEmFtWk8gjVivLeNmR9r7HgaqxiP8hfYwBWF8q', cg: true },
  // pump.fun's own CreateEvent names BwaVFCDJ… as creator; 25zkeh… signed as `user`.
  { file: 'create-pump-fun-create-34qfRsyV', launchpad: 'pump.fun', instruction: 'create', mint: 'Cu4fcwQuH1hXjJaw5ghxQJymqy6SZtPWpFbWxLbF3yZj', creator: 'BwaVFCDJ4HfRfFWq1S23LHkk5VF4GKEw9oz7F1PxgcHv', cg: false },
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

  it('pump.fun: the creator is the one pump.fun records, not whoever signed', () => {
    const tx = load(byPrefix('create-pump-fun-create-34qfRsyV'));
    const [c] = parseCreations(tx);
    expect(c.creator).toBe('BwaVFCDJ4HfRfFWq1S23LHkk5VF4GKEw9oz7F1PxgcHv');
    expect(c.signer).toBe('25zkehUqXqroixmbjt7Jd5G4rqcNgpHH4XsFf6icwiL5');
    expect(creationsBy(tx, c.creator)).toHaveLength(1);
    expect(roleIn(c, c.creator)).toBe('created');
    // The signer is credited too, marked as having signed for another wallet.
    expect(creationsBy(tx, c.signer)).toHaveLength(1);
    expect(roleIn(c, c.signer)).toBe('signed-for-another-wallet');
  });

  it('pump.fun create_v2 naming another wallet that did not sign: the signer launched it; the named wallet is only named', () => {
    const tx = load(byPrefix('create-pump-fun-create-v2-other-creator-7NAmjBGo'));
    const [c] = parseCreations(tx);
    expect(c).toMatchObject({ creator: OTHER_CREATOR, signer: OTHER_SIGNER, mint: OTHER_MINT });
    expect(c.feePayer).not.toBe(OTHER_CREATOR);
    expect(roleIn(c, OTHER_CREATOR)).toBe('named-by-another-wallet');
    expect(roleIn(c, OTHER_SIGNER)).toBe('signed-for-another-wallet');
    expect(creationsBy(tx, OTHER_SIGNER)).toHaveLength(1);
    expect(roleIn(c, 'Someone')).toBeNull();
  });

  it('pump.fun before the creator argument existed: the signing user is the launcher', () => {
    const tx = load(byPrefix('create-pump-fun-create-noarg-yENJ1xym'));
    const [c] = parseCreations(tx);
    expect(c).toMatchObject({ creator: NOARG_USER, signer: NOARG_USER, mint: NOARG_MINT, instruction: 'create' });
    expect(creationsBy(tx, NOARG_USER)).toHaveLength(1);
  });

  it("pump.fun: the creator credited is the one in pump.fun's own CreateEvent log", () => {
    const eventDisc = createHash('sha256').update('event:CreateEvent').digest().subarray(0, 8);
    for (const prefix of ['create-pump-fun-4MuhJLMs', 'create-pump-fun-create-34qfRsyV', 'create-pump-fun-create-v2-other-creator-7NAmjBGo', 'create-pump-fun-create-noarg-yENJ1xym']) {
      const tx = load(byPrefix(prefix));
      const logs = (tx.meta as { logMessages?: string[] }).logMessages ?? [];
      const events = logs
        .filter((l) => l.startsWith('Program data: '))
        .map((l) => Buffer.from(l.slice('Program data: '.length), 'base64'))
        .filter((b) => b.subarray(0, 8).equals(eventDisc));
      expect(events).toHaveLength(1);
      // CreateEvent: name, symbol, uri (u32 length + bytes), then mint, bonding_curve, user, creator.
      const b = events[0];
      let o = 8;
      for (let i = 0; i < 3; i++) o += 4 + b.readUInt32LE(o);
      const key = (k: number) => base58Encode(b.subarray(o + 32 * k, o + 32 * (k + 1)));
      const [c] = parseCreations(tx);
      expect(key(0)).toBe(c.mint);
      expect(key(2)).toBe(c.signer);
      // Events from before the creator field end after `user`; then the user is the creator.
      const hasCreator = b.length - o >= 4 * 32;
      expect(hasCreator ? key(3) : key(2)).toBe(c.creator);
    }
  });

  it('agrees with CoinGecko on every fixture CoinGecko knows', () => {
    const cg = JSON.parse(readFileSync('test/fixtures/coingecko/developer-addresses.json', 'utf8')).fixtures as Record<string, { mint: string; developer_address: string | null }>;
    let known = 0;
    for (const [file, rec] of Object.entries(cg)) {
      const [c] = parseCreations(load(file));
      expect(c.mint).toBe(rec.mint);
      if (rec.developer_address === null) continue;
      known++;
      expect(c.creator).toBe(rec.developer_address);
    }
    expect(known).toBeGreaterThanOrEqual(5);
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

  const plainMint = (payer: string, authority: string, decimals: number): ParsedTx => ({
    blockTime: 1,
    meta: { err: null, innerInstructions: [] },
    transaction: {
      signatures: ['sig'],
      message: {
        accountKeys: [{ pubkey: payer }],
        instructions: [{ programId: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', program: 'spl-token', parsed: { type: 'initializeMint2', info: { mint: 'M', mintAuthority: authority, decimals } } }],
      },
    },
  });

  it('a plain mint counts only for a wallet that paid for it and holds its authority, with decimals', () => {
    expect(parseCreations(plainMint('W', 'W', 6))).toMatchObject([{ launchpad: 'spl-token', mint: 'M', mintAuthority: 'W', decimals: 6 }]);
    expect(creationsBy(plainMint('W', 'W', 6), 'W')).toHaveLength(1);
    // Paid only: pool shares, position tokens, mints made for someone else.
    expect(creationsBy(plainMint('W', 'PoolAuthorityPda', 6), 'W')).toHaveLength(0);
    // Authority only: anyone can name any wallet as authority.
    expect(creationsBy(plainMint('Relayer', 'W', 6), 'W')).toHaveLength(0);
    // No decimals: an NFT, not a token launch.
    expect(creationsBy(plainMint('W', 'W', 0), 'W')).toHaveLength(0);
  });

  it('a real trade that creates a pool-share or position mint is not a launch by the trader', () => {
    const tx = load(byPrefix('other-pump-trade-'));
    const payer = typeof tx.transaction.message.accountKeys[0] === 'string' ? tx.transaction.message.accountKeys[0] : tx.transaction.message.accountKeys[0].pubkey;
    expect(creationsBy(tx, payer)).toEqual([]);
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

describe('who signed a launch', () => {
  it("records the transaction's own signers from a real parsed transaction", () => {
    const [c] = parseCreations(load(byPrefix('create-pump-fun-create-v2-other-creator-7NAmjBGo')));
    expect(c.signers).toContain(OTHER_SIGNER);
    expect(c.signers).not.toContain(OTHER_CREATOR);
    // The new mint's keypair signs its own creation; it is not a wallet, so it is left out.
    const keys = load(byPrefix('create-pump-fun-create-v2-other-creator-7NAmjBGo')).transaction.message.accountKeys;
    expect(keys.some((k) => typeof k === 'object' && k.pubkey === OTHER_MINT && k.signer)).toBe(true);
    expect(c.signers).not.toContain(OTHER_MINT);
    expect(c.signers).toEqual([OTHER_SIGNER]);
    expect(signedBy(c, OTHER_CREATOR)).toBe(false);
  });

  it('leaves out any fresh keypair the transaction creates an account for, not only the mint', () => {
    const tx = structuredClone(load(byPrefix('create-pump-fun-create-v2-other-creator-7NAmjBGo')));
    const temp = 'Temp1111111111111111111111111111111111111111'.slice(0, 44);
    tx.transaction.message.accountKeys.push({ pubkey: temp, signer: true });
    tx.transaction.message.instructions.push({ program: 'system', programId: '11111111111111111111111111111111', parsed: { type: 'createAccount', info: { newAccount: temp, source: OTHER_SIGNER } } } as never);
    const [c] = parseCreations(tx);
    expect(c.signers).toEqual([OTHER_SIGNER]);
    // A real extra signer that the transaction does not create stays.
    const tx2 = structuredClone(load(byPrefix('create-pump-fun-create-v2-other-creator-7NAmjBGo')));
    tx2.transaction.message.accountKeys.push({ pubkey: temp, signer: true });
    expect(parseCreations(tx2)[0].signers).toEqual([OTHER_SIGNER, temp]);
  });

  const base: Creation = { mint: 'M', creator: 'C', signer: 'S', feePayer: 'P', launchpad: 'raydium-launchlab', instruction: 'initialize', signature: 'T', blockTime: 1 };

  it('a creator that co-signed, without being the instruction signer or fee payer, created it', () => {
    const c = { ...base, signers: ['P', 'S', 'C'] };
    expect(signedBy(c, 'C')).toBe(true);
    expect(roleIn(c, 'C')).toBe('created');
    expect(roleIn({ ...base, signers: ['P', 'S'] }, 'C')).toBe('named-by-another-wallet');
  });

  it("a wallet that only paid for someone's launch is credited with it, as signed for another wallet", () => {
    const tx = structuredClone(load(byPrefix('create-pump-fun-create-v2-other-creator-7NAmjBGo')));
    const payer = 'Payer111111111111111111111111111111111111111'.slice(0, 44);
    const k0 = tx.transaction.message.accountKeys[0] as { pubkey: string; signer: boolean };
    k0.pubkey = payer; // account 0 pays the fee
    const [c] = creationsBy(tx, payer);
    expect(c?.feePayer).toBe(payer);
    expect(roleIn(c, payer)).toBe('signed-for-another-wallet');
  });

  it("a buyer bundled into someone's real launch is not credited with it, while the launcher is", () => {
    const tx = structuredClone(load(byPrefix('create-pump-fun-create-v2-other-creator-7NAmjBGo')));
    const buyer = 'Buyer111111111111111111111111111111111111111'.slice(0, 44);
    tx.transaction.message.accountKeys.push({ pubkey: buyer, signer: true });
    expect(parseCreations(tx)[0].signers).toContain(buyer);
    expect(creationsBy(tx, buyer)).toEqual([]);
    expect(creationsBy(tx, OTHER_SIGNER)).toHaveLength(1);
  });

  it('the instruction signer and fee payer count as signing even if the signer list leaves them out', () => {
    const c = { ...base, signers: [] };
    expect(signedBy(c, 'S')).toBe(true);
    expect(signedBy(c, 'P')).toBe(true);
    expect(roleIn({ ...c, creator: 'S' }, 'S')).toBe('created');
  });

  it('a buyer bundled into the launch signed it but did not launch it: no role on its record', () => {
    const c = { ...base, signers: ['P', 'S', 'B'] };
    expect(signedBy(c, 'B')).toBe(true);
    expect(roleIn(c, 'B')).toBeNull();
    expect(roleIn(c, 'S')).toBe('signed-for-another-wallet');
    expect(roleIn(c, 'P')).toBe('signed-for-another-wallet');
  });

  it('a stored launch without the signer list falls back to the instruction signer and fee payer, which always sign', () => {
    expect(signedBy(base, 'S')).toBe(true);
    expect(signedBy(base, 'P')).toBe(true);
    expect(signedBy(base, 'C')).toBe(false);
  });
});
