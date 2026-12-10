/* eslint-disable @next/next/no-img-element -- token pictures come from CoinGecko's many image hosts */
import { base58Decode } from '@/lib/solana/base58';

/** A token's picture from CoinGecko, or its first letter on a tinted disc when it has none. */
export function TokenAvatar({ imageUrl, label, size = 48, tint = 'var(--ink)' }: { imageUrl: string | null; label: string | null; size?: number; tint?: string }) {
  return (
    <span className="avatar" style={{ width: size, height: size, background: imageUrl ? 'var(--paper-deep)' : tint }} aria-hidden>
      {imageUrl ? (
        <img src={imageUrl} alt="" width={size} height={size} loading="lazy" referrerPolicy="no-referrer" />
      ) : (
        <span className="mono-letter" style={{ fontSize: size * 0.42 }}>{(label ?? '?').replace(/^\$/, '').slice(0, 1).toUpperCase()}</span>
      )}
    </span>
  );
}

const SEAL_INKS = ['#161513', '#2f45c8', '#3d7a58', '#b0532c', '#6c8cad', '#8a3240', '#d1883a', '#5b4b8a'];

/**
 * A wallet's seal: a small mirrored pattern drawn from the address's own bytes, so the same wallet always looks the
 * same and different wallets look different. Wallets have no pictures; this lets people tell them apart at a glance.
 */
export function WalletSeal({ address, size = 40 }: { address: string; size?: number }) {
  let bytes: Uint8Array;
  try {
    bytes = base58Decode(address);
  } catch {
    bytes = new TextEncoder().encode(address);
  }
  const ink = SEAL_INKS[bytes[0] % SEAL_INKS.length];
  const cells: { x: number; y: number }[] = [];
  for (let y = 0; y < 5; y++)
    for (let x = 0; x < 3; x++)
      if ((bytes[1 + y * 3 + x] ?? 0) % 2 === 0) {
        cells.push({ x, y });
        if (x < 2) cells.push({ x: 4 - x, y });
      }
  return (
    <svg className="avatar" width={size} height={size} viewBox="-1 -1 7 7" role="img" aria-label={`Wallet ${address.slice(0, 4)}…${address.slice(-4)}`}>
      <rect x="-1" y="-1" width="7" height="7" fill="var(--paper-deep)" />
      {cells.map((c) => (
        <rect key={`${c.x}-${c.y}`} x={c.x} y={c.y} width="1.02" height="1.02" fill={ink} />
      ))}
    </svg>
  );
}

export const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

/**
 * CoinGecko's attribution, wherever its data is shown. The text form uses the attribution guide's wording; the logo
 * form uses the official combination mark from CoinGecko's brand kit, unmodified (public/brand/), dark or light.
 */
export function CoinGeckoCredit({ className, logo, onDark }: { className?: string; logo?: boolean; onDark?: boolean }) {
  const href = 'https://www.coingecko.com/en/api/?utm_source=priors&utm_medium=referral';
  if (logo)
    return (
      <a className={`attribution attribution-logo ${className ?? ''}`} href={href} target="_blank" rel="noopener">
        <span>Data powered by</span>
        {/* eslint-disable-next-line @next/next/no-img-element -- a fixed brand asset, served as-is */}
        <img src={onDark ? '/brand/coingecko-lockup-white.svg' : '/brand/coingecko-lockup.svg'} alt="CoinGecko API" width={110} height={24} />
      </a>
    );
  return (
    <a className={`attribution ${className ?? ''}`} href={href} target="_blank" rel="noopener">
      Powered by CoinGecko API
    </a>
  );
}
