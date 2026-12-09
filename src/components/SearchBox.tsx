'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { readInput } from '@/lib/input';

/**
 * The one box: paste a token (or a link to one) to see its launcher's record, or a wallet to see what it holds.
 * It reads the address out of whatever was pasted and says so before going.
 */
export function SearchBox({ mode = 'check', autoFocus = false }: { mode?: 'check' | 'wallet'; autoFocus?: boolean }) {
  const router = useRouter();
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [going, setGoing] = useState(false);
  const reading = readInput(value);
  const address = reading.address;
  const pastedLink = !!address && value.trim() !== address;

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!address) {
      setError(
        reading.problem ??
        (value.trim()
          ? "That doesn't contain a Solana address. Paste the token's address (32 to 44 letters and digits) or a link to its page."
          : mode === 'check'
            ? 'Paste a token address or a link to a token page first.'
            : 'Paste a wallet address first.'),
      );
      return;
    }
    setGoing(true);
    router.push(mode === 'check' ? `/check/${address}` : `/wallet/${address}`);
  }

  return (
    <form onSubmit={submit} noValidate>
      <label className="visually-hidden" htmlFor={`search-${mode}`}>
        {mode === 'check' ? 'Solana token address or link' : 'Solana wallet address'}
      </label>
      <div className="search">
        <input
          id={`search-${mode}`}
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            setError(null);
          }}
          placeholder={mode === 'check' ? 'Paste a token address or a pump.fun / Birdeye / Jupiter link' : 'Paste a Solana wallet address'}
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          autoFocus={autoFocus}
          inputMode="text"
        />
        <button className="btn" type="submit" disabled={going}>
          {going ? 'Opening…' : mode === 'check' ? 'Look it up' : 'Show holdings'}
        </button>
      </div>
      <p className={`search-hint ${error ? 'error' : ''}`} role={error ? 'alert' : undefined}>
        {error ?? (pastedLink ? `Found the address ${address!.slice(0, 6)}…${address!.slice(-6)} in that link.` : ' ')}
      </p>
    </form>
  );
}
