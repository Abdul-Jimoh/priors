import { base58Decode } from './base58';

/** A Solana public key: base58 that decodes to exactly 32 bytes. */
export function isSolanaAddress(s: unknown): s is string {
  if (typeof s !== 'string' || s.length < 32 || s.length > 44) return false;
  try {
    return base58Decode(s).length === 32;
  } catch {
    return false;
  }
}

export function assertSolanaAddress(s: unknown, what = 'address'): asserts s is string {
  if (!isSolanaAddress(s)) throw new InvalidAddressError(what, s);
}

export class InvalidAddressError extends Error {
  constructor(public readonly what: string, public readonly value: unknown) {
    super(`not a Solana ${what}: ${String(value).slice(0, 60)}`);
    this.name = 'InvalidAddressError';
  }
}
