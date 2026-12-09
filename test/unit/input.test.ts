import { describe, expect, it } from 'vitest';
import { addressFromInput, readInput } from '@/lib/input';

const GOAT = 'CzLSujWBLFsSjncfkh59rUFqvafWcY5tzedWJSuypump';
const SOL = 'So11111111111111111111111111111111111111112';
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';

describe('reading the address out of what people paste', () => {
  it.each([
    [GOAT, GOAT],
    [`  ${GOAT}\n`, GOAT],
    [`https://pump.fun/coin/${GOAT}`, GOAT],
    [`pump.fun/coin/${GOAT}`, GOAT],
    [`https://birdeye.so/token/${GOAT}?chain=solana`, GOAT],
    [`https://www.geckoterminal.com/solana/tokens/${GOAT}`, GOAT],
    [`https://solscan.io/token/${GOAT}#holders`, GOAT],
    [`https://explorer.solana.com/address/${GOAT}`, GOAT],
    [`https://jup.ag/swap/SOL-${GOAT}`, GOAT],
    [`https://birdeye.so/token/${GOAT}/transactions?chain=solana`, GOAT],
    [`https://jup.ag/swap?inputMint=${SOL}&outputMint=${GOAT}`, GOAT],
    [`https://jup.ag/swap?inputMint=${GOAT}&outputMint=${USDC}`, GOAT],
  ])('%s', (raw, want) => {
    expect(addressFromInput(raw)).toBe(want);
  });

  it('keeps SOL or USDC when that is all there is', () => {
    expect(addressFromInput(USDC)).toBe(USDC);
    expect(addressFromInput(`https://jup.ag/swap/SOL-USDC?outputMint=${USDC}`)).toBe(USDC);
  });

  it('finds nothing in text without an address', () => {
    for (const raw of ['', '   ', 'goat', '0x52908400098527886E0F7030069857D2E4169EE7', 'https://pump.fun/board', 'I'.repeat(44)]) {
      expect(addressFromInput(raw)).toBeNull();
    }
  });
});

describe('links that hold an address that is not the token', () => {
  const SIG = '5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uUMz3Hh8mkYgnZqKdS2UKXxXFzMafNJ3n8L1oNf';

  it('never slices an address out of a longer run, like a transaction signature', () => {
    expect(addressFromInput(SIG)).toBeNull();
    expect(addressFromInput(`see ${SIG} here`)).toBeNull();
  });

  it.each([
    [`https://solscan.io/tx/${SIG}`, /transaction/],
    [`https://explorer.solana.com/tx/${SIG}`, /transaction/],
    [`https://www.geckoterminal.com/solana/pools/${GOAT}`, /trading pool/],
    [`https://dexscreener.com/solana/${GOAT}`, /trading pool/],
    [`https://photon-sol.tinyastro.io/en/lp/${GOAT}`, /trading pool/],
  ])('%s is explained, not looked up', (raw, problem) => {
    const r = readInput(raw);
    expect(r.address).toBeNull();
    expect(r.problem).toMatch(problem);
  });
});
