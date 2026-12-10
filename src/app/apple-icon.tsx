import { ImageResponse } from 'next/og';
import { MARK_DOTS } from '@/components/Logo';

export const size = { width: 180, height: 180 };
export const contentType = 'image/png';

export default function AppleIcon() {
  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#f5f2eb' }}>
        <svg width="128" height="128" viewBox="0 0 32 32">
          {MARK_DOTS.map((d, i) => (
            <circle key={i} cx={d.cx} cy={d.cy} r={d.r} fill={d.tone === 'faint' ? '#b9b2a4' : '#161513'} opacity={d.tone === 'mid' ? 0.55 : 1} />
          ))}
        </svg>
      </div>
    ),
    size,
  );
}
