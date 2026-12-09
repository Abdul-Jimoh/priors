/* eslint-disable @next/next/no-img-element -- rendered to PNG by next/og */
import { ImageResponse } from 'next/og';
import type { CheckResult } from '@/lib/check';
import { RULES } from '@/lib/fates/classify';
import { isSolanaAddress } from '@/lib/solana/address';
import { checks } from '@/lib/server';

export const alt = 'A Priors research card: who launched this Solana token, and what happened to the other tokens they launched';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

const PAPER = '#f5f2eb';
const INK = '#161513';
const MUTED = '#6e6a61';
const LINE = '#ddd6c8';
const FATE_COLORS: Record<string, string> = {
  'collapsed-within-a-day': '#b0532c',
  'liquidity-pulled': '#8a3240',
  'never-took-off': '#8f8a80',
  faded: '#c4a265',
  'far-below-peak': '#d1883a',
  'still-trading': '#3d7a58',
  'too-new': '#6c8cad',
  'not-tracked': '#c5bfb2',
};
const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

/** The research as a card: the token, who launched it, and what happened to the rest of what they launched. */
export default async function Image({ params }: { params: Promise<{ address: string }> }) {
  const { address } = await params;
  let result: CheckResult | null = null;
  if (isSolanaAddress(address)) {
    try {
      result = await checks().peek(address);
    } catch {
      result = null;
    }
  }
  return new ImageResponse(<Card address={address} result={result} />, { ...size, headers: { 'cache-control': 'public, max-age=600' } });
}

function Card({ address, result }: { address: string; result: CheckResult | null }) {
  const p = result?.deployer?.profile ?? null;
  const r = result?.record ?? null;
  const name = p?.name ?? (result?.kind === 'wallet' ? `Wallet ${short(address)}` : short(address));
  const fates = r ? Object.entries(r.fates).filter(([, n]) => n > 0) : [];
  const judgedPast = r ? r.judged - r.fates['too-new'] : 0;
  const fell = r ? r.fates['collapsed-within-a-day'] + r.fates['liquidity-pulled'] : 0;
  const headline = !result
    ? `Who launched ${short(address)}?`
    : !r
      ? 'No launcher found on chain.'
      : judgedPast > 0
        ? `${fell} of ${judgedPast} past launches fell ${Math.round((1 - RULES.collapseFraction) * 100)}% in a day or lost their liquidity.`
        : `${r.launches.length} ${r.launches.length === 1 ? 'launch' : 'launches'} found, none old enough to judge.`;

  return (
    <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', background: PAPER, color: INK, padding: '56px 64px', fontFamily: 'sans-serif' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 26 }}>
        <span style={{ fontWeight: 700, letterSpacing: -1, fontSize: 34 }}>Priors</span>
        <span style={{ color: MUTED }}>Powered by CoinGecko API</span>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', marginTop: 48 }}>
        {p?.imageUrl ? (
          <img src={p.imageUrl} width={104} height={104} style={{ borderRadius: 52, marginRight: 28 }} alt="" />
        ) : (
          <div style={{ width: 104, height: 104, borderRadius: 52, background: INK, color: PAPER, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 48, fontWeight: 700, marginRight: 28 }}>
            {(p?.symbol ?? name).replace(/^\$/, '').slice(0, 1).toUpperCase()}
          </div>
        )}
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          <span style={{ fontSize: 64, fontWeight: 700, letterSpacing: -2, lineHeight: 1 }}>{name.length > 22 ? `${name.slice(0, 21)}…` : name}</span>
          <span style={{ fontSize: 26, color: MUTED, marginTop: 10 }}>
            {result?.wallet && result.kind === 'token' ? `Launched by ${short(result.wallet)}` : short(address)}
            {r ? ` · ${r.launches.length} ${r.launches.length === 1 ? 'launch' : 'launches'} found` : ''}
          </span>
        </div>
      </div>

      <div style={{ display: 'flex', fontSize: 46, fontWeight: 600, letterSpacing: -1.5, lineHeight: 1.15, marginTop: 44, maxWidth: 1040 }}>{headline}</div>

      <div style={{ display: 'flex', flexDirection: 'column', marginTop: 'auto' }}>
        {fates.length > 0 ? (
          <div style={{ display: 'flex', height: 18, borderRadius: 9, overflow: 'hidden' }}>
            {fates.map(([f, n]) => (
              <div key={f} style={{ flexGrow: n, background: FATE_COLORS[f] ?? LINE, marginRight: 3 }} />
            ))}
          </div>
        ) : (
          <div style={{ display: 'flex', height: 2, background: LINE }} />
        )}
        <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 18, fontSize: 22, color: MUTED }}>
          <span>{result ? 'Facts about wallets, read from Solana and judged with CoinGecko data' : 'See the record behind any Solana token'}</span>
          <span>{result ? new Date(result.checkedAt * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : ''}</span>
        </div>
      </div>
    </div>
  );
}
