import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { isSolanaAddress } from '@/lib/solana/address';
import { base58Encode } from '@/lib/solana/base58';

describe('isSolanaAddress', () => {
  it('accepts any 32 bytes in base58', () => {
    fc.assert(fc.property(fc.uint8Array({ minLength: 32, maxLength: 32 }), (b) => { expect(isSolanaAddress(base58Encode(b))).toBe(true); }));
  });

  it('accepts real mainnet addresses', () => {
    for (const a of ['11111111111111111111111111111111', '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P', '9DwSUSVJ6DLgqMnLV3XPb1A2STcwKisSVqUtA1Aspump'])
      expect(isSolanaAddress(a)).toBe(true);
  });

  it('rejects other byte lengths, even when the text length looks right', () => {
    fc.assert(
      fc.property(fc.uint8Array({ minLength: 1, maxLength: 64 }).filter((b) => b.length !== 32), (b) => { expect(isSolanaAddress(base58Encode(b))).toBe(false); }),
    );
    expect(isSolanaAddress('z'.repeat(44))).toBe(false); // 44 characters but 33 bytes
  });

  it('rejects right-length strings with characters outside base58', () => {
    const good = '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P';
    for (const ch of ['0', 'O', 'I', 'l', '/', '?', '&', ' ', '%', '\u0000', 'Ａ'])
      expect(isSolanaAddress(good.slice(0, 20) + ch + good.slice(21))).toBe(false);
  });

  it('rejects non-strings and empty input', () => {
    for (const v of [undefined, null, 42, {}, '', '1'.repeat(31), '1'.repeat(45)]) expect(isSolanaAddress(v)).toBe(false);
  });
});
